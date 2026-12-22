/**
 * A minimal RFC 6455 WebSocket server on top of Node's `http` "upgrade" event.
 * Text messages only: no extensions, no subprotocols, no dependencies.
 *
 *   httpServer.on('upgrade', (req, socket, head) => {
 *     const conn = acceptWebSocket(req, socket, head);
 *     if (!conn) return;                       // bad handshake, already answered with 400
 *     conn.onmessage = (text) => conn.send(text);
 *     conn.onclose = () => {};
 *   });
 */
import { createHash } from 'node:crypto';

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

const OP_CONT = 0x0;
const OP_TEXT = 0x1;
const OP_BINARY = 0x2;
const OP_CLOSE = 0x8;
const OP_PING = 0x9;
const OP_PONG = 0xa;

/** Connection states, in the order a connection moves through them. */
const OPEN = 0; // usable in both directions
const CLOSING = 1; // we sent a close frame and are waiting for the peer's
const DEAD = 2; // done talking: input is discarded while the socket shuts down
const CLOSED = 3; // the socket is gone and onclose has been delivered

const EMPTY = Buffer.alloc(0);
const PING_FRAME = Buffer.from([0x80 | OP_PING, 0]);
/** Pings are not answered while this many bytes are already waiting to be sent (a peer that floods pings and never reads). */
const PONG_BACKLOG = 64 * 1024;
const REASONS = { 400: 'Bad Request', 403: 'Forbidden', 503: 'Service Unavailable' };
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const noop = () => {};

/**
 * @typedef {object} WsOptions
 * @property {number} [maxPayload] Largest message accepted, in bytes, fragments added up. Default 262144.
 * @property {number} [pingMs] Keepalive interval in ms; 0 turns the keepalive off. Default 20000.
 * @property {number} [closeMs] How long a closing connection may linger before its socket is destroyed. Default 3000.
 */

/**
 * @typedef {object} WsConnection
 * @property {(text: string) => void} send Send one text message. A silent no-op unless the connection is open.
 * @property {(code?: number, reason?: string) => void} close Send a close frame (default 1000) and wind the connection down.
 * @property {null | ((text: string) => void)} onmessage Called with each complete text message.
 * @property {null | (() => void)} onclose Called exactly once, when the socket has gone, whatever the cause.
 * @property {boolean} alive True until either side starts closing or the socket fails (read-only).
 * @property {number} bufferedAmount Bytes written but not yet handed to the kernel (read-only).
 */

/**
 * Answer an upgrade request with a plain HTTP error and get rid of the socket.
 * @param {import('node:net').Socket} socket
 * @param {number} status
 * @param {string} [headers] Extra header lines, each ending in "\r\n".
 */
export function refuseUpgrade(socket, status, headers = '') {
  socket.on('error', noop);
  if (socket.destroyed || !socket.writable) {
    socket.destroy();
    return;
  }
  socket.once('finish', () => socket.destroy());
  socket.end(
    `HTTP/1.1 ${status} ${REASONS[status] ?? 'Error'}\r\n` +
    'Connection: close\r\nContent-Length: 0\r\n' + headers + '\r\n',
  );
}

/** @param {number} code */
function validCloseCode(code) {
  return (code >= 1000 && code <= 1014 && code !== 1004 && code !== 1005 && code !== 1006) || (code >= 3000 && code <= 4999);
}

/**
 * Complete the WebSocket handshake for an `http` "upgrade" request.
 * A request that is not a valid WebSocket upgrade is answered with 400, its socket is destroyed and null is returned.
 *
 * @param {import('node:http').IncomingMessage} req
 * @param {import('node:net').Socket} socket
 * @param {Buffer} head First bytes of the upgraded stream, as given by the "upgrade" event.
 * @param {WsOptions} [opts]
 * @returns {WsConnection | null}
 */
