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
import { BT, GATHER_ALL, TICK, colOf } from '../src/sim/config';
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

/** Done to every game as it begins, on every seat alike - a late joiner's too, so that all of them start the same. */
let prep: ((g: Game) => void) | null = null;

function seat(name: string): Seat {
  const s: Seat = { name, net: null as unknown as NetSession, game: null, ticks: 0, paces: [], applied: [], chats: [], marks: 0, desyncs: 0, closed: [] };
  const host: NetHost = {
    lobby: () => {},
    begin: (seed, opts) => {
      s.game = new Game(seed, opts);
      s.ticks = 0;
      prep?.(s.game);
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
  (globalThis as unknown as { location: { href: string } }).location = { href: `http://127.0.0.1:${port}/#some-hold` };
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

/**
 * Two open places within the beacon's light where a ward can stand, a few cells apart: found the same way in
 * every game. (By distance: a game has not worked out its lit ground before its first tick.)
 */
function lampSpots(g: Game): [x: number, y: number, z: number][] {
  const w = g.world;
  const out: [number, number, number][] = [];
  const bx = w.beacon.x, bz = w.beacon.z;
  for (let dz = -3; dz >= -10 && out.length < 2; dz--) {
    for (let dx = 5; dx <= 11 && out.length < 2; dx++) {
      const x = bx + dx, z = bz + dz;
      const y = g.terrain.h[colOf(x, z)];
      if (Math.hypot(dx, dz) > 12 || !w.canPlace(BT.Ward, x, y, z)) continue;
      if (out.length && Math.abs(out[0][0] - x) + Math.abs(out[0][2] - z) < 3) continue;
      out.push([x, y, z]);
    }
  }
  return out;
}

/** A straight run of level, open ground west of the beacon with nothing growing or standing on it: where a mine can start. */
function openRun(g: Game, len: number): [x: number, z: number] | null {
  const w = g.world;
  const bx = w.beacon.x, bz = w.beacon.z;
  for (let r = 0; r <= 14; r++) {
    for (const z of r === 0 ? [bz] : [bz - r, bz + r]) {
      for (let x0 = bx - 7; x0 >= bx - 16; x0--) {
        const H = g.terrain.h[colOf(x0, z)];
        let ok = true;
        for (let i = 0; i < len && ok; i++) {
          const x = x0 - i;
          ok = g.terrain.h[colOf(x, z)] === H && !w.nodeAtCol(x, z) && w.canDig(x, z);
        }
        if (ok) return [x0, z];
      }
    }
  }
  return null;
}

/** A way down into the ground, one level a cell, and a short level drift at its foot. */
function drift(g: Game, x0: number, z0: number, dx: number, down: number, along: number): { x: number; z: number; f: number }[] {
  const path: { x: number; z: number; f: number }[] = [];
  let x = x0, f = g.terrain.h[colOf(x0, z0)] - 1;
  path.push({ x, z: z0, f });
  for (let i = 0; i < down; i++) {
    x += dx;
    f--;
    path.push({ x, z: z0, f });
  }
  for (let i = 0; i < along; i++) {
    x += dx;
    path.push({ x, z: z0, f });
  }
  return path;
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
    b.net.send({ k: 'role', role: 'archer', delta: 1 }, (r) => (roled = r));
    await frames([a, b], 1700);
    const secs = (performance.now() - t0) / 1000;
    const quarriers = [a.game!.countRole('archer'), b.game!.countRole('archer')];
    check('an order is carried out by everyone, and whoever gave it hears how it went',
      planned !== null && (planned as CmdResult).n === cells.length && roled !== null && (roled as CmdResult).n === 1
      && a.game!.world.blueprints.size + a.game!.world.structs.size >= cells.length && b.game!.world.blueprints.size + b.game!.world.structs.size >= cells.length
      && quarriers[0] === 1 && quarriers[1] === 1,
      `wall of ${cells.length}: ${JSON.stringify(planned)}; archers ${quarriers.join(' and ')}`);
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
    // A ward stands in every one of these games from the first morning, so that there is a lamp to move.
    let ward = 0;
    // An armourer's bench and a furnace stand there too, with what they work on in the stores: one player will ask the bench for a halberd.
    let bench = 0, furnace = 0;
    // And one of the crew has fallen and been made again: a soul waits by the lamp, so that there is someone to call back.
    prep = (game) => {
      // (A hold begins with three hands. An hour in it has eight: the same eight in every player's game.)
      while (game.crew < 8 && game.spawnWorker()) { /* one more */ }
      game.world.events.length = 0;
      const [at] = lampSpots(game);
      if (at) ward = game.world.addBuilt(BT.Ward, at[0], at[1], at[2])?.id ?? 0;
      const u = game.units.find((x) => x.alive && x.team === 0 && x.role === 'builder');
      if (u) {
        game.kill(u);
        game.soulNames.push(game.making.pop()?.name ?? '');
        game.souls = 1;
      }
      // A hold begins with nothing: these games begin an hour in, with a yard of stockpiles and stone
      // and planks on them, so that there is something to build the walls of.
      for (const [kind, n] of [['stone', 4], ['stone', 4], ['stone', 4], ['stone', 4], ['wood', 12], ['iron', 4], ['ore', 40], ['brim', 40], [null, 0], [null, 0], [null, 0]] as const) {
        const pile = game.addPile(BT.Depot);
        if (pile && kind) {
          game.putIn(pile, kind, n);
          pile.want = kind;
        }
      }
      game.addPile(BT.Rack);
      bench = game.addPile(BT.Armoury)?.id ?? 0;
      furnace = game.addPile(BT.Furnace)?.id ?? 0;
    };
    const p = seat('Pim'), q = seat('Quin');
    p.net.connect('hold-2', 'Pim');
    await until(() => p.net.state === 'lobby');
    q.net.connect('hold-2', 'Quin');
    await until(() => p.net.players.length === 2 && q.net.players.length === 2);
    p.net.begin(seed);
    if (!(await until(() => p.net.active && q.net.active))) throw new Error('the long game did not begin');
    const g = p.game!;
    const bx = g.world.beacon.x, bz = g.world.beacon.z;
    // Where the ward is to be carried: the second place found, now that the first is taken.
    const to = lampSpots(g).find(([x, , z]) => !g.world.blockAt(x, g.terrain.h[colOf(x, z)], z)) ?? [0, 0, 0];
    // A tree to be pointed at - not one of the nearest, which the crew fells unasked in the first half minute -
    // and a patch of ground to be levelled one down.
    const trees = g.world.nodes.filter((n): n is NonNullable<typeof n> => !!n && n.alive && n.kind === 'tree');
    const tree = trees.sort((m, n) => Math.hypot(m.x - bx, m.z - bz) - Math.hypot(n.x - bx, n.z - bz))[Math.min(14, trees.length - 1)]!;
    const flat = [{ x: bx + 9, z: bz + 7 }, { x: bx + 10, z: bz + 7 }, { x: bx + 9, z: bz + 8 }, { x: bx + 10, z: bz + 8 }];
    const crew0 = g.crew;
    const mouth = openRun(g, 8) ?? [bx - 9, bz - 1];
    const way = drift(g, mouth[0], mouth[1], -1, 4, 3);

    // Orders from both players, each given when the giver has come a certain way.
    const script: [turn: number, who: Seat, cmd: Command][] = [
      [3, p, { k: 'speed', s: 4 }],
      [5, p, { k: 'mine', path: way }],
      [8, p, { k: 'plan', cells: wall(g, bx - 6, bz + 6, 7, 2) }],
      [12, q, { k: 'moveLamp', block: ward, x: to[0], y: to[1], z: to[2] }],
      [20, q, { k: 'role', role: 'archer', delta: 1 }],
      [22, p, { k: 'area', x0: bx - 30, z0: bz - 30, x1: bx + 33, z1: bz + 33, res: GATHER_ALL, max: 6 }],
      [26, q, { k: 'job', job: 'craft', max: 1 }],
      [28, q, { k: 'order', block: bench, out: 'halberd', delta: 1 }],
      [29, p, { k: 'order', block: bench, out: 'bow', delta: 1 }], // (not made at this bench: refused in both games alike)
      [35, q, { k: 'dig', cols: [{ x: bx + 7, z: bz + 3 }, { x: bx + 8, z: bz + 3 }], depth: 2 }],
      [50, p, { k: 'plan', cells: [{ x: bx + 5, y: g.terrain.h[colOf(bx + 5, bz + 4)], z: bz + 4, type: BT.Depot, want: 'stone' }] }],
      [40, p, { k: 'limit', kind: 'wood', n: 60 }],
      [6, q, { k: 'want', node: tree.id, on: true }],
      [70, q, { k: 'opt', shelter: false }],
      [80, p, { k: 'level', cols: flat, y: g.terrain.h[colOf(flat[0].x, flat[0].z)] - 1 }],
      [100, q, { k: 'fetch', piece: 1, on: true }],
      [140, p, { k: 'revive' }],
      [90, p, { k: 'bell' }],
      [120, q, { k: 'role', role: 'knight', delta: 1 }],
      [150, p, { k: 'bell' }],
      [200, q, { k: 'plan', cells: wall(g, bx - 6, bz - 6, 5, 1) }],
    ];
    script.sort((m, n) => m[0] - n[0]);
    let next = 0;
    const t0 = performance.now();
    const heard = new Map<string, number>(); // what each order's giver was told of it
    const far = await drainUntil([p, q], () => {
      while (next < script.length && script[next][1].net.turn >= script[next][0]) {
        const cmd = script[next][2];
        script[next][1].net.send(cmd, (r) => heard.set(cmd.k, r.n));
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
    {
      // The new orders of this round: a mine marked by one player and a lamp moved by the other, in both games alike.
      // The giver hears of its own order through the callback, the other player through the session.
      const mined = [heard.get('mine') ?? -1, q.applied.find(([by, k]) => by === 1 && k === 'mine')?.[2] ?? -2];
      const moved = [heard.get('moveLamp') ?? -1, p.applied.find(([by, k]) => by === 2 && k === 'moveLamp')?.[2] ?? -2];
      const stands = (s: Seat): boolean => {
        const b = s.game!.world.blockAt(to[0], to[1], to[2]);
        return !!b && b.built && b.type === BT.Ward && !s.game!.world.blocks[ward];
      };
      const open = (s: Seat): number => way.filter((c) => !s.game!.terrain.ground(c.x, c.f, c.z)).length;
      check('a mine marked by one player is dug in both games', mined[0] > 0 && mined[0] === mined[1] && open(p) >= 1 && open(p) === open(q),
        `${mined[0]} cells marked, ${open(p)} of ${way.length} along the way open`);
      check('a lamp one player orders moved is carried over in both games', ward > 0 && moved[0] === 1 && moved[1] === 1 && stands(p) && stands(q),
        `ward ${ward} to ${to.join(',')}: ${stands(p) ? 'stands there' : 'not there yet'}`);
    }
    {
      // This round's orders: how much is enough, a tree pointed at, ground levelled, one of the fallen called back.
      const both = (f: (game: Game) => boolean): boolean => f(p.game!) && f(q.game!);
      check('a cap one player sets on gathering holds in both games', heard.get('limit') === 1 && both((x) => x.limits.wood === 60), `planks: at most ${p.game!.limits.wood} and ${q.game!.limits.wood}`);
      const felled = (x: Game): boolean => !x.world.nodes[tree.id] || !x.world.nodes[tree.id]!.alive || x.world.nodes[tree.id]!.kind !== 'tree';
      check('a tree one player points at is the crew\'s work in both games', heard.get('want') === 1 && (both(felled) || both((x) => x.world.wantedNodes.has(tree.id))), `tree ${tree.id}: ${felled(p.game!) ? 'felled' : 'still asked for'}`);
      const levelled = heard.get('level') ?? -1;
      check('ground one player has levelled is marked in both games', levelled > 0 && q.applied.some(([by, k, n]) => by === 1 && k === 'level' && n === levelled), `${levelled} of ${flat.length} cells`);
      check('one of the fallen is called back in both games', heard.get('revive') === 1 && both((x) => x.stats.revived === 1 && x.souls === 0) && p.game!.crew >= crew0, `crew ${crew0} at first (one fallen), ${p.game!.crew} now; called back ${p.game!.stats.revived}`);
      // This round's: a place of work marked out by one player, and how many may stand at the workshops set by the other.
      const areas = (x: Game): string => [...x.areas.values()].map((a) => `${a.kind} ${a.x0},${a.z0}-${a.x1},${a.z1} res ${a.res} max ${a.max}`).join('; ');
      check('a gather area one player marks out is a place of work in both games', (heard.get('area') ?? 0) > 0 && both((x) => [...x.areas.values()].some((a) => a.kind === 'gather' && a.max === 6 && a.res === GATHER_ALL)) && areas(p.game!) === areas(q.game!), areas(p.game!));
      check('how many may stand at the workshops is set for everyone', heard.get('job') === 1 && both((x) => x.jobMax.craft === 1));
      // This round's: a bench makes what one player asks of it, and a furnace smelts by itself, in both games alike.
      const asked = q.applied.filter(([by, k]) => by === 1 && k === 'order');
      check('what one player orders at a bench is made in both games, and what the bench cannot make is refused in both',
        bench > 0 && heard.get('order') !== undefined && asked.length === 1 && asked[0][2] === 0 && both((x) => x.held('halberd') === 1 && !x.world.blocks[bench]!.orders) && p.game!.held('halberd') === q.game!.held('halberd'),
        `halberds ${p.game!.held('halberd')} and ${q.game!.held('halberd')}; the other player's order for a bow there answered ${asked.length ? asked[0][2] : '-'}`);
      check('a furnace smelts the same bars in both games', furnace > 0 && both((x) => x.stats.smelted >= 2) && p.game!.stats.smelted === q.game!.stats.smelted && p.game!.res.iron === q.game!.res.iron,
        `smelted ${p.game!.stats.smelted} and ${q.game!.stats.smelted}; iron ${p.game!.res.iron} and ${q.game!.res.iron}`);
      check('an order to fetch a piece is heard by everyone alike', heard.has('fetch') && q.applied.every(([, k]) => k !== 'fetch') && p.applied.some(([by, k, n]) => by === 2 && k === 'fetch' && n === heard.get('fetch')), `answer ${heard.get('fetch')}`);
    }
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
    r.net.send({ k: 'role', role: 'archer', delta: 1 }, (res) => (roled = res));
    await drainUntil([p, q, r], () => p.net.turn >= from + 60 && q.net.turn >= from + 60 && r.net.turn >= from + 60, 10000);
    q.net.send({ k: 'pause', on: true });
    await settle([p, q, r]);
    check('three players stay in step, the late one giving orders too', same([p, q, r]) && roled !== null && p.applied.some(([by, k]) => by === 3 && k === 'role') && p.game!.countRole('archer') === r.game!.countRole('archer'), sums([p, q, r]));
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

  // ---- 3. a build-only game: what the host chose holds for everyone, a late joiner too ---------------
  {
    const st = await stand(10);
    pageAt(st.port);
    prep = null;
    const h = seat('Hal'), i = seat('Ida');
    h.net.connect('hold-3', 'Hal');
    await until(() => h.net.state === 'lobby');
    i.net.connect('hold-3', 'Ida');
    await until(() => h.net.players.length === 2 && i.net.players.length === 2);
    h.net.begin(seed, { peaceful: true });
    const going = await until(() => h.net.active && i.net.active);
    if (!going) throw new Error('the build-only game did not begin');
    const quiet = (x: Seat): boolean => !!x.game && x.game.peaceful && x.game.world.cairns.every((c) => !c.foe) && x.game.enemies === 0;
    check('a build-only game is build-only for everyone', quiet(h) && quiet(i) && h.game!.seed === seed, `${h.game!.world.cairns.filter((c) => c.foe).length} drowned lights, ${h.game!.enemies} of the sea's own`);
    await drainUntil([h, i], () => h.net.turn >= 60 && i.net.turn >= 60, 10000);
    const j = seat('Jo');
    j.net.connect('hold-3', 'Jo');
    const joined = await until(() => j.net.active && j.game !== null);
    h.net.send({ k: 'pause', on: true });
    await settle([h, i, j]);
    check('and for whoever joins it later', joined && quiet(j) && same([h, i, j]), sums([h, i, j]));
    st.relay.close();
    await until(() => h.closed.length === 1 && i.closed.length === 1 && j.closed.length === 1);
    st.http.closeAllConnections();
    await new Promise<void>((done) => st.http.close(() => done()));
  }

  // ---- 4. a sandbox: nothing costs, for everyone alike ----------------------------------------------
  {
    const st = await stand(10);
    pageAt(st.port);
    prep = null;
    const k = seat('Kit'), l = seat('Lou');
    k.net.connect('hold-4', 'Kit');
    await until(() => k.net.state === 'lobby');
    l.net.connect('hold-4', 'Lou');
    await until(() => k.net.players.length === 2 && l.net.players.length === 2);
    k.net.begin(seed, { sandbox: true });
    const going = await until(() => k.net.active && l.net.active);
    if (!going) throw new Error('the sandbox game did not begin');
    const free = (x: Seat): boolean => !!x.game && x.game.sandbox && x.game.peaceful && Object.keys(x.game.costFor(BT.Furnace)).length === 0;
    check('a sandbox is a sandbox for everyone', free(k) && free(l));
    // One player lays out a wall and a furnace with nothing in the stores: it is set in both games.
    const gk = k.game!;
    const b = gk.world.beacon;
    const cells: PlanCell[] = wall(gk, b.x - 6, b.z + 7, 5, 2);
    let laid: CmdResult | null = null;
    l.net.send({ k: 'speed', s: 4 });
    l.net.send({ k: 'plan', cells }, (r) => (laid = r));
    await drainUntil([k, l], () => k.net.turn >= 400 && l.net.turn >= 400, 20000);
    k.net.send({ k: 'pause', on: true });
    await settle([k, l]);
    const stands = (x: Seat): number => cells.filter((c) => x.game!.world.blockAt(c.x, c.y, c.z)?.built).length;
    check('what is laid out there is set without materials, in both games alike', laid !== null && (laid as CmdResult).n === cells.length && stands(k) === cells.length && stands(l) === cells.length && same([k, l])
      && Object.values(k.game!.res).every((n) => n === 0), `${stands(k)} and ${stands(l)} of ${cells.length} blocks set; ${sums([k, l])}`);
    st.relay.close();
    await until(() => k.closed.length === 1 && l.closed.length === 1);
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
