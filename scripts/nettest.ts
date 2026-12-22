// Shared play from end to end, without a browser: a real relay on a local port, and players that
// are the game's own NetSession, each running a whole simulation of its own.
//
//   npm run nettest [seed]
//
// (Node 21 only has a WebSocket client behind --experimental-websocket; the npm script passes it.)
import RAPIER from '@dimforge/rapier3d-compat';
import { createServer, type Server } from 'node:http';
import { attachRelay, type Relay } from '../server/relay.mjs';
import { NetSession, TICKS_PER_TURN, type NetHost } from '../src/net/session';
import type { CmdResult, Command } from '../src/sim/commands';
import { BT, TICK, colOf } from '../src/sim/config';
import { Game } from '../src/sim/game';
import type { PlanCell } from '../src/sim/world';

declare const process: { exit(code: number): never; argv: string[] };

let failures = 0;
function check(name: string, ok: boolean, detail = ''): void {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  - ' + detail : ''}`);
  if (!ok) failures++;
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** Wait until something is so, at most `ms` milliseconds. */
async function until(cond: () => boolean, ms = 4000): Promise<boolean> {
  const t0 = performance.now();
  while (!cond()) {
    if (performance.now() - t0 > ms) return false;
    await sleep(5);
  }
  return true;
}

/** One player: the game's own network session, and what it told the game. */
interface Seat {
  name: string;
  net: NetSession;
  game: Game | null;
  ticks: number;
  paces: [speed: number, paused: boolean, by: number][];
  applied: [by: number, kind: string, n: number][];
  chats: string[];
  marks: number;
  desyncs: number;
  closed: string[];
}

function seat(name: string): Seat {
  const s: Seat = { name, net: null as unknown as NetSession, game: null, ticks: 0, paces: [], applied: [], chats: [], marks: 0, desyncs: 0, closed: [] };
  const host: NetHost = {
    lobby: () => {},
    begin: (seed) => {
      s.game = new Game(seed);
      s.ticks = 0;
      return s.game;
    },
    tick: () => {
      const g = s.game!;
      g.update(TICK);
      g.world.events.length = 0;
      s.ticks++;
    },
    pace: (speed, paused, by) => {
      s.paces.push([speed, paused, by]);
    },
    applied: (by, cmd, r) => {
      s.applied.push([by, cmd.k, r.n]);
    },
    chat: (_from, who, text) => {
      s.chats.push(`${who}: ${text}`);
    },
    mark: () => {
      s.marks++;
    },
    desync: () => {
      s.desyncs++;
    },
    closed: (why) => {
      s.closed.push(why);
    },
  };
  s.net = new NetSession(host);
  return s;
}

interface Stand {
  http: Server;
  relay: Relay;
  port: number;
}

/** A relay of its own on a free local port. */
async function stand(tickMs: number): Promise<Stand> {
  const http = createServer();
  const relay = attachRelay(http, { tickMs });
  await new Promise<void>((done) => http.listen(0, '127.0.0.1', done));
  const at = http.address();
  const port = at && typeof at === 'object' ? at.port : 0;
  return { http, relay, port };
}

/** The session finds the relay where the page came from: say where that is. */
function pageAt(port: number): void {
  (globalThis as unknown as { location: { protocol: string; host: string } }).location = { protocol: 'http:', host: `127.0.0.1:${port}` };
}

/** Run the sessions as the game's frames would, for a while of real time. */
async function frames(seats: Seat[], ms: number): Promise<void> {
  const t0 = performance.now();
  let last = t0;
  for (;;) {
    const now = performance.now();
    if (now - t0 >= ms) return;
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    for (const s of seats) s.net.run(dt);
    await sleep(4);
  }
}

/** Run everything that has arrived, on every seat, until something is so. */
async function drainUntil(seats: Seat[], cond: () => boolean, ms = 60000): Promise<boolean> {
  const t0 = performance.now();
  for (;;) {
    for (const s of seats) s.net.drain();
    if (cond()) return true;
    if (performance.now() - t0 > ms) return false;
    await sleep(4);
  }
}

/** Everyone has run every turn up to the same one, with the game standing still: now the games can be compared. */
async function settle(seats: Seat[]): Promise<void> {
  await drainUntil(seats, () => seats.every((s) => s.net.paused), 20000);
  // Turns keep coming while the game is paused, with no ticks in them: give the last orders time to reach everyone.
  await sleep(120);
  for (const s of seats) s.net.drain();
}

function wall(g: Game, x0: number, z0: number, len: number, height: number): PlanCell[] {
  const out: PlanCell[] = [];
  for (let i = 0; i < len; i++) {
    const H = g.terrain.h[colOf(x0 + i, z0)];
    for (let k = 0; k < height; k++) out.push({ x: x0 + i, y: H + k, z: z0, type: BT.Stone });
  }
  return out;
}

const sums = (seats: Seat[]): string => seats.map((s) => `${s.name} ${s.game!.checksum()} at tick ${s.ticks}`).join(', ');
const same = (seats: Seat[]): boolean => seats.every((s) => s.ticks === seats[0].ticks && s.game!.checksum() === seats[0].game!.checksum());

async function main(): Promise<void> {
  if (typeof WebSocket !== 'function') {
    console.log('nettest needs a WebSocket client: run it with npm run nettest (node --experimental-websocket).');
    process.exit(2);
  }
  await RAPIER.init();
  const seed = Number(process.argv[2] ?? 7);

  // ---- 1. the lobby, and a game at its own pace (turns every 100 ms, as in play) -------------------
  {
    const st = await stand(100);
    pageAt(st.port);
    const a = seat('Ada'), b = seat('Bo');
    a.net.connect('hold-1', 'Ada');
    check('the first to join is in the lobby and hosts', (await until(() => a.net.state === 'lobby')) && a.net.you === 1 && a.net.isHost, `state ${a.net.state}, player ${a.net.you}`);
    b.net.connect('hold-1', 'Bo');
    const both = await until(() => a.net.players.length === 2 && b.net.players.length === 2);
    check('a second player joins the same hold', both && b.net.you === 2 && !b.net.isHost && b.net.host === 1 && a.net.nameOf(2) === 'Bo' && b.net.nameOf(1) === 'Ada', a.net.players.map((p) => `${p.id} ${p.name}`).join(', '));

    a.net.chooseIsland(seed);
    b.net.say('  hello there  ');
    const heard = await until(() => b.net.seed === seed && a.chats.length === 1 && b.chats.length === 1);
    check('the island the host chooses, and what is said, reach everyone', heard && a.chats[0] === 'Bo: hello there', `island ${b.net.seed}, "${a.chats[0]}"`);

    const no = seat('A name that is far too long');
    no.net.connect('hold-1', no.name);
    check('a join the relay refuses says why', (await until(() => no.closed.length === 1)) && no.closed[0] === 'name' && no.net.state === 'off', no.closed.join());

    b.net.begin(seed); // not the host: nothing happens
    await sleep(250);
    check('only the host can begin', a.net.state === 'lobby' && b.net.state === 'lobby');
    a.net.begin(seed);
    const going = await until(() => a.net.active && b.net.active);
    check('the game begins for everyone, on the same island', going && a.game !== null && b.game !== null && a.game !== b.game && a.game.seed === seed && b.game.seed === seed);
    if (!going) throw new Error('the game did not begin');
    const ga = a.game!;
    const bx = ga.world.beacon.x, bz = ga.world.beacon.z;

    // Orders from both sides, while the game runs as frames would run it.
    const cells = wall(ga, bx - 6, bz + 6, 6, 2);
    let planned: CmdResult | null = null;
    let roled: CmdResult | null = null;
    const t0 = performance.now();
    await frames([a, b], 400);
    a.net.send({ k: 'plan', cells }, (r) => (planned = r));
    a.net.cursor(bx + 2.26, bz - 3.11);
    a.net.mark(bx + 2, 9, bz - 3);
    await frames([a, b], 400);
    b.net.send({ k: 'role', role: 'quarrier', delta: 1 }, (r) => (roled = r));
    await frames([a, b], 1700);
    const secs = (performance.now() - t0) / 1000;
    const quarriers = [a.game!.countRole('quarrier'), b.game!.countRole('quarrier')];
    check('an order is carried out by everyone, and whoever gave it hears how it went',
      planned !== null && (planned as CmdResult).n === cells.length && roled !== null && (roled as CmdResult).n === 1
      && a.game!.world.blueprints.size + a.game!.world.structs.size >= cells.length && b.game!.world.blueprints.size + b.game!.world.structs.size >= cells.length
      && quarriers[0] === quarriers[1],
      `wall of ${cells.length}: ${JSON.stringify(planned)}; quarriers ${quarriers.join(' and ')}`);
    check('the others are told whose order it was', b.applied.some(([by, k, n]) => by === 1 && k === 'plan' && n === cells.length) && a.applied.some(([by, k]) => by === 2 && k === 'role') && !a.applied.some(([by]) => by === 1) && !b.applied.some(([by]) => by === 2));
    const cur = b.net.cursors.get(1);
    check('cursors and marks reach the others and not oneself', cur !== undefined && Math.abs(cur.x - (bx + 2.3)) < 1e-6 && Math.abs(cur.z - (bz - 3.1)) < 1e-6 && b.marks === 1 && a.marks === 0 && a.net.cursors.size === 0, cur ? `${cur.x}, ${cur.z}` : 'no cursor');
    // A turn is 100 ms and six ticks: the game keeps to real time, a turn or two behind the relay.
    const want = secs * 60;
    check('a shared game runs at the pace of real time', a.ticks > want - 36 && a.ticks <= want + 6 && Math.abs(a.ticks - b.ticks) <= 12 && a.net.behind <= 3 && b.net.behind <= 3 && a.net.catchingUp === null,
      `${a.ticks} and ${b.ticks} ticks in ${secs.toFixed(2)} s (${want.toFixed(0)} at 60 a second), ${a.net.behind} and ${b.net.behind} turns waiting`);

    b.net.send({ k: 'pause', on: true });
    await settle([a, b]);
    const last = a.paces[a.paces.length - 1];
    check('a pause is everyone\'s, and names who called it', a.net.paused && b.net.paused && last !== undefined && last[1] && last[2] === 2, JSON.stringify(a.paces));
    check('both games are the same game', same([a, b]), sums([a, b]));
    const stood = a.ticks;
    await sleep(350);
    for (const s of [a, b]) s.net.drain();
    check('nothing moves while paused, though turns keep coming', a.ticks === stood && b.ticks === stood && a.net.turn > 25, `turn ${a.net.turn}`);

    st.relay.close();
    check('a line that drops is reported, and the game is left standing', (await until(() => a.closed.length === 1 && b.closed.length === 1)) && a.closed[0] === 'lost' && a.net.state === 'off' && a.game !== null, a.closed.join());
    st.http.closeAllConnections();
    await new Promise<void>((done) => st.http.close(() => done()));
    const late = seat('Late');
    late.net.connect('hold-1', 'Late');
    check('no relay at all is told apart from a refusal', (await until(() => late.closed.length === 1)) && late.closed[0] === 'unreachable', late.closed.join());
  }

  // ---- 2. a long game, a late joiner and a drift (turns every 10 ms, to cover ground) --------------
  {
    const st = await stand(10);
    pageAt(st.port);
    const p = seat('Pim'), q = seat('Quin');
    p.net.connect('hold-2', 'Pim');
    await until(() => p.net.state === 'lobby');
    q.net.connect('hold-2', 'Quin');
    await until(() => p.net.players.length === 2 && q.net.players.length === 2);
    p.net.begin(seed);
    if (!(await until(() => p.net.active && q.net.active))) throw new Error('the long game did not begin');
    const g = p.game!;
    const bx = g.world.beacon.x, bz = g.world.beacon.z;

    // Orders from both players, each given when the giver has come a certain way.
    const script: [turn: number, who: Seat, cmd: Command][] = [
      [3, p, { k: 'speed', s: 4 }],
      [8, p, { k: 'plan', cells: wall(g, bx - 6, bz + 6, 7, 2) }],
      [20, q, { k: 'role', role: 'quarrier', delta: 1 }],
      [35, q, { k: 'dig', cols: [{ x: bx + 7, z: bz + 3 }, { x: bx + 8, z: bz + 3 }], depth: 2 }],
      [50, p, { k: 'plan', cells: [{ x: bx + 5, y: g.terrain.h[colOf(bx + 5, bz + 4)], z: bz + 4, type: BT.Depot, want: 'stone' }] }],
      [70, q, { k: 'opt', shelter: false }],
      [90, p, { k: 'bell' }],
      [120, q, { k: 'role', role: 'woodcutter', delta: 1 }],
      [150, p, { k: 'bell' }],
      [200, q, { k: 'plan', cells: wall(g, bx - 6, bz - 6, 5, 1) }],
    ];
    let next = 0;
    const t0 = performance.now();
    const far = await drainUntil([p, q], () => {
      while (next < script.length && script[next][1].net.turn >= script[next][0]) {
        script[next][1].net.send(script[next][2]);
        next++;
      }
      return next === script.length && p.net.turn >= 300 && q.net.turn >= 300;
    });
    // An order that makes no sense must be passed over by everyone alike, and its giver still hears of it.
    let nonsense: CmdResult | null = null;
    q.net.send({ k: 'nonsense' } as unknown as Command, (r) => (nonsense = r));
    p.net.send({ k: 'pause', on: true });
    await settle([p, q]);
    check('two players stay in step through a long game', far && same([p, q]) && p.ticks > 4000 && g.world.structs.size > 0,
      `${sums([p, q])}; ${(p.ticks * TICK).toFixed(0)} s of play in ${((performance.now() - t0) / 1000).toFixed(1)} s, ${g.world.structs.size} blocks built`);
    check('an order that makes no sense is passed over by everyone', nonsense !== null && (nonsense as CmdResult).n === 0 && same([p, q]));
    check('no drift is reported between games that agree', p.desyncs === 0 && q.desyncs === 0 && !p.net.desynced && !q.net.desynced);

    // A third player comes late: the relay sends every order so far, and the game is run from its first morning.
    const r = seat('Rue');
    r.net.connect('hold-2', 'Rue');
    const joined = await until(() => r.net.active && r.game !== null);
    const bars: number[] = [];
    for (let i = 0; i < 6 && joined; i++) {
      r.net.run(0.016);
      const c = r.net.catchingUp;
      if (c !== null) bars.push(c);
    }
    check('catching up shows how far along it is', bars.length >= 2 && bars.every((c, i) => c >= 0 && c <= 1 && (i === 0 || c >= bars[i - 1])) && bars[bars.length - 1] > 0, bars.map((c) => c.toFixed(3)).join(' '));
    await settle([p, q, r]);
    check('a late joiner replays the game and arrives in step', joined && r.net.you === 3 && same([p, q, r]) && r.net.speed === 4 && r.net.catchingUp === null, sums([p, q, r]));
    check('the late joiner is told nothing of old orders, only the pace', r.applied.length === 0 && r.paces.length >= 2 && r.paces.every(([, , by]) => by === 0), `${r.paces.length} changes of pace`);

    // The three play on together.
    r.net.send({ k: 'speed', s: 1 });
    await drainUntil([p, q, r], () => !p.net.paused && !q.net.paused && !r.net.paused, 5000);
    const from = p.net.turn;
    let roled: CmdResult | null = null;
    r.net.send({ k: 'role', role: 'forager', delta: 1 }, (res) => (roled = res));
    await drainUntil([p, q, r], () => p.net.turn >= from + 60 && q.net.turn >= from + 60 && r.net.turn >= from + 60, 10000);
    q.net.send({ k: 'pause', on: true });
    await settle([p, q, r]);
    check('three players stay in step, the late one giving orders too', same([p, q, r]) && roled !== null && p.applied.some(([by, k]) => by === 3 && k === 'role') && p.game!.countRole('forager') === r.game!.countRole('forager'), sums([p, q, r]));
    check('a turn is six ticks at normal speed', TICKS_PER_TURN === 6 && p.ticks > 0);

    // One game is nudged out of step: at the next fingerprint the relay tells everyone, once.
    q.game!.grant('stone', 1);
    p.net.send({ k: 'pause', on: false });
    const told = await drainUntil([p, q, r], () => p.desyncs > 0 && q.desyncs > 0 && r.desyncs > 0, 15000);
    const at = p.net.turn;
    await drainUntil([p, q, r], () => p.net.turn >= at + 120, 10000);
    check('a game that drifts from the others is noticed, and said once', told && p.desyncs === 1 && q.desyncs === 1 && r.desyncs === 1 && p.net.desynced && !same([p, q, r]), `${p.desyncs}, ${q.desyncs}, ${r.desyncs} notices`);

    // One leaves: the others see it, and play on.
    q.net.leave();
    const gone = await until(() => p.net.players.length === 2 && r.net.players.length === 2);
    check('a player who leaves is gone from the others\' lists', gone && q.net.state === 'off' && q.closed.length === 0 && p.net.nameOf(2) === 'Someone', p.net.players.map((x) => x.name).join(', '));

    st.relay.close();
    await until(() => p.closed.length === 1 && r.closed.length === 1);
    st.http.closeAllConnections();
    await new Promise<void>((done) => st.http.close(() => done()));
  }

  console.log(failures ? `\n${failures} check(s) failed.` : '\nAll checks passed.');
  process.exit(failures ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
