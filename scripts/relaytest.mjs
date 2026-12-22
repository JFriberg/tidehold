// Automated test of the multiplayer relay (server/relay.mjs) and its WebSocket layer (server/ws.mjs).
// Run with:
//   node --experimental-websocket scripts/relaytest.mjs
// It starts its own HTTP server on an ephemeral port of 127.0.0.1, prints one PASS or FAIL line per check,
// and exits 0 only when every check passed.
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { attachRelay, PROTOCOL } from '../server/relay.mjs';
import { acceptWebSocket } from '../server/ws.mjs';

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MIB = 1024 * 1024;
let port = 0;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const range = (n) => Array.from({ length: n }, (_, i) => i);

function ok(condition, what) {
  if (!condition) throw new Error(what);
}

async function until(condition, what, ms = 5000) {
  const t0 = Date.now();
  for (;;) {
    const value = condition();
    if (value) return value;
    if (Date.now() - t0 > ms) throw new Error(`timed out waiting for ${what}`);
    await sleep(3);
  }
}

/** The promise's result, or an error if it takes longer than `ms`. */
function within(promise, ms, what) {
  let timer;
  const late = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`timed out waiting for ${what}`)), ms);
    timer.unref(); // so that it is not mistaken for a timer of the server (see the timers check)
  });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

/** Block the event loop, the server's timers included. */
function stall(ms) {
  const t0 = performance.now();
  while (performance.now() - t0 < ms) { /* busy */ }
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[sorted.length >> 1];
}

// ---------------------------------------------------------------------------------------------------------------
// A normal client: the built-in WebSocket. Everything it receives is kept in `inbox`, in order.

/** @type {Peer[]} */
const peers = [];

class Peer {
  constructor(path, label = path) {
    this.label = label;
    this.plain = path === '/other'; // the echo endpoint speaks plain text; everything from a relay has to be JSON
    this.broken = []; // what was not
    this.inbox = [];
    this.times = []; // arrival time of each inbox entry
    this.read = 0; // next() has looked at the inbox up to here
    this.id = 0;
    this.welcome = null;
    this.ws = new WebSocket(`ws://127.0.0.1:${port}${path}`);
    this.opened = new Promise((resolve, reject) => {
      this.ws.addEventListener('open', () => resolve(this));
      this.ws.addEventListener('error', () => reject(new Error(`${label}: could not connect to ${path}`)));
    });
    this.opened.catch(() => {});
    const closed = new Promise((resolve) => {
      this.ws.addEventListener('close', (event) => resolve({ code: event.code, reason: event.reason }));
    });
    /** How the connection ended: {code, reason}. */
    this.ended = (ms = 5000) => within(closed, ms, `${label} to be closed`);
    this.ws.addEventListener('message', (event) => {
      let message = event.data;
      if (!this.plain) {
        try {
          message = JSON.parse(event.data);
        } catch {
          this.broken.push(String(event.data).slice(0, 120));
          return;
        }
      }
      this.inbox.push(message);
      this.times.push(performance.now());
    });
    peers.push(this);
  }

  send(message) {
    this.ws.send(typeof message === 'string' ? message : JSON.stringify(message));
  }

  /** The next message not yet looked at that is of the given type or satisfies the predicate; the ones before it are skipped. */
  async next(what, ms = 5000) {
    const wanted = typeof what === 'string' ? (m) => m !== null && m.t === what : what;
    const t0 = Date.now();
    for (;;) {
      while (this.read < this.inbox.length) {
        const message = this.inbox[this.read++];
        if (wanted(message)) return message;
      }
      if (Date.now() - t0 > ms) {
        throw new Error(`${this.label}: timed out waiting for ${typeof what === 'string' ? `a "${what}" message` : 'a message'}`);
      }
      await sleep(3);
    }
  }

  all(type) {
    return this.inbox.filter((m) => m !== null && m.t === type);
  }

  turns() {
    return this.all('turn');
  }

  /** Send a chat line and wait until it has come back: everything this client sent before has been dealt with by then. */
  async sync(text) {
    this.send({ t: 'chat', text });
    await until(() => this.inbox.some((m) => m.t === 'chat' && m.text === text), `${this.label}'s chat "${text}"`);
  }

  /** Close, and wait until the connection is closed. */
  close() {
    try {
      this.ws.close();
    } catch { /* already closed */ }
    return this.ended();
  }
}

async function join(path, room, name) {
  const peer = await new Peer(path, name).opened;
  peer.send({ t: 'join', room, name, v: PROTOCOL });
  peer.welcome = await peer.next('welcome');
  peer.id = peer.welcome.you;
  return peer;
}

/** Wait until every one of these clients has received a chat line with this text. */
function heard(clients, text) {
  return until(() => clients.every((c) => c.inbox.some((m) => m.t === 'chat' && m.text === text)), `everybody to get "${text}"`);
}

/** The commands a client saw, as [turn, [[by, c], ...]] for every non-empty turn. */
function played(turns) {
  return turns.filter((t) => 'c' in t).map((t) => [t.n, t.c]);
}

function consecutive(turns, first, who) {
  turns.forEach((t, i) => ok(t.n === first + i, `${who}: turn ${first + i} expected at position ${i}, got ${t.n}`));
}

// ---------------------------------------------------------------------------------------------------------------
// A raw client on node:net, for what a normal client never sends.

/** @type {Raw[]} */
const raws = [];

/** Build one WebSocket frame. `ext` forces the size of the extended length field (0, 2 or 8 bytes). */
function frame(payload, { opcode = 1, fin = true, masked = true, rsv = 0, ext = null } = {}) {
  const data = typeof payload === 'string' ? Buffer.from(payload) : payload;
  const n = data.length;
  const extra = ext ?? (n < 126 ? 0 : n < 65536 ? 2 : 8);
  const head = Buffer.alloc(2 + extra + (masked ? 4 : 0));
  head[0] = (fin ? 0x80 : 0) | rsv | opcode;
  head[1] = (masked ? 0x80 : 0) | (extra === 0 ? n : extra === 2 ? 126 : 127);
  if (extra === 2) head.writeUInt16BE(n, 2);
  if (extra === 8) head.writeBigUInt64BE(BigInt(n), 2);
  if (!masked) return Buffer.concat([head, data]);
  const mask = randomBytes(4);
  mask.copy(head, 2 + extra);
  const body = Buffer.allocUnsafe(n);
  for (let i = 0; i < n; i++) body[i] = data[i] ^ mask[i & 3];
  return Buffer.concat([head, body]);
}

/** Just the header of a masked frame that claims `length` bytes of payload. */
function frameHeader(length, { opcode = 1, fin = true } = {}) {
  const head = Buffer.alloc(14);
  head[0] = (fin ? 0x80 : 0) | opcode;
  head[1] = 0x80 | 127;
  head.writeBigUInt64BE(BigInt(length), 2);
  randomBytes(4).copy(head, 10);
  return head;
}

function closeBody(code, reason = '') {
  const body = Buffer.alloc(2 + Buffer.byteLength(reason));
  body.writeUInt16BE(code, 0);
  body.write(reason, 2);
  return body;
}

class Raw {
  constructor(sock, key) {
    this.sock = sock;
    this.key = key;
    this.rest = Buffer.alloc(0);
    this.bytes = 0;
    this.status = 0;
    this.headers = {};
    /** @type {{fin: boolean, rsv: number, opcode: number, masked: boolean, ext: number, payload: Buffer, json?: any}[]} */
    this.frames = [];
    this.read = 0;
    this.ended = false; // the server sent FIN
    this.closed = false;
    this.welcome = null;
    this.id = 0;
    sock.on('data', (chunk) => this.feed(chunk));
    sock.on('end', () => { this.ended = true; });
    sock.on('close', () => { this.closed = true; });
    sock.on('error', () => {}); // resets are part of the test
    raws.push(this);
  }

  feed(chunk) {
    this.bytes += chunk.length;
    this.rest = this.rest.length === 0 ? chunk : Buffer.concat([this.rest, chunk]);
    if (this.status === 0) {
      const end = this.rest.indexOf('\r\n\r\n');
      if (end < 0) return;
      const lines = this.rest.subarray(0, end).toString('latin1').split('\r\n');
      this.status = Number(lines[0].split(' ')[1]);
      for (const line of lines.slice(1)) {
        const colon = line.indexOf(':');
        this.headers[line.slice(0, colon).trim().toLowerCase()] = line.slice(colon + 1).trim();
      }
      this.rest = this.rest.subarray(end + 4);
    }
    for (;;) {
      const buf = this.rest;
      if (buf.length < 2) return;
      let len = buf[1] & 0x7f;
      let at = 2;
      if (len === 126) {
        if (buf.length < 4) return;
        len = buf.readUInt16BE(2);
        at = 4;
      } else if (len === 127) {
        if (buf.length < 10) return;
        len = Number(buf.readBigUInt64BE(2));
        at = 10;
      }
      const ext = at - 2;
      const masked = (buf[1] & 0x80) !== 0;
      if (masked) at += 4;
      if (buf.length < at + len) return;
      this.frames.push({
        fin: (buf[0] & 0x80) !== 0, rsv: buf[0] & 0x70, opcode: buf[0] & 0x0f, masked, ext,
        payload: Buffer.from(buf.subarray(at, at + len)),
      });
      this.rest = buf.subarray(at + len);
    }
  }

  async response(ms = 5000) {
    await until(() => this.status !== 0 || this.closed, 'an HTTP response', ms);
    ok(this.status !== 0, 'the connection was closed without an HTTP response');
    return this;
  }

  send(payload, options) {
    this.sock.write(frame(payload, options));
  }

  json(message) {
    this.send(JSON.stringify(message));
  }

  async nextFrame(wanted, what, ms = 5000) {
    const t0 = Date.now();
    for (;;) {
      while (this.read < this.frames.length) {
        const f = this.frames[this.read++];
        if (wanted(f)) return f;
      }
      if (Date.now() - t0 > ms) throw new Error(`raw client: timed out waiting for ${what}`);
      await sleep(3);
    }
  }

  /** The next JSON message of the given type or satisfying the predicate. */
  async nextMsg(what, ms = 5000) {
    const wanted = typeof what === 'string' ? (m) => m.t === what : what;
    const f = await this.nextFrame(
      (g) => g.opcode === 1 && wanted(g.json ??= JSON.parse(g.payload.toString())),
      typeof what === 'string' ? `a "${what}" message` : 'a message', ms,
    );
    return f.json;
  }

  async closeFrame(ms = 5000) {
    const f = await this.nextFrame((g) => g.opcode === 8, 'a close frame', ms);
    return { code: f.payload.length >= 2 ? f.payload.readUInt16BE(0) : null, reason: f.payload.subarray(2).toString() };
  }

  /** Wait until the server has hung up. */
  gone(ms = 5000) {
    return until(() => this.ended || this.closed, 'the server to hang up', ms);
  }
}

/** Connect and send an upgrade request; resolves once it is on its way. */
function rawOpen(path, { key = randomBytes(16).toString('base64'), host = `127.0.0.1:${port}`, headers = [], request = null, extra = null } = {}) {
  const lines = request ?? [
    `GET ${path} HTTP/1.1`,
    `Host: ${host}`,
    'Upgrade: websocket',
    'Connection: Upgrade',
    `Sec-WebSocket-Key: ${key}`,
    'Sec-WebSocket-Version: 13',
    ...headers,
  ];
  return new Promise((resolve, reject) => {
    const sock = net.connect(port, '127.0.0.1');
    sock.setNoDelay(true);
    const raw = new Raw(sock, key);
    sock.once('error', reject);
    sock.once('connect', () => {
      const head = Buffer.from(`${lines.join('\r\n')}\r\n\r\n`);
      sock.write(extra ? Buffer.concat([head, extra]) : head);
      resolve(raw);
    });
  });
}

/** Status of the HTTP answer to an upgrade request. */
async function statusOf(path, options) {
  const raw = await (await rawOpen(path, options)).response();
  return raw.status;
}

/** A raw client with the handshake done. */
async function rawWs(path, options) {
  const raw = await (await rawOpen(path, options)).response();
  ok(raw.status === 101, `handshake on ${path} answered ${raw.status}`);
  return raw;
}

async function rawJoin(path, room, name) {
  const raw = await rawWs(path);
  raw.json({ t: 'join', room, name, v: PROTOCOL });
  raw.welcome = await raw.nextMsg('welcome');
  raw.id = raw.welcome.you;
  return raw;
}

// ---------------------------------------------------------------------------------------------------------------
// Child mode: used by the "timers are unref'ed" check. A relay that is never closed must not keep Node alive.

async function exitCheckChild() {
  const server = http.createServer();
  attachRelay(server, { tickMs: 20 });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = server.address().port;
  const idle = await rawWs('/relay'); // never joins: its join timer is pending
  const raw = await rawJoin('/relay', 'exit', 'Solo');
  raw.json({ t: 'start', seed: 1 });
  await raw.nextMsg((m) => m.t === 'turn' && m.n >= 3); // the turn clock runs, keepalive timers are armed
  raw.sock.destroy(); // the room is empty now: its grace timer is pending
  idle.sock.destroy();
  server.close();
  console.log('child: all sockets closed');
  // Nothing more to do. With a timer left ref'ed the process would stay; the parent gives it a few seconds.
}

