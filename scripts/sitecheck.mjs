#!/usr/bin/env node
// Checks a served copy of Tidehold from the outside: the page, every file it names, and the relay behind it.
//
//   npm run sitecheck -- http://localhost:8080/              (node server/serve.mjs)
//   npm run sitecheck -- https://example.org/tidehold/       (a deployment, through its proxy)
//   npm run sitecheck -- https://example.org/tidehold/ --commit 50ee2e4 --wait 300
//
// A copy that CI published says which commit of main it was built from (version.json). With --commit the check
// fails unless it is that build, and with --wait it first gives the copy that many seconds to become it: that is how
// CI finds out whether a site that fetches the game by itself has taken the new build.
//
// It only reads, except for one thing: it opens a hold with a random name, plays a few turns in it with two
// connections, and leaves. Exits 1 if anything is wrong. Needs the built-in WebSocket client: Node 22, or Node 21
// with --experimental-websocket, which the npm script passes.
import { randomBytes } from 'node:crypto';
import http from 'node:http';
import https from 'node:https';
import { PROTOCOL } from '../server/relay.mjs';

const given = process.argv[2];
if (!given || !/^https?:\/\//.test(given)) {
  console.error('Say where the game is served: npm run sitecheck -- https://example.org/tidehold/');
  process.exit(2);
}
if (typeof globalThis.WebSocket !== 'function') {
  console.error('sitecheck needs the built-in WebSocket client: run it with npm run sitecheck (node --experimental-websocket).');
  process.exit(2);
}
const base = new URL(given.endsWith('/') ? given : `${given}/`);
base.hash = '';
base.search = '';
const TIMEOUT = 15000;

const flags = process.argv.slice(3);
/** The word after a flag, or null when the flag is not given. @param {string} name */
const flag = (name) => (flags.includes(name) ? flags[flags.indexOf(name) + 1] ?? '' : null);
const wanted = flag('--commit');
const patience = Number(flag('--wait') ?? 0);
if ((wanted !== null && !/^[0-9a-f]{7,40}$/.test(wanted)) || !Number.isFinite(patience) || patience < 0) {
  console.error('--commit takes a commit (seven letters of it or more), and --wait a number of seconds.');
  process.exit(2);
}

let failures = 0;
/** @param {boolean} good @param {string} what @param {string} [detail] */
function report(good, what, detail = '') {
  if (!good) failures++;
  console.log(`${good ? 'ok  ' : 'FAIL'}  ${what}${detail ? `  (${detail})` : ''}`);
}

/** @param {string | URL} url @param {RequestInit} [init] */
function get(url, init = {}) {
  return fetch(url, { signal: AbortSignal.timeout(TIMEOUT), ...init });
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Ask for a WebSocket by hand, to be able to name any Origin: the status the server answers with. */
function upgradeStatus(url, origin) {
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    const lib = target.protocol === 'https:' ? https : http;
    const headers = {
      Connection: 'Upgrade',
      Upgrade: 'websocket',
      'Sec-WebSocket-Version': '13',
      'Sec-WebSocket-Key': randomBytes(16).toString('base64'),
    };
    if (origin) headers.Origin = origin;
    const req = lib.request(target, { headers, timeout: TIMEOUT });
    req.on('upgrade', (res, socket) => {
      socket.destroy();
      resolve(res.statusCode);
    });
    req.on('response', (res) => {
      res.resume();
      resolve(res.statusCode);
    });
    req.on('timeout', () => req.destroy(new Error('no answer in time')));
    req.on('error', reject);
    req.end();
  });
}

/** One player on the relay: everything it is sent, in order. */
class Seat {
  /** @param {string} url @param {string} name */
  constructor(url, name) {
    this.name = name;
    /** @type {any[]} */
    this.inbox = [];
    this.read = 0;
    this.closed = null;
    this.ws = new WebSocket(url);
    this.opened = new Promise((resolve, reject) => {
      this.ws.addEventListener('open', () => resolve(this));
      this.ws.addEventListener('error', () => reject(new Error(`${name} could not connect to ${url}`)));
    });
    this.ws.addEventListener('close', (event) => {
      this.closed = event.code;
    });
    this.ws.addEventListener('message', (event) => {
      try {
        this.inbox.push(JSON.parse(String(event.data)));
      } catch {
        this.inbox.push({ t: 'not-json' });
      }
    });
  }

