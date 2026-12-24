/**
 * Lockstep relay for multiplayer: rooms, a roster and a turn clock over WebSockets.
 *
 * The relay knows nothing about the game. Clients send opaque commands; every `tickMs` each started room gets a
 * numbered turn carrying the commands that arrived since the previous one, in arrival order, the same for everybody.
 * Non-empty turns are logged so that a late joiner can replay the game from its seed.
 *
 *   import { attachRelay } from './server/relay.mjs';
 *   const relay = attachRelay(httpServer);        // WebSocket endpoint at /relay
 *   ...
 *   relay.close();
 *
 * All messages are JSON text frames, objects with a string field `t`:
 *
 *   client -> server                          server -> client
 *   {t:'join', room, name, v}                 {t:'welcome', you, room, host, players, started, seed, opts, turn, log, tickMs}
 *   {t:'lobby', seed}          host only      {t:'players', host, players:[{id, name, color}]}
 *   {t:'start', seed, opts}    host only      {t:'lobby', seed}
 *   {t:'cmd', c}                              {t:'started', seed, opts}
 *   {t:'hash', turn, h}                       {t:'turn', n, c:[[by, c], ...]}       c is left out of an empty turn
 *   {t:'chat', text}                          {t:'desync', turn}
 *   {t:'cursor', x, z}                        {t:'chat', from, name, text}
 *   {t:'mark', x, y, z, k}                    {t:'cursor', id, x, z}   {t:'mark', id, x, y, z, k}
 *                                             {t:'error', code}        then close 4000; code: version | room | name | full
 *
 * Close codes: 4000 join refused, 4001 no `join` as first message in time, 4002 too slow to keep up, 1001 relay closed.
 */
import { acceptWebSocket, refuseUpgrade } from './ws.mjs';

/** Wire protocol version; a `join` has to carry it as `v`. */
export const PROTOCOL = 1;

const MAX_BUFFERED = 4 * 1024 * 1024; // a connection with more than this waiting to be sent is closed
const RATE_PER_SEC = 150; // token bucket refill, messages per second
const RATE_BURST = 300; // token bucket size
const CURSOR_GAP_MS = 80; // least time between two relayed cursor messages of one connection
const HASH_TURNS = 40; // turns remembered for desync detection
const MAX_SEED = 999999999;
const MAX_OPTS_CHARS = 2000;
const MAX_CATCH_UP = 3; // turns issued at once when the clock has fallen behind
const MAX_TIMER_MS = 0x7fffffff;
const ROOM_RE = /^[A-Za-z0-9_-]{1,24}$/;
const CONTROL_RE = /[\u0000-\u001f\u007f]/g;

/**
 * @typedef {object} RelayOptions
 * @property {string} [path] URL path of the endpoint. Default '/relay'.
 * @property {number} [tickMs] Length of a turn. Default 100.
 * @property {number} [maxPlayers] Connected players per room. Default 10.
 * @property {number} [maxRooms] Rooms existing at once, empty ones waiting out their grace included. Default 32.
 * @property {number} [emptyGraceMs] How long an empty room is kept for someone to come back. Default 120000.
 * @property {number} [joinTimeoutMs] Time a new connection has to send its `join`. Default 10000.
 * @property {(line: string) => void} [log] Receives one line per notable event. Default: nothing.
 * @property {number} [maxLogBytes] Size at which a room stops logging its turns (it plays on, but can no longer be
 *   joined: `full`). Counted in characters of JSON. Default 16 MiB.
 * @property {number} [maxPayload] Largest message accepted, in bytes. Default 262144 (see ws.mjs).
 * @property {number} [bytesPerSec] How much one connection may send, in characters a second, once its allowance is
 *   used up. Default 131072.
 * @property {number} [byteBurst] The allowance itself: characters one connection may send at once. Default 1 MiB,
 *   four of the largest messages. What goes over either limit is dropped, like messages over the message rate.
 * @property {number} [pingMs] Keepalive interval. Default 20000 (see ws.mjs).
 */

/**
 * @typedef {object} Client
 * @property {import('./ws.mjs').WsConnection} conn
 * @property {number} id Player id within the room; 0 until joined.
 * @property {string} name
 * @property {Room | null} room Null until joined.
 * @property {boolean} gone Left, was kicked, or the relay closed: nothing more is taken from this connection.
 * @property {number} tokens Rate limit bucket, in messages.
 * @property {number} bytes Rate limit bucket, in characters.
 * @property {number} refilledAt When the buckets were last refilled (performance.now()).
 * @property {number} cursorAt When a cursor message of this client was last relayed.
 * @property {number} slack Bytes the welcome left queued; they do not count as falling behind.
 * @property {NodeJS.Timeout | null} joinTimer
 */