// ---------------------------------------------------------------------------------------------------------------

let passed = 0;
/** @type {string[]} */
const failed = [];

async function check(name, body) {
  try {
    await within(body(), 90000, 'the check to finish');
    for (const peer of peers) ok(peer.broken.length === 0, `${peer.label} was sent something that is not JSON: ${peer.broken[0]}`);
    passed++;
    console.log(`PASS  ${name}`);
  } catch (err) {
    failed.push(name);
    const text = err instanceof Error ? (err.code === 'ERR_ASSERTION' ? err.message : err.stack) : String(err);
    console.log(`FAIL  ${name}\n        ${String(text).replace(/\n/g, '\n        ')}`);
  } finally {
    for (const peer of peers.splice(0)) peer.close().catch(() => {});
    for (const raw of raws.splice(0)) raw.sock.destroy();
  }
}

async function main() {
  if (typeof globalThis.WebSocket !== 'function') {
    console.error('relaytest needs the built-in WebSocket client. Run it as:\n  node --experimental-websocket scripts/relaytest.mjs');
    process.exit(2);
  }

  // Anything thrown where nobody catches it is a failure of the server code: a bad client must not crash the process.
  process.on('uncaughtException', (err) => {
    console.log(`FAIL  uncaught exception\n        ${String(err && err.stack).replace(/\n/g, '\n        ')}`);
    process.exit(1);
  });
  process.on('unhandledRejection', (err) => {
    console.log(`FAIL  unhandled rejection\n        ${String(err && err.stack).replace(/\n/g, '\n        ')}`);
    process.exit(1);
  });
  // Process warnings are collected instead of printed; apart from the note that WebSocket is experimental, none is expected.
  /** @type {Error[]} */
  const warnings = [];
  process.removeAllListeners('warning');
  process.on('warning', (warning) => {
    if (warning.code !== 'UNDICI-WS') warnings.push(warning);
  });

  const server = http.createServer((req, res) => {
    res.writeHead(404);
    res.end('not here');
  });
  /** @type {Set<net.Socket>} Server side of every connection still open. */
  const sockets = new Set();
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
  });

  /** @type {string[]} */
  const logLines = [];
  const relay = attachRelay(server); // all defaults: /relay, 100 ms turns
  const fast = attachRelay(server, { path: '/fast', tickMs: 20, log: (line) => logLines.push(line) });
  const small = attachRelay(server, { path: '/small', tickMs: 20, maxPlayers: 2, maxRooms: 2 });
  const grace = attachRelay(server, { path: '/grace', tickMs: 20, emptyGraceMs: 600 });
  const quick = attachRelay(server, { path: '/quick', joinTimeoutMs: 150 });
  const capped = attachRelay(server, { path: '/capped', tickMs: 20, maxLogBytes: 20000 });
  const roomy = attachRelay(server, { path: '/roomy', tickMs: 20, maxLogBytes: 512 * MIB, byteBurst: 512 * MIB, bytesPerSec: 512 * MIB });
  const thrifty = attachRelay(server, { path: '/thrifty', tickMs: 20, byteBurst: 3000, bytesPerSec: 1000 });
  const relayPaths = new Set(['/relay', '/fast', '/small', '/grace', '/quick', '/capped', '/roomy', '/thrifty']);

  // The test's own upgrade listener, attached after the relays: it sees every request they must leave alone.
  /** @type {{path: string, socket: net.Socket, destroyed: boolean, written: number, dataListeners: number, errorListeners: number, flowing: boolean | null}[]} */
  const others = [];
  /** @type {Map<string, {conn: import('../server/ws.mjs').WsConnection, messages: string[], closes: number}>} */
  const probes = new Map();
  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url, 'http://test');
    if (relayPaths.has(url.pathname)) return;
    others.push({
      path: req.url, socket, destroyed: socket.destroyed, written: socket.bytesWritten,
      dataListeners: socket.listenerCount('data'), errorListeners: socket.listenerCount('error'), flowing: socket.readableFlowing,
    });
    if (url.pathname === '/other') { // an echo service that has nothing to do with the relay
      const conn = acceptWebSocket(req, socket, head);
      conn.onmessage = (text) => conn.send(`echo:${text}`);
    } else if (url.pathname === '/probe') { // ws.mjs on its own, with its options in the query string
      const options = {};
      for (const name of ['pingMs', 'closeMs', 'maxPayload']) {
        if (url.searchParams.has(name)) options[name] = Number(url.searchParams.get(name));
      }
      const conn = acceptWebSocket(req, socket, head, options);
      const probe = { conn, messages: [], closes: 0 };
      probes.set(url.searchParams.get('name'), probe);
      conn.onmessage = (text) => {
        probe.messages.push(text);
        if (text === 'throw') throw new Error('handler exploded');
        if (text.startsWith('echo:')) conn.send(text);
      };
      conn.onclose = () => { probe.closes++; };
    } else {
      socket.on('error', () => {}); // left unanswered on purpose
    }
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = server.address().port;

  /** Try to join and expect to be refused: the error code, the close code, and how many messages came in all. */
  async function refused(path, message) {
    const peer = await new Peer(path, 'refused').opened;
    peer.send(message);
    const { code } = await peer.ended();
    return { error: peer.inbox[0]?.code, close: code, messages: peer.inbox.length };
  }

  // ---- 1 ----
  await check('handshake: 101 with the right Sec-WebSocket-Accept, anything else 400', async () => {
    assert.equal(PROTOCOL, 1);
    // The example of RFC 6455, section 1.3.
    const sample = await (await rawOpen('/relay', { key: 'dGhlIHNhbXBsZSBub25jZQ==' })).response();
    assert.equal(sample.status, 101);
    assert.equal(sample.headers['sec-websocket-accept'], 's3pPLMBiTxaQ9kYGzzhZRbK+xOo=');
    assert.equal(sample.headers.upgrade.toLowerCase(), 'websocket');
    assert.equal(sample.headers.connection.toLowerCase(), 'upgrade');
    // A random key, sent the way a browser does: no extension and no subprotocol is granted. A query string is fine.
    const browser = await (await rawOpen('/relay?from=test', {
      headers: ['Sec-WebSocket-Extensions: permessage-deflate; client_max_window_bits', 'Sec-WebSocket-Protocol: chat'],
    })).response();
    assert.equal(browser.status, 101);
    assert.equal(browser.headers['sec-websocket-accept'], createHash('sha1').update(browser.key + GUID).digest('base64'));
    ok(!('sec-websocket-extensions' in browser.headers), 'no extension may be granted');
    ok(!('sec-websocket-protocol' in browser.headers), 'no subprotocol may be granted');
    // Upgrade requests that are not a WebSocket handshake.
    const host = `Host: 127.0.0.1:${port}`;
    const key = 'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==';
    const bad = {
      'no key': ['GET /relay HTTP/1.1', host, 'Upgrade: websocket', 'Connection: Upgrade', 'Sec-WebSocket-Version: 13'],
      'version 8': ['GET /relay HTTP/1.1', host, 'Upgrade: websocket', 'Connection: Upgrade', key, 'Sec-WebSocket-Version: 8'],
      'no version': ['GET /relay HTTP/1.1', host, 'Upgrade: websocket', 'Connection: Upgrade', key],
      'another protocol': ['GET /relay HTTP/1.1', host, 'Upgrade: h2c', 'Connection: Upgrade', key, 'Sec-WebSocket-Version: 13'],
      'POST': ['POST /relay HTTP/1.1', host, 'Upgrade: websocket', 'Connection: Upgrade', key, 'Sec-WebSocket-Version: 13'],
    };
    for (const [what, request] of Object.entries(bad)) {
      const raw = await (await rawOpen('/relay', { request })).response();
      assert.equal(raw.status, 400, what);
      await raw.gone(); // and the socket is closed
      assert.equal(raw.frames.length, 0, what);
    }
  });

  // ---- 2 ----
  await check('other paths: the upgrade is left untouched for other listeners', async () => {
    // /other is answered by the test's own listener, which runs after the relays' and finds the socket pristine.
    const echo = await new Peer('/other').opened;
    echo.send('hello');
    await until(() => echo.inbox.length === 1, 'the echo');
    assert.equal(echo.inbox[0], 'echo:hello');
    // Near misses of a relay path, with and without an Origin the relay would refuse: nobody answers these.
    const stray = [];
    for (const path of ['/nobody', '/relay/', '/relayx', '/', '/RELAY', '/x/relay', '/nobody?/relay']) {
      stray.push(await rawOpen(path, { headers: ['Origin: http://evil.example'] }));
    }
    await until(() => others.length === 1 + stray.length, 'the upgrade events');
    await sleep(150);
    for (const seen of others) {
      assert.deepEqual(
        { destroyed: seen.destroyed, written: seen.written, dataListeners: seen.dataListeners, errorListeners: seen.errorListeners, flowing: seen.flowing },
        { destroyed: false, written: 0, dataListeners: 0, errorListeners: 0, flowing: null },
        `socket of ${seen.path} when it reached the second listener`,
      );
    }
    for (const seen of others.slice(1)) {
      ok(!seen.socket.destroyed && seen.socket.bytesWritten === 0, `${seen.path} must stay open and unanswered`);
    }
    for (const raw of stray) ok(raw.bytes === 0 && !raw.closed && !raw.ended, 'a stray request got an answer or was closed');
    for (const raw of stray) raw.sock.end();
  });

  // ---- 3 ----
  await check('join: welcome and roster, ids from 1 never reused, colours, host hand-over', async () => {
    const ann = await new Peer('/relay', 'Ann').opened;
    ann.send({ t: 'join', room: 'Room_1-a', name: '  Ann\u0000\u001f\u007f ', v: 1 });
    assert.deepEqual(await ann.next('welcome'), {
      t: 'welcome', you: 1, room: 'Room_1-a', host: 1, players: [{ id: 1, name: 'Ann', color: 0 }],
      started: false, seed: null, opts: null, turn: -1, log: [], tickMs: 100,
    });
    assert.deepEqual(await ann.next('players'), { t: 'players', host: 1, players: [{ id: 1, name: 'Ann', color: 0 }] });
    assert.equal(ann.inbox.length, 2);

    const bob = await join('/relay', 'Room_1-a', 'Bob');
    const two = [{ id: 1, name: 'Ann', color: 0 }, { id: 2, name: 'Bob', color: 1 }];
    assert.deepEqual([bob.welcome.you, bob.welcome.host, bob.welcome.players], [2, 1, two]);
    assert.deepEqual(await bob.next('players'), { t: 'players', host: 1, players: two });
    assert.deepEqual(await ann.next('players'), { t: 'players', host: 1, players: two });
    const cy = await join('/relay', 'Room_1-a', 'Cy');
    assert.equal(cy.id, 3);
    await ann.next('players');
    await bob.next('players');
    await cy.next('players');

    // A second join on the same connection is ignored, whatever it asks for.
    bob.send({ t: 'join', room: 'Room_1-a', name: 'Robert', v: 1 });
    bob.send({ t: 'join', room: 'elsewhere', name: 'Bob', v: 1 });
    bob.send({ t: 'join', room: '!', name: '', v: 7 });
    await bob.sync('still Bob');
    await heard([ann, cy], 'still Bob');
    assert.equal(bob.all('welcome').length, 1);
    assert.equal(bob.all('error').length, 0);
    assert.equal(bob.inbox.find((m) => m.t === 'chat').name, 'Bob');
    ok(!relay.rooms.has('elsewhere'), 'the second join created a room');
    assert.equal(ann.all('players').length, 3);

    // The host leaves: the lowest id still connected takes over.
    await ann.close();
    const afterAnn = { t: 'players', host: 2, players: [{ id: 2, name: 'Bob', color: 1 }, { id: 3, name: 'Cy', color: 2 }] };
    assert.deepEqual(await bob.next('players'), afterAnn);
    assert.deepEqual(await cy.next('players'), afterAnn);
    // Somebody who is not the host leaves: the host stays.
    const dee = await join('/relay', 'Room_1-a', 'Dee');
    assert.deepEqual([dee.id, dee.welcome.host, dee.welcome.players.at(-1)], [4, 2, { id: 4, name: 'Dee', color: 3 }]);
    await cy.close();
    const afterCy = { t: 'players', host: 2, players: [{ id: 2, name: 'Bob', color: 1 }, { id: 4, name: 'Dee', color: 3 }] };
    assert.deepEqual(await bob.next((m) => m.t === 'players' && m.players.length === 2), afterCy);
    await bob.close();
    assert.deepEqual(await dee.next((m) => m.t === 'players' && m.players.length === 1), { t: 'players', host: 4, players: [{ id: 4, name: 'Dee', color: 3 }] });
    // Ids keep counting, and the colour wraps after ten.
    for (let id = 5; id <= 12; id++) {
      const extra = await join('/relay', 'Room_1-a', `P${id}`);
      assert.deepEqual(extra.welcome.players.at(-1), { id, name: `P${id}`, color: (id - 1) % 10 });
      assert.equal(extra.welcome.host, 4);
      await extra.close();
    }
    // Everybody leaves and somebody comes back within the grace period: a new id, and the room is theirs.
    await dee.close();
    await until(() => relay.rooms.get('Room_1-a').clients.size === 0, 'the room to empty');
    const eve = await join('/relay', 'Room_1-a', 'Eve');
    assert.deepEqual([eve.id, eve.welcome.host, eve.welcome.players], [13, 13, [{ id: 13, name: 'Eve', color: 2 }]]);
  });

  // ---- 4 ----
  await check('join errors: version, room, name, full, each followed by close 4000', async () => {
    const no = (error) => ({ error, close: 4000, messages: 1 });
    const j = (fields) => ({ t: 'join', room: 'errors', name: 'Ann', v: 1, ...fields });
    assert.deepEqual(await refused('/relay', j({ v: 2 })), no('version'));
    assert.deepEqual(await refused('/relay', j({ v: '1' })), no('version'));
    assert.deepEqual(await refused('/relay', { t: 'join', room: 'errors', name: 'Ann' }), no('version'));
    assert.deepEqual(await refused('/relay', j({ v: 0, room: 'no good', name: '' })), no('version')); // checked first
    for (const room of ['no good', '', 'x'.repeat(25), 'caf\u00e9', 'a/b', 'a.b', 7, null, ['a']]) {
      assert.deepEqual(await refused('/relay', j({ room })), no('room'), `room ${JSON.stringify(room)}`);
    }
    assert.deepEqual(await refused('/relay', { t: 'join', name: 'Ann', v: 1 }), no('room'));
    assert.deepEqual(await refused('/relay', j({ room: 'no good', name: '' })), no('room')); // room before name
    for (const name of ['', '   ', '\u0001\u0002\n\t', ' \u007f ', 'x'.repeat(21), 5, null, {}]) {
      assert.deepEqual(await refused('/relay', j({ name })), no('name'), `name ${JSON.stringify(name)}`);
    }
    assert.deepEqual(await refused('/relay', { t: 'join', room: 'errors', v: 1 }), no('name'));
    ok(!relay.rooms.has('errors'), 'a refused join created a room');
    // The limits themselves are fine: 24 characters of room, 20 of name (counted after cleaning up).
    const edge = await join('/relay', 'Az09_-'.repeat(4), `\u0002${'n'.repeat(20)}  `);
    assert.equal(edge.welcome.room, 'Az09_-'.repeat(4));
    assert.equal(edge.welcome.players[0].name, 'n'.repeat(20));

    // Full: this relay takes two players per room and two rooms.
    const a = await join('/small', 'f', 'A');
    const b = await join('/small', 'f', 'B');
    await a.next((m) => m.t === 'players' && m.players.length === 2);
    assert.deepEqual(await refused('/small', j({ room: 'f' })), no('full'));
    assert.deepEqual(await refused('/small', j({ room: 'f', name: '' })), no('name')); // name before full
    const c = await join('/small', 'g', 'C');
    assert.deepEqual(await refused('/small', j({ room: 'h' })), no('full')); // a third room
    ok(!small.rooms.has('h'), 'a room over the limit was created');
    const d = await join('/small', 'g', 'D'); // an existing room with a free place is still fine
    assert.equal(d.id, 2);
    assert.deepEqual(await refused('/small', j({ room: 'g' })), no('full'));
    await b.close();
    await a.next((m) => m.t === 'players' && m.players.length === 1);
    const e = await join('/small', 'f', 'E'); // a place came free
    assert.equal(e.id, 3);
    assert.deepEqual((await a.next('players')).players.map((p) => p.id), [1, 3]);
    assert.deepEqual([c.all('error').length, a.all('error').length], [0, 0]);
  });

  // ---- 5 ----
  await check('garbage is ignored; the first message has to be a join, in time (4001)', async () => {
    const ann = await join('/fast', 'junk', 'Ann');
    const bob = await join('/fast', 'junk', 'Bob');
    await ann.next((m) => m.t === 'players' && m.players.length === 2);
    await bob.next('players');
    const before = [ann.inbox.length, bob.inbox.length];
    const junk = [
      'not json', '', ' ', '{', '}{', '[]', '[1,2]', '{"t":"chat","text":"x"', 'null', 'true', '42', '"join"', '{}',
      '{"t":5}', '{"t":null}', '{"t":["chat"]}', '{"t":"nope"}', '{"t":"CHAT","text":"x"}', '{"T":"chat","text":"x"}',
      '{"t":"cmd"}', '{"t":"cmd","c":1}', '{"t":"chat"}', '{"t":"chat","text":5}', '{"t":"chat","text":["x"]}',
      '{"t":"cursor"}', '{"t":"mark"}', '{"t":"hash"}', '{"t":"lobby"}', '{"t":"start"}', '{"t":"welcome","you":9}',
      '{"t":"players","host":2,"players":[]}', '{"t":"turn","n":5}', '{"t":"toString"}', '{"t":"__proto__"}',
      '{"__proto__":{"t":"chat"},"text":"x"}', '\ufeff{"t":"chat","text":"bom"}', `{"t":"cmd","c":${'['.repeat(5000)}${']'.repeat(5000)}}`,
      `{"t":"chat","text":${'['.repeat(100000)}${']'.repeat(100000)}}`, 'x'.repeat(100000),
    ];
    for (const text of junk) ann.send(text);
    await ann.sync('still here');
    await heard([bob], 'still here');
    assert.deepEqual([ann.inbox.length, bob.inbox.length], [before[0] + 1, before[1] + 1], 'only the chat line may have arrived');
    assert.equal(fast.rooms.get('junk').clients.size, 2);
    // In a running game too. A command nested too deeply to be written out again is dropped, or relayed whole:
    // either way the turns go on and the commands around it arrive.
    ann.send({ t: 'start', seed: 1 });
    await ann.next('started');
    for (const depth of [9000, 100000]) {
      ann.send({ t: 'cmd', c: 'before' });
      ann.send(`{"t":"cmd","c":${'['.repeat(depth)}${']'.repeat(depth)}}`);
      ann.send(`{"t":"cmd","c":${'{"a":'.repeat(depth / 5)}1${'}'.repeat(depth / 5)}}`);
      for (const text of junk) ann.send(text);
      ann.send({ t: 'cmd', c: 'after' });
      await until(() => bob.turns().some((t) => t.c && t.c.some(([, c]) => c === 'after')), 'the command after the deep one');
      bob.inbox.length = 0; // deep values are not looked at any further
      bob.read = 0;
      ann.inbox.length = 0;
      ann.read = 0;
    }
    const next = [await bob.next('turn'), await bob.next('turn'), await bob.next('turn')];
    consecutive(next, next[0].n, 'after the deep commands');

    // Before the join nothing else is taken: the connection is closed at once.
    for (const first of ['garbage', '[]', '{"t":"nope"}', '{"t":"chat","text":"hi"}', '{"t":"cmd","c":1}', '{"t":"JOIN","room":"junk","name":"x","v":1}']) {
      const peer = await new Peer('/relay', 'early').opened;
      peer.send(first);
      peer.send({ t: 'join', room: 'junk2', name: 'Late', v: 1 }); // too late
      assert.deepEqual([(await peer.ended()).code, peer.inbox.length], [4001, 0], `first message ${first}`);
    }
    ok(!relay.rooms.has('junk2'), 'a join after another first message was accepted');

    // No join at all: closed after joinTimeoutMs (150 ms on this relay).
    const t0 = performance.now();
    const silent = await new Peer('/quick', 'silent').opened;
    const prompt = await join('/quick', 'intime', 'Prompt');
    assert.equal((await silent.ended()).code, 4001);
    const waited = performance.now() - t0;
    ok(waited >= 140 && waited < 3000, `closed after ${waited.toFixed(0)} ms, expected about 150`);
    await sleep(200); // the one that joined in time is not affected by the timer
    await prompt.sync('past the timeout');
    assert.equal(quick.rooms.get('intime').clients.size, 1);
  });

  // ---- 6 ----
  await check('lobby seed and start: host only, validated, started once', async () => {
    const ann = await join('/fast', 'lobby', 'Ann');
    const bob = await join('/fast', 'lobby', 'Bob');
    bob.send({ t: 'lobby', seed: 5 }); // not the host
    await bob.sync('bob tried');
    for (const seed of [0, -3, 1000000000, 1.5, '7', null, [7], true]) ann.send({ t: 'lobby', seed });
    ann.send({ t: 'lobby' });
    ann.send({ t: 'lobby', seed: 777 });
    ann.send({ t: 'lobby', seed: 999999999 });
    ann.send({ t: 'lobby', seed: 1 });
    await ann.sync('seeds sent');
    await heard([bob], 'seeds sent');
    for (const peer of [ann, bob]) assert.deepEqual(peer.all('lobby'), [{ t: 'lobby', seed: 777 }, { t: 'lobby', seed: 999999999 }, { t: 'lobby', seed: 1 }], peer.label);
    const cy = await join('/fast', 'lobby', 'Cy'); // a newcomer learns the seed from the welcome
    assert.deepEqual([cy.welcome.seed, cy.welcome.started, cy.welcome.opts, cy.welcome.turn], [1, false, null, -1]);

    // Starts that must not happen.
    bob.send({ t: 'start', seed: 5, opts: {} }); // not the host
    await bob.sync('bob tried to start');
    for (const seed of [0, 1000000000, 2.5, '5', null]) ann.send({ t: 'start', seed, opts: {} });
    ann.send({ t: 'start', opts: {} });
    const opts = { mode: 'siege', list: [1, 2, { deep: null }], pad: '' };
    opts.pad = 'x'.repeat(2001 - JSON.stringify(opts).length);
    assert.equal(JSON.stringify(opts).length, 2001);
    ann.send({ t: 'start', seed: 5, opts }); // one character too many
    for (const bad of [[1], 'no', 5, true]) ann.send({ t: 'start', seed: 5, opts: bad });
    ann.send(`{"t":"start","seed":5,"opts":${'{"a":'.repeat(20000)}1${'}'.repeat(20000)}}`);
    ann.send({ t: 'cmd', c: 'too early' });
    await ann.sync('bad starts sent');
    await heard([bob, cy], 'bad starts sent');
    await sleep(60); // three ticks, had the clock been started
    for (const peer of [ann, bob, cy]) assert.deepEqual([peer.all('started').length, peer.turns().length], [0, 0], peer.label);
    assert.equal(fast.rooms.get('lobby').started, false);

    // The real one. Options of exactly 2000 characters are still fine.
    opts.pad = opts.pad.slice(1);
    assert.equal(JSON.stringify(opts).length, 2000);
    ann.send({ t: 'start', seed: 4242, opts });
    for (const peer of [ann, bob, cy]) assert.deepEqual(await peer.next('started'), { t: 'started', seed: 4242, opts }, peer.label);
    // Once only; and the lobby seed is frozen.
    ann.send({ t: 'start', seed: 1, opts: {} });
    ann.send({ t: 'lobby', seed: 9 });
    await ann.sync('after start');
    await heard([bob, cy], 'after start');
    for (const peer of [ann, bob, cy]) assert.deepEqual([peer.all('started').length, peer.all('lobby').length], [1, peer === cy ? 0 : 3], peer.label);
    await ann.next('turn');
    const dee = await join('/fast', 'lobby', 'Dee'); // joining a running game
    assert.deepEqual([dee.welcome.started, dee.welcome.seed, dee.welcome.opts], [true, 4242, opts]);
    ok(dee.welcome.turn >= 0, 'the clock runs after start');
    assert.deepEqual(dee.welcome.log, [], 'the command sent before the start must not be in the log');

    // Options are optional; and a host who took over can start.
    const solo = await join('/fast', 'lobby2', 'Solo');
    solo.send({ t: 'start', seed: 3 });
    assert.deepEqual(await solo.next('started'), { t: 'started', seed: 3, opts: {} });
    const first = await join('/fast', 'lobby3', 'First');
    const second = await join('/fast', 'lobby3', 'Second');
    await first.close();
    assert.equal((await second.next((m) => m.t === 'players' && m.players.length === 1)).host, 2);
    second.send({ t: 'lobby', seed: 31 });
    second.send({ t: 'start', seed: 32, opts: null });
    assert.deepEqual(await second.next('lobby'), { t: 'lobby', seed: 31 });
    assert.deepEqual(await second.next('started'), { t: 'started', seed: 32, opts: {} });
  });

  // ---- 7 ----
  await check('turns: consecutive for everybody; a command reaches all in the same turn, in arrival order', async () => {
    const ann = await join('/fast', 'turns', 'Ann');
    const bob = await join('/fast', 'turns', 'Bob');
    ann.send({ t: 'cmd', c: 'before the start' });
    bob.send({ t: 'cmd', c: 'before the start' });
    await bob.sync('bob is ready');
    ann.send({ t: 'start', seed: 7 });
    await ann.next('started');
    await bob.next('started');
    // Opaque commands of every JSON shape, then a burst from each.
    const shapes = [null, 0, -1.5, true, false, '', 'text', [], {}, [1, [2, [3]]], { op: 'build', at: [3, 4], deep: { k: null } }, 'caf\u00e9 \u2603 \ud83d\ude00'];
    for (const c of shapes) ann.send({ t: 'cmd', c });
    for (let i = 0; i < 30; i++) ann.send({ t: 'cmd', c: { ann: i } });
    for (let i = 0; i < 30; i++) bob.send({ t: 'cmd', c: { bob: i } });
    await sleep(70); // a few turns later, some more
    for (let i = 30; i < 40; i++) {
      ann.send({ t: 'cmd', c: { ann: i } });
      bob.send({ t: 'cmd', c: { bob: i } });
      await sleep(4);
    }
    const total = shapes.length + 80;
    const seen = (peer) => peer.turns().reduce((n, t) => n + (t.c ? t.c.length : 0), 0);
    await until(() => seen(ann) === total && seen(bob) === total, 'all commands to come back');
    await sleep(70);

    const annTurns = ann.turns();
    const bobTurns = bob.turns();
    ok(annTurns.length > 8, 'the clock ticks');
    consecutive(annTurns, 0, 'Ann');
    consecutive(bobTurns, 0, 'Bob');
    const common = Math.min(annTurns.length, bobTurns.length);
    assert.deepEqual(annTurns.slice(0, common), bobTurns.slice(0, common), 'both must see every turn the same');
    ok(annTurns[common - 1].n >= annTurns.findLast((t) => t.c).n, 'the comparison covers every command');
    for (const t of annTurns) {
      assert.deepEqual(Object.keys(t).sort(), t.c ? ['c', 'n', 't'] : ['n', 't'], 'the fields of a turn');
      if (t.c) ok(Array.isArray(t.c) && t.c.length > 0 && t.c.every((e) => Array.isArray(e) && e.length === 2), 'c holds [by, c] pairs');
    }
    const flat = annTurns.flatMap((t) => t.c ?? []);
    const fromAnn = flat.filter(([by]) => by === ann.id).map(([, c]) => c);
    const fromBob = flat.filter(([by]) => by === bob.id).map(([, c]) => c);
    assert.equal(flat.length, total);
    assert.deepEqual(fromAnn, [...shapes, ...range(40).map((i) => ({ ann: i }))], 'Ann\'s commands, in the order she sent them');
    assert.deepEqual(fromBob, range(40).map((i) => ({ bob: i })), 'Bob\'s commands, in the order he sent them');
    ok(annTurns.filter((t) => t.c).length >= 2, 'commands were spread over several turns');
    // The turn stream starts after `started`.
    ok(ann.inbox.findIndex((m) => m.t === 'started') < ann.inbox.findIndex((m) => m.t === 'turn'), 'a turn came before started');
  });

  // ---- 8 ----
  await check('late join: the log plus the turns that follow replay exactly what the others saw', async () => {
    const ann = await join('/fast', 'late', 'Ann');
    const bob = await join('/fast', 'late', 'Bob');
    ann.send({ t: 'start', seed: 11, opts: { map: 'isles' } });
    await ann.next('started');
    await bob.next('started');
    const quiet = await join('/fast', 'late', 'Quiet'); // joins before any command: nothing to replay
    assert.deepEqual([quiet.id, quiet.welcome.started, quiet.welcome.log], [3, true, []]);
    await quiet.close();
    // Commands keep flowing while the latecomer connects.
    let sent = 0;
    const pump = setInterval(() => {
      ann.send({ t: 'cmd', c: ['ann', sent] });
      bob.send({ t: 'cmd', c: ['bob', sent] });
      sent++;
    }, 3);
    let cy;
    try {
      await sleep(160);
      cy = await join('/fast', 'late', 'Cy');
      await sleep(160);
    } finally {
      clearInterval(pump);
    }
    cy.send({ t: 'cmd', c: 'from cy' });
    const w = cy.welcome;
    // Wait until everybody has every command: the two who were there in their turns, the latecomer in log + turns.
    const total = sent * 2 + 1;
    const commands = (entries) => entries.reduce((n, [, cmds]) => n + cmds.length, 0);
    await until(
      () => commands(played(ann.turns())) === total && commands(played(bob.turns())) === total && commands(w.log) + commands(played(cy.turns())) === total,
      `all ${total} commands to reach everybody`,
    );
    const last = Math.min(ann.turns().at(-1).n, bob.turns().at(-1).n, cy.turns().at(-1).n); // every command is in a turn up to here

    assert.deepEqual([w.you, w.host, w.started, w.seed, w.opts, w.tickMs], [4, 1, true, 11, { map: 'isles' }, 20]);
    ok(Number.isInteger(w.turn) && w.turn > 3, `welcome.turn is ${w.turn}`);
    ok(w.log.length > 3, 'the log has entries');
    for (const [n, cmds] of w.log) ok(Number.isInteger(n) && n >= 0 && n <= w.turn && Array.isArray(cmds) && cmds.length > 0, 'log entries are non-empty turns up to welcome.turn');
    w.log.forEach(([n], i) => ok(i === 0 || n > w.log[i - 1][0], 'the log is in turn order'));
    const cyTurns = cy.turns().filter((t) => t.n <= last);
    consecutive(cyTurns, w.turn + 1, 'Cy'); // the very next turn, and none missing after it
    ok(cy.inbox.findIndex((m) => m.t === 'welcome') < cy.inbox.findIndex((m) => m.t === 'turn'), 'a turn came before the welcome');
    // What Ann saw up to the welcome is the log; what Cy can replay is what Ann and Bob played.
    const annPlayed = played(ann.turns().filter((t) => t.n <= last));
    assert.deepEqual(w.log, annPlayed.filter(([n]) => n <= w.turn), 'the log is every non-empty turn up to welcome.turn');
    const replay = [...w.log, ...played(cyTurns)];
    assert.deepEqual(replay, annPlayed, 'log + stream equals the full game');
    assert.deepEqual(played(bob.turns().filter((t) => t.n <= last)), annPlayed);
    ok(played(cyTurns).length > 3, 'commands also arrived after the join');
    const everything = annPlayed.flatMap(([, cmds]) => cmds);
    assert.equal(everything.length, total, 'every command was issued exactly once');
    assert.deepEqual(everything.filter(([by]) => by === ann.id).map(([, c]) => c), range(sent).map((i) => ['ann', i]));
    assert.deepEqual(everything.filter(([by]) => by === bob.id).map(([, c]) => c), range(sent).map((i) => ['bob', i]));
    assert.deepEqual(everything.filter(([by]) => by === cy.id), [[4, 'from cy']]);
  });

  // ---- 9 ----
  await check('hash: equal hashes are quiet, a different one raises one desync per turn for everybody', async () => {
    const ann = await join('/fast', 'hash', 'Ann');
    const bob = await join('/fast', 'hash', 'Bob');
    const cy = await join('/fast', 'hash', 'Cy');
    const all = [ann, bob, cy];
    ann.send({ t: 'start', seed: 5 });
    for (const peer of all) await peer.next('started');
    const desyncs = (peer) => peer.all('desync').map((m) => m.turn);
    // Everybody agrees on turn 3.
    for (const peer of all) {
      peer.send({ t: 'hash', turn: 3, h: 'aaaa' });
      await peer.sync(`${peer.label} hashed 3`);
    }
    await heard(all, 'Cy hashed 3');
    for (const peer of all) assert.deepEqual(desyncs(peer), [], peer.label);
    // Bob disagrees on turn 4; Cy disagreeing as well, or anybody repeating, adds nothing.
    ann.send({ t: 'hash', turn: 4, h: 'x1' });
    await ann.sync('ann hashed 4');
    bob.send({ t: 'hash', turn: 4, h: 'x2' });
    await bob.sync('bob hashed 4');
    cy.send({ t: 'hash', turn: 4, h: 'x3' });
    await cy.sync('cy hashed 4');
    bob.send({ t: 'hash', turn: 4, h: 'x2' });
    ann.send({ t: 'hash', turn: 4, h: 'x1' });
    await bob.sync('bob hashed 4 again');
    await ann.sync('ann hashed 4 again');
    await heard(all, 'ann hashed 4 again');
    for (const peer of all) assert.deepEqual(peer.all('desync'), [{ t: 'desync', turn: 4 }], peer.label);
    ok(bob.inbox.findIndex((m) => m.t === 'desync') < bob.inbox.findIndex((m) => m.text === 'bob hashed 4'), 'the desync follows the hash that caused it');
    // Hashes that are not valid are dropped; 64 characters and negative turns are fine.
    ann.send({ t: 'hash', turn: 6, h: 'good' });
    await ann.sync('ann hashed 6');
    for (const bad of [{ turn: 6, h: 'z'.repeat(65) }, { turn: '6', h: 'zz' }, { turn: 6.5, h: 'zz' }, { turn: 6, h: 7 }, { turn: 6 }, { h: 'zz' }, { turn: null, h: 'zz' }]) {
      bob.send({ t: 'hash', ...bad });
    }
    bob.send({ t: 'hash', turn: 7, h: 'h'.repeat(64) });
    bob.send({ t: 'hash', turn: -1, h: 'world' });
    await bob.sync('bob sent bad hashes');
    cy.send({ t: 'hash', turn: 7, h: `${'h'.repeat(63)}i` });
    await cy.sync('cy hashed 7');
    ann.send({ t: 'hash', turn: -1, h: 'another world' });
    await ann.sync('ann hashed -1');
    await heard(all, 'ann hashed -1');
    for (const peer of all) assert.deepEqual(desyncs(peer), [4, 7, -1], peer.label);
    // Only the 40 most recent turns are remembered: 100..149 push out everything up to 109.
    for (let turn = 100; turn < 150; turn++) ann.send({ t: 'hash', turn, h: 'same' });
    await ann.sync('ann hashed 100-149');
    bob.send({ t: 'hash', turn: 105, h: 'other' }); // forgotten: no desync, and too old to be taken up again
    bob.send({ t: 'hash', turn: 6, h: 'other' }); // forgotten as well
    await bob.sync('bob hashed old turns');
    cy.send({ t: 'hash', turn: 105, h: 'third' });
    await cy.sync('cy hashed an old turn');
    bob.send({ t: 'hash', turn: 149, h: 'other' });
    bob.send({ t: 'hash', turn: 110, h: 'other' }); // the oldest one kept
    await bob.sync('bob hashed kept turns');
    await heard(all, 'bob hashed kept turns');
    for (const peer of all) assert.deepEqual(desyncs(peer), [4, 7, -1, 149, 110], peer.label);
    assert.equal(fast.rooms.get('hash').hashes.size, 40);
  });

  // ---- 10 ----
  await check('chat is cleaned up and sent to all; cursor and mark go to everybody but the sender', async () => {
    const ann = await join('/relay', 'talk', 'Ann');
    const bob = await join('/relay', 'talk', 'Bob');
    await ann.next((m) => m.t === 'players' && m.players.length === 2);
    await bob.next('players');
    ann.read = ann.inbox.length;
    bob.read = bob.inbox.length;
    const lines = [
      ['  hel\u0000lo\u007f \tworld\n ', 'hello world'], ['x'.repeat(200), 'x'.repeat(200)], [`\u0001 ${'y'.repeat(200)} \u0002`, 'y'.repeat(200)],
      ['<b onclick="x">&amp;</b>', '<b onclick="x">&amp;</b>'], ['caf\u00e9 \u2603 \ud83d\ude00', 'caf\u00e9 \u2603 \ud83d\ude00'], ['\u0085\u00a0 nbsp \u00a0', '\u0085\u00a0 nbsp'],
    ];
    const dropped = ['', '   ', ' \n\t\u0000 ', 'x'.repeat(201), ` ${'x'.repeat(201)} `];
    for (const text of dropped) ann.send({ t: 'chat', text });
    for (const [text] of lines) ann.send({ t: 'chat', text });
    for (const text of dropped) ann.send({ t: 'chat', text });
    await ann.sync('end of chat');
    await heard([bob], 'end of chat');
    const expected = [...lines.map(([, text]) => ({ t: 'chat', from: 1, name: 'Ann', text })), { t: 'chat', from: 1, name: 'Ann', text: 'end of chat' }];
    assert.deepEqual(ann.inbox.slice(ann.read), expected, 'what the sender gets');
    assert.deepEqual(bob.inbox.slice(bob.read), expected, 'what the other gets');
    bob.send({ t: 'chat', text: 'hi' });
    assert.deepEqual(await ann.next((m) => m.t === 'chat' && m.from === 2), { t: 'chat', from: 2, name: 'Bob', text: 'hi' });
    await bob.next((m) => m.t === 'chat' && m.from === 2);

    // Cursor and mark. The malformed ones go first, so that it is not the 80 ms rule that stops them.
    ann.read = ann.inbox.length;
    bob.read = bob.inbox.length;
    for (const bad of [{ x: 'a', z: 1 }, { x: 1 }, { z: 1 }, { x: null, z: 1 }, { x: 1, z: [2] }, { x: true, z: 1 }, {}]) ann.send({ t: 'cursor', ...bad });
    for (const bad of [{ x: 1, y: 2, z: 3, k: 'x'.repeat(13) }, { x: 1, y: 2, z: 3, k: 5 }, { x: 1, y: 2, z: 3 }, { x: 1, z: 3, k: 'a' }, { x: '1', y: 2, z: 3, k: 'a' }, { x: 1, y: 2, z: null, k: 'a' }]) {
      ann.send({ t: 'mark', ...bad });
    }
    ann.send({ t: 'cursor', x: 1.5, z: -2 });
    for (const k of ['ping', '', 'x'.repeat(12)]) ann.send({ t: 'mark', x: 1, y: 2.5, z: -3, k });
    await ann.sync('end of marks');
    await heard([bob], 'end of marks');
    assert.deepEqual(bob.inbox.slice(bob.read), [
      { t: 'cursor', id: 1, x: 1.5, z: -2 },
      { t: 'mark', id: 1, x: 1, y: 2.5, z: -3, k: 'ping' }, { t: 'mark', id: 1, x: 1, y: 2.5, z: -3, k: '' }, { t: 'mark', id: 1, x: 1, y: 2.5, z: -3, k: 'x'.repeat(12) },
      { t: 'chat', from: 1, name: 'Ann', text: 'end of marks' },
    ], 'what the other gets');
    assert.deepEqual(ann.inbox.slice(ann.read), [{ t: 'chat', from: 1, name: 'Ann', text: 'end of marks' }], 'nothing is echoed to the sender');

    // Cursors closer together than 80 ms are dropped: of two sent together only the first gets through.
    await sleep(150);
    bob.read = bob.inbox.length;
    ann.send({ t: 'cursor', x: 10, z: 0 });
    ann.send({ t: 'cursor', x: 11, z: 0 });
    await sleep(25);
    ann.send({ t: 'cursor', x: 11.5, z: 0 }); // still within 80 ms of the one that got through
    await sleep(150);
    ann.send({ t: 'cursor', x: 12, z: 0 });
    ann.send({ t: 'cursor', x: 13, z: 0 });
    bob.send({ t: 'cursor', x: 20, z: 0 }); // the limit is per connection
    await ann.sync('end of cursors');
    await heard([bob], 'end of cursors');
    assert.deepEqual(bob.inbox.slice(bob.read).filter((m) => m.t === 'cursor').map((m) => m.x), [10, 12]);
    assert.deepEqual(ann.all('cursor'), [{ t: 'cursor', id: 2, x: 20, z: 0 }]);
  });

  // ---- 11 ----
  await check('empty room: the clock stops, a rejoin resumes it, the room goes after the grace period', async () => {
    const ann = await join('/grace', 'g1', 'Ann');
    ann.send({ t: 'start', seed: 21, opts: { k: 1 } });
    ann.send({ t: 'cmd', c: 'first' });
    await ann.next((m) => m.t === 'turn' && m.c);
    await ann.next((m) => m.t === 'turn' && m.n >= 5);
    const room = grace.rooms.get('g1');
    ann.send({ t: 'cmd', c: 'parting shot' }); // may or may not make it into a turn before she is gone
    await ann.close();
    await until(() => room.clients.size === 0, 'the room to empty');
    const emptyAt = performance.now();
    const stoppedAt = room.turn;
    ok(stoppedAt >= ann.turns().at(-1).n, 'the room is at least as far as its last player saw');
    await sleep(150); // seven ticks, were the clock still running
    assert.equal(room.turn, stoppedAt, 'turn numbers must not advance while nobody is connected');
    assert.equal(grace.rooms.get('g1'), room, 'the room is kept during the grace period');

    // Back within the grace period: new id, the full log, and the clock picks up where it stopped.
    const bob = await join('/grace', 'g1', 'Bob');
    const w = bob.welcome;
    assert.deepEqual([w.you, w.host, w.players, w.started, w.seed, w.opts, w.turn], [2, 2, [{ id: 2, name: 'Bob', color: 1 }], true, 21, { k: 1 }, stoppedAt]);
    assert.deepEqual(w.log.slice(0, played(ann.turns()).length), played(ann.turns()), 'the log holds what was played before');
    await bob.next((m) => m.t === 'turn' && m.n >= stoppedAt + 5);
    consecutive(bob.turns(), stoppedAt + 1, 'Bob');
    const replay = [...w.log, ...played(bob.turns())].flatMap(([, cmds]) => cmds);
    assert.deepEqual(replay, [[1, 'first'], [1, 'parting shot']], 'a command accepted before the room emptied is not lost');
    // The room outlives the grace period that started when Ann left, because Bob came back.
    await sleep(Math.max(0, emptyAt + 750 - performance.now()));
    assert.equal(grace.rooms.get('g1'), room, 'the rejoin must cancel the deletion');
    ok(room.ticking && room.clients.size === 1, 'the room is still running');

    // Empty for longer than the grace period (600 ms here): deleted, and the name starts afresh.
    await bob.close();
    await until(() => room.clients.size === 0, 'the room to empty again');
    const left = performance.now();
    await sleep(300);
    ok(grace.rooms.has('g1'), 'deleted before the grace period was over');
    await until(() => !grace.rooms.has('g1'), 'the room to be deleted', 3000);
    const took = performance.now() - left;
    ok(took >= 500 && took < 2500, `deleted ${took.toFixed(0)} ms after it emptied, expected about 600`);
    const cy = await join('/grace', 'g1', 'Cy');
    assert.deepEqual([cy.welcome.you, cy.welcome.host, cy.welcome.started, cy.welcome.seed, cy.welcome.turn, cy.welcome.log], [1, 1, false, null, -1, []]);
    // A room that was never started is kept and deleted the same way.
    const dee = await join('/grace', 'g2', 'Dee');
    await dee.close();
    await until(() => grace.rooms.get('g2')?.clients.size === 0, 'the second room to empty');
    await until(() => !grace.rooms.has('g2'), 'the second room to be deleted', 3000);
  });

  // ---- 12 ----
  await check('framing: fragments, 7/16/64-bit lengths both ways, split and coalesced writes', async () => {
    const raw = await rawJoin('/fast', 'frames', 'Raw');
    const peer = await join('/fast', 'frames', 'Peer');
    raw.json({ t: 'start', seed: 1 });
    await raw.nextMsg('started');
    const chat = (text) => JSON.stringify({ t: 'chat', text });
    const said = (text) => (m) => m.t === 'chat' && m.text === text;

    // One message in three frames, cut in the middle of a multi-byte character.
    const whole = Buffer.from(chat('three fr\u00e4gments, \u2603ne message'));
    const cut1 = whole.indexOf(0xc3) + 1; // between the two bytes of the a-umlaut
    const cut2 = whole.indexOf(0xe2) + 1; // after the first of the three bytes of the snowman
    raw.send(whole.subarray(0, cut1), { opcode: 1, fin: false });
    raw.send(whole.subarray(cut1, cut2), { opcode: 0, fin: false });
    raw.send(whole.subarray(cut2), { opcode: 0, fin: true });
    assert.deepEqual(await raw.nextMsg('chat'), { t: 'chat', from: 1, name: 'Raw', text: 'three fr\u00e4gments, \u2603ne message' });
    // Empty fragments, and a ping in the middle of a fragmented message, are fine.
    const second = Buffer.from(chat('ping inside'));
    raw.send('', { opcode: 1, fin: false });
    raw.send(second.subarray(0, 9), { opcode: 0, fin: false });
    raw.send('mid', { opcode: 9 });
    raw.send('', { opcode: 0, fin: false });
    raw.send(second.subarray(9), { opcode: 0, fin: false });
    raw.send('', { opcode: 0, fin: true });
    assert.equal((await raw.nextFrame((f) => f.opcode === 10, 'the pong')).payload.toString(), 'mid');
    await raw.nextMsg(said('ping inside'));

    // Two frames in one TCP write; then five, with a ping among them.
    raw.sock.write(Buffer.concat([frame(chat('two')), frame(chat('in one write'))]));
    await raw.nextMsg(said('two'));
    await raw.nextMsg(said('in one write'));
    raw.sock.write(Buffer.concat([frame(chat('a')), frame(chat('b')), frame('', { opcode: 9 }), frame(chat('c')), frame(chat('d'))]));
    await raw.nextMsg(said('d'));
    assert.deepEqual(raw.frames.filter((f) => f.opcode === 1).map((f) => JSON.parse(f.payload.toString())).filter((m) => m.t === 'chat').map((m) => m.text).slice(-4), ['a', 'b', 'c', 'd']);

    // One frame over two writes, cut at every interesting place: inside the header, the length, the mask, the payload.
    const long = chat(`split ${'s'.repeat(150)}`); // 16-bit length: an 8 byte header
    const one = frame(long);
    assert.equal(one.length, long.length + 8);
    for (const cut of [1, 2, 3, 4, 5, 7, 8, 9, 100, one.length - 1]) {
      raw.sock.write(one.subarray(0, cut));
      await sleep(12);
      raw.sock.write(one.subarray(cut));
      assert.equal((await raw.nextMsg('chat')).text.length, 156, `cut at ${cut}`);
    }
    // Byte by byte, together with the start of the next frame.
    const pair = Buffer.concat([frame(chat('byte by byte')), frame(chat('and the next'))]);
    for (const byte of pair) {
      raw.sock.write(Buffer.from([byte]));
      await new Promise((resolve) => setImmediate(resolve));
    }
    await raw.nextMsg(said('byte by byte'));
    await raw.nextMsg(said('and the next'));

    // Lengths. A command comes back in a turn, so the same bytes travel in both directions.
    const roundTrip = async (c, extIn, extOut) => {
      const text = JSON.stringify({ t: 'cmd', c });
      const out = frame(text);
      assert.equal(out.length, Buffer.byteLength(text) + 6 + extIn, 'size of the frame sent');
      raw.sock.write(out);
      const turn = await raw.nextFrame((f) => f.opcode === 1 && f.payload.length > 40 && f.payload.subarray(0, 40).includes('"c":'), 'the turn with the command');
      assert.equal(turn.ext, extOut, 'size of the length field of the frame received');
      assert.deepEqual(JSON.parse(turn.payload.toString()).c, [[1, c]]);
      const seen = await peer.next((m) => m.t === 'turn' && m.c);
      assert.deepEqual(seen.c, [[1, c]], 'what a normal client receives');
    };
    await roundTrip('x'.repeat(80), 0, 0); // 7-bit both ways
    await roundTrip('x'.repeat(200), 2, 2); // 200 bytes: 16-bit
    const seventy = range(7000).map((i) => String(i).padStart(10, '0')).join('');
    assert.equal(seventy.length, 70000);
    await roundTrip(seventy, 8, 8); // 70 000 bytes: 64-bit
    await roundTrip('\u017elu\u0165ou\u010dk\u00fd k\u016f\u0148 \ud83d\udc0e '.repeat(3000), 8, 8); // 75 000 bytes of multi-byte text
    await roundTrip('y'.repeat(65510), 2, 8); // just under 64 KiB on the way in, just over on the way out
    // Every boundary of the length encoding, in both directions, through an echo.
    const echo = await rawWs('/probe?name=sizes');
    for (const [size, ext] of [[5, 0], [125, 0], [126, 2], [127, 2], [65535, 2], [65536, 8], [65537, 8]]) {
      const text = `echo:${'e'.repeat(size - 5)}`;
      const out = frame(text);
      assert.equal(out.length, size + 6 + ext, `frame of ${size} bytes sent`);
      echo.sock.write(out);
      const back = await echo.nextFrame((f) => f.opcode === 1, `the echo of ${size} bytes`);
      assert.deepEqual([back.ext, back.payload.length, back.payload.toString() === text], [ext, size, true], `echo of ${size} bytes`);
    }
    // A length field larger than needed is taken too.
    raw.sock.write(frame(chat('wide'), { ext: 8 }));
    await raw.nextMsg(said('wide'));
    raw.sock.write(frame(chat('wide16'), { ext: 2 }));
    await raw.nextMsg(said('wide16'));
    // And from a normal client: 70 000 bytes and close to the 256 KiB limit.
    for (const size of [70000, 262000]) {
      const big = 'z'.repeat(size);
      peer.send({ t: 'cmd', c: big });
      const turn = await raw.nextFrame((f) => f.opcode === 1 && f.payload.length > size, `the turn with ${size} bytes`);
      assert.deepEqual(JSON.parse(turn.payload.toString()).c, [[2, big]]);
      assert.equal((await peer.next((m) => m.t === 'turn' && m.c)).c[0][1], big);
    }
    // Everything the server sent was well-formed: final, unmasked, no reserved bits, text or pong.
    for (const f of raw.frames) ok(f.fin && !f.masked && f.rsv === 0 && (f.opcode === 1 || f.opcode === 10), 'a malformed frame from the server');
    consecutive(raw.frames.filter((f) => f.opcode === 1).map((f) => f.json ?? JSON.parse(f.payload.toString())).filter((m) => m.t === 'turn'), 0, 'raw client');
  });

  // ---- 13 ----
  await check('framing errors: 1002 unmasked and malformed, 1003 binary, 1007 bad UTF-8, 1009 too big', async () => {
    const text = JSON.stringify({ t: 'chat', text: 'x' });
    /**
     * Send these bytes after the handshake, followed in the same packet by a join that must fall on deaf ears.
     * The close code the server answers with; after it the server must hang up, having sent nothing else.
     */
    const ghost = frame(JSON.stringify({ t: 'join', room: 'afterfail', name: 'Ghost', v: 1 }));
    const verdict = async (...writes) => {
      const raw = await rawWs('/relay');
      raw.sock.write(Buffer.concat([...writes, ghost]));
      const { code } = await raw.closeFrame();
      await raw.gone();
      assert.equal(raw.frames.length, 1, 'nothing but the close frame is sent');
      raw.sock.destroy();
      return code;
    };
    assert.equal(await verdict(frame(text, { masked: false })), 1002, 'unmasked text frame');
    assert.equal(await verdict(frame('', { masked: false, opcode: 9 })), 1002, 'unmasked ping');
    assert.equal(await verdict(frame(text, { rsv: 0x40 })), 1002, 'RSV1 without an extension');
    assert.equal(await verdict(frame(text, { rsv: 0x10 })), 1002, 'RSV3');
    assert.equal(await verdict(frame(text, { opcode: 3 })), 1002, 'reserved opcode 3');
    assert.equal(await verdict(frame('', { opcode: 0xb })), 1002, 'reserved control opcode');
    assert.equal(await verdict(frame(text, { opcode: 0 })), 1002, 'continuation of nothing');
    assert.equal(await verdict(frame('a', { fin: false }), frame('b', { fin: true })), 1002, 'a new message inside a fragmented one');
    assert.equal(await verdict(frame('a', { fin: false }), frame('b', { opcode: 2 })), 1002, 'a binary frame inside a fragmented message');
    assert.equal(await verdict(frame('', { opcode: 9, fin: false })), 1002, 'fragmented ping');
    assert.equal(await verdict(frame('', { opcode: 8, fin: false })), 1002, 'fragmented close');
    assert.equal(await verdict(frame('p'.repeat(126), { opcode: 9 })), 1002, 'ping of 126 bytes');
    assert.equal(await verdict(frame(Buffer.from([3]), { opcode: 8 })), 1002, 'close with one byte');
    for (const code of [0, 999, 1004, 1005, 1006, 1015, 2999, 5000]) {
      assert.equal(await verdict(frame(closeBody(code), { opcode: 8 })), 1002, `close with code ${code}`);
    }
    const top = frameHeader(0);
    top[2] = 0x80; // a 64-bit length with the top bit set
    assert.equal(await verdict(top), 1002, 'length with the top bit set');
    assert.equal(await verdict(frame(Buffer.from([1, 2, 3]), { opcode: 2 })), 1003, 'binary message');
    assert.equal(await verdict(frame('', { opcode: 2, fin: false })), 1003, 'binary message, fragmented');
    assert.equal(await verdict(frame(Buffer.from([0x7b, 0xff, 0xfe, 0x7d]))), 1007, 'invalid UTF-8');
    assert.equal(await verdict(frame(Buffer.from([0x22, 0xe2, 0x98]))), 1007, 'truncated UTF-8 sequence');
    assert.equal(await verdict(frame(Buffer.from([0x22, 0xed, 0xa0, 0x80, 0x22]))), 1007, 'UTF-8 encoded surrogate');
    assert.equal(await verdict(frame(Buffer.from([0x22, 0xc0, 0xaf, 0x22]))), 1007, 'overlong UTF-8');
    assert.equal(await verdict(frame(Buffer.from([0x22, 0xe2]), { fin: false }), frame(Buffer.from([0x22]), { opcode: 0 })), 1007, 'invalid UTF-8 across fragments');
    assert.equal(await verdict(frame(Buffer.concat([closeBody(1000), Buffer.from([0xff])]), { opcode: 8 })), 1007, 'close reason that is not UTF-8');
    // Too big: refused on the header alone, before a single byte of payload is sent.
    assert.equal(await verdict(frameHeader(262145)), 1009, 'one byte over maxPayload');
    assert.equal(await verdict(frameHeader(2 ** 40)), 1009, 'a terabyte');
    assert.equal(await verdict(frameHeader(Number.MAX_SAFE_INTEGER)), 1009, 'the largest length');
    const piece = Buffer.alloc(100000, 0x61);
    assert.equal(await verdict(frame(piece, { fin: false }), frame(piece, { opcode: 0, fin: false }), frameHeader(62145, { opcode: 0 })), 1009, 'fragments adding up to over maxPayload');
    // Exactly maxPayload is fine, in one frame or in pieces.
    const full = await rawWs('/probe?name=full');
    full.sock.write(frame(Buffer.alloc(262144, 0x62)));
    full.sock.write(Buffer.concat([frame(piece, { fin: false }), frame(piece, { opcode: 0, fin: false }), frame(Buffer.alloc(62144, 0x63), { opcode: 0 })]));
    await until(() => probes.get('full').messages.length === 2, 'two messages of 262144 bytes');
    assert.deepEqual(probes.get('full').messages.map((m) => [m.length, m[0], m.at(-1)]), [[262144, 'b', 'b'], [262144, 'a', 'c']]);
    assert.equal(full.frames.length, 0);
    // A smaller limit applies to the sum of the fragments as well, and an empty message is still a message.
    const tiny = await rawWs('/probe?name=tiny&maxPayload=10');
    tiny.send('');
    tiny.send('0123456789');
    tiny.send('01234', { fin: false });
    tiny.send('56789', { opcode: 0 });
    tiny.send('01234', { fin: false });
    tiny.send('567890', { opcode: 0 });
    assert.equal((await tiny.closeFrame()).code, 1009);
    assert.deepEqual(probes.get('tiny').messages, ['', '0123456789', '0123456789']);
    ok(!relay.rooms.has('afterfail'), 'a message sent after a protocol error was processed');
  });

  // ---- 14 ----
  await check('ping gets a pong with the same payload; pongs are ignored; close is answered and the socket ended', async () => {
    const raw = await rawWs('/relay');
    for (const payload of ['hello', '', 'p'.repeat(125)]) {
      raw.send(payload, { opcode: 9 });
      const pong = await raw.nextFrame((f) => f.opcode === 10, 'a pong');
      assert.equal(pong.payload.toString(), payload);
      ok(pong.fin && !pong.masked, 'a pong is one unmasked frame');
    }
    raw.send(Buffer.from([0, 255, 128, 7]), { opcode: 9 }); // payloads are bytes, not text
    assert.deepEqual([...(await raw.nextFrame((f) => f.opcode === 10, 'a pong')).payload], [0, 255, 128, 7]);
    raw.send('unsolicited', { opcode: 10 });
    raw.send('', { opcode: 10 });
    raw.json({ t: 'join', room: 'pingpong', name: 'Raw', v: 1 }); // the connection is as good as before
    assert.equal((await raw.nextMsg('welcome')).you, 1);
    assert.equal(raw.frames.filter((f) => f.opcode === 10).length, 4);
    // The closing handshake, started by the client: the code is echoed and the server hangs up.
    const closedAt = performance.now();
    raw.send(closeBody(1000, 'bye'), { opcode: 8 });
    assert.deepEqual(await raw.closeFrame(), { code: 1000, reason: '' });
    await raw.gone();
    ok(performance.now() - closedAt < 1500, 'the server hangs up right after answering the close');
    await until(() => relay.rooms.get('pingpong').clients.size === 0, 'the player to leave');
    for (const [body, code] of [[Buffer.alloc(0), null], [closeBody(1001), 1001], [closeBody(4999, 'custom \u2603'), 4999], [closeBody(3000), 3000]]) {
      const other = await rawWs('/relay');
      // The join travels in the same packet as the close frame: nothing is taken after a close.
      other.sock.write(Buffer.concat([frame(body, { opcode: 8 }), frame(JSON.stringify({ t: 'join', room: 'afterclose', name: 'Ghost', v: 1 }))]));
      assert.equal((await other.closeFrame()).code, code);
      await other.gone();
      assert.equal(other.frames.length, 1);
    }
    ok(!relay.rooms.has('afterclose'), 'a message sent after close was processed');
  });

  // ---- 15 ----
  await check('Origin: another host or port gets 403, the same host (or no Origin) is accepted', async () => {
    const here = `127.0.0.1:${port}`;
    const o = (origin, host = here) => statusOf('/relay', { host, headers: [`Origin: ${origin}`] });
    assert.equal(await statusOf('/relay'), 101, 'no Origin header');
    assert.equal(await o(`http://${here}`), 101, 'same host and port');
    assert.equal(await o(`https://${here}`), 101, 'the scheme does not matter');
    assert.equal(await o(`http://${here}/`), 101);
    assert.equal(await o('http://LocalHost:5183', 'localhost:5183'), 101, 'host names compare case-insensitively');
    assert.equal(await o('http://localhost:5183', 'LOCALHOST:5183'), 101);
    assert.equal(await o('http://[::1]:5183', '[::1]:5183'), 101, 'IPv6');
    assert.equal(await o('http://example.com', 'example.com'), 101);
    assert.equal(await o('http://example.com:80', 'example.com'), 101, 'default port spelled out in Origin');
    assert.equal(await o('http://example.com', 'example.com:80'), 101, 'default port spelled out in Host');
    assert.equal(await o('https://example.com', 'example.com:443'), 101);
    assert.equal(await o('https://example.com', 'example.com:80'), 403, 'port 80 is not the https default');
    assert.equal(await o('http://example.com', 'example.com:443'), 403);
    assert.equal(await o('http://evil.example'), 403, 'another host');
    assert.equal(await o(`http://127.0.0.1:${port + 1}`), 403, 'another port');
    assert.equal(await o(`http://localhost:${port}`), 403, 'another name for the same machine');
    assert.equal(await o(`http://${here}.evil.example`), 403);
    assert.equal(await o(`http://evil.example/${here}`), 403);
    assert.equal(await o(`http://${here}@evil.example`), 403);
    assert.equal(await o('null'), 403, 'opaque origin');
    assert.equal(await o(''), 403);
    assert.equal(await o(here), 403, 'not a URL');
    // 403 means: answered, closed, and no WebSocket.
    const raw = await (await rawOpen('/relay', { headers: ['Origin: http://evil.example'] })).response();
    await raw.gone();
    raw.json({ t: 'join', room: 'evil', name: 'Evil', v: 1 });
    await sleep(40);
    assert.deepEqual([raw.status, raw.frames.length, relay.rooms.has('evil')], [403, 0, false]);
  });

  // ---- 16 ----
  await check('rate limit: of 1000 messages sent at once about 300 get through, garbage counts too', async () => {
    const ann = await join('/relay', 'flood', 'Ann');
    const bob = await join('/relay', 'flood', 'Bob');
    await sleep(60); // the bucket is full again after the join
    for (let i = 0; i < 1000; i++) ann.send({ t: 'chat', text: `m${i}` });
    await sleep(150);
    await ann.sync('after the flood'); // served again once tokens have dripped back
    await heard([bob], 'after the flood');
    const got = (peer) => peer.all('chat').filter((m) => /^m\d+$/.test(m.text)).map((m) => Number(m.text.slice(1)));
    const through = got(ann);
    ok(through.length >= 300 && through.length <= 460, `${through.length} of 1000 came back, expected 300 to 460`);
    assert.deepEqual(through.slice(0, 300), range(300), 'the first 300 are the burst allowance');
    through.forEach((n, i) => ok(i === 0 || n > through[i - 1], 'messages arrive in order'));
    assert.deepEqual(got(bob), through, 'the others get exactly the same');
    // Garbage, unknown and invalid messages use up the allowance like anything else: with two of them before each
    // of 300 chat lines, a third of the lines get through. Were they free, all 300 would.
    const cy = await join('/relay', 'flood', 'Cy');
    await sleep(60);
    const junk = ['junk', '{"t":"nope"}', '[]', '{"t":"chat"}', '{"t":"cursor","x":"a"}', '{"t":"join","room":"flood","name":"Cy","v":1}'];
    for (let i = 0; i < 300; i++) {
      cy.send(junk[(2 * i) % junk.length]);
      cy.send(junk[(2 * i + 1) % junk.length]);
      cy.send({ t: 'chat', text: `c${i}` });
    }
    await sleep(150);
    await cy.sync('after the junk');
    const lines = cy.all('chat').filter((m) => /^c\d+$/.test(m.text)).length;
    ok(lines >= 99 && lines <= 155, `${lines} of 300 lines got through between junk, expected 100 to 155`);
    assert.equal(relay.rooms.get('flood').clients.size, 3, 'nobody is closed for flooding');
  });

  // ---- 16b ----
  await check('size limit: what one connection sends beyond its allowance of characters is dropped, and it fills again', async () => {
    // This relay allows a connection 3000 characters at once and gives 1000 back each second.
    const ann = await join('/thrifty', 'budget', 'Ann');
    const bob = await join('/thrifty', 'budget', 'Bob');
    ann.send({ t: 'start', seed: 1 });
    await ann.next('started');
    const big = (label) => `${label}:${'x'.repeat(1800)}`;
    ann.send({ t: 'cmd', c: big('first') }); // fits
    ann.send({ t: 'cmd', c: big('second') }); // more than is left: dropped
    ann.send({ t: 'cmd', c: 'third' }); // small enough for what is left
    bob.send({ t: 'cmd', c: big('bob') }); // every connection has an allowance of its own
    const carries = (label) => (m) => m.t === 'turn' && m.c !== undefined && m.c.some(([, c]) => String(c).startsWith(label));
    await ann.next(carries('third'));
    await ann.sync('still heard'); // a chat line fits too, and by now everything sent before it has been dealt with
    await bob.next(carries('bob'));
    const labels = (peer) => played(peer.turns()).flatMap(([, cmds]) => cmds.map(([by, c]) => `${by}:${String(c).split(':')[0]}`));
    const seen = labels(ann).filter((l) => l.startsWith('1:'));
    assert.deepEqual(seen, ['1:first', '1:third'], 'the message over the allowance is dropped, the ones around it are not');
    ok(labels(ann).includes('2:bob'), 'another connection is not held to the first one\'s allowance');
    // Two seconds give 2000 characters back: the same message now fits.
    await sleep(2000);
    ann.send({ t: 'cmd', c: big('fourth') });
    await ann.next(carries('fourth'));
    await bob.next(carries('fourth'));
    assert.equal(thrifty.rooms.get('budget').clients.size, 2, 'nobody is closed for sending too much');
    assert.equal(ann.all('error').length + bob.all('error').length, 0);
  });

  // ---- 17 ----
  await check('keepalive: pings go out, a peer that answers is kept, a silent one is dropped', async () => {
    const raw = await rawWs('/probe?name=keepalive&pingMs=100');
    const probe = probes.get('keepalive');
    const t0 = performance.now();
    for (let i = 0; i < 3; i++) { // answer with pongs
      const ping = await raw.nextFrame((f) => f.opcode === 9, 'a keepalive ping', 2000);
      assert.deepEqual([ping.payload.length, ping.fin, ping.masked], [0, true, false]);
      raw.send('', { opcode: 10 });
    }
    const pace = (performance.now() - t0) / 3;
    ok(pace > 80 && pace < 300, `pings every ${pace.toFixed(0)} ms, expected 100`);
    for (let i = 0; i < 2; i++) { // any frame shows the peer is there
      await raw.nextFrame((f) => f.opcode === 9, 'a keepalive ping', 2000);
      raw.send('still here');
    }
    ok(!raw.closed && !raw.ended && probe.conn.alive && probe.closes === 0, 'a peer that answers is kept');
    const quiet = performance.now(); // from now on: silence
    await until(() => raw.closed, 'the silent connection to be dropped', 3000);
    const took = performance.now() - quiet;
    ok(took > 140 && took < 1500, `dropped after ${took.toFixed(0)} ms of silence, expected just under 200`);
    await until(() => probe.closes === 1, 'onclose');
    assert.equal(probe.conn.alive, false);
    assert.equal(raw.frames.filter((f) => f.opcode === 9).length, 6, 'five pings answered, one not');
    assert.equal(raw.frames.filter((f) => f.opcode === 8).length, 0, 'a dead peer is not sent a close frame');
    // Without the option the interval is 20 s: nothing within this test. With 0 there is no keepalive at all.
    const off = await rawWs('/probe?name=nokeepalive&pingMs=0');
    await sleep(150);
    assert.deepEqual([off.frames.length, off.closed, probes.get('nokeepalive').conn.alive], [0, false, true]);
  });

  // ---- 18 ----
  await check('connection object: alive, send after close, onclose exactly once whatever ends it', async () => {
    const open = async (name, query = '') => {
      const raw = await rawWs(`/probe?name=${name}${query}`);
      return [raw, probes.get(name)];
    };
    const once = async (probe, what) => {
      await until(() => probe.closes > 0, `onclose (${what})`);
      await sleep(60);
      assert.equal(probe.closes, 1, `onclose calls (${what})`);
      assert.equal(probe.conn.alive, false, what);
      probe.conn.send('into the void'); // silent no-ops, never a throw
      probe.conn.close();
      probe.conn.close(4000, 'again');
      assert.equal(typeof probe.conn.bufferedAmount, 'number');
    };
    // Messages in order; a frame sent in the same packet as the handshake request is not lost.
    {
      const raw = await (await rawOpen('/probe?name=early', { extra: Buffer.concat([frame('echo:early'), frame('second')]) })).response();
      const probe = await until(() => probes.get('early'), 'the connection');
      raw.sock.write(Buffer.concat([frame('a'), frame('b'), frame('echo:c')]));
      await until(() => probe.messages.length === 5, 'five messages');
      assert.deepEqual(probe.messages, ['echo:early', 'second', 'a', 'b', 'echo:c']);
      assert.deepEqual(raw.frames.map((f) => f.payload.toString()), ['echo:early', 'echo:c']);
      assert.deepEqual([probe.conn.alive, probe.conn.bufferedAmount, probe.closes], [true, 0, 0]);
      raw.send(closeBody(1000), { opcode: 8 }); // 1. the client closes properly
      await raw.gone();
      await once(probe, 'client close frame');
    }
    { // 2. the client just hangs up (FIN, no close frame): the server hangs up too
      const [raw, probe] = await open('fin');
      raw.sock.end();
      await raw.gone();
      await once(probe, 'FIN without close');
      assert.equal(raw.frames.length, 0);
    }
    { // 3. the connection is reset
      const [raw, probe] = await open('reset');
      raw.send('about to vanish');
      await until(() => probe.messages.length === 1, 'the message');
      raw.sock.resetAndDestroy();
      await once(probe, 'reset');
    }
    { // 4. the server closes: code and reason arrive, nothing more is sent or delivered, the client's answer ends it
      const [raw, probe] = await open('serverclose');
      probe.conn.send('before');
      probe.conn.close(4321, 'because \u2603');
      assert.equal(probe.conn.alive, false);
      probe.conn.send('after');
      assert.deepEqual(await raw.closeFrame(), { code: 4321, reason: 'because \u2603' });
      raw.send('echo:too late');
      raw.send('', { opcode: 9 });
      await sleep(40);
      ok(!raw.ended && !raw.closed, 'the server waits for the answer to its close frame');
      const answered = performance.now();
      raw.send(closeBody(4321), { opcode: 8 });
      await raw.gone();
      ok(performance.now() - answered < 1500, 'the server hangs up as soon as its close is answered');
      await once(probe, 'server close');
      assert.deepEqual(raw.frames.map((f) => [f.opcode, f.opcode === 1 ? f.payload.toString() : '']), [[1, 'before'], [8, '']]);
      assert.deepEqual(probe.messages, []);
    }
    { // 5. the server closes and the client never answers: the socket is destroyed after closeMs
      const [raw, probe] = await open('noanswer', '&closeMs=100');
      const t0 = performance.now();
      probe.conn.close();
      assert.deepEqual(await raw.closeFrame(), { code: 1000, reason: '' });
      await until(() => raw.closed, 'the socket to be destroyed', 3000);
      const took = performance.now() - t0;
      ok(took >= 90 && took < 1500, `destroyed after ${took.toFixed(0)} ms, expected 100`);
      await once(probe, 'close without answer');
    }
    { // 6. a protocol error
      const [raw, probe] = await open('violation');
      raw.sock.write(frame('x', { masked: false }));
      assert.equal((await raw.closeFrame()).code, 1002);
      await raw.gone();
      raw.sock.destroy();
      await once(probe, 'protocol error');
    }
    { // 7. a message handler that throws: reported as a process warning, the connection is closed with 1011
      const [raw, probe] = await open('throw');
      raw.send('throw');
      raw.send('echo:after the throw');
      assert.equal((await raw.closeFrame()).code, 1011);
      await raw.gone();
      raw.sock.destroy();
      await once(probe, 'throwing handler');
      assert.deepEqual(probe.messages, ['throw']);
      const at = await until(() => warnings.findIndex((w) => w.message === 'handler exploded') + 1, 'the warning');
      warnings.splice(at - 1, 1);
    }
    { // 8. long close reasons are cut to fit a control frame, invalid codes become 1000
      const [raw, probe] = await open('longreason');
      probe.conn.close(77, '\u2603'.repeat(60));
      const { code, reason } = await raw.closeFrame();
      assert.deepEqual([code, reason], [1000, '\u2603'.repeat(41)]);
      raw.sock.destroy();
      await once(probe, 'long reason');
    }
  });

  // ---- 19 ----
  await check('abrupt disconnects: resets and half-closed sockets leave the room and harm nobody', async () => {
    const watcher = await join('/fast', 'rough', 'Watcher');
    const ids = (m) => m.players.map((p) => p.id);
    const reset = await rawJoin('/fast', 'rough', 'Reset');
    assert.deepEqual(ids(await watcher.next((m) => m.t === 'players' && m.players.length === 2)), [1, 2]);
    reset.sock.resetAndDestroy();
    assert.deepEqual(ids(await watcher.next('players')), [1]);
    const fin = await rawJoin('/fast', 'rough', 'Fin');
    await watcher.next('players');
    fin.sock.end(); // no close frame
    assert.deepEqual(ids(await watcher.next('players')), [1]);
    await fin.gone();
    const mid = await rawJoin('/fast', 'rough', 'Mid'); // gone in the middle of a frame
    await watcher.next('players');
    mid.sock.write(frame(JSON.stringify({ t: 'chat', text: 'never finished' })).subarray(0, 9));
    await sleep(20);
    mid.sock.resetAndDestroy();
    assert.deepEqual(ids(await watcher.next('players')), [1]);
    // Forty connections that vanish at every stage of connecting and joining.
    /** @type {Set<net.Socket>} */
    const storm = new Set();
    const onConnection = (socket) => storm.add(socket);
    server.on('connection', onConnection);
    const request = `GET /fast HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n` +
      'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n';
    const hello = Buffer.concat([Buffer.from(request), frame(JSON.stringify({ t: 'join', room: 'rough', name: 'Storm', v: 1 }))]);
    await Promise.all(range(40).map((i) => new Promise((resolve) => {
      const sock = net.connect(port, '127.0.0.1');
      sock.on('error', () => {});
      sock.on('close', resolve);
      sock.on('connect', () => {
        const stage = i % 5;
        if (stage === 0) sock.resetAndDestroy();
        else if (stage === 1) sock.write(request.slice(0, 60), () => sock.resetAndDestroy());
        else if (stage === 2) sock.write(request, () => sock.resetAndDestroy());
        else if (stage === 3) sock.write(hello, () => sock.resetAndDestroy());
        else sock.write(hello, () => setTimeout(() => sock.resetAndDestroy(), 5 + i));
      });
    })));
    // Connections are accepted in order, so once one made after the storm is served, the storm has been taken in;
    // once all those sockets have closed on the server side as well, whatever they sent has been dealt with.
    const sentinel = await rawWs('/fast');
    server.off('connection', onConnection);
    sentinel.sock.destroy();
    await until(() => [...storm].every((socket) => socket.closed), 'the sockets of the storm to close');
    ok(storm.size > 20, `the server saw ${storm.size} of the 40 connections`);
    assert.equal(fast.rooms.get('rough').clients.size, 1);
    await watcher.sync('all quiet');
    const final = watcher.all('players').at(-1);
    assert.deepEqual([final.host, ids(final)], [1, [1]]);
    ok(fast.rooms.get('rough').nextId > 5, 'some of the storm did join');
  });

  // ---- 20 ----
  await check('back-pressure: a client more than 4 MiB behind is closed with 4002; a long log is not held against a joiner', async () => {
    const ann = await join('/roomy', 'slow', 'Ann');
    const stuck = await rawJoin('/roomy', 'slow', 'Stuck');
    const room = roomy.rooms.get('slow');
    ann.send({ t: 'start', seed: 1 });
    await ann.next('started');
    await stuck.nextMsg('started');
    stuck.sock.pause(); // stops reading: the kernel buffers fill, then the server's queue for this client grows
    const blob = 'b'.repeat(200000);
    const queue = room.clients.get(stuck.id).conn;
    let sent = 0;
    let queued = 0; // the most that was waiting for the stuck client while it was still in the room
    while (room.clients.size === 2) {
      ok(sent < 400, 'still connected with 80 MB unread');
      queued = Math.max(queued, queue.bufferedAmount);
      ann.send({ t: 'cmd', c: `${sent++}:${blob}` });
      await ann.next((m) => m.t === 'turn' && m.c); // one at a time: Ann herself never falls behind
    }
    ok(queued <= 4 * MIB, `${queued} bytes were queued for a client that was not closed`);
    ok(queued > 4 * MIB - 450000, `closed with only ${queued} bytes queued`);
    ok(sent * 200000 > 4 * MIB, `closed after ${sent} x 200 kB, which is not over 4 MiB`);
    assert.deepEqual(await ann.next('players'), { t: 'players', host: 1, players: [{ id: 1, name: 'Ann', color: 0 }] });
    // Reading again, the stuck client finds everything that was queued, in order, and then the close frame.
    stuck.sock.resume();
    assert.equal((await stuck.closeFrame(10000)).code, 4002);
    const backlog = stuck.frames.filter((f) => f.opcode === 1).map((f) => JSON.parse(f.payload.toString())).filter((m) => m.t === 'turn');
    consecutive(backlog, 0, 'stuck client');
    ok(backlog.filter((t) => t.c).length >= 20, 'the queued turns were delivered');
    stuck.send(closeBody(4002), { opcode: 8 });
    await stuck.gone();
    // The game goes on for Ann.
    ann.send({ t: 'cmd', c: 'after the storm' });
    assert.deepEqual((await ann.next((m) => m.t === 'turn' && m.c)).c, [[1, 'after the storm']]);
    // The log is now longer than 4 MiB. A latecomer gets all of it in the welcome and is not thrown out for it.
    const late = await join('/roomy', 'slow', 'Late');
    ok(JSON.stringify(late.welcome.log).length > 4 * MIB, 'the log is over 4 MiB');
    assert.equal(late.welcome.log.length, sent + 1);
    assert.deepEqual(late.welcome.log.at(-1)[1], [[1, 'after the storm']]);
    await late.next((m) => m.t === 'turn' && m.n >= late.welcome.turn + 10);
    consecutive(late.turns(), late.welcome.turn + 1, 'Late');
    ok(room.clients.has(late.id) && room.clients.has(ann.id), 'both are still in the room');
    assert.equal(late.all('error').length, 0);
  });

  // ---- 21 ----
  await check('turn log limit: past maxLogBytes the room plays on but takes no new players (full)', async () => {
    const ann = await join('/capped', 'cap', 'Ann'); // this relay keeps 20 000 characters of log
    const room = capped.rooms.get('cap');
    ann.send({ t: 'start', seed: 1 });
    for (let i = 0; i < 6; i++) {
      ann.send({ t: 'cmd', c: `${i}${'c'.repeat(3000)}` });
      await ann.next((m) => m.t === 'turn' && m.c);
    }
    assert.equal(room.logFull, false);
    const bob = await join('/capped', 'cap', 'Bob'); // 18 kB of log: still joinable
    assert.equal(bob.welcome.log.length, 6);
    await bob.close();
    await ann.next((m) => m.t === 'players' && m.players.length === 1);
    ann.send({ t: 'cmd', c: 'd'.repeat(3000) });
    await ann.next((m) => m.t === 'turn' && m.c);
    ok(room.logFull && room.log.length === 0, 'the log is dropped once it is over the limit');
    ann.send({ t: 'cmd', c: 'still playing' });
    assert.deepEqual((await ann.next((m) => m.t === 'turn' && m.c)).c, [[1, 'still playing']]);
    assert.deepEqual(await refused('/capped', { t: 'join', room: 'cap', name: 'Cy', v: 1 }), { error: 'full', close: 4000, messages: 1 });
    await ann.close(); // nobody can come back, so the room is deleted at once instead of after the grace period
    await until(() => !capped.rooms.has('cap'), 'the room to be deleted');
    const dee = await join('/capped', 'cap', 'Dee');
    assert.deepEqual([dee.id, dee.welcome.started, dee.welcome.log], [1, false, []]);
  });

  // ---- 22 ----
  await check('default options: served at /relay with 100 ms turns on a steady clock', async () => {
    const ann = await join('/relay', 'tempo', 'Ann');
    assert.equal(ann.welcome.tickMs, 100);
    ann.send({ t: 'start', seed: 9 });
    await ann.next('started');
    await until(() => ann.turns().length >= 9, 'nine turns', 4000);
    const at = ann.inbox.map((m, i) => [m, ann.times[i]]).filter(([m]) => m.t === 'turn' || m.t === 'started').map(([, t]) => t);
    const first = at[1] - at[0];
    const pace = (at[9] - at[1]) / 8;
    ok(first > 60 && first < 250, `first turn ${first.toFixed(0)} ms after the start, expected 100`);
    ok(pace > 85 && pace < 130, `turns ${pace.toFixed(1)} ms apart, expected 100`);
  });

  await check('turn clock: no drift, a short stall is made up for, a long one is not replayed as a flood', async () => {
    const ann = await join('/fast', 'clock', 'Ann');
    const room = fast.rooms.get('clock');
    ann.send({ t: 'start', seed: 1 });
    await ann.next('started');
    // How late turns n in [from, to) arrive against a schedule of one turn every 20 ms: the median, so that a
    // hiccup of the machine does not count.
    const lateness = (from, to) => median(ann.inbox.flatMap((m, i) => (m.t === 'turn' && m.n >= from && m.n < to ? [ann.times[i] - m.n * 20] : [])));
    await ann.next((m) => m.t === 'turn' && m.n >= 30);
    stall(45); // two turns fall due meanwhile: both are issued afterwards and the schedule holds
    await ann.next((m) => m.t === 'turn' && m.n >= 110);
    const drift = lateness(90, 110) - lateness(5, 25);
    ok(Math.abs(drift) < 12, `the clock drifted ${drift.toFixed(1)} ms over 85 turns`);
    // Fifteen turns fall due during a long stall: three are made up, the rest of the backlog is let go.
    const t0 = performance.now();
    const from = room.turn;
    stall(300);
    await sleep(100);
    const issued = room.turn - from;
    const after = (performance.now() - t0 - 300) / 20; // turns that fell due after the stall
    ok(issued >= 3 && issued <= 3 + after + 3, `${issued} turns for a 300 ms stall and ${(after * 20).toFixed(0)} ms after it`);
    await ann.next((m) => m.t === 'turn' && m.n >= room.turn);
    consecutive(ann.turns(), 0, 'Ann');
  });

  await check('timers: none keeps the event loop alive (turn clock, grace period, join timeout, keepalive, close)', async () => {
    // Everything that arms a timer, at once, with raw clients only so that no other timer is around.
    const ann = await rawJoin('/fast', 'timers', 'Ann');
    ann.json({ t: 'start', seed: 1 });
    await ann.nextMsg((m) => m.t === 'turn' && m.n >= 2); // a turn clock is running
    const left = await rawJoin('/fast', 'timers2', 'Left');
    left.sock.destroy();
    await until(() => fast.rooms.get('timers2').clients.size === 0, 'the room to empty'); // a grace period is running
    await rawWs('/fast'); // a join timeout is running
    const closing = await rawWs('/probe?name=closing'); // keepalive timers are running for all of them
    probes.get('closing').conn.close();
    await closing.closeFrame(); // and this one waits for the answer to its close frame
    ok(fast.rooms.get('timers').ticking && fast.rooms.get('timers2').graceTimer !== null, 'the timers are armed');
    // A timer that is not unref'ed shows up as an active resource for as long as it is armed. The test's own
    // timers do too, so look between them, on several turns of the event loop.
    let fewest = Infinity;
    for (let i = 0; i < 50 && fewest > 0; i++) {
      fewest = Math.min(fewest, process.getActiveResourcesInfo().filter((kind) => kind === 'Timeout').length);
      await new Promise((resolve) => setImmediate(resolve));
    }
    assert.equal(fewest, 0, 'timers keeping the event loop alive');
    ok(fast.rooms.get('timers').ticking, 'the clock is still running');
  });

  // ---- 23 ----
  await check('close(): every connection gets 1001, timers stop, the upgrade listener is removed', async () => {
    const temp = attachRelay(server, { path: '/temp', tickMs: 20, log: (line) => logLines.push(line) });
    relayPaths.add('/temp');
    const listeners = server.listenerCount('upgrade');
    const ann = await join('/temp', 'x', 'Ann');
    const bob = await join('/temp', 'x', 'Bob');
    const cy = await join('/temp', 'y', 'Cy'); // a second room, not started
    const idle = await rawWs('/temp'); // connected, never joined
    const raw = await rawJoin('/temp', 'x', 'Raw');
    ann.send({ t: 'start', seed: 1 });
    await ann.next((m) => m.t === 'turn' && m.n >= 3);
    const room = temp.rooms.get('x');
    assert.equal(temp.rooms.size, 2);
    temp.close();
    relayPaths.delete('/temp');
    assert.equal(temp.rooms.size, 0);
    assert.equal(server.listenerCount('upgrade'), listeners - 1);
    assert.deepEqual([room.ticking, room.timer, room.graceTimer], [false, null, null]);
    for (const peer of [ann, bob, cy]) assert.deepEqual(await peer.ended(), { code: 1001, reason: 'relay closed' }, peer.label);
    assert.deepEqual(await idle.closeFrame(), { code: 1001, reason: 'relay closed' });
    assert.deepEqual(await raw.closeFrame(), { code: 1001, reason: 'relay closed' });
    const turnsAtClose = [ann.turns().length, room.turn];
    for (const r of [idle, raw]) {
      r.json({ t: 'join', room: 'z', name: 'Zed', v: 1 }); // nothing is taken any more
      r.send(closeBody(1001), { opcode: 8 });
      await r.gone();
    }
    await sleep(80);
    assert.deepEqual([ann.turns().length, room.turn], turnsAtClose, 'no turn after close()');
    assert.equal(temp.rooms.size, 0);
    assert.equal(bob.all('players').at(-1).players.length, 3, 'no roster updates while closing');
    temp.close(); // a second call is harmless
    // The path is nobody's now: a new request is left untouched, like any other stray one.
    const seenBefore = others.length;
    const stray = await rawOpen('/temp');
    await until(() => others.length === seenBefore + 1, 'the upgrade event');
    await sleep(60);
    assert.deepEqual([stray.bytes, stray.closed, others.at(-1).written, others.at(-1).errorListeners], [0, false, 0, 0]);
    stray.sock.end();
    // The log option got one line of text per event.
    ok(logLines.length > 20 && logLines.every((line) => typeof line === 'string' && line.startsWith('relay: ') && !line.includes('\n')), 'log lines');
    for (const part of ['x: room created', 'x: #1 Ann joined', 'x: started by #1 with seed 1', 'rough: #2 Reset left', 'hash: desync at turn 4']) {
      ok(logLines.some((line) => line.includes(part)), `a log line with "${part}"`);
    }
    ok(!logLines.some((line) => line.includes('internal error')), `internal errors were logged: ${logLines.filter((line) => line.includes('internal error')).join(' | ')}`);
  });

  // ---- 24 ----
  await check('timers are unref\'ed: a relay that is never closed does not keep the process alive', async () => {
    const child = spawn(process.execPath, [fileURLToPath(import.meta.url), '--exit-check'], { stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    child.stdout.on('data', (chunk) => { output += chunk; });
    child.stderr.on('data', (chunk) => { output += chunk; });
    const t0 = performance.now();
    const result = await new Promise((resolve) => {
      const timer = setTimeout(() => {
        child.kill('SIGKILL');
        resolve('still running after 8 s');
      }, 8000);
      child.on('exit', (code, signal) => {
        clearTimeout(timer);
        resolve(signal ? `killed by ${signal}` : `exit ${code}`);
      });
    });
    assert.equal(result, 'exit 0', `the child process: ${result}\n${output}`);
    ok(output.includes('child: all sockets closed'), `the child did not get to the end:\n${output}`);
    ok(performance.now() - t0 < 6000, 'the child took too long to exit');
  });

  // ---- wrap up ----
  await check('no crash, no process warning, no internal error, nothing left open', async () => {
    for (const r of [relay, fast, small, grace, quick, capped, roomy, thrifty]) r.close();
    assert.equal(server.listenerCount('upgrade'), 1, 'only the test\'s own upgrade listener is left');
    for (const seen of others) seen.socket.destroy(); // the stray sockets nobody answered
    await until(() => sockets.size === 0, `all server sockets to close (${sockets.size} left)`, 6000);
    await sleep(20);
    assert.deepEqual(warnings.map((w) => `${w.name}: ${w.message}`), [], 'process warnings');
    const timers = process.getActiveResourcesInfo().filter((kind) => kind === 'Timeout');
    assert.deepEqual(timers, [], 'timers still keeping the event loop alive');
    await new Promise((resolve) => server.close(resolve));
  });

  console.log(`\nrelaytest: ${passed} passed, ${failed.length} failed${failed.length ? `:\n  - ${failed.join('\n  - ')}` : ''}`);
  process.exit(failed.length === 0 ? 0 : 1);
}

if (process.argv.includes('--exit-check')) await exitCheckChild();
else await main();