  send(message) {
    this.ws.send(JSON.stringify(message));
  }

  /** The next message not looked at yet that satisfies the test. @param {(m: any) => boolean} wanted @param {string} what */
  async next(wanted, what, ms = TIMEOUT) {
    const t0 = Date.now();
    for (;;) {
      while (this.read < this.inbox.length) {
        const message = this.inbox[this.read++];
        if (wanted(message)) return message;
      }
      if (this.closed !== null) throw new Error(`${this.name}: the line closed (${this.closed}) while waiting for ${what}`);
      if (Date.now() - t0 > ms) throw new Error(`${this.name}: no ${what} within ${ms} ms`);
      await sleep(5);
    }
  }

  close() {
    try {
      this.ws.close();
    } catch { /* already closed */ }
  }
}

/** Which build the copy says it is, and whether it is the one asked for. */
async function version() {
  const read = async () => {
    try {
      const res = await get(new URL('version.json', base));
      const said = res.status === 200 ? await res.json() : (await res.arrayBuffer(), null);
      return said && typeof said.commit === 'string' ? said : null;
    } catch {
      return null; // not there, not JSON, or the site is changing over this very moment
    }
  };
  let said = await read();
  const t0 = Date.now();
  while (wanted && !(said && said.commit.startsWith(wanted)) && Date.now() - t0 < patience * 1000) {
    await sleep(5000);
    said = await read();
  }
  const waited = Math.round((Date.now() - t0) / 1000);
  const says = said ? `it says ${said.commit.slice(0, 7)}, built ${said.built ?? 'at a time it does not give'}` : 'it does not say which build it is';
  if (wanted) report(said !== null && said.commit.startsWith(wanted), `it is the build of ${wanted.slice(0, 7)}`, `${says}${waited >= 5 ? `, after ${waited} s` : ''}`);
  else console.log(`      ${says}${said ? '' : ' (no version.json: a build made by hand)'}`);
}

async function page() {
  // A folder of a site is usually typed without its last slash; the addresses in the page only work with it.
  if (base.pathname !== '/') {
    const bare = new URL(base.href.slice(0, -1));
    const res = await get(bare, { redirect: 'manual' });
    const to = res.headers.get('location');
    const lands = to !== null && new URL(to, bare).href === base.href;
    report(res.status >= 301 && res.status <= 308 && lands, `${bare.pathname} sends the browser on to ${base.pathname}`, `${res.status} ${to ?? 'no Location'}`);
  }

  const res = await get(base);
  const html = await res.text();
  const type = res.headers.get('content-type') ?? '';
  report(res.status === 200 && type.startsWith('text/html'), `the page answers at ${base.href}`, `${res.status} ${type}`);
  report(html.includes('<title>Tidehold</title>'), 'it is the game\'s page');
  const cache = res.headers.get('cache-control') ?? '';
  report(!/immutable|max-age=[1-9]/.test(cache), 'the page itself is not kept by browsers, so a new version shows at once', cache || 'no Cache-Control');

  /** @type {{address: string, kind: 'script' | 'style'}[]} */
  const named = [];
  for (const m of html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g)) named.push({ address: m[1], kind: 'script' });
  for (const m of html.matchAll(/<link\b[^>]*\brel="stylesheet"[^>]*\bhref="([^"]+)"/g)) named.push({ address: m[1], kind: 'style' });
  report(named.some((f) => f.kind === 'script') && named.some((f) => f.kind === 'style'), 'the page names its script and its style sheet', `${named.length} files`);

  for (const file of named) {
    const url = new URL(file.address, base);
    const inside = url.href.startsWith(base.href);
    const got = await get(url);
    const body = Buffer.from(await got.arrayBuffer());
    const kind = got.headers.get('content-type') ?? '';
    const right = file.kind === 'script' ? /javascript/.test(kind) : /css/.test(kind);
    const packed = got.headers.get('content-encoding') ?? 'not compressed';
    report(
      inside && got.status === 200 && right && body.length > 1000,
      `${file.address} is served from the game's own folder`,
      `${got.status} ${kind}, ${(body.length / 1024).toFixed(0)} kB, ${packed}, ${got.headers.get('cache-control') ?? 'no Cache-Control'}`,
    );
  }

  const missing = await get(new URL('assets/no-such-file.js', base));
  await missing.arrayBuffer();
  report(missing.status === 404, 'a file that does not exist is not found (and is not answered with the page)', String(missing.status));
}