/**
 * @typedef {object} Room
 * @property {string} name
 * @property {Map<number, Client>} clients Connected players by id, in the order they joined.
 * @property {number} nextId Ids start at 1 and are never reused while the room exists.
 * @property {number | null} host Id of the host; null while the room is empty.
 * @property {boolean} started
 * @property {number | null} seed Last lobby seed, then the seed the game was started with.
 * @property {object | null} opts Options the game was started with.
 * @property {number} turn Number of the last turn issued, -1 before the first.
 * @property {string[]} pending Commands for the next turn, each the JSON text of `[by, c]`.
 * @property {string[]} log Every non-empty turn so far, each the JSON text of `[n, [[by, c], ...]]`.
 * @property {number} logBytes
 * @property {boolean} logFull The log outgrew `maxLogBytes` and was dropped.
 * @property {Map<number, {h: string, flagged: boolean}>} hashes First state hash reported for each recent turn.
 * @property {boolean} ticking The turn clock is running.
 * @property {number} due When the next turn is due (performance.now()).
 * @property {NodeJS.Timeout | null} timer
 * @property {NodeJS.Timeout | null} graceTimer Deletes the room when it has stayed empty.
 */

/** Strip control characters, then trim. @param {string} text */
function clean(text) {
  return text.replace(CONTROL_RE, '').trim();
}

/** @param {unknown} seed */
function validSeed(seed) {
  return Number.isInteger(seed) && seed >= 1 && seed <= MAX_SEED;
}

/** A timer length from an option. @param {unknown} value @param {number} fallback */
function duration(value, fallback) {
  return typeof value === 'number' && value >= 0 ? Math.min(value, MAX_TIMER_MS) : fallback;
}

/** A count from an option. @param {unknown} value @param {number} fallback */
function count(value, fallback) {
  return typeof value === 'number' && value >= 0 ? Math.floor(value) : fallback;
}

/**
 * Does the Origin header name the very host (and port) the request was sent to?
 * @param {string} origin
 * @param {string | undefined} host The request's Host header.
 */
function sameHost(origin, host) {
  if (typeof host !== 'string') return false;
  let url;
  try {
    url = new URL(origin);
  } catch {
    return false; // "null", or not a URL at all
  }
  const to = host.trim().toLowerCase();
  if (url.host === to) return true;
  // URL drops a scheme's default port; a Host header may spell it out.
  const port = url.protocol === 'https:' ? ':443' : url.protocol === 'http:' ? ':80' : null;
  return port !== null && url.port === '' && url.host + port === to;
}

/**
 * Attach a relay to an HTTP server. Upgrade requests for any other path are left alone, for other listeners.
 *
 * @param {import('node:http').Server} httpServer
 * @param {RelayOptions} [opts]
 * @returns {{ close(): void, rooms: Map<string, Room> }}
 */
