#!/usr/bin/env node
/**
 * Tidehold on one port: the built game (dist/) and the relay that shared play talks to (/relay).
 *
 *   npm run build
 *   node server/serve.mjs
 *
 * Node's own modules only, so a deployment needs this folder, dist/ and Node 20 or newer: there is nothing to install.
 * The game is read into memory once, compressed, and served from there; the folder is never touched again, and a path
 * that is not one of its files is simply not found.
 *
 * Settings, all optional, from the environment:
 *
 *   PORT          port to listen on                                          8080
 *   HOST          address to listen on                                       0.0.0.0
 *   ROOT          folder that holds the built game                           ../dist, seen from this file
 *   MOUNT         folder of a site the game is served under, such as /tidehold. Default: none, the root of the port.
 *                 Leave it out behind a proxy that takes the folder off the path itself.
 *   MAX_ROOMS     holds that may exist at once                               16
 *   MAX_PLAYERS   players in one hold                                        10
 *   MAX_LOG_MIB   megabytes of orders kept per hold, for those who join late 8
 *   MAX_SOCKETS   connections open at once, of every kind                    400
 *   RELAY_LOG     "all" prints who joins and leaves (names included). Default: only what went wrong.
 *
 * The limits are meant for the open internet: sixteen holds of eight megabytes each fit in a small container with
 * room to spare, and nobody's name or hold is written down unless asked for.
 */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, extname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliCompress, constants as zlib, gzipSync } from 'node:zlib';
import { attachRelay } from './relay.mjs';
import { refuseUpgrade } from './ws.mjs';

const MIB = 1024 * 1024;
const here = dirname(fileURLToPath(import.meta.url));

/** A whole number from the environment, within bounds. @param {string} name @param {number} fallback @param {number} min @param {number} max */
function setting(name, fallback, min, max) {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === '') return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    console.error(`tidehold: ${name} has to be a whole number from ${min} to ${max}, not "${raw}"`);
    process.exit(2);
  }
  return value;
}

const PORT = setting('PORT', 8080, 0, 65535);
const HOST = process.env.HOST || '0.0.0.0';
const ROOT = resolve(process.env.ROOT || join(here, '..', 'dist'));
const MAX_ROOMS = setting('MAX_ROOMS', 16, 1, 1000);
const MAX_PLAYERS = setting('MAX_PLAYERS', 10, 1, 100);
const MAX_LOG_MIB = setting('MAX_LOG_MIB', 8, 1, 1024);
const MAX_SOCKETS = setting('MAX_SOCKETS', 400, 8, 100000);
const RELAY_LOG = process.env.RELAY_LOG === 'all';

/** '' for the root of the port, or '/folder' (no slash at the end). */
const MOUNT = (process.env.MOUNT || '').trim().replace(/\/+$/, '');
if (MOUNT !== '' && !/^(\/[A-Za-z0-9_-]+)+$/.test(MOUNT)) {
  console.error(`tidehold: MOUNT has to look like /tidehold, not "${process.env.MOUNT}"`);
  process.exit(2);
}

// ---- the game's files, read once -------------------------------------------------------------------------------

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.wasm': 'application/wasm',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};
/** Worth compressing: text of every kind. Pictures and fonts already are. */
const SQUEEZES = new Set(['.html', '.js', '.mjs', '.css', '.json', '.map', '.txt', '.svg', '.wasm', '.webmanifest']);

/**
 * @typedef {object} Served
 * @property {string} type
 * @property {string} cache
 * @property {string} tag
 * @property {Buffer} plain
 * @property {Buffer | null} gzip
 * @property {Buffer | null} br
 */

/** @type {Map<string, Served>} By the path it is asked for, such as /assets/index-1a2b3c.js. */
const files = new Map();
let total = 0;

/** @param {string} dir */
function take(dir) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      take(full);
      continue;
    }
    if (!stat.isFile() || name.startsWith('.')) continue;
    const plain = readFileSync(full);
    const ext = extname(name).toLowerCase();
    const path = `/${relative(ROOT, full).split(sep).join('/')}`;
    /** @type {Served} */
    const file = {
      type: TYPES[ext] ?? 'application/octet-stream',
      // The bundler names what it writes into assets/ after its contents: such a file never changes under its name.
      // Everything else, the page above all, is asked about again each time (and usually answered "not changed").
      cache: path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
      tag: createHash('sha256').update(plain).digest('base64url').slice(0, 22),
      plain,
      gzip: null,
      br: null,
    };
    if (SQUEEZES.has(ext) && plain.length > 1024) {
      const gzip = gzipSync(plain, { level: 9 });
      if (gzip.length < plain.length * 0.9) file.gzip = gzip;
      // The better squeeze takes a few seconds on the big file: done on the side, used once it is there.
      brotliCompress(plain, { params: { [zlib.BROTLI_PARAM_QUALITY]: 10, [zlib.BROTLI_PARAM_SIZE_HINT]: plain.length } }, (err, br) => {
        if (!err && br.length < plain.length * 0.9) file.br = br;
      });
    }
    files.set(path, file);
    total += plain.length;
  }
}

try {
  take(ROOT);
} catch (err) {
  console.error(`tidehold: cannot read the built game in ${ROOT}: ${err instanceof Error ? err.message : err}`);
  process.exit(2);
}
if (!files.has('/index.html')) {
  console.error(`tidehold: there is no index.html in ${ROOT}. Build the game first: npm run build`);
  process.exit(2);
}

// ---- answering -------------------------------------------------------------------------------------------------

/** @param {import('node:http').ServerResponse} res @param {number} status @param {string} text @param {Record<string, string>} [headers] */
function say(res, status, text, headers = {}) {
  const body = Buffer.from(`${text}\n`);
  res.writeHead(status, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...headers,
  });
  res.end(res.req.method === 'HEAD' ? undefined : body);
}