export function acceptWebSocket(req, socket, head, opts = {}) {
  socket.on('error', noop); // an errored socket is destroyed by Node; the 'close' handler below does the rest

  const key = req.headers['sec-websocket-key'];
  const upgrade = req.headers.upgrade;
  if (
    req.method !== 'GET' ||
    typeof upgrade !== 'string' || upgrade.trim().toLowerCase() !== 'websocket' ||
    req.headers['sec-websocket-version'] !== '13' ||
    typeof key !== 'string' || key === ''
  ) {
    refuseUpgrade(socket, 400, 'Sec-WebSocket-Version: 13\r\n');
    return null;
  }
  if (socket.destroyed || !socket.readable || !socket.writable) {
    socket.destroy();
    return null;
  }

  const maxPayload = Number.isFinite(opts.maxPayload) && opts.maxPayload >= 0 ? Math.floor(opts.maxPayload) : 262144;
  const pingMs = opts.pingMs === undefined ? 20000 : Number(opts.pingMs);
  const closeMs = Number.isFinite(opts.closeMs) && opts.closeMs >= 0 ? Math.min(opts.closeMs, 0x7fffffff) : 3000;

  let state = OPEN;
  let heard = true; // something arrived since the last keepalive ping
  /** @type {NodeJS.Timeout | null} */
  let pingTimer = null;
  /** @type {NodeJS.Timeout | null} */
  let killTimer = null;

  // Frame parser. A frame header is 2 bytes, then 0/2/8 bytes of extended length, then the 4 mask bytes.
  const header = Buffer.allocUnsafe(14);
  let headerLen = 0; // header bytes collected so far
  let headerNeed = 2; // header bytes wanted before the next parsing step
  let fin = false;
  let opcode = 0;
  const mask = [0, 0, 0, 0];
  let inPayload = false;
  let payloadLen = 0;
  let payloadOff = 0;
  /** @type {Buffer} Where the payload of the current frame is unmasked into. */
  let target = EMPTY;
  let targetOff = 0;

  // The message being assembled; a fragmented one grows over several frames.
  /** @type {Buffer | null} */
  let message = null;
  let messageLen = 0;
  let fragmented = false; // a message was started by a frame without FIN and is not complete yet
  const control = Buffer.allocUnsafe(125); // payload of the current control frame

  /** @param {Buffer} buf */
  function write(buf) {
    if (socket.writable) socket.write(buf);
  }

  /**
   * @param {number} op
   * @param {Buffer} payload At most 125 bytes.
   */
  function writeControl(op, payload) {
    const buf = Buffer.allocUnsafe(2 + payload.length);
    buf[0] = 0x80 | op;
    buf[1] = payload.length;
    payload.copy(buf, 2);
    write(buf);
  }

  /**
   * @param {number} code
   * @param {string} reason
   */
  function writeClose(code, reason) {
    let text = reason;
    while (Buffer.byteLength(text) > 123) text = text.slice(0, -1);
    const payload = Buffer.allocUnsafe(2 + Buffer.byteLength(text));
    payload.writeUInt16BE(code, 0);
    payload.write(text, 2);
    writeControl(OP_CLOSE, payload);
  }

  function stopPing() {
    if (pingTimer !== null) clearInterval(pingTimer);
    pingTimer = null;
  }

  /** Destroy the socket if the peer has not finished the closing handshake and hung up after `closeMs`. */
  function armKill() {
    if (killTimer !== null) return;
    killTimer = setTimeout(() => socket.destroy(), closeMs);
    killTimer.unref();
  }

  /**
   * Done talking: flush what is queued, send FIN, and read and discard whatever still arrives until the peer hangs up
   * (destroying the socket straight away could reset the connection before the peer has read our close frame).
   */
  function shutdown() {
    if (state >= DEAD) return;
    state = DEAD;
    stopPing();
    message = null;
    socket.end();
    armKill();
  }

  /**
   * Fail the connection: tell the peer why, if nothing was said yet, and shut down.
   * @param {number} code
   */
  function fail(code) {
    if (state === OPEN) writeClose(code, '');
    shutdown();
  }

  /**
   * A broken handler must neither corrupt the parser nor take the process down.
   * @param {unknown} err
   */
  function handlerError(err) {
    try {
      process.emitWarning(err instanceof Error ? err : new Error(String(err)));
    } catch { /* nothing left to do */ }
  }

  /** Make room for `len` more bytes of the current message; `need` is already known to fit in maxPayload. */
  function reserve(len) {
    const need = messageLen + len;
    if (message !== null && message.length >= need) return;
    const size = fin ? need : Math.min(maxPayload, Math.max(need, message === null ? 0 : message.length * 2, 1024));
    const grown = Buffer.allocUnsafe(size);
    if (message !== null && messageLen > 0) message.copy(grown, 0, 0, messageLen);
    message = grown;
  }

  /** Check the first two header bytes. Returns false when the connection was failed. */
  function parseStart() {
    const b0 = header[0];
    const b1 = header[1];
    if ((b0 & 0x70) !== 0 || (b1 & 0x80) === 0) { // reserved bits (no extension is negotiated), or an unmasked frame
      fail(1002);
      return false;
    }
    fin = (b0 & 0x80) !== 0;
    opcode = b0 & 0x0f;
    const len7 = b1 & 0x7f;
    if (opcode >= 0x8) {
      if (opcode > OP_PONG || !fin || len7 > 125) { // reserved opcode, fragmented or oversized control frame
        fail(1002);
        return false;
      }
    } else if (opcode === OP_CONT) {
      if (!fragmented) { // continuation of nothing
        fail(1002);
        return false;
      }
    } else if (opcode > OP_BINARY || fragmented) { // reserved opcode, or a new message inside an unfinished one
      fail(1002);
      return false;
    } else if (opcode === OP_BINARY) {
      fail(1003);
      return false;
    }
    headerNeed = len7 === 126 ? 8 : len7 === 127 ? 14 : 6;
    return true;
  }

  /** Read the length and the mask from the complete header. Returns false when the connection was failed. */
  function parseRest() {
    let len = header[1] & 0x7f;
    let at = 2;
    if (len === 126) {
      len = header.readUInt16BE(2);
      at = 4;
    } else if (len === 127) {
      const high = header.readUInt32BE(2);
      if (high >= 0x80000000) { // the most significant bit must be 0
        fail(1002);
        return false;
      }
      len = high * 0x100000000 + header.readUInt32BE(6);
      at = 10;
    }
    mask[0] = header[at];
    mask[1] = header[at + 1];
    mask[2] = header[at + 2];
    mask[3] = header[at + 3];
    if (opcode >= 0x8) {
      target = control;
      targetOff = 0;
    } else {
      if (messageLen + len > maxPayload) { // refused on the header alone: the payload is never buffered
        fail(1009);
        return false;
      }
      reserve(len);
      target = message ?? EMPTY;
      targetOff = messageLen;
    }
    payloadLen = len;
    payloadOff = 0;
    return true;
  }

  function onControlFrame() {
    const data = control.subarray(0, payloadLen);
    if (opcode === OP_PING) {
      if (state === OPEN && socket.writableLength < PONG_BACKLOG) writeControl(OP_PONG, data);
      return;
    }
    if (opcode === OP_PONG) return;
    // A close frame.
    if (state === CLOSING) { // the answer to ours
      shutdown();
      return;
    }
    if (data.length === 1) {
      fail(1002);
      return;
    }
    if (data.length >= 2) {
      if (!validCloseCode(data.readUInt16BE(0))) {
        fail(1002);
        return;
      }
      try {
        utf8.decode(data.subarray(2));
      } catch {
        fail(1007);
        return;
      }
    }
    writeControl(OP_CLOSE, data.subarray(0, Math.min(2, data.length))); // echo the status code
    shutdown();
  }

  /** The payload of the current frame is complete. */
  function onFrame() {
    headerLen = 0;
    headerNeed = 2;
    inPayload = false;
    if (opcode >= 0x8) {
      onControlFrame();
      return;
    }
    messageLen += payloadLen;
    if (!fin) {
      fragmented = true;
      return;
    }
    const bytes = message === null ? EMPTY : message.subarray(0, messageLen);
    message = null;
    messageLen = 0;
    fragmented = false;
    if (state !== OPEN) return; // closing: nothing is delivered any more
    let text;
    try {
      text = utf8.decode(bytes);
    } catch {
      fail(1007);
      return;
    }
    const handler = conn.onmessage;
    if (typeof handler !== 'function') return;
    try {
      handler(text);
    } catch (err) {
      handlerError(err);
      fail(1011);
    }
  }

  /** @param {Buffer} chunk */
  function onData(chunk) {
    heard = true;
    const end = chunk.length;
    let i = 0;
    while (i < end && state <= CLOSING) {
      if (!inPayload) {
        while (headerLen < headerNeed && i < end) header[headerLen++] = chunk[i++];
        if (headerLen < headerNeed) return;
        if (headerNeed === 2) {
          if (!parseStart()) return;
          continue;
        }
        if (!parseRest()) return;
        if (payloadLen === 0) onFrame();
        else inPayload = true;
      } else {
        const n = Math.min(payloadLen - payloadOff, end - i);
        const to = targetOff + payloadOff;
        for (let k = 0; k < n; k++) target[to + k] = chunk[i + k] ^ mask[(payloadOff + k) & 3];
        payloadOff += n;
        i += n;
        if (payloadOff === payloadLen) onFrame();
      }
    }
  }

  function onSocketClose() {
    if (state === CLOSED) return;
    state = CLOSED;
    stopPing();
    if (killTimer !== null) clearTimeout(killTimer);
    killTimer = null;
    message = null;
    const handler = conn.onclose;
    if (typeof handler !== 'function') return;
    try {
      handler();
    } catch (err) {
      handlerError(err);
    }
  }

  /** @type {WsConnection} */
  const conn = {
    onmessage: null,
    onclose: null,
    get alive() {
      return state === OPEN;
    },
    get bufferedAmount() {
      return socket.writableLength;
    },
    send(text) {
      if (state !== OPEN) return;
      const str = typeof text === 'string' ? text : String(text);
      const len = Buffer.byteLength(str);
      const at = len < 126 ? 2 : len < 65536 ? 4 : 10;
      const buf = Buffer.allocUnsafe(at + len);
      buf[0] = 0x80 | OP_TEXT;
      if (at === 2) {
        buf[1] = len;
      } else if (at === 4) {
        buf[1] = 126;
        buf.writeUInt16BE(len, 2);
      } else {
        buf[1] = 127;
        buf.writeUInt32BE(Math.floor(len / 0x100000000), 2);
        buf.writeUInt32BE(len >>> 0, 6);
      }
      buf.write(str, at);
      write(buf);
    },
    close(code = 1000, reason = '') {
      if (state !== OPEN) return;
      writeClose(validCloseCode(code) ? code : 1000, typeof reason === 'string' ? reason : '');
      state = CLOSING;
      stopPing();
      armKill();
    },
  };

  socket.setTimeout(0);
  socket.setNoDelay(true);
  socket.write(
    'HTTP/1.1 101 Switching Protocols\r\n' +
    'Upgrade: websocket\r\n' +
    'Connection: Upgrade\r\n' +
    `Sec-WebSocket-Accept: ${createHash('sha1').update(key + GUID).digest('base64')}\r\n\r\n`,
  );

  socket.on('close', onSocketClose);
  socket.on('end', shutdown); // the peer hung up without a closing handshake (http sockets allow half-open)
  if (head && head.length > 0) socket.unshift(head);
  socket.on('data', onData); // starts the flow on the next tick, after the caller has set its handlers

  if (pingMs > 0 && pingMs <= 0x7fffffff) {
    pingTimer = setInterval(() => {
      if (state !== OPEN) return;
      if (!heard) { // nothing since the previous ping: the peer is gone
        socket.destroy();
        return;
      }
      heard = false;
      write(PING_FRAME);
    }, pingMs);
    pingTimer.unref();
  }

  return conn;
}