export function attachRelay(httpServer, opts = {}) {
  const path = typeof opts.path === 'string' ? opts.path : '/relay';
  const tickMs = Math.max(1, duration(opts.tickMs, 100));
  const maxPlayers = count(opts.maxPlayers, 10);
  const maxRooms = count(opts.maxRooms, 32);
  const emptyGraceMs = duration(opts.emptyGraceMs, 120000);
  const joinTimeoutMs = duration(opts.joinTimeoutMs, 10000);
  const maxLogBytes = typeof opts.maxLogBytes === 'number' && opts.maxLogBytes >= 0 ? opts.maxLogBytes : 16 * 1024 * 1024;
  const bytesPerSec = count(opts.bytesPerSec, 128 * 1024);
  const byteBurst = count(opts.byteBurst, 1024 * 1024);
  const wsOptions = { maxPayload: opts.maxPayload, pingMs: opts.pingMs };

  /** @type {Map<string, Room>} */
  const rooms = new Map();
  /** @type {Set<Client>} Every connection that is still being served, joined or not. */
  const clients = new Set();
  let closed = false;

  /** @param {string} line */
  function say(line) {
    try {
      if (typeof opts.log === 'function') opts.log(`relay: ${line}`);
    } catch { /* a broken logger is not our problem */ }
  }

  /** Nothing may throw out of an event handler: report and carry on. @param {unknown} err */
  function report(err) {
    say(`internal error: ${err instanceof Error ? err.stack : String(err)}`);
  }

  // ---- sending ----

  /** Has this connection fallen too far behind? What its welcome left queued is not held against it. @param {Client} client */
  function congested(client) {
    const queued = client.conn.bufferedAmount;
    if (queued < client.slack) client.slack = queued;
    return queued - client.slack > MAX_BUFFERED;
  }

  /**
   * Send one message to everybody in a room, in the same order for all of them.
   * @param {Room} room
   * @param {string} text
   * @param {Client | null} [except]
   */
  function sendAll(room, text, except = null) {
    /** @type {Client[] | null} */
    let slow = null;
    for (const client of room.clients.values()) {
      if (client === except) continue;
      client.conn.send(text);
      if (congested(client)) (slow ??= []).push(client);
    }
    // Only now, so that the roster update this causes comes after `text` for every remaining player.
    if (slow !== null) {
      for (const client of slow) {
        say(`${room.name}: #${client.id} ${client.name} cannot keep up, closing`);
        kick(client, 4002);
      }
    }
  }

  /** @param {Room} room */
  function roster(room) {
    return Array.from(room.clients.values(), (c) => ({ id: c.id, name: c.name, color: (c.id - 1) % 10 }));
  }

  /** @param {Room} room */
  function sendRoster(room) {
    sendAll(room, JSON.stringify({ t: 'players', host: room.host, players: roster(room) }));
  }

  // ---- the turn clock ----

  /** @param {Room} room */
  function issueTurn(room) {
    room.turn++;
    let text = `{"t":"turn","n":${room.turn}`;
    if (room.pending.length > 0) {
      const cmds = room.pending.join(',');
      room.pending = [];
      text += `,"c":[${cmds}]`;
      if (!room.logFull) {
        const entry = `[${room.turn},[${cmds}]]`;
        room.log.push(entry);
        room.logBytes += entry.length;
        if (room.logBytes > maxLogBytes) {
          room.logFull = true;
          room.log = [];
          say(`${room.name}: turn log over ${maxLogBytes} bytes dropped, the room can no longer be joined`);
        }
      }
    }
    sendAll(room, `${text}}`);
  }

  /** @param {Room} room */
  function armClock(room) {
    room.timer = setTimeout(onClock, Math.max(0, room.due - performance.now()), room);
    room.timer.unref();
  }

  /**
   * Turns are due at fixed times, so a late timer does not slow the game down: it is made up for, a few turns at most.
   * @param {Room} room
   */
  function onClock(room) {
    room.timer = null;
    try {
      const now = performance.now();
      let issued = 0;
      do {
        issueTurn(room); // may empty the room (a player too slow to keep up), which stops the clock
        room.due += tickMs;
        issued++;
      } while (room.ticking && room.due <= now && issued < MAX_CATCH_UP);
      if (room.due <= now) room.due = now + tickMs; // too far behind: let the backlog go
    } catch (err) {
      report(err);
      room.due = performance.now() + tickMs;
    }
    if (room.ticking && room.timer === null) armClock(room);
  }

  /** Run the clock of a started room that has somebody in it. @param {Room} room */
  function startClock(room) {
    if (closed || room.ticking || !room.started || room.clients.size === 0) return;
    room.ticking = true;
    room.due = performance.now() + tickMs;
    armClock(room);
  }

  /** @param {Room} room */
  function stopClock(room) {
    room.ticking = false;
    if (room.timer !== null) clearTimeout(room.timer);
    room.timer = null;
  }

  // ---- rooms and players ----

  /** @param {Room} room */
  function removeRoom(room) {
    stopClock(room);
    if (room.graceTimer !== null) clearTimeout(room.graceTimer);
    room.graceTimer = null;
    if (rooms.get(room.name) !== room) return;
    rooms.delete(room.name);
    say(`${room.name}: room deleted`);
  }

  /** Take a client out of its room, if it is in one. Safe to call more than once. @param {Client} client */
  function leave(client) {
    if (client.gone) return;
    client.gone = true;
    if (client.joinTimer !== null) clearTimeout(client.joinTimer);
    client.joinTimer = null;
    clients.delete(client);
    const room = client.room;
    if (room === null) return;
    room.clients.delete(client.id);
    say(`${room.name}: #${client.id} ${client.name} left`);
    if (room.clients.size === 0) {
      room.host = null;
      stopClock(room); // turn numbers do not advance while nobody is there
      if (room.logFull) {
        removeRoom(room); // nobody could come back to it
      } else {
        room.graceTimer = setTimeout(() => {
          room.graceTimer = null;
          try {
            if (room.clients.size === 0) removeRoom(room);
          } catch (err) {
            report(err);
          }
        }, emptyGraceMs);
        room.graceTimer.unref();
      }
      return;
    }
    if (room.host === client.id) room.host = room.clients.keys().next().value ?? null; // lowest id still connected
    sendRoster(room);
  }

  /** @param {Client} client @param {number} code */
  function kick(client, code) {
    leave(client);
    client.conn.close(code);
  }

  /** Refuse a join. @param {Client} client @param {'version' | 'room' | 'name' | 'full'} code */
  function refuse(client, code) {
    client.conn.send(JSON.stringify({ t: 'error', code }));
    kick(client, 4000);
  }

  /** @param {Client} client @param {any} msg */
  function join(client, msg) {
    if (msg.v !== PROTOCOL) return refuse(client, 'version');
    if (typeof msg.room !== 'string' || !ROOM_RE.test(msg.room)) return refuse(client, 'room');
    const name = typeof msg.name === 'string' ? clean(msg.name) : '';
    if (name.length < 1 || name.length > 20) return refuse(client, 'name');
    let room = rooms.get(msg.room);
    if (room === undefined ? rooms.size >= maxRooms : room.clients.size >= maxPlayers || room.logFull) {
      return refuse(client, 'full');
    }
    if (room === undefined) {
      room = {
        name: msg.room, clients: new Map(), nextId: 1, host: null, started: false, seed: null, opts: null,
        turn: -1, pending: [], log: [], logBytes: 0, logFull: false, hashes: new Map(),
        ticking: false, due: 0, timer: null, graceTimer: null,
      };
      rooms.set(room.name, room);
      say(`${room.name}: room created`);
    }
    if (room.graceTimer !== null) clearTimeout(room.graceTimer);
    room.graceTimer = null;
    if (client.joinTimer !== null) clearTimeout(client.joinTimer);
    client.joinTimer = null;

    client.id = room.nextId++;
    client.name = name;
    client.room = room;
    room.clients.set(client.id, client);
    if (room.host === null) room.host = client.id;
    say(`${room.name}: #${client.id} ${name} joined`);

    // The welcome and the turn stream fit together: `turn` is the last turn issued, `log` holds every non-empty
    // turn up to it, and the next turn this client is sent is `turn + 1`.
    const welcome = JSON.stringify({
      t: 'welcome', you: client.id, room: room.name, host: room.host, players: roster(room),
      started: room.started, seed: room.seed, opts: room.opts, turn: room.turn, tickMs,
    });
    client.conn.send(`${welcome.slice(0, -1)},"log":[${room.log.join(',')}]}`);
    client.slack = client.conn.bufferedAmount; // a long log may take a while to drain; that is not being slow
    sendRoster(room);
    startClock(room); // a started room that stood empty picks up where it stopped
  }

  /** @param {Client} client @param {Room} room @param {any} msg */
  function onHash(client, room, msg) {
    const { turn, h } = msg;
    if (!Number.isSafeInteger(turn) || typeof h !== 'string' || h.length > 64) return;
    const seen = room.hashes.get(turn);
    if (seen === undefined) {
      if (room.hashes.size >= HASH_TURNS) { // keep the most recent turns only
        let oldest = Infinity;
        for (const n of room.hashes.keys()) if (n < oldest) oldest = n;
        if (turn < oldest) return;
        room.hashes.delete(oldest);
      }
      room.hashes.set(turn, { h, flagged: false });
    } else if (seen.h !== h && !seen.flagged) {
      seen.flagged = true;
      say(`${room.name}: desync at turn ${turn}, reported by #${client.id}`);
      sendAll(room, JSON.stringify({ t: 'desync', turn }));
    }
  }

  /** @param {Client} client @param {string} text */
  function onMessage(client, text) {
    if (client.gone) return;
    const now = performance.now();
    const waited = now - client.refilledAt;
    client.refilledAt = now;
    client.tokens = Math.min(RATE_BURST, client.tokens + waited * (RATE_PER_SEC / 1000));
    client.bytes = Math.min(byteBurst, client.bytes + waited * (bytesPerSec / 1000));
    // Over a limit: dropped. Two limits, because commands are opaque and may be large: the count alone would let one
    // connection put hundreds of the largest messages into a single turn, which every player then has to be sent.
    if (client.tokens < 1 || client.bytes < text.length) return;
    client.tokens -= 1;
    client.bytes -= text.length;

    let msg = null;
    try {
      msg = JSON.parse(text);
    } catch { /* not JSON: ignored like any other unknown message */ }
    const type = msg !== null && typeof msg === 'object' && typeof msg.t === 'string' ? msg.t : null;

    const room = client.room;
    if (room === null) { // the first message has to be a join
      if (type === 'join') join(client, msg);
      else kick(client, 4001);
      return;
    }

    switch (type) {
      case 'cmd': {
        // Opaque to the relay. Serialised on arrival, so that nothing a client sends can make a turn fail later.
        if (!room.started || msg.c === undefined) return;
        let json;
        try {
          json = JSON.stringify(msg.c);
        } catch {
          return; // nested too deeply to be written out again: dropped
        }
        room.pending.push(`[${client.id},${json}]`);
        return;
      }
      case 'hash':
        onHash(client, room, msg);
        return;
      case 'cursor': {
        const { x, z } = msg;
        if (!Number.isFinite(x) || !Number.isFinite(z) || now - client.cursorAt < CURSOR_GAP_MS) return;
        client.cursorAt = now;
        sendAll(room, JSON.stringify({ t: 'cursor', id: client.id, x, z }), client);
        return;
      }
      case 'mark': {
        const { x, y, z, k } = msg;
        if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return;
        if (typeof k !== 'string' || k.length > 12) return;
        sendAll(room, JSON.stringify({ t: 'mark', id: client.id, x, y, z, k }), client);
        return;
      }
      case 'chat': {
        if (typeof msg.text !== 'string') return;
        const said = clean(msg.text);
        if (said.length < 1 || said.length > 200) return;
        sendAll(room, JSON.stringify({ t: 'chat', from: client.id, name: client.name, text: said }));
        return;
      }
      case 'lobby':
        if (room.started || room.host !== client.id || !validSeed(msg.seed)) return;
        room.seed = msg.seed;
        sendAll(room, JSON.stringify({ t: 'lobby', seed: room.seed }));
        return;
      case 'start': {
        if (room.started || room.host !== client.id || !validSeed(msg.seed)) return;
        const options = msg.opts ?? {};
        if (typeof options !== 'object' || Array.isArray(options)) return;
        let optionsJson;
        try {
          optionsJson = JSON.stringify(options);
        } catch {
          return;
        }
        if (optionsJson.length > MAX_OPTS_CHARS) return;
        room.started = true;
        room.seed = msg.seed;
        room.opts = options;
        say(`${room.name}: started by #${client.id} with seed ${room.seed}`);
        sendAll(room, `{"t":"started","seed":${room.seed},"opts":${optionsJson}}`);
        startClock(room);
        return;
      }
      default: // unknown, or a second join
    }
  }

  // ---- connections ----

  /**
   * @param {import('node:http').IncomingMessage} req
   * @param {import('node:net').Socket} socket
   * @param {Buffer} head
   */
  function onUpgrade(req, socket, head) {
    const url = typeof req.url === 'string' ? req.url : '';
    const query = url.indexOf('?');
    if ((query < 0 ? url : url.slice(0, query)) !== path) return; // not ours: the socket is not touched
    try {
      const origin = req.headers.origin;
      if (origin !== undefined && !sameHost(origin, req.headers.host)) {
        refuseUpgrade(socket, 403);
        return;
      }
      const conn = acceptWebSocket(req, socket, head, wsOptions);
      if (conn === null) return;
      /** @type {Client} */
      const client = {
        conn, id: 0, name: '', room: null, gone: false,
        tokens: RATE_BURST, bytes: byteBurst, refilledAt: performance.now(), cursorAt: -Infinity, slack: 0, joinTimer: null,
      };
      clients.add(client);
      conn.onmessage = (text) => {
        try {
          onMessage(client, text);
        } catch (err) {
          report(err);
        }
      };
      conn.onclose = () => {
        try {
          leave(client);
        } catch (err) {
          report(err);
        }
      };
      client.joinTimer = setTimeout(() => {
        client.joinTimer = null;
        try {
          kick(client, 4001);
        } catch (err) {
          report(err);
        }
      }, joinTimeoutMs);
      client.joinTimer.unref();
    } catch (err) {
      report(err);
      socket.destroy();
    }
  }

  httpServer.on('upgrade', onUpgrade);

  return {
    rooms,
    /** Stop all timers, close every connection (1001) and stop listening for upgrades. */
    close() {
      if (closed) return;
      closed = true;
      httpServer.off('upgrade', onUpgrade);
      for (const room of rooms.values()) {
        stopClock(room);
        if (room.graceTimer !== null) clearTimeout(room.graceTimer);
        room.graceTimer = null;
        room.clients.clear();
      }
      rooms.clear();
      for (const client of clients) {
        client.gone = true;
        if (client.joinTimer !== null) clearTimeout(client.joinTimer);
        client.joinTimer = null;
        try {
          client.conn.close(1001, 'relay closed');
        } catch (err) {
          report(err);
        }
      }
      clients.clear();
    },
  };
}