/** @param {import('node:http').IncomingMessage} req @param {import('node:http').ServerResponse} res */
function answer(req, res) {
  const url = typeof req.url === 'string' ? req.url : '';
  const mark = url.indexOf('?');
  const query = mark < 0 ? '' : url.slice(mark);
  let path;
  try {
    path = decodeURIComponent(mark < 0 ? url : url.slice(0, mark));
  } catch {
    return say(res, 400, 'That address cannot be read.');
  }

  // For whatever keeps watch over this server: answers as long as it is up, wherever the game is mounted.
  if (path === '/healthz') return say(res, 200, 'ok');

  if (MOUNT !== '') {
    if (path === MOUNT) return say(res, 302, 'The game is one step further in.', { Location: `${MOUNT}/${query}` });
    if (!path.startsWith(`${MOUNT}/`)) return say(res, 404, 'Nothing here.');
    path = path.slice(MOUNT.length);
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return say(res, 405, 'This server only hands out the game.', { Allow: 'GET, HEAD', Connection: 'close' });
  }

  const file = files.get(path === '/' ? '/index.html' : path);
  if (file === undefined) return say(res, 404, 'Nothing here.');

  const accepts = String(req.headers['accept-encoding'] ?? '');
  const coding = file.br !== null && /\bbr\b/.test(accepts) ? 'br' : file.gzip !== null && /\bgzip\b/.test(accepts) ? 'gzip' : '';
  const body = coding === 'br' ? file.br : coding === 'gzip' ? file.gzip : file.plain;
  const tag = `"${file.tag}${coding === '' ? '' : `-${coding}`}"`;
  /** @type {Record<string, string | number>} */
  const headers = { ETag: tag, 'Cache-Control': file.cache, 'X-Content-Type-Options': 'nosniff' };
  if (file.gzip !== null) headers.Vary = 'Accept-Encoding';

  const known = req.headers['if-none-match'];
  if (typeof known === 'string' && known.split(',').some((t) => t.trim().replace(/^W\//, '') === tag)) {
    res.writeHead(304, headers);
    res.end();
    return;
  }
  headers['Content-Type'] = file.type;
  headers['Content-Length'] = body.length;
  if (coding !== '') headers['Content-Encoding'] = coding;
  res.writeHead(200, headers);
  res.end(req.method === 'HEAD' ? undefined : body);
}

const server = createServer((req, res) => {
  try {
    answer(req, res);
  } catch (err) {
    console.error(`tidehold: internal error: ${err instanceof Error ? err.stack : err}`);
    if (res.headersSent) res.destroy();
    else say(res, 500, 'Something went wrong here.');
  }
});
// Everything open at once, pages and players together, so that no flood of connections can take the machine's memory.
server.maxConnections = MAX_SOCKETS;
// A proxy in front keeps its connections for reuse; this server must not be the one that closes them first.
server.keepAliveTimeout = 125000;

// ---- the relay -------------------------------------------------------------------------------------------------

const relayPath = `${MOUNT}/relay`;
const relay = attachRelay(server, {
  path: relayPath,
  maxRooms: MAX_ROOMS,
  maxPlayers: MAX_PLAYERS,
  maxLogBytes: MAX_LOG_MIB * MIB,
  log: (line) => {
    if (RELAY_LOG || line.includes('internal error')) console.log(`tidehold: ${line}`);
  },
});
// The relay leaves a WebSocket request for any other path alone; nobody else here wants it either.
server.on('upgrade', (req, socket) => {
  const url = typeof req.url === 'string' ? req.url : '';
  const mark = url.indexOf('?');
  if ((mark < 0 ? url : url.slice(0, mark)) !== relayPath) refuseUpgrade(socket, 404);
});

// How busy it is, without names: printed when it has changed, at most every ten minutes.
let lastCount = '';
const counting = setInterval(() => {
  let players = 0;
  for (const room of relay.rooms.values()) players += /** @type {{clients: Map<number, unknown>}} */ (room).clients.size;
  const count = `${relay.rooms.size} hold${relay.rooms.size === 1 ? '' : 's'}, ${players} player${players === 1 ? '' : 's'}`;
  if (count !== lastCount) console.log(`tidehold: ${count}`);
  lastCount = count;
}, 600000);
counting.unref();

// ---- up and down -----------------------------------------------------------------------------------------------

server.on('error', (err) => {
  console.error(`tidehold: cannot listen on ${HOST}:${PORT}: ${err.message}`);
  process.exit(1);
});
server.listen(PORT, HOST, () => {
  const at = server.address();
  const port = at !== null && typeof at === 'object' ? at.port : PORT;
  console.log(
    `tidehold: ${files.size} files (${(total / MIB).toFixed(1)} MB) from ${ROOT}, at http://${HOST}:${port}${MOUNT}/ ` +
      `with the relay at ${relayPath}; up to ${MAX_ROOMS} holds of ${MAX_PLAYERS}`,
  );
});

let stopping = false;
/** @param {string} why */
function stop(why) {
  if (stopping) return;
  stopping = true;
  console.log(`tidehold: ${why}, closing`);
  relay.close(); // every player is told the relay is going (1001)
  server.close(() => process.exit(0));
  server.closeIdleConnections();
  setTimeout(() => process.exit(0), 3000).unref(); // whatever is still open by then goes with the process
}
process.on('SIGTERM', () => stop('asked to stop'));
process.on('SIGINT', () => stop('interrupted'));
process.on('uncaughtException', (err) => {
  console.error(`tidehold: uncaught: ${err instanceof Error ? err.stack : err}`);
  process.exit(1);
});