async function relay() {
  const address = new URL('relay', base);
  const sameOrigin = base.origin;
  const own = await upgradeStatus(address, sameOrigin);
  report(own === 101, `the relay accepts a connection from the game's own page at ${address.pathname}`, String(own));
  const foreign = await upgradeStatus(address, 'https://elsewhere.example');
  report(foreign === 403, 'the relay refuses a page from another site', String(foreign));

  address.protocol = address.protocol === 'https:' ? 'wss:' : 'ws:';
  const hold = `check-${randomBytes(6).toString('hex')}`;
  const ann = await new Seat(address.href, 'first player').opened;
  ann.send({ t: 'join', room: hold, name: 'sitecheck one', v: PROTOCOL });
  const welcome = await ann.next((m) => m.t === 'welcome' || m.t === 'error', 'welcome');
  report(welcome.t === 'welcome' && welcome.you === 1 && welcome.started === false, 'a new hold is opened and its first player is the host', JSON.stringify({ t: welcome.t, code: welcome.code, tickMs: welcome.tickMs }));
  if (welcome.t !== 'welcome') return;

  const bob = await new Seat(address.href, 'second player').opened;
  bob.send({ t: 'join', room: hold, name: 'sitecheck two', v: PROTOCOL });
  await bob.next((m) => m.t === 'welcome', 'welcome');
  const roster = await ann.next((m) => m.t === 'players' && m.players.length === 2, 'the roster of two');
  report(roster.players.map((p) => p.name).join(', ') === 'sitecheck one, sitecheck two', 'a second player joins the same hold and both are on the roster');

  ann.send({ t: 'start', seed: 7 });
  await ann.next((m) => m.t === 'started', 'the start');
  await bob.next((m) => m.t === 'started', 'the start');
  const t0 = Date.now();
  const tenth = await bob.next((m) => m.t === 'turn' && m.n >= 9, 'ten turns');
  const took = Date.now() - t0;
  report(took < 10 * welcome.tickMs + 3000, 'turns arrive at the game\'s pace', `ten turns of ${welcome.tickMs} ms in ${took} ms, last ${tenth.n}`);

  const order = `order-${randomBytes(4).toString('hex')}`;
  bob.send({ t: 'cmd', c: order });
  const carries = (m) => m.t === 'turn' && Array.isArray(m.c) && m.c.some(([by, c]) => by === 2 && c === order);
  const [atAnn, atBob] = await Promise.all([ann.next(carries, 'the order'), bob.next(carries, 'the order')]);
  report(atAnn.n === atBob.n, 'an order reaches both players in the same turn', `turn ${atAnn.n}`);

  ann.close();
  bob.close();
}

async function main() {
  console.log(`Checking Tidehold at ${base.href}`);
  for (const [name, part] of [['version', version], ['page', page], ['relay', relay]]) {
    try {
      await part();
    } catch (err) {
      report(false, `the ${name} check could not be finished`, err instanceof Error ? err.message : String(err));
    }
  }
  console.log(failures === 0 ? '\nAll checks passed.' : `\n${failures} check${failures === 1 ? '' : 's'} failed.`);
  process.exit(failures === 0 ? 0 : 1);
}

main();
