// Headless smoke test of the simulation: no browser, no rendering.
// Run with: npm run simtest
import RAPIER from '@dimforge/rapier3d-compat';
import { Game } from '../src/sim/game';
import {
  BT, MAP, MAXY, SEA, TICK, DAY_LEN, NIGHT_LEN, BALLISTA, JUMP, M_ORE, M_BRIM, M_ROCK, DIR4X, DIR4Z, DIG_DEPTH, DROWNED, KINDLE, PILE_CAPS, GRAVEL, TREE, FALL, BLOCKS, UNITS,
  DUG_RES, LOAD, NODE_YIELD, M_DIRT, FURNACE, ORDERS_MOST, WEAPON_OF, FIGHTERS, GARB_OF, LADDER, BUILD_CATS, QUICK_START, WORKS_CAT, WORK_CAT, GATES, dugYield, idx, cellX, cellY, cellZ, colOf, BUMP, LIMITED, START_WORKERS, REGROW, CAIRN_GUARD, FINAL_NIGHT, MAX_WORKERS,
  LOADED, LAMP_ITEMS, loadPace, GATHERED, GATHER_ALL, SOULS, BEACON, BEACON_MEND, ROPE, WORK, JOB_IDLE, JOB_BUILD, JOB_CRAFT, AREA0, sizeOf, extent, isShaped, BUILD_ORDER, RECIPES, DIG_SPREAD, CREW_NAMES, type ResKind,
  MEDALS, RAID_CAP, RAID_HP, MINE, ROOF_REACH, CREW_MEND, SITE, LOG, isRoof, isStairs, isFlight, fenceSides, fenceForm,
} from '../src/sim/config';
import { DK_LOG, DK_ROCK } from '../src/sim/physics';
import { type Command, applyCommand, saneCommand } from '../src/sim/commands';
import type { Block, Cairn, PlanCell, ResNode } from '../src/sim/world';
import { SEG_DROP, SEG_JUMP, SEG_WALK, stepInto, type Unit } from '../src/sim/units';

declare const process: { exit(code: number): never; argv: string[] };

let failures = 0;
function check(name: string, ok: boolean, detail = ''): void {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  - ' + detail : ''}`);
  if (!ok) failures++;
}

function run(g: Game, seconds: number, each?: () => void): number {
  const steps = Math.round(seconds / TICK);
  const t0 = performance.now();
  for (let i = 0; i < steps; i++) {
    g.update(TICK);
    g.world.events.length = 0;
    if (each) each();
  }
  return (performance.now() - t0) / steps;
}

function wallCells(g: Game, x0: number, z0: number, len: number, height: number, type: BT, alongX = true): PlanCell[] {
  const out: PlanCell[] = [];
  for (let i = 0; i < len; i++) {
    const x = alongX ? x0 + i : x0;
    const z = alongX ? z0 : z0 + i;
    const H = g.terrain.h[colOf(x, z)];
    for (let k = 0; k < height; k++) out.push({ x, y: H + k, z, type });
  }
  return out;
}

/** Most checks measure gathering itself: the caps on it are lifted, and set again where they are what is tested. */
function uncapped(game: Game): Game {
  for (const k of LIMITED) game.setLimit(k, null);
  return game;
}

/**
 * A hold begins with three hands. Most checks are about a hold that has grown past its first days:
 * this brings the crew up to eight, as many as walked out of the lighthouse in a week.
 */
function manned(game: Game, n = 8): Game {
  while (game.crew < n && game.spawnWorker()) { /* one more */ }
  game.world.events.length = 0;
  return game;
}

/** One kind of what is gathered, as the bit a gather area knows it by. */
const bit = (...kinds: ResKind[]): number => kinds.reduce((m, k) => m | (1 << GATHERED.indexOf(k)), 0);

/** What a camp holds when the checks begin: stockpiles in the yard by the beacon, each kept for its kind. */
const CAMP_YARD: readonly (readonly [ResKind | null, number])[] = [
  ['wood', 12], ['logs', 4], [null, 0], ['stone', 4], ['stone', 4], ['stone', 4], ['wood', 12], ['wood', 12], [null, 0],
  ['iron', 6], ['rope', 4], ['brim', 3 * LOAD], ['stone', 4], ['stone', 4], [null, 0], [null, 0], [null, 0], [null, 0],
  [null, 0], [null, 0], [null, 0], [null, 0], [null, 0], [null, 0],
];
const CAMP_RACKS: readonly (readonly [ResKind, number])[] = [['sword', 3], ['bow', 3]];

/**
 * A hold begins with the beacon and nothing else. Most checks are about what comes after the first
 * hour: this sets up a camp as a keeper would have by then - a yard of stockpiles with something on
 * them, a sawhorse, two weapon racks - and marks the whole island to be gathered, with every hand
 * allowed there, so that the crew gathers whatever there is room for.
 */
function camp(game: Game): Game {
  for (const [kind, n] of CAMP_YARD) {
    const b = game.addPile(BT.Depot);
    if (b && kind) {
      game.putIn(b, kind, n);
      b.want = kind === 'gravel' ? 'stone' : kind;
    }
  }
  for (const [kind, n] of CAMP_RACKS) {
    const b = game.addPile(BT.Rack);
    if (b) {
      game.putIn(b, kind, n);
      b.want = kind;
    }
  }
  game.addPile(BT.Sawhorse);
  game.addArea('gather', 1, 1, MAP - 2, MAP - 2, GATHER_ALL, MAX_WORKERS);
  game.world.events.length = 0;
  return game;
}

/** Level, open ground for `n` stockpiles near the beacon, as blueprint cells: what a keeper lays out first. */
function pileCells(game: Game, n: number, rMin = 5, want?: ResKind): PlanCell[] {
  const w = game.world, t = game.terrain;
  const b = w.beacon;
  const size = sizeOf(BT.Depot);
  const out: PlanCell[] = [];
  const flat = (x: number, z: number): boolean => {
    const h = t.h[colOf(x, z)];
    for (let dz = -1; dz <= size; dz++) for (let dx = -1; dx <= size; dx++) {
      const c = colOf(x + dx, z + dz);
      if (t.h[c] !== h || w.nodeAtCol(x + dx, z + dz) || w.blockAt(x + dx, h, z + dz) || w.digMark[c]) return false;
    }
    return w.canPlace(BT.Depot, x, h, z);
  };
  for (let r = rMin; r < 30 && out.length < n; r++) {
    for (let dz = -r; dz <= r + BEACON.size && out.length < n; dz++) {
      for (let dx = -r; dx <= r + BEACON.size && out.length < n; dx++) {
        if (dx !== -r && dx !== r + BEACON.size && dz !== -r && dz !== r + BEACON.size) continue;
        const x = b.x + dx, z = b.z + dz;
        if (out.some((c) => Math.abs(c.x - x) < size + 1 && Math.abs(c.z - z) < size + 1)) continue;
        if (flat(x, z)) out.push({ x, y: t.h[colOf(x, z)], z, type: BT.Depot, want });
      }
    }
  }
  return out;
}

/** A hand of the crew put to one kind of gathering and nothing else: a gather area of its own round it, for it alone. */
function gatherOnly(game: Game, kinds: ResKind[], x0: number, z0: number, x1: number, z1: number, max = MAX_WORKERS): number {
  for (const a of [...game.areas.values()]) if (a.kind === 'gather') game.removeArea(a.id);
  const a = game.addArea('gather', x0, z0, x1, z1, bit(...kinds), max);
  return a ? a.id : 0;
}

async function main(): Promise<void> {
  await RAPIER.init();
  const seed = Number(process.argv[2] ?? 7);

  // ---- 1. the island --------------------------------------------------------------------------
  let g = uncapped(new Game(seed));
  {
    // The hold begins with the beacon and nothing else.
    const w0 = g.world;
    const nothing = w0.structs.size === 0 && w0.devices.size === 0 && w0.depots.size === 0 && w0.workshops.size === 0 && w0.blueprints.size === 0;
    const empty = Object.values(g.res).every((n) => n === 0);
    check('a hold begins with the beacon and nothing else: no store, no workshop, nothing in hand', nothing && empty && g.areas.size === 0 && g.souls === 0 && g.units.filter((u) => u.alive && u.team === 0).every((u) => u.carryN === 0 && !u.kit),
      `${w0.structs.size} blocks, ${w0.depots.size} stores, ${w0.workshops.size} workshops`);
  }
  const t = g.terrain;
  let reach = 0;
  let land = 0;
  let maxH = 0;
  for (let i = 0; i < MAP * MAP; i++) {
    if (t.reach[i]) reach++;
    if (t.h[i] >= SEA) land++;
    if (t.h[i] > maxH) maxH = t.h[i];
  }
  const kinds = { tree: 0, rock: 0, ore: 0, flax: 0, brim: 0 };
  for (const n of g.world.nodes) if (n) kinds[n.kind]++;
  let oreCells = 0;
  let brimCells = 0;
  let rockCells = 0;
  for (let z = 0; z < MAP; z++) {
    for (let x = 0; x < MAP; x++) {
      for (let y = 1; y < t.h[colOf(x, z)]; y++) {
        const m = t.materialAt(x, z, y);
        if (m === M_ORE) oreCells++;
        else if (m === M_BRIM) brimCells++;
        else if (m === M_ROCK) rockCells++;
      }
    }
  }
  const lodes = { ore: 0, brim: 0 };
  const shallow = { ore: 0, brim: 0 };
  for (const l of t.lodes) {
    lodes[l.kind]++;
    if (!l.deep) shallow[l.kind]++;
  }
  // What shows in the bare rock, to be seen and dug without looking for it.
  let oreTop = 0, brimTop = 0;
  for (let i = 0; i < MAP * MAP; i++) {
    if (t.reach[i] !== 1) continue;
    if (t.mat[i] === M_ORE) oreTop++;
    else if (t.mat[i] === M_BRIM) brimTop++;
  }
  console.log(`seed ${seed}: land ${land}, reachable ${reach}, highest ${maxH}, shelf at ${t.startY}, shore cells ${t.shore.length}`);
  console.log(`nodes: ${kinds.tree} trees, ${kinds.rock} rocks, ${kinds.flax} flax, ${kinds.ore} ore outcrops, ${kinds.brim} vents; crew ${g.crew}`);
  console.log(`in the ground: ${rockCells} rock, ${oreCells} ore in ${lodes.ore} lodes (${shallow.ore} near the surface), ${brimCells} brimglass in ${lodes.brim} pockets (${shallow.brim} near the surface)`);
  console.log(`showing in the bare rock of the home island: ${oreTop} cells of ore, ${brimTop} of brimglass`);
  check('island has land and most of it is reachable', land > 2500 && reach > land * 0.5, `${reach}/${land}`);
  check('there are landing places', t.shore.length > 20);
  check('resources exist', kinds.tree > 60 && kinds.rock > 10 && kinds.flax >= 6);
  check('ore and brimglass lie in the rock, and brimglass is not the scarce one', lodes.ore >= 10 && lodes.brim >= 14 && oreCells >= 150 && brimCells >= 150 && brimCells >= oreCells * 0.7, `${oreCells} ore, ${brimCells} brimglass`);
  check('brimglass shows in the bare rock', brimTop >= 4, `${brimTop} cells`);
  check('every lode near the surface shows on it', kinds.ore >= shallow.ore - 2 && kinds.brim >= shallow.brim - 2, `${kinds.ore}/${shallow.ore} outcrops, ${kinds.brim}/${shallow.brim} vents`);
  {
    // The deep rock is the rich rock: more of what is worth having lies in the lower half of the ground.
    let low = 0, high = 0;
    for (let z = 0; z < MAP; z++) for (let x = 0; x < MAP; x++) {
      if (t.reach[colOf(x, z)] !== 1) continue;
      for (let y = 1; y < t.h[colOf(x, z)]; y++) {
        const m = t.materialAt(x, z, y);
        if (m !== M_ORE && m !== M_BRIM) continue;
        if (y < SEA) low++;
        else high++;
      }
    }
    check('ore and brimglass lie deep as well, in clusters under the tide line', low >= 60, `${low} cells below the tide line, ${high} above`);
    check('a cube of rock, ore or brimglass gives one load of twenty, and soil gives nothing',
      dugYield() === LOAD && LOAD === 20 && DUG_RES[M_ROCK] === 'gravel' && DUG_RES[M_ORE] === 'ore' && DUG_RES[M_BRIM] === 'brim' && DUG_RES[M_DIRT] === null, `${dugYield()} a cube`);
  }
  check('a hold begins with three hands', g.crew === START_WORKERS && START_WORKERS === 3, `${g.crew}`);
  manned(g);
  camp(g);
  check('the camp the checks set up has its yard, its racks and a sawhorse', g.world.workshops.size === 1 && g.world.depots.size === CAMP_YARD.length + CAMP_RACKS.length && g.res.stone === 20 && g.res.sword === 3,
    `${g.world.depots.size} stores, ${g.world.workshops.size} workshop`);

  // ---- 2. gathering ---------------------------------------------------------------------------
  const before = { ...g.res };
  let ms = run(g, 60);
  console.log(`after 60 s: planks ${g.res.wood} (logs ${g.res.logs}), stone ${g.res.stone} (gravel ${g.res.gravel}), iron ${g.res.iron}  (${ms.toFixed(3)} ms/tick)`);
  check('logs come in and are sawn into planks', g.res.wood > before.wood && g.stats.crafted > 0, `planks ${before.wood} -> ${g.res.wood}, sawn ${g.stats.crafted}`);
  // (Stone comes in as gravel, ten baskets to four stones: either counts, on an island where the boulders are a longer walk.)
  check('stone comes in', g.res.stone + g.res.gravel > before.stone + before.gravel, `stone ${before.stone} -> ${g.res.stone}, gravel ${before.gravel} -> ${g.res.gravel}`);

  // ---- 3. building a wall ---------------------------------------------------------------------
  const bx = g.world.beacon.x;
  const bz = g.world.beacon.z;
  const cells = wallCells(g, bx - 4, bz + 7, 9, 3, BT.Stone);
  const placed = g.placeBlueprints(cells);
  check('blueprints accepted', placed.placed === 27, JSON.stringify(placed));
  g.grant('stone', 40);
  ms = run(g, 150);
  let built = 0;
  for (const c of cells) {
    const b = g.world.blockAt(c.x, c.y, c.z);
    if (b && b.built) built++;
  }
  check('the crew builds the wall', built === 27, `${built}/27 built, ${g.world.blueprints.size} blueprints left`);

  // ---- 4. structure ---------------------------------------------------------------------------
  const px = bx + 8;
  const pz = bz - 6;
  const pH = t.h[colOf(px, pz)];
  // A pillar three high with an arm reaching sideways. Whatever grows on those columns is cleared first.
  for (let i = 0; i <= 4; i++) {
    const growing = g.world.nodeAtCol(px + i, pz);
    if (growing) g.world.removeNode(growing);
  }
  for (let k = 0; k < 3; k++) g.world.addBuilt(BT.Stone, px, pH + k, pz);
  const arm: PlanCell[] = [];
  for (let i = 1; i <= 4; i++) arm.push({ x: px + i, y: pH + 2, z: pz, type: BT.Stone });
  // Only count arm cells that are actually in the air.
  const airborne = arm.filter((c) => t.h[colOf(c.x, c.z)] < c.y);
  const sup = g.world.planSupport(arm);
  console.log(`arm support: ${sup.map((s) => (s ? 1 : 0)).join('')} (airborne ${airborne.length})`);
  if (airborne.length === 4 && [1, 2, 3, 4].every((i) => t.h[colOf(px + i, pz)] <= pH)) {
    check('stone reaches two cells out and no further', sup[0] && sup[1] && !sup[2] && !sup[3]);
  }
  g.world.addBuilt(BT.Stone, px + 1, pH + 2, pz);
  g.world.addBuilt(BT.Stone, px + 2, pH + 2, pz);
  run(g, 0.5);
  const standing = g.world.blockAt(px + 2, pH + 2, pz);
  check('a supported arm stands', !!standing && standing.built);
  const debris0 = g.phys.debris.length;
  // Knock out the pillar's foot: everything above must come down.
  const foot = g.world.blockAt(px, pH, pz)!;
  g.damageBlock(foot, 9999, 3, 0, 0, false);
  run(g, 0.2);
  const fell = !g.world.blockAt(px, pH + 2, pz) && !g.world.blockAt(px + 2, pH + 2, pz);
  check('unsupported masonry collapses', fell && g.phys.debris.length >= debris0 + 4, `debris ${g.phys.debris.length}`);
  run(g, 3);
  let resting = 0;
  for (const d of g.phys.debris) if (g.phys.speedOf(d) < 0.5) resting++;
  check('rubble comes to rest on the ground', resting >= 3, `${resting}/${g.phys.debris.length} at rest`);

  // ---- 5. digging: what comes out of the ground goes home in the basket ----------------------------
  const home = (u: Unit): boolean => g.nav.findPath(u.cell, g.nav.beaconCells(2, false), 20000, bx + 1, bz + 1) !== null;
  g.clock = 0; // these tests are about the day's work: keep the night away
  {
    const dx = bx - 14; // (clear of the yard of stockpiles round the beacon)
    const dz = bz - 4;
    const pit: { x: number; z: number }[] = [];
    for (let i = 0; i < 3; i++) for (let k = 0; k < 3; k++) pit.push({ x: dx + i, z: dz + k });
    const top0 = pit.map((c) => t.h[colOf(c.x, c.z)]);
    // Three deep, counted from the highest ground marked: the floor comes out even.
    const marked = g.markDig(pit, 3);
    const laddersPlanned = g.world.ladderSet.size;
    // Room in the stores for what comes out.
    g.take('stone', Math.max(0, g.res.stone - 10));
    const stone0 = g.res.stone, gravel0 = g.res.gravel, set0 = g.stats.set, lying0 = g.looseTotal('gravel');
    const inBaskets = (): number => g.units.reduce((a, u) => a + (u.alive && u.team === 0 && u.carry === 'gravel' ? u.carryN : 0), 0);
    const basket0 = inBaskets();
    let stranded = 0;
    let n = 0;
    // Every cell that comes out of the ground says what it was and how much it gave.
    let got = 0, soil = 0, rock = 0, least = 99, most = 0, wrong = 0;
    const steps = Math.round(240 / TICK);
    for (let i = 0; i < steps; i++) {
      g.update(TICK);
      for (const e of g.world.events) {
        if (e.t === 'dug' && e.n !== undefined && e.n >= 0) {
          const res = DUG_RES[e.n];
          const gave = e.a ?? 0;
          if (!res) {
            soil++;
            if (gave !== 0) wrong++;
          } else {
            rock++;
            got += res === 'gravel' ? gave : 0;
            least = Math.min(least, gave);
            most = Math.max(most, gave);
          }
        } else if (e.t === 'gather' && e.kind === 'rock') got += NODE_YIELD.rock;
      }
      g.world.events.length = 0;
      if (++n % 120 !== 0) continue;
      for (const u of g.units) if (u.alive && u.team === 0 && !u.seg && !u.rag && !home(u)) stranded++;
    }
    let dug = 0;
    let deepest = 0;
    pit.forEach((c, i) => {
      const d = top0[i] - t.h[colOf(c.x, c.z)];
      dug += d;
      if (d > deepest) deepest = d;
    });
    const setInto = g.stats.set - set0;
    const accounted = g.res.gravel - gravel0 + (setInto * GRAVEL.per) / GRAVEL.makes + inBaskets() - basket0 + g.looseTotal('gravel') - lying0;
    console.log(`pit: marked ${marked}, dug ${dug} cells (${soil} of soil, ${rock} of rock giving ${least}..${most}), deepest ${deepest}, gravel got ${got}, in stores ${gravel0} -> ${g.res.gravel}, set into ${setInto} stone (${stone0} -> ${g.res.stone}), marks left ${g.world.digSet.size}`);
    check('the crew digs', dug >= 12, `${dug} cells`);
    check('soil gives nothing, and every cube of rock gives one load of twenty gravel', soil > 0 && rock > 0 && wrong === 0 && least === LOAD && most === LOAD, `${soil} cells of soil, ${rock} of rock giving ${least} to ${most}`);
    check('all the gravel is accounted for: in the stores, set into stone, in a basket or lying by the pit', got > 0 && Math.abs(accounted - got) < 1e-6, `got ${got}, accounted for ${accounted}`);
    check('eighty gravel in one store are set into four stone', setInto >= GRAVEL.makes && setInto % GRAVEL.makes === 0 && g.res.stone >= stone0 + setInto - 12, `${setInto} stone set, stone ${stone0} -> ${g.res.stone}`);
    check('nobody digs themselves in', stranded === 0, `${stranded} sightings of a digger with no way home`);
    const floors = new Set(pit.map((c) => t.h[colOf(c.x, c.z)]));
    check('the floor of a dig comes out even, three below the highest ground marked', g.world.digSet.size === 0 && floors.size === 1 && [...floors][0] === Math.max(...top0) - 3, `floor at ${[...floors].join()}, from ${Math.max(...top0)}; ${g.world.digSet.size} marks left`);
    check('a pit too deep to walk out of gets a ladder at its edge, planned when it is marked', laddersPlanned >= 1 && g.world.ladderSet.size >= 1, `${laddersPlanned} planned, ${g.world.ladderSet.size} standing`);
  }

  // ---- 5b. stairs and jumping ----------------------------------------------------------------------
  g.clock = 0;
  {
    // Find a flat run of four columns near home to work on.
    let fx = -1, fz = -1;
    const flat = (x: number, z: number): boolean => {
      const H = t.h[colOf(x, z)];
      for (let i = -1; i <= 4; i++) {
        for (let k = -1; k <= 1; k++) {
          const c = colOf(x + i, z + k);
          if (t.h[c] !== H || g.world.colBlocked[c] || g.world.cellBlock[idx(x + i, H, z + k)] || g.world.digMark[c]) return false;
        }
      }
      return true;
    };
    for (let r = 4; r < 16 && fx < 0; r++) {
      for (let k = -r; k <= r && fx < 0; k++) {
        for (const [x, z] of [[bx + k, bz + r], [bx + k, bz - r], [bx + r, bz + k], [bx - r, bz + k]] as const) {
          if (flat(x, z)) {
            fx = x;
            fz = z;
            break;
          }
        }
      }
    }
    check('found flat ground for the stairs test', fx >= 0);
    if (fx >= 0) {
      const H = t.h[colOf(fx, fz)];
      const w = g.world;
      // A platform two blocks high at fx+2, fx+3; a stepping block at fx+1 for the jump test.
      for (const x of [fx + 2, fx + 3]) for (let y = H; y < H + 2; y++) w.addBuilt(BT.Stone, x, y, fz);
      const top = idx(fx + 2, H + 2, fz);
      const from = idx(fx - 1, H, fz);
      check('two blocks up cannot be reached without steps', g.nav.findPath(from, [top]) === null);
      w.addBuilt(BT.Stone, fx + 1, H, fz);
      const jumps = g.nav.findPath(from, [top]);
      check('a stepping block makes it two jumps', !!jumps && jumps.length === 3, jumps ? `${jumps.length} steps` : 'no path');
      // Walk it and time it.
      const walkIt = (): { time: number; kinds: number[]; maxStep: number } => {
        const u = g.spawnWorker()!;
        g.setRole(u, 'knight');
        u.armed = true; // (a post is only taken with a weapon in hand)
        u.cell = from;
        u.x = cellX(from) + 0.5 + u.ox;
        u.z = cellZ(from) + 0.5 + u.oz;
        u.y = H;
        u.station = top;
        u.posted = true;
        const kindsSeen: number[] = [];
        let last: unknown = null;
        let time = 0;
        let prevY = u.y;
        let maxStep = 0;
        for (let i = 0; i < 60 * 20; i++) {
          g.update(TICK);
          g.world.events.length = 0;
          time += TICK;
          if (u.seg && u.seg !== last) {
            last = u.seg;
            kindsSeen.push(u.seg.kind);
          }
          maxStep = Math.max(maxStep, Math.abs(u.y - prevY));
          prevY = u.y;
          if (u.cell === top && !u.seg) break;
        }
        g.kill(u);
        return { time, kinds: kindsSeen, maxStep };
      };
      const byJump = walkIt();
      check('getting up without stairs is done by jumping', byJump.kinds.filter((k) => k === SEG_JUMP).length === 2, `steps ${byJump.kinds.join(',')} in ${byJump.time.toFixed(2)} s`);
      // Now the same climb by stairs: take the stepping block away, lay a flight from fx to fx+1.
      w.removeBlock(w.blockAt(fx + 1, H, fz)!, 'vanish');
      const flight = g.placeBlueprints([
        { x: fx, y: H, z: fz, type: BT.Stairs, dir: 0 },
        { x: fx + 1, y: H, z: fz, type: BT.Stone },
        { x: fx + 1, y: H + 1, z: fz, type: BT.Stairs, dir: 0 },
      ]);
      check('a flight of stairs with its filling is accepted', flight.placed === 3, JSON.stringify(flight));
      for (const id of [...w.blueprints]) {
        const b = w.blocks[id]!;
        if (b.z === fz && b.x >= fx && b.x <= fx + 1) w.finishBlock(b);
      }
      const stairsPath = g.nav.findPath(from, [top]);
      check('the stairs lead up', !!stairsPath && stairsPath.length === 3, stairsPath ? `${stairsPath.length} steps` : 'no path');
      check('stairs are not entered from the side', g.nav.findPath(idx(fx, H, fz + 1), [idx(fx, H, fz)])?.length !== 1);
      const byStairs = walkIt();
      check('on stairs nobody jumps', byStairs.kinds.every((k) => k === SEG_WALK), `steps ${byStairs.kinds.join(',')}`);
      check('stairs are quicker than jumping', byStairs.time < byJump.time - JUMP.time, `${byStairs.time.toFixed(2)} s against ${byJump.time.toFixed(2)} s`);
      check('feet follow the slope of the stairs', byStairs.maxStep < 0.09, `largest change in height in one tick ${byStairs.maxStep.toFixed(3)}`);
      // Leave the ground as it was for the raid test.
      for (const x of [fx, fx + 1, fx + 2, fx + 3]) for (let y = H + 1; y >= H; y--) {
        const b = w.blockAt(x, y, fz);
        if (b) w.removeBlock(b, 'vanish');
      }
      void DIR4X; void DIR4Z; void MAXY;
    }
  }

  // ---- 5c. workshops, earth and wards ----------------------------------------------------------------
  g.clock = 0;
  {
    const w = g.world;
    const spot = (r0: number): [number, number, number] => {
      for (let r = r0; r < 14; r++) {
        for (let k = -r; k <= r; k++) {
          for (const [x, z] of [[bx + k, bz + r], [bx + r, bz + k], [bx + k, bz - r], [bx - r, bz + k]] as const) {
            const H = t.h[colOf(x, z)];
            if (w.canPlace(BT.Furnace, x, H, z) && g.nav.standable(x, H, z) && !w.digMark[colOf(x, z)]) return [x, H, z];
          }
        }
      }
      return [-1, 0, -1];
    };
    const [ux, uy, uz] = spot(4);
    const furnace = w.addBuilt(BT.Furnace, ux, uy, uz)!;
    const [lx, ly, lz] = spot(4);
    w.addBuilt(BT.Loom, lx, ly, lz);
    // (Room for what goes in and what comes out: stockpiles cost nothing, and a keeper would lay some out.)
    for (let i = 0; i < 4; i++) g.addPile();
    g.grant('ore', 4 * LOAD);
    g.grant('brim', LOAD);
    g.grant('flax', 2 * LOAD);
    const iron0 = g.res.iron;
    const rope0 = g.res.rope;
    g.take('iron', g.res.iron); // so that what the furnace makes can be counted
    // (Nobody goes for more ore or brimglass meanwhile, so that what the furnace burns can be counted.)
    g.setLimit('brim', 0);
    g.setLimit('ore', 0);
    // All of it there is: in the stores, lying loose, in hands and in the furnace's hopper.
    const inAll = (kind: 'ore' | 'brim'): number => g.held(kind) + (furnace.got?.[kind] ?? 0);
    const ore0 = inAll('ore'), brim0 = inAll('brim');
    const smelted0 = g.stats.smelted;
    let atFurnace = 0, fed = 0, overfull = 0, first = -1, platePeak = 0, plateLow = true;
    const t0 = g.time;
    for (let i = 0; i < 150 / TICK; i++) {
      g.update(TICK);
      // Every bar that is made is set down on the plate.
      for (const e of w.events) if (e.t === 'crafted' && e.kind === 'iron' && furnace.stock < 1) plateLow = false;
      w.events.length = 0;
      // The furnace is worked by nobody: the crew's part is to carry to it.
      if (g.units.some((u) => u.alive && u.team === 0 && u.task && u.task.t === 'craft' && u.task.block === furnace.id)) atFurnace++;
      if (g.units.some((u) => u.alive && u.team === 0 && u.task && u.task.t === 'stoke' && u.task.block === furnace.id)) fed++;
      if ((furnace.got?.ore ?? 0) > FURNACE.holds || (furnace.got?.brim ?? 0) > FURNACE.holds || furnace.stock > FURNACE.plate) overfull++;
      if (first < 0 && g.stats.smelted > smelted0) first = g.time - t0;
      platePeak = Math.max(platePeak, furnace.stock);
    }
    g.setLimit('brim', null);
    g.setLimit('ore', null);
    // (Counted as they are made: a bar on its way to the stockpile kept for iron is in a hand, not in a store.)
    const bars = g.stats.smelted - smelted0;
    console.log(`workshops: ${bars} bars of iron in 150 s (the first after ${first.toFixed(0)} s), ore ${ore0} -> ${inAll('ore')}, brimglass ${brim0} -> ${inAll('brim')}, on the plate ${furnace.stock}; rope ${rope0} -> ${g.res.rope}`);
    check('the furnace smelts by itself: ten ore and ten brimglass to the bar, a bar every thirty seconds', FURNACE.ore === 10 && FURNACE.brim === 10 && FURNACE.time === 30 && bars >= 3 && bars <= 5 && first >= FURNACE.time
      && ore0 - inAll('ore') === bars * FURNACE.ore && brim0 - inAll('brim') === bars * FURNACE.brim,
    `${bars} bars, the first after ${first.toFixed(0)} s; ore ${ore0} -> ${inAll('ore')}, brimglass ${brim0} -> ${inAll('brim')}`);
    check('nobody works the furnace: the crew only keeps it fed from the stockpiles', atFurnace === 0 && fed > 0 && overfull === 0, `${atFurnace} ticks with somebody at work on it, ${fed} with somebody carrying to it`);
    check('a bar is set down on the plate in front of the furnace, and carried off only because a stockpile is kept for iron', platePeak >= 1 && plateLow && g.ironAside() && furnace.stock <= bars, `at most ${platePeak} on the plate at a time, ${furnace.stock} there now, ${bars} made`);
    check('the loom works flax into rope', g.res.rope >= rope0 + 3, `rope ${rope0} -> ${g.res.rope}`);
    g.grant('iron', iron0);

    // Filling: two levels on one column. Soil is not a material: it costs nothing and is in no store.
    const [ex, ey, ez] = spot(5);
    const res0 = JSON.stringify(g.res);
    const fill = g.placeBlueprints([{ x: ex, y: ey, z: ez, type: BT.Earth }, { x: ex, y: ey + 1, z: ez, type: BT.Earth }]);
    const free = Object.keys(BLOCKS[BT.Earth].cost).length === 0 && !('earth' in g.res);
    run(g, 40);
    check('filling raises the ground and costs nothing', fill.placed === 2 && free && t.h[colOf(ex, ez)] === ey + 2, `placed ${fill.placed}, free ${free}, height ${ey} -> ${t.h[colOf(ex, ez)]}`);
    void res0;
  }

  // ---- 5d. a bridge to a skerry ---------------------------------------------------------------------
  g.clock = 0;
  {
    const w = g.world;
    const skerry = t.isles.filter((i) => i.strait).sort((p, q) => p.strait!.gap - q.strait!.gap)[0];
    const st = skerry.strait!;
    const deck = t.h[colOf(st.hx, st.hz)] - 1;
    const sx = Math.sign(st.sx - st.hx), sz = Math.sign(st.sz - st.hz);
    const spans: PlanCell[] = [];
    for (let x = st.hx, z = st.hz, i = 0; i < 20; i++, x += sx, z += sz) {
      if (t.h[colOf(x, z)] <= deck) spans.push({ x, y: deck, z, type: BT.Span });
      if (x === st.sx && z === st.sz) break;
    }
    const far = idx(st.sx, t.h[colOf(st.sx, st.sz)], st.sz);
    const walker = g.units.find((u) => u.alive && u.team === 0)!;
    const before = g.nav.findPath(walker.cell, [far], 120000, st.sx, st.sz);
    check('a skerry cannot be reached without a bridge', before === null, `strait of ${st.gap} cells to isle ${skerry.id}`);
    g.grant('wood', 40);
    g.grant('rope', 20);
    // A keeper who bridges far from the yard lays stockpiles by the bank first: every plank and every hank of rope is carried by hand.
    const near: Block[] = [];
    for (let r = 3; r < 16 && near.length < 3; r++) for (let dz = -r; dz <= r && near.length < 3; dz++) for (let dx = -r; dx <= r && near.length < 3; dx++) {
      if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
      const x = st.hx + dx, z = st.hz + dz;
      if (x < 2 || z < 2 || x > MAP - 4 || z > MAP - 4 || t.reach[colOf(x, z)] !== 1) continue;
      const y = t.h[colOf(x, z)];
      if (!w.canPlace(BT.Depot, x, y, z) || near.some((b) => Math.abs(b.x - x) < 3 && Math.abs(b.z - z) < 3)) continue;
      const b = w.addBuilt(BT.Depot, x, y, z);
      if (b) near.push(b);
    }
    if (near[0]) {
      near[0].want = 'wood';
      g.putIn(near[0], 'wood', PILE_CAPS.wood);
    }
    if (near[1]) {
      near[1].want = 'rope';
      g.putIn(near[1], 'rope', PILE_CAPS.rope);
    }
    if (near[2]) {
      near[2].want = 'wood';
      g.putIn(near[2], 'wood', PILE_CAPS.wood);
    }
    // A deck on its own juts one cell from its footing and no further: laid without posts, a cell holds only
    // where it lies on the ground (a shelving shore) or next to the bank or to such a cell.
    const bare = w.planSupport(spans);
    const jut = bare.filter((ok) => ok).length;
    const onGround = spans.map((c) => t.h[colOf(c.x, c.z)] === deck);
    const footed = spans.map((_, i) => onGround[i] || i === 0 || i === spans.length - 1 || onGround[i - 1] || onGround[i + 1]);
    check('a bridge deck without ropes juts one cell from its footing at each end, and no further',
      spans.length === st.gap && bare.every((ok, i) => ok === footed[i]) && (st.gap <= 2 + onGround.filter((v) => v).length * 2 || jut < spans.length),
      `${jut} of ${spans.length} deck cells would hold (${onGround.filter((v) => v).length} of them lie on the shore)`);
    // Posts: stone set beside each end of the deck, heads above it. One with its head k cells above the deck carries deck within twice k cells of it.
    const px = sx !== 0 ? 0 : 1, pz = sx !== 0 ? 1 : 0;
    const need = Math.min(ROPE.most, Math.ceil((Math.ceil(st.gap / 2) + 1) / ROPE.reach));
    const posts: { x: number; z: number }[] = [];
    for (const [ex, ez] of [[st.hx, st.hz], [st.sx, st.sz]] as const) for (const side of [-1, 1]) posts.push({ x: ex + px * side, z: ez + pz * side });
    const raise = (k: number): void => {
      for (const c of posts) for (let y = Math.min(t.h[colOf(c.x, c.z)], deck + 1); y <= deck + k; y++) if (!t.ground(c.x, y, c.z) && !w.blockAt(c.x, y, c.z)) w.addBuilt(BT.Stone, c.x, y, c.z);
    };
    const mid = spans[Math.floor(spans.length / 2)];
    raise(1);
    const low = w.planSupport(spans).filter((ok) => ok).length;
    const lowPost = w.ropePost(mid.x, mid.y, mid.z);
    raise(need);
    const high = w.planSupport(spans).filter((ok) => ok).length;
    check('posts with their heads above the deck carry it, and higher posts carry it further',
      (st.gap <= 6 || (low < spans.length && lowPost < 0)) && high === spans.length && w.ropePost(mid.x, mid.y, mid.z) >= 0 && ROPE.reach === 2,
      `posts one cell above the deck hold ${low} of ${spans.length} cells; ${need} above hold ${high}`);
    const laid = g.placeBlueprints(spans);
    let builtSpans = 0;
    // (Every plank and every hank of rope is carried across the island to it: that takes its time.)
    for (let i = 0; i < 70 && builtSpans < spans.length; i++) {
      g.clock = 0;
      run(g, 10);
      builtSpans = spans.filter((c) => w.blockAt(c.x, c.y, c.z)?.built).length;
    }
    check('the crew builds a rope bridge across the strait', laid.placed === spans.length && builtSpans === spans.length && w.ropes.size > 0, `${builtSpans}/${spans.length} spans, placed ${laid.placed}, refused ${laid.refused}, ${w.ropes.size} cells hang from ropes`);
    const wayOver = g.nav.findPath(walker.cell, [far], 120000, st.sx, st.sz);
    const farOk = g.nav.standable(st.sx, t.h[colOf(st.sx, st.sz)], st.sz);
    g.orderMove([walker.id], far);
    let across = false;
    const walk0 = Math.round(Math.hypot(walker.x - st.sx, walker.z - st.sz));
    // (The island is a long walk across now: three minutes for it, and less if they are over sooner.)
    for (let i = 0; i < 18 && !across; i++) {
      g.clock = 0;
      run(g, 10, () => {
        if (!across && walker.alive && t.reach[colOf(cellX(walker.cell), cellZ(walker.cell))] === skerry.id) across = true;
      });
    }
    check('the crew walks over the bridge to the skerry', across, `${walk0} cells off when sent, the way over ${wayOver ? wayOver.length + ' steps' : 'not found'} (the far bank at ${st.sx},${st.sz} ${farOk ? 'can be stood on' : 'cannot be stood on'}); ${across ? 'over' : `still at ${cellX(walker.cell)},${cellZ(walker.cell)} doing ${walker.task ? walker.task.t : 'nothing'}, role ${walker.role}`}; spans ${spans.map((c) => (w.blockAt(c.x, c.y, c.z)?.built ? 'B' : '-')).join('')}`);

    // A kindling ward by the skerry's cairn wakes its light.
    const cairn = w.cairns.find((c) => c.isle === skerry.id)!;
    let kind: [number, number] | null = null;
    for (let r = 1; r <= 3 && !kind; r++) {
      for (let dz = -r; dz <= r && !kind; dz++) {
        for (let dx = -r; dx <= r && !kind; dx++) {
          const x = cairn.x + dx, z = cairn.z + dz;
          if (Math.max(Math.abs(dx), Math.abs(dz)) === r && w.canPlace(BT.Kindler, x, t.h[colOf(x, z)], z)) kind = [x, z];
        }
      }
    }
    check('there is room for a kindling ward by the cairn', kind !== null);
    if (kind) {
      const dark0 = !w.inLight(cairn.x, cairn.z) && !cairn.lit;
      w.addBuilt(BT.Kindler, kind[0], t.h[colOf(kind[0], kind[1])], kind[1]);
      g.clock = 0;
      run(g, 30);
      const half = cairn.progress;
      run(g, 35);
      check('a kindling ward wakes the cairn light', dark0 && half > 0.3 && half < 0.8 && cairn.lit && g.stats.cairns === 1 && w.inLight(cairn.x, cairn.z), `dark before ${dark0}, half way ${half.toFixed(2)}, lit ${cairn.lit}`);
    }
  }

  // ---- 5e. stores -----------------------------------------------------------------------------------
  g.clock = 0;
  {
    const w = g.world;
    const pileSpot = (): [number, number, number] => {
      for (let r = 4; r < 12; r++) {
        for (let k = -r; k <= r; k++) {
          for (const [x, z] of [[bx + k, bz + r], [bx + r, bz + k], [bx + k, bz - r], [bx - r, bz + k]] as const) {
            const H = t.h[colOf(x, z)];
            // Level ground under all four of its columns.
            if ([[1, 0], [0, 1], [1, 1]].some(([i, k]) => t.h[colOf(x + i, z + k)] !== H || w.digMark[colOf(x + i, z + k)])) continue;
            if (w.canPlace(BT.Depot, x, H, z) && g.nav.standable(x, H, z) && !w.digMark[colOf(x, z)]) return [x, H, z];
          }
        }
      }
      return [-1, 0, -1];
    };
    // Fill every store with planks and logs: the felling must stop.
    g.grant('wood', g.roomFor('wood'));
    g.grant('logs', g.roomFor('logs'));
    const full = g.roomFor('logs') === 0 && g.roomFor('wood') === 0;
    run(g, 20); // loads already in hand come home and are heaped at the camp
    const logs1 = g.res.logs;
    run(g, 40);
    check('with the stores full the woodcutters stop', full && g.res.logs - logs1 <= 1, `logs ${logs1} -> ${g.res.logs}, room ${g.roomFor('logs')}`);
    // Two stockpiles give them room again: four logs each.
    const piles: [number, number, number][] = [];
    for (let i = 0; i < 2; i++) {
      const [x, y, z] = pileSpot();
      const b = x >= 0 ? w.addBuilt(BT.Depot, x, y, z) : null;
      if (!b) continue;
      piles.push([x, y, z]);
      g.setPileKind([b.id], 'logs'); // kept for logs: the first thing to be set down on a free stockpile would claim it
    }
    const room = g.roomFor('logs');
    const sum1 = g.res.logs + g.res.wood;
    // (A log is carried one at a time and at a heavy pace, and the cutter may be a long way off: give it the time.)
    const inUse = (): number => piles.filter(([x, y, z]) => (w.blockAt(x, y, z)?.stock ?? 0) > 0).length;
    for (let i = 0; i < 24 && inUse() === 0; i++) {
      g.clock = 0;
      run(g, 10);
    }
    const stocked = inUse();
    const whole = piles.every(([x, y, z]) => {
      const b = w.blockAt(x, y, z);
      return !!b && w.blockAt(x + 1, y + 1, z + 1) === b && w.blockAt(x + 1, y, z) === b && w.blockAt(x, y, z + 1) === b && w.blockAt(x + 2, y, z) !== b && w.blockAt(x, y + 2, z) !== b && w.blockAt(x, y, z + 2) !== b;
    });
    check('a stockpile is two by two by two', piles.length === 2 && whole);
    check('a stockpile gives room and the gathering goes on', piles.length === 2 && room === 2 * PILE_CAPS.logs && stocked >= 1 && g.res.logs + g.res.wood > sum1, `room ${room}, stockpiles in use ${stocked}/2, logs and planks ${sum1} -> ${g.res.logs + g.res.wood}`);
    // A cap: of what there is enough of no more is gathered, though the stores have room for it.
    const fresh = new Game(seed);
    const startsCapped = LIMITED.every((k) => fresh.limits[k] !== undefined) && !fresh.enough('logs');
    g.setLimit('logs', 0);
    run(g, 25); // what is already cut comes home
    // (And there is room for more than all that is cut and not yet home, so that it is the cap that holds the gathering back.)
    for (let i = 0; i < 12 && g.roomFor('logs') <= g.held('logs') - g.res.logs; i++) {
      const spare = g.addPile();
      if (!spare) break;
      g.setPileKind([spare.id], 'logs');
    }
    const held1 = g.held('logs');
    g.clock = 0;
    run(g, 40);
    const held2 = g.held('logs');
    const roomLeft = g.roomFor('logs');
    g.setLimit('logs', null);
    check('of what there is enough of, no more is gathered', startsCapped && g.enough('logs') === false && held2 <= held1 && roomLeft > 0, `a new game starts with caps ${startsCapped}; logs ${held1} -> ${held2} with room for ${roomLeft}`);
    // Gravel counts towards the cap on stone: eighty of it is four blocks on their way.
    const stoneNow = g.held('stone');
    g.setLimit('stone', stoneNow + 4);
    const before = g.enough('gravel');
    g.setLimit('stone', stoneNow);
    const after = g.enough('gravel') && g.enough('stone');
    g.setLimit('stone', null);
    check('the cap on stone holds back gravel too', !before && after, `stone held ${stoneNow}`);
  }

  // ---- 5f. a mine: a drift into the hill ---------------------------------------------------------------
  g.clock = 0;
  {
    const w = g.world;
    /** A drift of twelve cells along +x from here: a step down each cell until there is a roof over it, then level. */
    const driftFrom = (x0: number, z0: number): { x: number; z: number; f: number }[] => {
      const path: { x: number; z: number; f: number }[] = [];
      let f = t.h[colOf(x0, z0)] - 1;
      let under = false;
      for (let i = 0; i <= 11; i++) {
        const x = x0 + i;
        if (i > 0 && !under) f -= 1;
        path.push({ x, z: z0, f });
        if (!under && f + 1 <= t.h[colOf(x, z0)] - 3) under = true;
      }
      return path;
    };
    let x0 = -1, z0 = -1;
    for (let z = 24; z < MAP - 24 && x0 < 0; z++) {
      for (let x = 24; x < MAP - 36 && x0 < 0; x++) {
        if (Math.abs(x + 6 - bx) < 20 && Math.abs(z - bz) < 16) continue; // well clear of the hold
        let ok = true;
        for (let i = -1; i <= 12 && ok; i++) {
          const c = colOf(x + i, z);
          if (t.h[c] < SEA + 5 || t.reach[c] !== 1 || w.colBlocked[c] || w.digMark[c]) ok = false;
        }
        // Into the hill, not out of it: the far half of the drift has ground over it (the islands slope now).
        if (ok && driftFrom(x, z).some((c, i) => i >= 6 && t.h[colOf(c.x, c.z)] < c.f + 3)) ok = false;
        if (ok) {
          x0 = x;
          z0 = z;
        }
      }
    }
    check('found ground for the mine test', x0 >= 0);
    if (x0 >= 0) {
      const path = driftFrom(x0, z0);
      const end = path[path.length - 1];
      const roofed0 = t.h[colOf(end.x, end.z)];
      const marked = g.markMine(path);
      const bored0 = w.boreSet.size;
      for (let i = 0; i < 30 && (w.boreSet.size > 0 || path.some((c) => w.digMark[colOf(c.x, c.z)])); i++) {
        g.clock = 0;
        run(g, 10);
      }
      const open = path.filter((c) => g.nav.standable(c.x, c.f, c.z)).length;
      const shut = path.filter((c) => !g.nav.standable(c.x, c.f, c.z)).map((c) => `${c.x},${c.f},${c.z} (ground ${t.ground(c.x, c.f, c.z)}, under ${t.ground(c.x, c.f - 1, c.z)}, over ${t.ground(c.x, c.f + 1, c.z)}, built ${w.blockAt(c.x, c.f, c.z) ? w.blockAt(c.x, c.f, c.z)!.type : '-'}/${w.blockAt(c.x, c.f + 1, c.z) ? w.blockAt(c.x, c.f + 1, c.z)!.type : '-'}, height ${t.h[colOf(c.x, c.z)]})`);
      check('the crew drives the drift', marked > 0 && bored0 > 0 && w.boreSet.size === 0 && open === path.length, `marked ${marked} (${bored0} under a roof), ${open}/${path.length} cells open, ${w.boreSet.size} left${shut.length ? '; shut: ' + shut.join('; ') : ''}`);
      check('the ground over the drift stays where it was', t.h[colOf(end.x, end.z)] === roofed0 && t.caveN[colOf(end.x, end.z)] >= 2, `height ${roofed0} -> ${t.h[colOf(end.x, end.z)]}, hollow cells ${t.caveN[colOf(end.x, end.z)]}`);
      const goer = g.units.find((u) => u.alive && u.team === 0)!;
      g.orderMove([goer.id], idx(end.x, end.f, end.z));
      let inside = false;
      g.clock = 0;
      run(g, 60, () => {
        if (!inside && goer.alive && cellX(goer.cell) === end.x && cellZ(goer.cell) === end.z && cellY(goer.cell) === end.f) inside = true;
      });
      check('the crew walks to the end of the drift', inside);
    }
  }

  // ---- 5g. light and wards --------------------------------------------------------------------------
  g.clock = 0;
  {
    const w = g.world;
    const near = (type: BT, tx: number, tz: number, want: (x: number, z: number) => boolean): [number, number] | null => {
      for (let r = 0; r < 6; r++) {
        for (let dz = -r; dz <= r; dz++) {
          for (let dx = -r; dx <= r; dx++) {
            if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
            const x = tx + dx, z = tz + dz;
            if (t.reach[colOf(x, z)] === 1 && w.canPlace(type, x, t.h[colOf(x, z)], z) && want(x, z)) return [x, z];
          }
        }
      }
      return null;
    };
    const put = (type: BT, at: [number, number] | null) => (at ? w.addBuilt(type, at[0], t.h[colOf(at[0], at[1])], at[1]) : null);
    // A sear ward well outside the beacon's light stands dark until a relay carries the light to it.
    let wardAt: [number, number] | null = null;
    let relayAt: [number, number] | null = null;
    for (const [ux, uz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const cx = bx + 1 + ux * 18, cz = bz + 1 + uz * 18;
      const a = near(BT.Ward, cx, cz, (x, z) => !w.inLight(x, z));
      const rAt = a ? near(BT.Relay, bx + 1 + ux * 12, bz + 1 + uz * 12, (x, z) => w.inLight(x, z) && Math.hypot(x - a[0], z - a[1]) <= 7) : null;
      if (a && rAt) {
        wardAt = a;
        relayAt = rAt;
        break;
      }
    }
    check('found places for a ward and a relay', wardAt !== null && relayAt !== null);
    const ward = put(BT.Ward, wardAt);
    run(g, 1);
    const dark = !!ward && !ward.on;
    const relay = put(BT.Relay, relayAt);
    run(g, 1);
    check('a ward outside the light is dark, and a relay lights it', dark && !!relay && relay.on && !!ward && ward.on, `dark ${dark}, relay on ${relay?.on}, ward on ${ward?.on}`);
    const fed = !!relay && w.links.some((l) => l.to === relay.id && w.lights[l.from]?.id === 0);
    const feeds = !!relay && !!ward && w.links.some((l) => l.to === ward.id && w.lights[l.from]?.id === relay.id);
    check('a relay knows where its light comes from and what it feeds', fed && feeds, `from the beacon ${fed}, to the ward ${feeds}, ${w.links.length} links`);

    // A mend ward heals the crew standing round it.
    const mend = put(BT.Mend, near(BT.Mend, bx + 5, bz + 5, (x, z) => w.inLight(x, z)));
    const hurt = g.units.filter((u) => u.alive && u.team === 0).slice(0, 2);
    for (const u of hurt) u.hp = u.maxHp * 0.3;
    g.clock = 0;
    const mendBumps = g.stats.bumps;
    // (They may be a long walk away, at work on the far side of the island: the call is repeated until they have had their time by the ward.)
    let mendSecs = 0;
    for (; mendSecs < 120 && hurt.some((u) => u.alive && u.hp <= u.maxHp * 0.8); mendSecs += 10) {
      if (mend) g.orderMove(hurt.filter((u) => u.alive).map((u) => u.id), idx(mend.x + 1, t.h[colOf(mend.x + 1, mend.z)], mend.z));
      run(g, 10);
    }
    check('a mend ward heals the crew near it', !!mend && mend.on && hurt.every((u) => !u.alive || u.hp > u.maxHp * 0.8), `${hurt.map((u) => `${u.hp.toFixed(0)}/${u.maxHp}`).join(', ')} after ${mendSecs} s; tumbles meanwhile ${g.stats.bumps - mendBumps}`);

    // A spark ward throws bolts at raiders, and has to cool down after a burst.
    const spark = put(BT.Spark, near(BT.Spark, bx - 6, bz - 5, (x, z) => w.inLight(x, z)));
    let cooled = false;
    const foes: Unit[] = [];
    if (spark) {
      for (let i = 0; i < 3; i++) {
        const fx = spark.x - 5 - (i % 2), fz = spark.z - 1 + i;
        foes.push(g.spawnEnemy(i === 2 ? 'breaker' : 'scuttler', idx(fx, t.h[colOf(fx, fz)], fz)));
      }
      const hp0 = foes.reduce((n, u) => n + u.hp, 0);
      g.clock = 0;
      run(g, 12, () => {
        if (spark.coolUntil > g.time) cooled = true;
      });
      const hp1 = foes.reduce((n, u) => n + (u.alive ? Math.max(0, u.hp) : 0), 0);
      check('a spark ward hurts raiders and overheats', spark.on && cooled && hp1 < hp0 - 40, `raider health ${hp0.toFixed(0)} -> ${hp1.toFixed(0)}, overheated ${cooled}`);
      for (const u of foes) if (u.alive) g.kill(u);
      run(g, 1);
    } else check('a spark ward hurts raiders and overheats', false, 'no place for it');
  }

  // ---- 5h. new masonry, dig depth, kept stockpiles, loose goods, drowned lights -----------------------
  // On an island of its own, so that the raid and the soak below run on the ground the checks above left.
  {
    const gn = uncapped(new Game(seed));
    const w = gn.world;
    const tn = gn.terrain;
    const hx = w.beacon.x, hz = w.beacon.z;
    const walk = (from: number, to: number): { time: number; kinds: number[]; maxStep: number; arrived: boolean } => {
      const u = gn.spawnWorker()!;
      gn.setRole(u, 'knight');
      u.armed = true; // (a post is only taken with a weapon in hand)
      u.cell = from;
      u.x = cellX(from) + 0.5 + u.ox;
      u.z = cellZ(from) + 0.5 + u.oz;
      u.y = cellY(from);
      u.station = to;
      u.posted = true;
      const kinds: number[] = [];
      let last: unknown = null;
      let time = 0, prevY = u.y, maxStep = 0, arrived = false;
      for (let i = 0; i < 60 * 20; i++) {
        gn.update(TICK);
        w.events.length = 0;
        time += TICK;
        if (u.seg && u.seg !== last) {
          last = u.seg;
          kinds.push(u.seg.kind);
        }
        maxStep = Math.max(maxStep, Math.abs(u.y - prevY));
        prevY = u.y;
        if (u.cell === to && !u.seg) {
          arrived = true;
          break;
        }
      }
      gn.kill(u);
      return { time, kinds, maxStep, arrived };
    };
    const build = (cells: PlanCell[]): number => {
      const r = gn.placeBlueprints(cells);
      for (const id of [...w.blueprints].sort((a, b) => w.blocks[a]!.y - w.blocks[b]!.y)) w.finishBlock(w.blocks[id]!);
      return r.placed;
    };
    const clearAll = (cells: [number, number][], H: number): void => {
      for (const [x, z] of cells) for (let y = H + 4; y >= H; y--) {
        const b = w.blockAt(x, y, z);
        if (b) w.removeBlock(b, 'vanish');
      }
    };
    // Flat, clear ground: five columns along x, five along z.
    let fx = -1, fz = -1;
    const clear = (x: number, z: number): boolean => {
      const H = tn.h[colOf(x, z)];
      for (let i = -1; i <= 3; i++) {
        for (let k = -2; k <= 2; k++) {
          const c = colOf(x + i, z + k);
          if (tn.h[c] !== H || w.colBlocked[c] || w.cellBlock[idx(x + i, H, z + k)] || w.digMark[c]) return false;
        }
      }
      return true;
    };
    for (let r = 4; r < 18 && fx < 0; r++) {
      for (let k = -r; k <= r && fx < 0; k++) {
        for (const [x, z] of [[hx + k, hz + r], [hx + k, hz - r], [hx + r, hz + k], [hx - r, hz + k]] as const) {
          if (clear(x, z)) {
            fx = x;
            fz = z;
            break;
          }
        }
      }
    }
    check('found flat ground for the new masonry', fx >= 0);
    if (fx >= 0) {
      const H = tn.h[colOf(fx, fz)];
      const patch: [number, number][] = [];
      for (let i = -1; i <= 3; i++) for (let k = -2; k <= 2; k++) patch.push([fx + i, fz + k]);

      // Corner stairs. A straight flight up to the first level, a corner stair that turns right, and the top two up.
      const from = idx(fx - 1, H, fz);
      const top = idx(fx + 1, H + 2, fz + 1);
      const wrong = idx(fx + 1, H + 2, fz - 1);
      const turning = (hand: number): PlanCell[] => [
        { x: fx, y: H, z: fz, type: BT.Stairs, dir: 0 },
        { x: fx + 1, y: H, z: fz, type: BT.Stone },
        { x: fx + 1, y: H + 1, z: fz, type: BT.Winder, dir: hand },
        { x: fx + 1, y: H, z: fz + 1, type: BT.Stone },
        { x: fx + 1, y: H + 1, z: fz + 1, type: BT.Stone },
        { x: fx + 1, y: H, z: fz - 1, type: BT.Stone },
        { x: fx + 1, y: H + 1, z: fz - 1, type: BT.Stone },
      ];
      const placedR = build(turning(4));
      const pathR = gn.nav.findPath(from, [top]);
      const pathWrong = gn.nav.findPath(from, [wrong]);
      check('a stair that turns a corner is accepted and leads up', placedR === 7 && !!pathR && pathR.length === 3, `placed ${placedR}, ${pathR ? pathR.length + ' steps' : 'no path'}`);
      check('a corner stair lets nobody off on its other side', pathWrong === null || pathWrong.length > 3, pathWrong ? `${pathWrong.length} steps` : 'no path');
      const byTurn = walk(from, top);
      check('the turning stair is walked, not jumped', byTurn.arrived && byTurn.kinds.every((k) => k === SEG_WALK), `arrived ${byTurn.arrived}, steps ${byTurn.kinds.join(',')} in ${byTurn.time.toFixed(2)} s`);
      check('feet follow the steps round the corner', byTurn.maxStep < 0.09, `largest change in height in one tick ${byTurn.maxStep.toFixed(3)}`);
      // The same with a left-hand corner stair: now it comes out on the other side.
      w.removeBlock(w.blockAt(fx + 1, H + 1, fz)!, 'vanish');
      build([{ x: fx + 1, y: H + 1, z: fz, type: BT.Winder, dir: 0 }]);
      const pathL = gn.nav.findPath(from, [wrong]);
      const pathLtop = gn.nav.findPath(from, [top]);
      check('a left-hand corner stair turns the other way', !!pathL && pathL.length === 3 && (pathLtop === null || pathLtop.length > 3), `left ${pathL ? pathL.length : 'none'}, right ${pathLtop ? pathLtop.length : 'none'}`);
      clearAll(patch, H);

      // A pillar carries what is built on it, is walked past and is shot past.
      const pil: PlanCell[] = [
        { x: fx + 1, y: H, z: fz, type: BT.Pillar },
        { x: fx + 1, y: H + 1, z: fz, type: BT.Pillar },
        { x: fx + 1, y: H + 2, z: fz, type: BT.Stone },
      ];
      const placedP = build(pil);
      run(gn, 2);
      const carried = !!w.blockAt(fx + 1, H + 2, fz)?.built;
      w.removeBlock(w.blockAt(fx + 1, H, fz)!, 'vanish');
      run(gn, 3);
      const fell = !w.blockAt(fx + 1, H + 2, fz) && !w.blockAt(fx + 1, H + 1, fz);
      check('a pillar carries the stone built on it, and what it carried falls without it', placedP === 3 && carried && fell, `placed ${placedP}, carried ${carried}, fell ${fell}`);
      clearAll(patch, H);
      const wall: PlanCell[] = [];
      for (const k of [-2, -1, 1, 2]) for (let y = 0; y < 2; y++) wall.push({ x: fx + 1, y: H + y, z: fz + k, type: BT.Stone });
      for (let y = 0; y < 2; y++) wall.push({ x: fx + 1, y: H + y, z: fz, type: BT.Pillar });
      build(wall);
      const through = gn.nav.findPath(idx(fx, H, fz), [idx(fx + 2, H, fz)]);
      check('a pillar is walked past', !!through && through.length === 2, through ? `${through.length} steps` : 'no path');
      check('a pillar is shot past, a stone block is not', !w.opaque(fx + 1, H, fz) && w.opaque(fx + 1, H, fz + 1));
      clearAll(patch, H);

      // Rounded stone is stone: it stands in a wall and carries.
      const round = build([
        { x: fx, y: H, z: fz, type: BT.Corner, dir: 3 },
        { x: fx, y: H + 1, z: fz, type: BT.Stone },
      ]);
      check('rounded stone is built and built upon', round === 2 && w.blockAt(fx, H, fz)?.dir === 3 && w.opaque(fx, H, fz));
      clearAll(patch, H);

      // Dig depth: a mark says how many levels to take, up to the limit; inland that is far below the tide line.
      const dc = colOf(fx + 2, fz + 2);
      const d3 = applyCommand(gn, { k: 'dig', cols: [{ x: fx + 2, z: fz + 2 }], depth: 3 });
      const after3 = w.digMark[dc];
      applyCommand(gn, { k: 'dig', cols: [{ x: fx + 2, z: fz + 2 }], depth: DIG_DEPTH });
      const most = Math.min(DIG_DEPTH, H - tn.low[dc]);
      const afterMax = w.digMark[dc];
      applyCommand(gn, { k: 'eraseCols', cols: [{ x: fx + 2, z: fz + 2 }] });
      check('a dig mark carries its depth', d3.n === 1 && after3 === Math.min(3, most) && afterMax === most && w.digMark[dc] === 0, `3 deep -> ${after3}, then ${DIG_DEPTH} more -> ${afterMax} (limit ${most}), cleared -> ${w.digMark[dc]}`);
      {
        // Inland the ground may be dug far below the tide line; by the sea only down to it.
        let inland = -1, coast = -1;
        for (let i = 0; i < MAP * MAP; i++) {
          if (tn.reach[i] !== 1) continue;
          if (inland < 0 && tn.low[i] === 1 && tn.h[i] > SEA + 2) inland = i;
          if (coast < 0 && tn.low[i] === SEA && tn.h[i] > SEA) coast = i;
        }
        check('inland the ground can be dug below the tide line, by the sea only down to it', inland >= 0 && coast >= 0 && tn.h[inland] - tn.low[inland] > tn.h[inland] - SEA, `inland down to level ${inland >= 0 ? tn.low[inland] : '?'}, by the sea to ${coast >= 0 ? tn.low[coast] : '?'} (tide line ${SEA})`);
      }

      // Stockpiles kept for one material. The quarriers lay down their picks for this, so that the stone stores keep room.
      while (gn.countRole('quarrier') > 0) gn.adjustRole('quarrier', -1);
      // Level ground for a stockpile, with a cell clear all round it.
      const pileAt = (): NonNullable<ReturnType<typeof w.addBuilt>> => {
        for (let r = 3; r < 20; r++) {
          for (let k = -r; k <= r; k++) {
            for (const [x, z] of [[hx + k, hz + r], [hx + r, hz + k], [hx + k, hz - r], [hx - r, hz + k]] as const) {
              const Hp = tn.h[colOf(x, z)];
              let ok = true;
              for (let i = -1; i <= 2 && ok; i++) for (let j = -1; j <= 2 && ok; j++) {
                const c = colOf(x + i, z + j);
                if (tn.h[c] !== Hp || w.colBlocked[c] || w.digMark[c] || w.cellBlock[idx(x + i, Hp, z + j)]) ok = false;
              }
              if (!ok || !w.canPlace(BT.Depot, x, Hp, z)) continue;
              const b = w.addBuilt(BT.Depot, x, Hp, z);
              if (b) return b;
            }
          }
        }
        throw new Error('no ground for a stockpile');
      };
      const pa = pileAt();
      const pb = pileAt();
      const pc = pileAt();
      const set = applyCommand(gn, { k: 'pile', ids: [pa.id], kind: 'stone' });
      const refusedWood = !gn.pileTakes(pa, 'wood') && gn.putIn(pa, 'wood', 4) === 0;
      const tookStone = gn.putIn(pa, 'stone', 4);
      const tookWood = gn.putIn(pb, 'wood', 4);
      check('a stockpile kept for stone takes stone and nothing else', set.n === 1 && pa.want === 'stone' && refusedWood && tookStone === 4 && tookWood === 4, `set ${set.n}, wood refused ${refusedWood}, stone in ${tookStone}`);
      // Kept for planks from now on: the crew carries the stone that lies on it somewhere else.
      applyCommand(gn, { k: 'pile', ids: [pa.id], kind: 'wood' });
      const stone0 = gn.res.stone;
      let moved = false;
      run(gn, 90, () => {
        if (pa.stock === 0 || pa.store !== 'stone') moved = true;
      });
      check('goods on a stockpile kept for something else are carried off', moved && gn.res.stone >= stone0, `stock left ${pa.stock} ${pa.store ?? ''}, stone ${stone0} -> ${gn.res.stone}`);

      // Goods lying loose are carried in; nothing that does not fit in a store is lost.
      // (Rope: nothing is making any here. Stone would have to race the gravel that is being set into blocks
      // for the same room in the stores.)
      const forRope = gn.addPile(); // (room for it: a stack holds ten, and this one is kept for rope)
      if (forRope) gn.setPileKind([forRope.id], 'rope');
      const s0 = gn.res.rope;
      const lying0 = gn.looseTotal('rope');
      const room0 = gn.roomFor('rope');
      gn.dropLoose(fx + 2, H, fz + 1, 'rope', 9);
      const lying = gn.looseTotal('rope') - lying0;
      const inStores = gn.res.rope;
      let gone = -1, clock = 0;
      run(gn, 150, () => {
        clock += TICK;
        if (gone < 0 && gn.looseTotal('rope') === 0) gone = clock;
      });
      check('goods lying loose are counted apart and carried in', lying === 9 && inStores === s0 && room0 >= 9 + lying0 && gone > 0 && gn.res.rope >= s0 + 9 + lying0, `rope lying ${lying} (and ${lying0} from before), room ${room0}, stores ${s0} -> ${gn.res.rope}, all in after ${gone.toFixed(0)} s`);
      gn.grant('flax', gn.roomFor('flax'));
      const flax0 = gn.res.flax;
      gn.add('flax', 3, fx + 2, fz + 1);
      check('what will not fit in a store is set down, not lost', gn.roomFor('flax') === 0 && gn.res.flax === flax0 && gn.looseTotal('flax') === 3, `room ${gn.roomFor('flax')}, lying ${gn.looseTotal('flax')}`);
      void pc;
    }

    // Drowned lights: slower to kindle, they call wardens while they are worked on, and send part of every raid until they burn clean.
    const drowned = w.cairns.filter((c) => c.foe);
    console.log(`cairn lights: ${w.cairns.length}, of them drowned: ${drowned.length}`);
    // (One light on every island but the keeper's own: three large islands and five small ones. Two of the large ones' lights are drowned.)
    check('an island has cold lights and drowned lights', w.cairns.length === 8 && drowned.length === 2 && w.cairns.filter((c) => !c.foe && !c.lit).length >= 5, `${drowned.length} drowned of ${w.cairns.length}`);
    const plan = (): number => {
      const inner = gn as unknown as { planRaid(): void; spawnQueue: unknown[] };
      inner.planRaid();
      return inner.spawnQueue.length;
    };
    gn.day = 4;
    const sent0 = plan();
    const light = drowned[0];
    if (light) {
      let kind: [number, number] | null = null;
      for (let r = 1; r <= KINDLE.range && !kind; r++) {
        for (let dz = -r; dz <= r && !kind; dz++) {
          for (let dx = -r; dx <= r && !kind; dx++) {
            const x = light.x + dx, z = light.z + dz;
            if (Math.max(Math.abs(dx), Math.abs(dz)) === r && w.canPlace(BT.Kindler, x, tn.h[colOf(x, z)], z)) kind = [x, z];
          }
        }
      }
      check('there is room for a kindling ward by the drowned light', kind !== null);
      if (kind) {
        const ward = w.addBuilt(BT.Kindler, kind[0], tn.h[colOf(kind[0], kind[1])], kind[1])!;
        gn.clock = 0;
        let called = 0, struck = false, half = -1, litAt = -1, time = 0;
        const seen = new Set<number>();
        run(gn, KINDLE.time * DROWNED.slow + 30, () => {
          time += TICK;
          for (const u of gn.units) {
            if (!u.alive || u.gloom !== light.id) continue;
            if (!seen.has(u.id)) {
              seen.add(u.id);
              called++;
            }
            // The ward is defended: a warden that sets about it is cut down.
            if (u.breakId === ward.id) {
              struck = true;
              gn.kill(u);
            }
          }
          if (half < 0 && time >= KINDLE.time) half = light.progress;
          if (litAt < 0 && light.lit) litAt = time;
          if (gn.clock > 120) gn.clock = 0; // keep it day
        });
        check('a drowned light is twice as slow to kindle', half > 0.35 && half < 0.65 && litAt > KINDLE.time * DROWNED.slow - 8, `at ${KINDLE.time} s ${half.toFixed(2)}, lit after ${litAt.toFixed(0)} s`);
        check('it calls wardens out of the water, and they go for the ward', called >= DROWNED.call * 2 && struck, `${called} wardens, ward attacked ${struck}`);
        run(gn, 6);
        const left = gn.units.filter((u) => u.alive && u.gloom === light.id).length;
        check('lit clean, it is yours: its wardens burn and its light carries wards', light.lit && !light.foe && left === 0 && gn.wardens === gn.units.filter((u) => u.alive && u.gloom).length && w.inLight(light.x, light.z), `its wardens left ${left}; counted in all ${gn.wardens}`);
        const sent1 = plan();
        check('a light burnt clean keeps its share of the raid in the sea', sent1 < sent0, `raiders planned ${sent0} -> ${sent1}`);
      }
    }
  }

  // ---- 5l. a drowned light's guard, the fallen and the light, orders by pointing, a hold where nothing comes ashore ----
  {
    const place = (u: Unit, cell: number): void => {
      u.task = null; u.path = null; u.seg = null; u.target = 0; u.forced = false;
      u.cell = cell;
      u.ox = 0; u.oz = 0;
      u.x = cellX(cell) + 0.5; u.y = cellY(cell); u.z = cellZ(cell) + 0.5;
      u.station = cell; u.posted = true;
      u.spawnT = 0; u.stun = 0; u.spare = 0; u.wait = 0; u.vx = 0; u.vz = 0;
      u.hp = u.maxHp;
    };
    const gq = uncapped(new Game(seed));
    const wq = gq.world;
    const raid = gq as unknown as { spawnQueue: unknown[]; dayLen: number };
    const keepDay = (): void => {
      raid.spawnQueue.length = 0;
      if (gq.clock > 150) gq.clock = 40;
    };
    const foes = wq.cairns.filter((c) => c.foe);
    const guardsOf = (c: Cairn): Unit[] => gq.units.filter((u) => u.alive && u.team === 1 && u.gloom === c.id);
    const off = (u: { x: number; z: number }, c: Cairn): number => Math.max(Math.abs(c.x + 0.5 - u.x), Math.abs(c.z + 0.5 - u.z));
    const full = (): boolean => foes.every((c) => guardsOf(c).length === CAIRN_GUARD.length && guardsOf(c).every((u) => off(u, c) <= DROWNED.gloom));
    check('every drowned light has its guard from the first day', foes.length > 0 && full() && gq.wardens === foes.length * CAIRN_GUARD.length && gq.enemies === gq.wardens,
      `${foes.length} drowned lights, ${gq.wardens} on guard`);
    // A day, a short night and a morning with nobody near (and the raid kept in the sea): they stand in the gloom, unwithered.
    for (let i = 0; i < 600 && !(gq.day >= 2 && !gq.night && gq.clock >= 40); i++) run(gq, 1, () => { raid.spawnQueue.length = 0; });
    const whole = foes.every((c) => guardsOf(c).every((u) => u.hp >= u.maxHp));
    check('the guard keeps to the gloom of its light, where the daylight does not wither it', full() && whole && gq.day >= 2 && !gq.night && gq.state === 'playing', `day ${gq.day}, ${gq.wardens} on guard`);

    /** A place to stand on a drowned light's own skerry, `d` cells from it. */
    const stand = (c: Cairn, d: number): number => {
      for (const [ux, uz] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]] as const) {
        const x = c.x + ux * d, z = c.z + uz * d;
        if (x < 2 || z < 2 || x >= MAP - 2 || z >= MAP - 2) continue;
        const y = gq.terrain.h[colOf(x, z)];
        if (y > SEA && gq.nav.standable(x, y, z)) return idx(x, y, z);
      }
      return -1;
    };
    const home = gq.units.find((u) => u.alive && u.team === 0)!.cell;
    const c0 = foes[0];
    const mover = gq.units.find((u) => u.alive && u.team === 0)!;
    const inCell = stand(c0, 4);
    let struck = false;
    if (inCell >= 0) {
      place(mover, inCell);
      run(gq, 14, () => {
        keepDay();
        if (mover.hp < mover.maxHp || !mover.alive) struck = true;
      });
    }
    check('whoever comes into the gloom is set upon, by day as well', inCell >= 0 && struck && !gq.night, `ground there ${inCell >= 0}, struck ${struck}`);
    if (mover.alive) place(mover, home);
    // Out of the gloom by day nobody follows: the guard stops at its edge.
    let outCell = -1;
    let cOut = c0;
    for (const c of foes) {
      outCell = stand(c, DROWNED.gloom + 2);
      if (outCell >= 0) {
        cOut = c;
        break;
      }
    }
    if (outCell >= 0) {
      const second = gq.units.find((u) => u.alive && u.team === 0 && u !== mover) ?? mover;
      place(second, outCell);
      let left = false, hurt = false;
      run(gq, 12, () => {
        keepDay();
        if (!second.alive || second.hp < second.maxHp) hurt = true;
        else if (second.cell !== outCell && !second.seg) place(second, outCell); // (it would walk off about its work)
        for (const u of guardsOf(cOut)) if (off(u, cOut) > DROWNED.gloom) left = true;
      });
      check('by day the guard does not follow anyone out of the gloom', !left && !hurt, `left the gloom ${left}, struck ${hurt}`);
      if (second.alive) place(second, home);
    } else console.log('(no ground two cells outside the gloom on a drowned skerry of this island: that check is left out)');
    // Whoever is lost of the guard is replaced at dusk.
    const fallen = guardsOf(c0)[0];
    if (fallen) gq.kill(fallen);
    const short = guardsOf(c0).length;
    gq.clock = raid.dayLen - 2;
    run(gq, 5, () => { raid.spawnQueue.length = 0; });
    check('whoever the guard lost comes out of the water again at dusk', short === CAIRN_GUARD.length - 1 && guardsOf(c0).length === CAIRN_GUARD.length && gq.night && gq.wardens === gq.units.filter((u) => u.alive && u.gloom).length,
      `${short} -> ${guardsOf(c0).length} of ${CAIRN_GUARD.length}`);

    // The fallen and the light, in a hold where nothing comes ashore.
    const gp = new Game(seed, { peaceful: true });
    const wp = gp.world;
    const day = (): void => {
      if (gp.clock > 150) gp.clock = 40;
    };
    check('a hold where nothing comes ashore has no drowned lights and no guards', gp.peaceful && gp.enemies === 0 && gp.wardens === 0 && wp.cairns.length === wq.cairns.length && wp.cairns.every((c) => !c.foe),
      `${wp.cairns.length} cairn lights, ${wp.cairns.filter((c) => c.foe).length} drowned, ${gp.enemies} enemies`);
    run(gp, 20, day);
    // Souls. The lamp makes one new soul every morning, and one more for every cairn light that burns; one of
    // the crew who dies is made again over two full days. They dance by the lamp until a click on the beacon calls them out.
    const toDawn = (): void => {
      const d0 = gp.day;
      gp.clock = gp.dayLen + NIGHT_LEN - 0.5;
      for (let i = 0; i < 100 && gp.day === d0; i++) run(gp, 0.1);
    };
    const crew0 = gp.crew;
    const none = applyCommand(gp, { k: 'revive' });
    check('on the first day no soul dances by the lamp yet, and a click on the beacon calls nobody', gp.souls === 0 && gp.making.length === 0 && none.n === 0 && gp.soulBar() !== '', `souls ${gp.souls}, called ${none.n}`);
    toDawn();
    const first = gp.souls;
    const ids = new Set(gp.units.map((u) => u.id));
    const out = applyCommand(gp, { k: 'revive' });
    const came = gp.units.find((u) => !ids.has(u.id));
    run(gp, 1, day);
    check('every morning the lamp has made one new soul, and a click on the beacon calls it out to work', first === SOULS.perDawn && out.n === 1 && gp.souls === 0 && gp.crew === crew0 + 1 && !!came && came.role === 'builder' && !came.armed && came.carryN === 0 && gp.stats.revived === 1,
      `${first} at dawn, called ${out.n}, crew ${crew0} -> ${gp.crew}`);
    // One of the crew dies on day 2: made again over days 3 and 4, and there on the morning of day 5.
    const died = gp.day;
    gp.kill(gp.units.find((u) => u.alive && u.team === 0)!);
    run(gp, 1, day);
    const waiting = gp.making.length;
    const mornings: number[] = [];
    for (let i = 0; i < SOULS.days + 1; i++) {
      toDawn();
      mornings.push(gp.souls);
      applyCommand(gp, { k: 'revive' });
      run(gp, 1, day);
    }
    check('one who dies is made again over two full days, and is ready on the morning after them', waiting === 1 && gp.day === died + SOULS.days + 1 && mornings.join() === [1, 1, 2].join() && gp.making.length === 0 && gp.crew === crew0 + 1 + SOULS.days + 1,
      `died on day ${died}; souls on the mornings after: ${mornings.join(', ')}; crew ${gp.crew}`);
    // A cairn light that burns for the hold: one more soul every morning.
    wp.cairns[0].lit = true;
    toDawn();
    const withCairn = gp.souls;
    wp.cairns[0].lit = false;
    // Souls wait by the lamp for as long as they are left to, and the rock feeds no more than MAX_WORKERS hands.
    toDawn();
    const kept = gp.souls;
    for (let i = 0; i < MAX_WORKERS + 4; i++) toDawn();
    const most = gp.crew + gp.souls + gp.making.length;
    const all = applyCommand(gp, { k: 'revive' }).n;
    run(gp, 1, day);
    check('a cairn light that burns makes one more soul every morning; souls wait to be called, and the rock feeds no more than its number of hands',
      withCairn === SOULS.perDawn + SOULS.perCairn && kept === withCairn + SOULS.perDawn && most === MAX_WORKERS && all === MAX_WORKERS - (crew0 + 1 + SOULS.days + 1) && gp.crew === MAX_WORKERS && gp.souls === 0 && gp.soulBar() !== '',
      `${withCairn} with a cairn lit, ${kept} a morning later, ${most} in all at most; called ${all}, crew ${gp.crew}`);
    check('the new orders are checked like any other', saneCommand({ k: 'revive' }) && saneCommand({ k: 'want', node: 3, on: true }) && saneCommand({ k: 'fetch', piece: 2, on: false })
      && !saneCommand({ k: 'want', node: 0, on: true }) && !saneCommand({ k: 'want', node: 3 }) && !saneCommand({ k: 'fetch', piece: 'a', on: true }));

    // Orders by pointing. Planks and logs are at their caps here: nobody saws, and nobody fells a tree unasked.
    const go = new Game(seed, { peaceful: true });
    const wo = go.world;
    go.setLimit('wood', 0);
    const noon = (): void => {
      if (go.clock > 150) go.clock = 40;
    };
    const hb = wo.beacon;
    // Stockpiles set aside for logs (the yard's free ones soon fill with whatever is brought first).
    const logPiles: number[] = [];
    for (let r = 8; r < 26 && logPiles.length < 5; r++) {
      for (let k = -r; k <= r && logPiles.length < 5; k += 3) {
        for (const [x, z] of [[hb.x + k, hb.z + r], [hb.x + r, hb.z + k], [hb.x + k, hb.z - r], [hb.x - r, hb.z + k]] as const) {
          const y = go.terrain.h[colOf(x, z)];
          if (logPiles.length < 5 && go.terrain.reach[colOf(x, z)] === 1 && wo.canPlace(BT.Depot, x, y, z)) logPiles.push(wo.addBuilt(BT.Depot, x, y, z)!.id);
        }
      }
    }
    applyCommand(go, { k: 'pile', ids: logPiles, kind: 'logs' });
    const far = (n: { x: number; z: number }): number => Math.abs(n.x - hb.x) + Math.abs(n.z - hb.z);
    const trees = wo.nodes.filter((n): n is ResNode => !!n && n.kind === 'tree' && go.terrain.reach[colOf(n.x, n.z)] === 1).sort((a, b) => far(a) - far(b));
    const logs0 = go.res.logs;
    run(go, 40, noon);
    const unasked = go.stats.felled;
    const t1 = trees[2];
    const asked = applyCommand(go, { k: 'want', node: t1.id, on: true });
    const marked = wo.wantedNodes.has(t1.id) && t1.wanted > 0;
    for (let i = 0; i < 200 && t1.alive; i++) run(go, 1, noon);
    const downAfter = go.stats.felled;
    for (let i = 0; i < 240 && go.res.logs < logs0 + TREE.logs; i++) run(go, 1, noon);
    check('a tree the keeper points at is felled and its logs are brought in, whatever the cap says', unasked === 0 && asked.n === 1 && marked && !t1.alive && downAfter >= 1 && go.res.logs >= logs0 + TREE.logs && !wo.wantedNodes.has(t1.id),
      `felled unasked ${unasked}; then ${downAfter} down, logs in the stores ${logs0} -> ${go.res.logs}`);
    // With no woodcutter in the hold, another hand takes the order after a little while.
    for (const u of go.units) if (u.alive && u.team === 0 && !u.task) u.role = 'quarrier';
    for (const u of go.units) if (u.alive && u.team === 0 && u.role === 'woodcutter') go.setRole(u, 'quarrier');
    const t2 = trees.find((n) => n.alive && n !== t1)!;
    applyCommand(go, { k: 'want', node: t2.id, on: true });
    for (let i = 0; i < 260 && t2.alive; i++) run(go, 1, noon);
    check('with no woodcutter in the hold, another hand takes the order', !t2.alive && go.countRole('woodcutter') === 0, `woodcutters ${go.countRole('woodcutter')}, tree standing ${t2.alive}`);
    // An order can be withdrawn.
    const t3 = trees.filter((n) => n.alive).sort((a, b) => far(b) - far(a))[0];
    applyCommand(go, { k: 'want', node: t3.id, on: true });
    applyCommand(go, { k: 'want', node: t3.id, on: false });
    run(go, 12, noon);
    check('an order is withdrawn as easily as it is given', t3.alive && t3.wanted === 0 && !wo.wantedNodes.has(t3.id) && !go.units.some((u) => u.alive && u.task?.t === 'gather' && u.task.node === t3.id));
    // A fallen piece that is pointed at is fetched before a nearer one.
    for (let i = 0; i < 200 && go.phys.debris.some((d) => d.keep && !d.dead); i++) run(go, 1, noon);
    // (Room for two more logs, whatever the felling before this left on the stacks.)
    for (let i = 0; i < 2; i++) {
      const stack = go.addPile();
      if (stack) go.setPileKind([stack.id], 'logs');
    }
    const logRoom = go.roomFor('logs');
    const spot = (dx: number): number => go.nav.nearestStandable(hb.x + dx, hb.y, hb.z + 6, 6);
    const nearAt = spot(3), farAt = spot(15);
    const lay = (cell: number, sd: number) => go.phys.spawnLog(cellX(cell) + 0.5, cellY(cell) + 0.4, cellZ(cell) + 0.5, 0, 0, 0, false, sd);
    const nearLog = lay(nearAt, 0.11), farLog = lay(farAt, 0.47);
    // (Nobody looks for work until both lie still: a piece can only be taken once it does, and which of the
    // two comes to rest first is chance, not the order of things.)
    for (let i = 0; i < 900 && (nearLog.rest < 0.6 || farLog.rest < 0.6); i++) {
      for (const u of go.units) if (u.alive && u.team === 0 && !u.task) u.think = 1;
      run(go, TICK, noon);
    }
    const settled = nearLog.rest >= 0.5 && farLog.rest >= 0.5 && !nearLog.claim && !farLog.claim && !nearLog.dead && !farLog.dead;
    const order = applyCommand(go, { k: 'fetch', piece: farLog.id, on: true });
    for (const u of go.units) if (u.alive && u.team === 0 && !u.task) u.think = 0;
    let tNear = -1, tFar = -1, tick = 0;
    for (let i = 0; i < 4000 && (tNear < 0 || tFar < 0); i++) {
      run(go, TICK, noon);
      tick++;
      if (tFar < 0 && (farLog.claim || farLog.dead)) tFar = tick;
      if (tNear < 0 && (nearLog.claim || nearLog.dead)) tNear = tick;
    }
    check('a fallen piece the keeper points at is fetched before a nearer one', nearAt >= 0 && farAt >= 0 && settled && order.n === 1 && tFar >= 0 && (tNear < 0 || tFar <= tNear),
      `both lying still ${settled}; room for ${logRoom} logs; the far one taken at tick ${tFar}, the near one at ${tNear}`);

    // No seventh night to hold out for, and no defeat while the beacon stands.
    gp.day = FINAL_NIGHT;
    gp.clock = (gp as unknown as { dayLen: number }).dayLen - 2;
    let ashore = 0;
    run(gp, 40, () => { ashore = Math.max(ashore, gp.enemies); });
    check('there is no seventh night to hold out for: the building goes on', gp.day === FINAL_NIGHT + 1 && gp.state === 'playing' && ashore === 0 && gp.crew <= MAX_WORKERS, `day ${gp.day}, state ${gp.state}, ${ashore} ashore`);
    for (const u of gp.units) if (u.alive && u.team === 0) gp.kill(u);
    run(gp, 3);
    check('with nobody left alive the hold is not lost while the beacon stands', gp.crew === 0 && gp.making.length > 0 && gp.state === 'playing', `crew ${gp.crew}, being made again ${gp.making.length}, state ${gp.state}`);
  }

  // ---- 5m. weapon racks, weapons taken and hung back, weapons made up to their cap, lamps four to a stack ----
  {
    const ga = camp(new Game(seed)); // (with the caps a new game starts with)
    const wa = ga.world;
    const keepDay = (): void => {
      if (ga.clock > 150) ga.clock = 40;
    };
    const stores = (): { id: number; type: BT; store: ResKind | null; stock: number }[] => [...wa.depots].map((id) => wa.blocks[id]!);
    const racks = stores().filter((b) => b.type === BT.Rack);
    const onRacks = (kind: ResKind): number => stores().reduce((n, b) => n + (b.type === BT.Rack && b.store === kind ? b.stock : 0), 0);
    check('weapons hang on weapon racks, four to a rack at most',
      racks.length === CAMP_RACKS.length && CAMP_RACKS.every(([k, n]) => onRacks(k) === n && ga.res[k] === n) && FIGHTERS.every((f) => PILE_CAPS[WEAPON_OF[f]] === 4) && racks.every((b) => b.stock <= 4),
      `${racks.length} racks: ${CAMP_RACKS.map(([k]) => `${onRacks(k)} ${k}`).join(', ')}`);
    const pile = stores().find((b) => b.type === BT.Depot && b.stock === 0)!;
    const wrongRack = applyCommand(ga, { k: 'pile', ids: [racks[0].id], kind: 'wood' });
    const wrongPile = applyCommand(ga, { k: 'pile', ids: [pile.id], kind: 'sword' });
    check('a rack is kept for weapons and nothing else, and a stockpile for no weapon', wrongRack.n === 0 && wrongPile.n === 0, `planks on a rack ${wrongRack.n}, swords on a stockpile ${wrongPile.n}`);
    check('the four trades under arms each have a weapon of their own and clothes of their own',
      FIGHTERS.length === 4 && new Set(FIGHTERS.map((f) => WEAPON_OF[f])).size === 4 && new Set(FIGHTERS.map((f) => GARB_OF[f])).size === 4 && FIGHTERS.every((f) => GARB_OF[f] > 0),
      FIGHTERS.map((f) => `${f}: ${WEAPON_OF[f]}`).join(', '));

    // Two of the crew become knights: each fetches a sword and shield before anything else, and changes clothes with it.
    const swords0 = ga.res.sword;
    applyCommand(ga, { k: 'role', role: 'knight', delta: 2 });
    const knights = (): Unit[] => ga.units.filter((u) => u.alive && u.team === 0 && u.role === 'knight');
    const bare = knights().length === 2 && knights().every((u) => !u.armed && u.garb === 0);
    run(ga, 45, keepDay);
    const armed = knights().filter((u) => u.armed).length;
    check('a knight fetches a sword and shield from a rack before standing watch', bare && armed === 2 && ga.res.sword === swords0 - 2 && ga.held('sword') === swords0,
      `${armed} of 2 armed; on the racks ${swords0} -> ${ga.res.sword}, held in all ${ga.held('sword')}`);
    const others = ga.units.filter((u) => u.alive && u.team === 0 && u.role !== 'knight');
    check('whoever takes up arms changes into the trade\'s clothes, and nobody else does', knights().every((u) => u.garb === GARB_OF.knight) && others.every((u) => u.garb === 0),
      `knights in ${knights().map((u) => u.garb).join(' and ')}, the rest in ${[...new Set(others.map((u) => u.garb))].join()}`);
    // And leave it again: the swords go back where they hung, and the clothes come off with them.
    applyCommand(ga, { k: 'role', role: 'knight', delta: -2 });
    run(ga, 45, keepDay);
    check('whoever leaves the trade hangs the weapon back on a rack and changes back', ga.countRole('knight') === 0 && ga.res.sword === swords0 && onRacks('sword') === swords0 && ga.units.every((u) => u.team !== 0 || !u.alive || u.garb === 0),
      `on the racks again ${ga.res.sword}`);
    // A trade with no weapon on any rack is taken up all the same, bare-handed, until one is made.
    applyCommand(ga, { k: 'role', role: 'arbalist', delta: 1 });
    run(ga, 20, keepDay);
    const waiting = ga.units.filter((u) => u.alive && u.team === 0 && u.role === 'arbalist');
    check('a soldier whose weapon has not been made waits for it unarmed, in working clothes', ga.res.crossbow === 0 && waiting.length === 1 && !waiting[0].armed && waiting[0].garb === 0, `${waiting.length} arbalist, armed ${waiting.map((u) => u.armed).join()}`);
    applyCommand(ga, { k: 'role', role: 'arbalist', delta: -1 });

    // Nothing is made at a bench unasked. An armourer's bench, iron and planks in the stores: nothing happens
    // until something is ordered, and then exactly that is made.
    const site = (type: BT): { x: number; y: number; z: number } => {
      for (let r = 5; r < 24; r++) {
        for (let k = -r; k <= r; k++) {
          for (const [x, z] of [[wa.beacon.x + k, wa.beacon.z + r], [wa.beacon.x + r, wa.beacon.z + k], [wa.beacon.x + k, wa.beacon.z - r], [wa.beacon.x - r, wa.beacon.z + k]] as const) {
            const H = ga.terrain.h[colOf(x, z)];
            if (wa.canPlace(type, x, H, z) && ga.nav.standable(x, H, z)) return { x, y: H, z };
          }
        }
      }
      return { x: -1, y: 0, z: -1 };
    };
    const at = site(BT.Armoury);
    wa.addBuilt(BT.Armoury, at.x, at.y, at.z);
    const bench = wa.blockAt(at.x, at.y, at.z)!;
    const spare = ga.addPile(BT.Rack)!; // (somewhere for halberds to hang: a rack holds one kind)
    const crafted0 = ga.stats.crafted;
    const idle0 = { halberd: ga.held('halberd'), sword: ga.held('sword'), iron: ga.res.iron };
    applyCommand(ga, { k: 'job', job: 'craft', max: 3 });
    run(ga, 40, keepDay);
    const unasked = ga.held('halberd') === idle0.halberd && ga.held('sword') === idle0.sword && ga.res.iron === idle0.iron && !bench.orders;
    check('a bench makes nothing unasked, with all it would need lying in the stores', at.x >= 0 && bench.built && unasked && idle0.iron >= 2 && ga.res.wood >= 2,
      `halberds ${ga.held('halberd')}, swords ${ga.held('sword')}, iron ${idle0.iron} -> ${ga.res.iron}`);
    const wrongOrder = applyCommand(ga, { k: 'order', block: bench.id, out: 'bow', delta: 1 });
    const o1 = applyCommand(ga, { k: 'order', block: bench.id, out: 'halberd', delta: 1 });
    const o2 = applyCommand(ga, { k: 'order', block: bench.id, out: 'halberd', delta: 1 });
    const queued = bench.orders ? bench.orders.join() : '';
    run(ga, 90, keepDay);
    const made = ga.held('halberd') - idle0.halberd;
    const iron1 = ga.res.iron;
    run(ga, 40, keepDay);
    check('a bench makes what is ordered of it, one order at a time, and stops when the list is empty',
      wrongOrder.n === 0 && o1.n === 1 && o2.n === 1 && queued === 'halberd,halberd' && made === 2 && ga.held('halberd') - idle0.halberd === 2 && !bench.orders && ga.res.iron === iron1 && iron1 === idle0.iron - 2,
      `ordered ${queued}; made ${made}, iron ${idle0.iron} -> ${iron1}, orders left ${bench.orders ? bench.orders.length : 0}`);
    check('what the armourer makes is hung on a rack of its own kind', spare.store === 'halberd' && spare.stock === 2 && ga.res.halberd === 2, `the new rack holds ${spare.stock} ${spare.store}`);
    // The list is eight long at most, and an order can be taken back before it is begun.
    let taken = 0;
    for (let i = 0; i < ORDERS_MOST + 2; i++) taken += applyCommand(ga, { k: 'order', block: bench.id, out: 'sword', delta: 1 }).n;
    const full = bench.orders ? bench.orders.length : 0;
    let back = 0;
    for (let i = 0; i < ORDERS_MOST + 2; i++) back += applyCommand(ga, { k: 'order', block: bench.id, out: 'sword', delta: -1 }).n;
    check('a bench can be asked for eight things at a time and no more, and an order can be taken back', ORDERS_MOST === 8 && taken === 8 && full === 8 && back === 8 && !bench.orders, `${taken} taken of ${ORDERS_MOST + 2} asked, ${back} taken back`);
    void crafted0;

    // Lamps stand on stockpiles, four of one kind to a stack.
    for (let i = 0; i < 3; i++) ga.addPile();
    ga.grant('sear', 6);
    const lamps = stores().filter((b) => b.store !== null && LAMP_ITEMS.includes(b.store));
    check('lamps and wards stand on stockpiles, four of a kind to a stack',
      PILE_CAPS.sear === 4 && ga.res.sear === 6 && lamps.length === 2 && lamps.every((b) => b.type === BT.Depot && b.store === 'sear' && b.stock <= 4) && lamps.reduce((n, b) => n + b.stock, 0) === 6,
      `6 sear wards on ${lamps.length} stockpiles: ${lamps.map((b) => b.stock).join(' and ')}`);

    // A load slows whoever carries it, and stone, logs and lamps most of all.
    check('a load is carried at a slower pace, the heavy ones slowest',
      loadPace(null, 0, false) === 1 && loadPace('wood', 4, false) === LOADED.pace && loadPace('stone', 1, false) === LOADED.heavy && loadPace('logs', 1, false) === LOADED.heavy
      && loadPace(null, 0, true) === LOADED.heavy && LOADED.heavy < LOADED.pace && LOADED.pace < 1,
      `planks ${LOADED.pace}, stone, logs and lamps ${LOADED.heavy} of an empty-handed walk`);
  }

  // ---- 5n. the bell is obeyed at once, and so is the all-clear -----------------------------------------
  {
    const gb = manned(new Game(seed));
    const home = gb.world.beacon;
    const hands = (): Unit[] => gb.units.filter((u) => u.alive && u.team === 0 && !u.rag);
    const out = (u: Unit): number => Math.hypot(u.x - (home.x + 1), u.z - (home.z + 1));
    // Everyone is sent on a long errand, to ground some thirty cells from the beacon.
    let dest = -1;
    look: for (let r = 34; r >= 20; r -= 2) {
      for (let a = 0; a < 16; a++) {
        const x = Math.round(home.x + Math.cos((a * Math.PI) / 8) * r);
        const z = Math.round(home.z + Math.sin((a * Math.PI) / 8) * r);
        const c = gb.nav.nearestStandable(x, gb.terrain.h[colOf(x, z)], z, 2);
        const way = c >= 0 ? gb.nav.findPath(hands()[0].cell, [c]) : null;
        if (way && way.length >= 20) {
          dest = c;
          break look;
        }
      }
    }
    applyCommand(gb, { k: 'move', ids: hands().map((u) => u.id), cell: dest });
    run(gb, 7);
    // Those well on their way, with a long walk still ahead of them.
    const walkers = hands().filter((u) => u.path !== null && u.path.length - u.pi >= 8);
    const at0 = new Map(walkers.map((u) => [u.id, out(u)]));
    applyCommand(gb, { k: 'bell' });
    gb.update(TICK);
    gb.world.events.length = 0;
    const called = hands().filter((u) => u.task !== null && u.task.t === 'goto' && u.task.shelter && (u.path === null || u.path[u.path.length - 1] === u.task.cell)).length;
    check('the bell is obeyed on the very next tick: every errand is dropped, and no walk goes on past the step under way',
      dest >= 0 && walkers.length >= 6 && called === hands().length, `${walkers.length} well on their way; ${called} of ${hands().length} bound for the beacon a tick after it rang`);
    // (When eight in a file all turn on the spot, two of them may run into each other and go down - and roll
    // where the slope takes them. That is a rule of its own, with its own checks: they are left out here.)
    const fell = new Set<number>();
    const tumbles = (): void => {
      for (const u of gb.units) if (u.alive && u.team === 0 && (u.rag || u.spare > 0)) fell.add(u.id);
    };
    run(gb, 1, tumbles);
    const on1 = walkers.filter((u) => !fell.has(u.id)).map((u) => out(u) - at0.get(u.id)!);
    run(gb, 2.5, tumbles);
    const on2 = walkers.filter((u) => !fell.has(u.id)).map((u) => out(u) - at0.get(u.id)!);
    check('nobody walks on towards the old errand: all are on their way back within a second',
      on1.length >= 5 && on2.length >= 5 && Math.max(...on1) <= 1.5 && Math.max(...on2) <= -1.5,
      `after 1 s at most ${Math.max(...on1).toFixed(1)} cells further out; after 3.5 s all at least ${(-Math.max(...on2)).toFixed(1)} cells nearer (${fell.size} knocked over on the way)`);
    // The all-clear, while they are still far from home.
    const steady = hands().filter((u) => !fell.has(u.id));
    const stillOut = steady.filter((u) => u.task !== null && u.task.t === 'goto' && u.task.shelter && u.cell !== u.task.cell && out(u) > 4).length;
    applyCommand(gb, { k: 'bell' });
    gb.update(TICK);
    gb.world.events.length = 0;
    const freed = steady.filter((u) => !(u.task !== null && u.task.t === 'goto' && u.task.shelter) && (u.task !== null || u.path === null)).length;
    // Whoever was knocked over is let go too, the moment they are back on their feet.
    run(gb, 3.5);
    const late = hands().filter((u) => fell.has(u.id) && u.task !== null && u.task.t === 'goto' && u.task.shelter).length;
    check('the all-clear is as quick: nobody walks on to the beacon first', stillOut >= 5 && freed === steady.length && late === 0 && !gb.sheltering,
      `${stillOut} still on their way in; ${freed} of ${steady.length} free of the call a tick later; ${late} of the ${fell.size} knocked over still called in after 3.5 s`);
  }

  // ---- 5i. commands, and two machines playing the same hold ------------------------------------------
  {
    check('malformed orders are refused', !saneCommand(null) && !saneCommand({ k: 'plan', cells: [] }) && !saneCommand({ k: 'plan', cells: [{ x: 1, y: 2, z: 'a', type: 1 }] }) && !saneCommand({ k: 'role', role: 'king', delta: 1 }) && !saneCommand({ k: 'dig', cols: [{ x: 1, z: 1 }], depth: 99 }) && !saneCommand({ k: 'speed', s: 3 }) && !saneCommand({ k: 'nonsense' }) && saneCommand({ k: 'bell' }));
    // The same orders at the same ticks on two machines, one of them getting its orders as text off the wire.
    const a = new Game(seed), b = new Game(seed);
    const ax = a.world.beacon.x, az = a.world.beacon.z;
    const cells = wallCells(a, ax - 6, az + 6, 7, 2, BT.Stone);
    const crewIds = a.units.filter((u) => u.alive && u.team === 0).slice(0, 2).map((u) => u.id);
    const hereY = a.terrain.h[colOf(ax + 4, az - 9)]; // (all of it clear of the yard of stockpiles round the beacon)
    const script: [number, Command][] = [
      [5, { k: 'plan', cells: pileCells(a, 6, 9) }],
      [12, { k: 'area', x0: ax - 40, z0: az - 40, x1: ax + 40, z1: az + 40, res: bit('logs', 'gravel', 'flax'), max: 5 }],
      [30, { k: 'plan', cells }],
      [90, { k: 'job', job: 'build', max: 3 }],
      [180, { k: 'dig', cols: [{ x: ax + 12, z: az + 3 }, { x: ax + 13, z: az + 3 }], depth: 2 }],
      [240, { k: 'move', ids: crewIds, cell: idx(ax + 4, hereY, az - 9) }],
      [300, { k: 'plan', cells: [{ x: ax + 12, y: a.terrain.h[colOf(ax + 12, az + 6)], z: az + 6, type: BT.Depot, want: 'stone' }] }],
      [420, { k: 'opt', shelter: false }],
      [600, { k: 'bell' }],
      [900, { k: 'bell' }],
      [1200, { k: 'areaSet', id: AREA0, res: bit('logs', 'gravel'), max: 3 }],
      [1500, { k: 'role', role: 'archer', delta: 1 }],
      [1800, { k: 'job', job: 'craft', max: 1 }],
    ];
    const ticks = 60 * 45;
    const drive = (game: Game, viaText: boolean, upTo: number, twist = false): void => {
      let next = 0;
      for (let i = 0; i < upTo; i++) {
        while (next < script.length && script[next][0] === i) {
          let cmd = script[next][1];
          if (twist && cmd.k === 'dig') cmd = { ...cmd, depth: 3 };
          applyCommand(game, viaText ? (JSON.parse(JSON.stringify(cmd)) as Command) : cmd);
          next++;
        }
        game.update(TICK);
        game.world.events.length = 0;
      }
    };
    drive(a, false, ticks);
    drive(b, true, ticks);
    check('two machines given the same orders stay in step', a.checksum() === b.checksum() && a.world.blueprints.size + a.world.structs.size > 0, `${a.checksum()} and ${b.checksum()} after ${ticks} ticks, ${a.world.structs.size} blocks built`);
    // A third joins late: it plays the log from the start and arrives at the same place.
    const c = new Game(seed);
    drive(c, true, ticks);
    check('a late joiner replays the orders and arrives in step', c.checksum() === a.checksum());
    // And the sum does notice a difference: one order changed by one level.
    const d = new Game(seed);
    drive(d, true, ticks, true);
    check('the check sum tells two different games apart', d.checksum() !== a.checksum());
  }

  // ---- 5j. stone from gravel, logs, fallen blocks, lamps that move, crew that collide, falls, deep mines ----
  {
    const gr = uncapped(new Game(seed));
    const w = gr.world;
    const tr = gr.terrain;
    const hx = w.beacon.x, hz = w.beacon.z;
    const crew = (): Unit[] => gr.units.filter((u) => u.alive && u.team === 0);
    const used = new Set<number>();
    /** Level, clear ground of n by n cells with a cell free all round it, nearest home first. */
    const level = (n: number, far = 4, also?: (x: number, z: number) => boolean, m = n, edge = 1): [number, number, number] => {
      // With nothing growing on it if there is such a place; if not, what grows there is cleared, as a player would.
      for (const clear of [false, true]) {
        for (let r = far; r < 40; r++) {
          for (let k = -r; k <= r; k++) {
            for (const [x, z] of [[hx + k, hz + r], [hx + r, hz + k], [hx + k, hz - r], [hx - r, hz + k]] as const) {
              if (x < 4 || z < 4 || x + n >= MAP - 4 || z + m >= MAP - 4) continue;
              const H = tr.h[colOf(x, z)];
              let ok = tr.reach[colOf(x, z)] === 1 && (!also || also(x, z));
              for (let i = -edge; i < n + edge && ok; i++) for (let j = -edge; j < m + edge && ok; j++) {
                const c = colOf(x + i, z + j);
                if (tr.h[c] !== H || w.colBlocked[c] === 2 || w.digMark[c] || w.cellBlock[idx(x + i, H, z + j)] || used.has(c)) ok = false;
                else if (!clear && (w.colBlocked[c] || w.nodeAtCol(x + i, z + j))) ok = false;
              }
              if (!ok) continue;
              for (let i = -edge; i < n + edge; i++) for (let j = -edge; j < m + edge; j++) {
                used.add(colOf(x + i, z + j));
                const node = w.nodeAtCol(x + i, z + j);
                if (node) w.removeNode(node);
              }
              return [x, H, z];
            }
          }
        }
      }
      throw new Error(`no level ground of ${n} by ${m}`);
    };
    /** Run, and see every event go by. */
    const watch = (seconds: number, on: (e: (typeof w.events)[number], time: number) => void, each?: () => void): void => {
      const steps = Math.round(seconds / TICK);
      for (let i = 0; i < steps; i++) {
        gr.update(TICK);
        for (const e of w.events) on(e, (i + 1) * TICK);
        w.events.length = 0;
        if (each) each();
        if (gr.clock > 150) gr.clock = 0; // keep it day
      }
    };
    const logsLying = (): number => gr.phys.debris.filter((d) => d.kind === DK_LOG && !d.dead).length;
    const blocksLying = (): number => gr.phys.debris.filter((d) => d.keep && d.kind !== DK_LOG).length;
    const put = (u: Unit, x: number, y: number, z: number): void => {
      u.task = null; u.path = null; u.seg = null; u.target = 0; u.forced = false;
      u.cell = idx(x, y, z);
      u.ox = 0; u.oz = 0;
      u.x = x + 0.5; u.y = y; u.z = z + 0.5;
      u.station = u.cell; u.posted = true;
      u.spawnT = 0; u.stun = 0; u.spare = 0; u.wait = 0; u.vx = 0; u.vz = 0;
      u.hp = u.maxHp;
    };

    // Stone is set from gravel, and a stockpile holds one material.
    {
      const [x, y, z] = level(2);
      const pile = w.addBuilt(BT.Depot, x, y, z)!;
      // Three loads of gravel, and then two more: only one of them goes in, and with it the heap is set into stone.
      const three = gr.putIn(pile, 'gravel', 3 * LOAD);
      const one = pile.store === 'gravel' && pile.stock === 3 * LOAD && !gr.pileTakes(pile, 'ore') && gr.putIn(pile, 'ore', LOAD) === 0;
      const stone0 = gr.res.stone, gravel0 = gr.res.gravel;
      const last = gr.putIn(pile, 'gravel', 2 * LOAD);
      check('a stockpile holds one material, and eighty gravel on it are set into four blocks of stone',
        GRAVEL.per === 80 && GRAVEL.makes === 4 && three === 3 * LOAD && one && last === LOAD && pile.store === 'stone' && pile.stock === GRAVEL.makes && gr.res.stone === stone0 + GRAVEL.makes && gr.res.gravel === gravel0 - 3 * LOAD && !gr.pileTakes(pile, 'gravel'),
        `took ${three} then ${last}; holds ${pile.stock} ${pile.store}; stone ${stone0} -> ${gr.res.stone}`);
      const [x2, y2, z2] = level(2);
      const forLogs = w.addBuilt(BT.Depot, x2, y2, z2)!;
      const in4 = gr.putIn(forLogs, 'logs', 9);
      const [x3, y3, z3] = level(2);
      const forOre = w.addBuilt(BT.Depot, x3, y3, z3)!;
      const in80 = gr.putIn(forOre, 'ore', 200);
      const [x4, y4, z4] = level(2);
      const forPlanks = w.addBuilt(BT.Depot, x4, y4, z4)!;
      const in12 = gr.putIn(forPlanks, 'wood', 30);
      check('a stockpile holds eighty of ore, brimglass, gravel or flax, or four logs or stones, or twelve planks',
        in4 === 4 && in80 === 80 && in12 === 12 && PILE_CAPS.logs === 4 && PILE_CAPS.stone === 4 && PILE_CAPS.wood === 12 && PILE_CAPS.gravel === 80 && PILE_CAPS.ore === 80 && PILE_CAPS.brim === 80 && PILE_CAPS.flax === 80,
        `logs ${in4}, ore ${in80}, planks ${in12}`);
      for (const b of [pile, forLogs, forOre, forPlanks]) {
        gr.takeOut(b, b.store!, b.stock);
        w.removeBlock(b, 'vanish');
      }
    }

    // A tree: three strokes, three logs, each carried home by itself.
    gr.grant('wood', 120);
    gr.grant('stone', 120);
    // One hand at the trees and nobody else: the whole island marked for logs, with one hand allowed there.
    const felling = gatherOnly(gr, ['logs'], 1, 1, MAP - 2, MAP - 2, 1);
    // Somewhere for the logs to go: stacks set aside for them, four logs to a stack.
    for (let i = 0; i < 8; i++) {
      const stack = gr.addPile();
      if (stack) gr.setPileKind([stack.id], 'logs');
    }
    gr.clock = 0;
    {
      const logs0 = gr.res.logs, felled0 = gr.stats.felled;
      let strokes = 0, fellAt = -1, atFall = 0, byAxe = 0;
      watch(110, (e, time) => {
        if (e.t === 'gather' && e.kind === 'tree' && fellAt < 0) strokes++;
        if (e.t === 'treeFall') {
          if (e.n === 1) byAxe++;
          if (fellAt < 0) {
            fellAt = time;
            atFall = logsLying();
          }
        }
      });
      const felled = gr.stats.felled - felled0;
      const carried = crew().reduce((a, u) => a + (u.carry === 'logs' ? u.carryN : 0), 0);
      const home = gr.res.logs - logs0;
      console.log(`trees: first one down after ${fellAt.toFixed(1)} s and ${strokes} strokes, ${atFall} logs where it stood; ${felled} trees down in 110 s (${byAxe} by the axe, ${felled - byAxe} brought down by falling logs), logs home ${home}, lying ${logsLying()}, in hand ${carried}`);
      check('a tree takes three strokes of the axe and comes down as three logs', fellAt > 0 && strokes === TREE.chops && atFall === TREE.logs, `${strokes} strokes, ${atFall} logs`);
      check('every log is a load of its own, and all of them are accounted for', felled >= 1 && home >= 3 && home + logsLying() + carried === felled * TREE.logs, `${felled} trees: ${home} logs home, ${logsLying()} lying, ${carried} in hand`);
    }
    gr.removeArea(felling);

    // A log that comes at a tree brings it down; a slow one does not; one that comes at a person knocks them over.
    {
      const lone = (skip: Set<number>, clear = 5): NonNullable<ReturnType<typeof w.nodeAtCol>> => {
        for (const n of w.nodes) {
          if (!n || !n.alive || n.kind !== 'tree' || skip.has(n.id) || tr.reach[colOf(n.x, n.z)] !== 1) continue;
          const H = tr.h[colOf(n.x, n.z)];
          let ok = true;
          for (let i = 1; i <= 3 && ok; i++) {
            const c = colOf(n.x - i, n.z);
            if (tr.h[c] !== H || w.colBlocked[c] || w.cellBlock[idx(n.x - i, H, n.z)]) ok = false;
          }
          // No other tree where the log flies in, or beside this one.
          for (let i = 0; i <= 3 && ok; i++) for (const j of [-1, 1]) if (w.nodeAtCol(n.x - i, n.z + j)?.kind === 'tree') ok = false;
          // Nor any within reach of its trunk when it goes over: the woods stand close, and a falling trunk brings its neighbours down with it.
          for (let dz = -clear; dz <= clear && ok; dz++) for (let dx = -clear; dx <= clear && ok; dx++) {
            if (!dx && !dz) continue;
            const o = w.nodeAtCol(n.x + dx, n.z + dz);
            if (o && o.alive && o.kind === 'tree') ok = false;
          }
          if (ok) return n;
        }
        if (clear > 0) return lone(skip, clear - 1);
        throw new Error('no tree standing by itself');
      };
      // (The trunks the woodcutters brought down a moment ago are given time to come to rest first.)
      run(gr, 5);
      const seen = new Set<number>();
      const slowAt = lone(seen);
      seen.add(slowAt.id);
      const f0 = gr.stats.felled;
      gr.phys.spawnLog(slowAt.x - 1.2, slowAt.y + 0.5, slowAt.z + 0.5, 1.3, 0, 0, false, 0.31).power = 1;
      run(gr, 1.5);
      const stood = slowAt.alive;
      const fastAt = lone(seen);
      // (Counted by the tree: elsewhere on the island the crew set logs down too.)
      const known = new Set(gr.phys.debris.map((d) => d.id));
      const newBy = (n: { x: number; z: number }): number =>
        gr.phys.debris.filter((d) => d.kind === DK_LOG && !d.dead && !known.has(d.id) && Math.hypot(d.body.translation().x - n.x, d.body.translation().z - n.z) < 9).length;
      // From far enough off to be on its way for a moment, as a falling trunk is.
      gr.phys.spawnLog(fastAt.x - 2.3, fastAt.y + 1.4, fastAt.z + 0.5, 6, 1, 0, false, 0.57).power = 1;
      run(gr, 1.0);
      const byFast = newBy(fastAt);
      // (Its own three logs lie by it - and three more for every neighbour its trunk took along.)
      const down1 = !fastAt.alive && gr.stats.felled > f0 && byFast >= 1 + TREE.logs && (byFast - 1) % TREE.logs === 0;
      // A log that is not part of a falling trunk - one that rolls off a heap, say - brings nothing down, however fast.
      seen.add(fastAt.id);
      const spentAt = lone(seen);
      gr.phys.spawnLog(spentAt.x - 2.3, spentAt.y + 1.4, spentAt.z + 0.5, 6, 1, 0, false, 0.77);
      run(gr, 1.0);
      check('a log of a falling trunk that comes fast at a standing tree brings it down; a slow one, or any other log, does not', stood && down1 && spentAt.alive, `slow: tree stands ${stood}; fast: felled ${gr.stats.felled - f0}, ${byFast} new logs by it (the one thrown and ${TREE.logs}); other log: tree stands ${spentAt.alive}`);

      // Felled with the axe, the whole trunk goes over: no log of it is left standing on end like a stump.
      {
        seen.add(spentAt.id);
        const cutAt = lone(seen);
        const before = new Set(gr.phys.debris.map((d) => d.id));
        gr.fellTree(cutAt, -1, 0, true);
        run(gr, 6);
        const ends = { ax: 0, ay: 0, az: 0, bx: 0, by: 0, bz: 0 };
        let fresh = 0, standing = 0;
        for (const d of gr.phys.debris) {
          if (d.kind !== DK_LOG || d.dead || before.has(d.id)) continue;
          fresh++;
          gr.phys.logEnds(d, ends);
          if (Math.abs(ends.by - ends.ay) > 2 * d.size * 0.8) standing++;
        }
        check('a trunk felled with the axe goes over whole: none of its logs is left standing on end', fresh >= TREE.logs && standing === 0, `${fresh} logs, ${standing} on end`);
      }

      const [px, py, pz] = level(3);
      const man = gr.spawnWorker()!;
      gr.setRole(man, 'knight');
      man.armed = true; // (a post is only taken with a weapon in hand)
      put(man, px + 1, py, pz + 1);
      const hp0 = man.hp;
      gr.phys.spawnLog(px + 0.2, py + 0.6, pz + 1.5, 6, 0.3, 0, false, 0.25);
      let down = false;
      run(gr, 0.6, () => {
        if (man.rag) down = true;
      });
      const hurt = hp0 - man.hp;
      run(gr, 7);
      check('a log that comes at one of the crew knocks them down, and they get up again', down && hurt > 0 && man.alive && !man.rag, `knocked down ${down}, hurt ${hurt.toFixed(1)}, up again ${!man.rag}`);
      gr.kill(man);
      run(gr, 4);
    }

    // Blocks that fall off a wall stay, and are carried home.
    {
      // (The logs of the tests above are cleared away first: the nearest thing lying about is fetched first.)
      for (const d of [...gr.phys.debris]) if (d.kind === DK_LOG) gr.phys.take(d);
      const [x0, y, z0] = level(1);
      const x = x0 - 1, z = z0 - 1;
      for (let k = 0; k < 3; k++) w.addBuilt(BT.Stone, x + 1, y + k, z + 1);
      run(gr, 0.5);
      const b0 = blocksLying();
      gr.damageBlock(w.blockAt(x + 1, y, z + 1)!, 9999, 2, 0, 0, false);
      run(gr, 4);
      const fallen = blocksLying() - b0;
      gr.clock = 0;
      run(gr, 45);
      const still = blocksLying() - b0;
      gr.take('stone', gr.res.stone - 20);
      // Room for them in the stores: two stacks set aside for stone.
      for (let i = 0; i < 2; i++) {
        const stack = gr.addPile();
        if (stack) gr.setPileKind([stack.id], 'stone');
      }
      const stone0 = gr.res.stone;
      gr.clock = 0;
      let time = 0, goneAt = -1;
      run(gr, 120, () => {
        time += TICK;
        if (goneAt < 0 && blocksLying() - b0 === 0) goneAt = time;
        if (gr.clock > 150) gr.clock = 0;
      });
      check('blocks that fall off a wall lie where they fell until they are fetched', fallen >= 2 && still === fallen, `${fallen} fell, ${still} still lying after 45 s`);
      check('a builder carries the fallen blocks back to the stores', goneAt > 0 && gr.res.stone >= stone0 + fallen, `all fetched after ${goneAt.toFixed(0)} s, stone ${stone0} -> ${gr.res.stone}`);
    }

    // A lamp is taken up and set down somewhere else.
    {
      const lit = (x: number, z: number): boolean => w.inLight(x, z);
      const [ax, ay, az] = level(1, 4, lit);
      const [nx, ny, nz] = level(1, 4, lit);
      const ward = w.addBuilt(BT.Ward, ax, ay, az)!;
      ward.hp -= 9;
      const hp = ward.hp;
      run(gr, 0.5);
      const mats = (): string => [gr.res.iron, gr.res.brim, gr.res.rope].join();
      const mats0 = mats();
      const bad = applyCommand(gr, { k: 'moveLamp', block: ward.id, x: ax + 1, y: ay - 1, z: az }); // into the ground
      const stone = w.addBuilt(BT.Stone, ax, ay, az + 1 === nz && ax === nx ? az - 1 : az + 1)!;
      const notLamp = applyCommand(gr, { k: 'moveLamp', block: stone.id, x: nx, y: ny, z: nz });
      w.removeBlock(stone, 'vanish');
      const res = applyCommand(gr, { k: 'moveLamp', block: ward.id, x: nx, y: ny, z: nz });
      const bp = w.blockAt(nx, ny, nz);
      const marked = res.n === 1 && bad.n === 0 && notLamp.n === 0 && !!bp && !bp.built && bp.from === ward.id && ward.to === bp.id && ward.on;
      gr.clock = 0;
      let time = 0, at = -1, inHand = false;
      // While it is on someone's back, its new place asks the stores for nothing.
      let asked = '';
      const need0 = JSON.stringify(gr.blueprintNeed());
      run(gr, 90, () => {
        time += TICK;
        if (crew().some((u) => u.kit === BT.Ward)) {
          inHand = true;
          const need = JSON.stringify(gr.blueprintNeed());
          if (need !== need0) asked = need;
        }
        const nb = w.blockAt(nx, ny, nz);
        if (at < 0 && nb && nb.built) at = time;
      });
      const moved = w.blockAt(nx, ny, nz);
      check('a lamp is marked to be moved, and goes on working where it stands until it is fetched', marked, `order taken ${res.n}, into the ground refused ${bad.n === 0}, a stone block refused ${notLamp.n === 0}, still lit ${ward.on}`);
      check('a lamp on its way asks the stores for nothing', inHand && asked === '', `wanted before ${need0}, while carried ${asked || need0}`);
      check('a builder takes the lamp up, carries it over and sets it down as it was', at > 0 && inHand && !w.blockAt(ax, ay, az) && !!moved && moved.built && moved.type === BT.Ward && moved.hp === hp && mats() === mats0, `set down after ${at.toFixed(0)} s, carried ${inHand}, health ${hp} -> ${moved?.hp}, materials ${mats0} -> ${mats()}`);
    }

    // The crew pass each other in a narrow way, and go down when they do run into each other.
    {
      const a = gr.spawnWorker()!, b = gr.spawnWorker()!;
      gr.setRole(a, 'knight');
      a.armed = true; // (a post is only taken with a weapon in hand)
      gr.setRole(b, 'knight');
      b.armed = true; // (a post is only taken with a weapon in hand)
      const [x, y, z] = level(4, 4, undefined, 3, 0);
      const end = 3;
      for (let i = 0; i <= end; i++) for (const dz of [0, 2]) for (let k = 0; k < 2; k++) w.addBuilt(BT.Stone, x + i, y + k, z + dz);
      // (Nobody else in the way: an idle hand that happens to stand where the walls went up is moved off.)
      for (const u of crew()) {
        if (u === a || u === b) continue;
        const ux = cellX(u.cell), uz = cellZ(u.cell);
        if (ux < x - 1 || ux > x + end + 1 || uz < z - 1 || uz > z + 3) continue;
        const c = gr.nav.nearestStandable(x - 6, y, z + 9, 6);
        if (c >= 0) put(u, cellX(c), cellY(c), cellZ(c));
      }
      put(a, x, y, z + 1);
      put(b, x + end, y, z + 1);
      a.station = idx(x + end, y, z + 1);
      b.station = idx(x, y, z + 1);
      const bumps0 = gr.stats.bumps;
      let nearest = 9;
      run(gr, 6, () => {
        nearest = Math.min(nearest, Math.hypot(a.x - b.x, a.z - b.z));
      });
      check('two who meet in a way one cell wide pass each other', a.cell === idx(x + end, y, z + 1) && b.cell === idx(x, y, z + 1) && gr.stats.bumps === bumps0, `passed ${nearest.toFixed(2)} apart, tumbles ${gr.stats.bumps - bumps0}`);
      // Now straight at each other, down the middle.
      put(a, x, y, z + 1);
      put(b, x + 2, y, z + 1);
      a.station = b.station = idx(x + 1, y, z + 1);
      stepInto(gr.nav, a, idx(x + 1, y, z + 1));
      stepInto(gr.nav, b, idx(x + 1, y, z + 1));
      let both = false;
      run(gr, 0.6, () => {
        if (a.rag && b.rag && !both) {
          both = true;
          // (Once they are down, each is sent back to its own end: two bound for one cell would only jostle again.)
          a.station = idx(x, y, z + 1);
          b.station = idx(x + 2, y, z + 1);
        }
      });
      const hpSum = a.hp + b.hp;
      run(gr, 7);
      check('two who run into each other both go down, and get up again', both && gr.stats.bumps === bumps0 + 1 && a.alive && b.alive && !a.rag && !b.rag && hpSum === a.maxHp + b.maxHp, `both down ${both}, tumbles ${gr.stats.bumps - bumps0}, up again ${!a.rag && !b.rag}`);

      // Someone standing in the middle of a way one cell wide is not squeezed past: whoever must get by waits a
      // moment, goes all the same, and both go down.
      put(a, x, y, z + 1);
      put(b, x + 2, y, z + 1);
      a.station = idx(x + end, y, z + 1);
      const bumps1 = gr.stats.bumps;
      let pushed = -1;
      {
        let time = 0;
        run(gr, 4, () => {
          time += TICK;
          if (pushed < 0 && a.rag && b.rag) pushed = time;
        });
      }
      check('whoever must get past someone standing in the way waits a moment, then runs into them', pushed >= BUMP.wait && gr.stats.bumps === bumps1 + 1, `both down after ${pushed.toFixed(2)} s, tumbles ${gr.stats.bumps - bumps1}`);
      run(gr, 7);

      // One who walks close behind another does not walk into their back when the one in front stops.
      put(b, x + 1, y, z + 1);
      put(a, x, y, z + 1);
      b.station = idx(x + 2, y, z + 1);
      a.station = idx(x + end, y, z + 1);
      const bumps2 = gr.stats.bumps;
      run(gr, 5);
      check('one who walks close behind another does not walk into their back when they stop', a.cell === idx(x + end, y, z + 1) && b.cell === idx(x + 2, y, z + 1) && gr.stats.bumps === bumps2, `the one in front stopped ${b.cell === idx(x + 2, y, z + 1)}, the one behind got by ${a.cell === idx(x + end, y, z + 1)}, tumbles ${gr.stats.bumps - bumps2}`);

      // On open ground there is a way round whoever stands in the way, and it is taken.
      {
        const [ox, oy, oz] = level(5, 4, undefined, 3);
        const there = idx(ox + 4, oy, oz + 1), mid = idx(ox + 2, oy, oz + 1);
        put(b, ox + 2, oy, oz + 1);
        put(a, ox, oy, oz + 1);
        a.station = there;
        const bumps3 = gr.stats.bumps;
        let off = false;
        run(gr, 6, () => {
          if (cellZ(a.cell) !== oz + 1) off = true;
        });
        check('on open ground whoever finds someone standing in the way walks round them', a.cell === there && b.cell === mid && off && gr.stats.bumps === bumps3, `got there ${a.cell === there}, left the straight way ${off}, the one standing stayed ${b.cell === mid}, tumbles ${gr.stats.bumps - bumps3}`);

        // Someone with nothing to do steps aside when asked.
        const idler = gr.spawnWorker();
        if (idler) {
          const from = [Math.floor(idler.x), idler.y, Math.floor(idler.z)] as const;
          put(idler, ox + 2, oy, oz + 1);
          idler.think = 99;
          put(b, x, y, z + 1);
          put(a, ox, oy, oz + 1);
          a.station = there;
          const bumps4 = gr.stats.bumps;
          let straight = true;
          run(gr, 5, () => {
            if (cellZ(a.cell) !== oz + 1) straight = false;
          });
          check('an idle hand standing in the way steps aside', a.cell === there && idler.cell !== mid && straight && gr.stats.bumps === bumps4, `stepped aside ${idler.cell !== mid}, the other went straight on ${straight} and got there ${a.cell === there}, tumbles ${gr.stats.bumps - bumps4}`);
          // It goes back where it came from: where it stepped aside to may be the very cell the next check starts on.
          put(idler, from[0], from[1], from[2]);
          idler.think = 0;
        } else check('an idle hand standing in the way steps aside', false, 'no room for another of the crew to try it with');

        // Two who stand in one cell: the one who leaves steps out past the other at a careful pace.
        put(b, ox, oy, oz + 1);
        put(a, ox, oy, oz + 1);
        for (const [u, sx] of [[a, -1], [b, 1]] as const) {
          u.ox = sx * BUMP.lane;
          u.oz = -BUMP.lane;
          u.x += u.ox;
          u.z += u.oz;
        }
        a.station = there;
        const bumps5 = gr.stats.bumps;
        let first = 0, nearest = 9;
        run(gr, 5, () => {
          if (a.cell === idx(ox + 1, oy, oz + 1) && a.seg) first = Math.max(first, Math.hypot(a.vx, a.vz));
          nearest = Math.min(nearest, Math.hypot(a.x - b.x, a.z - b.z));
        });
        check('whoever leaves a cell past someone standing in it steps out carefully', a.cell === there && gr.stats.bumps === bumps5 && first > 0 && first <= BUMP.pace + 1e-6 && nearest >= BUMP.edge, `first step at ${first.toFixed(2)} a second (a walk is ${a.speed}), passed ${nearest.toFixed(2)} from the other, tumbles ${gr.stats.bumps - bumps5}`);
        put(b, x, y, z + 1);
        put(a, x + 2, y, z + 1);
      }

      // A fall hurts.
      const [tx0, ty, tz0] = level(1);
      const tx = tx0 - 1, tz = tz0 - 1;
      for (let k = 0; k < 4; k++) w.addBuilt(BT.Stone, tx + 1, ty + k, tz + 1);
      put(a, tx + 1, ty + 4, tz + 1);
      put(b, x, y, z + 1);
      const falls0 = gr.stats.falls;
      gr.ragdoll(a, 2.4, 1, 0);
      a.hp = a.maxHp;
      let lost = -1;
      run(gr, 8, () => {
        if (lost < 0 && gr.stats.falls > falls0) lost = a.maxHp - a.hp;
      });
      const fell = ty + 4 - cellY(a.cell);
      check('a fall hurts: nine for every cell beyond the first one and a half', a.alive && !a.rag && fell >= 3 && Math.abs(lost - (fell - FALL.free) * FALL.dmg) < 0.05 && gr.stats.falls === falls0 + 1, `fell ${fell} cells, lost ${lost.toFixed(1)} of ${a.maxHp}`);
      put(a, x + end, y, z + 1);
      // A raider that has no way off a wall but to jump is hurt by it too.
      const e = gr.spawnEnemy('scuttler', idx(tx + 1, ty + 4, tz + 1));
      e.spawnT = 0;
      const hpE = e.hp;
      let jumped = false, after = -1;
      run(gr, 8, () => {
        if (e.seg && e.seg.kind === SEG_DROP) jumped = true;
        else if (jumped && after < 0) after = e.alive ? e.hp : 0;
      });
      const want = (4 - FALL.free) * FALL.dmg;
      check('a raider that jumps off a wall is hurt by the landing', jumped && after >= 0 && after <= hpE - Math.min(want, hpE) + 1e-6, `jumped ${jumped}, health ${hpE} -> ${after.toFixed(1)} (a fall of 4 costs ${want})`);
      if (e.alive) gr.kill(e);
      gr.kill(a);
      gr.kill(b);
      run(gr, 4);
      void UNITS;
    }

    // A mine: a drift down from the surface to below the tide line, and a gallery at its foot.
    {
      let x0 = -1, z0 = -1;
      const floor = SEA - 2;
      // (The ground round the beacon lies low and open: ground high enough to drive a drift from is further out.)
      for (let r = 9; r < 70 && x0 < 0; r++) {
        for (let k = -r; k <= r && x0 < 0; k++) {
          for (const [x, z] of [[hx + k, hz + r], [hx + k, hz - r], [hx - r, hz + k], [hx + r, hz + k]] as const) {
            const H = tr.h[colOf(x, z)];
            const run2 = H - 1 - floor + 4;
            if (x < 6 || z < 6 || x + run2 >= MAP - 6 || z >= MAP - 6 || H < SEA + 4) continue;
            let ok = true;
            for (let i = -1; i <= run2 && ok; i++) for (let j = -2; j <= 2 && ok; j++) {
              const c = colOf(x + i, z + j);
              if (tr.reach[c] !== 1 || tr.low[c] !== 1 || tr.h[c] < H - 1 || tr.h[c] > H + 3 || w.colBlocked[c] === 2 || w.cellBlock[idx(x + i, tr.h[c], z + j)] || used.has(c)) ok = false;
            }
            if (ok) {
              x0 = x;
              z0 = z;
              break;
            }
          }
        }
      }
      check('found ground inland for a mine', x0 >= 0);
      if (x0 >= 0) {
        const path: { x: number; z: number; f: number }[] = [];
        let x = x0, f = tr.h[colOf(x0, z0)] - 1;
        path.push({ x, z: z0, f });
        while (f > floor) {
          x++;
          f--;
          path.push({ x, z: z0, f });
        }
        const foot = x;
        for (let j = -1; j <= 1; j++) for (let i = 1; i <= 3; i++) path.push({ x: foot + i, z: z0 + j, f: floor });
        // Trees on the way are in the way: fell them first, as the player would.
        for (const p of path) {
          const n = w.nodeAtCol(p.x, p.z);
          if (n) w.removeNode(n);
        }
        const res = applyCommand(gr, { k: 'mine', path });
        let deepRock = 0, least = 99, most = 0, ores = 0;
        for (let i = 0; i < 70 && (w.boreSet.size > 0 || path.some((c) => w.digMark[colOf(c.x, c.z)])); i++) {
          gr.clock = 0;
          watch(10, (e) => {
            if (e.t !== 'dug' || e.n === undefined || e.n < 0 || e.y === undefined || e.y > SEA) return;
            const kind = DUG_RES[e.n];
            if (!kind) return;
            deepRock++;
            if (kind !== 'gravel') ores++;
            least = Math.min(least, e.a ?? 0);
            most = Math.max(most, e.a ?? 0);
          });
        }
        const open = path.filter((c) => gr.nav.standable(c.x, c.f, c.z)).length;
        // From the ground beside the mouth of the drift, down to the far corner of the gallery.
        const far = idx(foot + 3, floor, z0 + 1);
        const mouth = idx(x0 - 1, tr.h[colOf(x0 - 1, z0)], z0);
        const way = gr.nav.findPath(mouth, [far], 80000, foot + 3, z0 + 1);
        const dry = path.every((c) => !tr.wet(colOf(c.x, c.z)));
        console.log(`mine: ${res.n} cells marked, ${open}/${path.length} floors open, foot of the drift at level ${floor} (tide line ${SEA}); below the tide line ${deepRock} cells of rock gave ${least} to ${most} each (${ores} of them ore or brimglass); bumps so far ${gr.stats.bumps}`);
        check('the crew drives a mine down below the tide line and opens a gallery there', res.n > 0 && open === path.length && w.boreSet.size === 0 && floor < SEA && dry, `${open}/${path.length} floors open, ${w.boreSet.size} marks left, dry ${dry}`);
        check('the gallery can be walked to from the surface', !!way, way ? `${way.length} steps` : `no way from the mouth at ${x0 - 1},${z0} to ${foot + 3},${z0 + 1}`);
        check('deep rock gives what rock at the surface gives: one load a cube', deepRock > 0 && least === LOAD && most === LOAD, `${least} to ${most} a cube over ${deepRock} cubes`);
        // By the sea the ground may only be dug down to the tide line.
        let coast = -1;
        for (let i = 0; i < MAP * MAP && coast < 0; i++) if (tr.reach[i] === 1 && tr.low[i] === SEA && tr.h[i] > SEA + 1 && i % MAP > 3 && i % MAP < MAP - 4 && ((i / MAP) | 0) > 3 && ((i / MAP) | 0) < MAP - 4) coast = i;
        const wetMine = coast >= 0 ? gr.markMine([{ x: coast % MAP, z: (coast / MAP) | 0, f: SEA - 2 }]) : -1;
        check('by the sea a mine may not go below the tide line', wetMine === 0, `marked ${wetMine}`);
      }
      console.log(`the island of the new rules: ${JSON.stringify(gr.stats)}`);
    }

    // ---- 5k. the ground dug from under things, building over flax, levelling, regrowth --------------
    {
      /** Two builders set down beside a place, with nothing else on their minds. */
      const diggers = (x: number, y: number, z: number): Unit[] => {
        const two = crew().filter((u) => !u.rag).slice(0, 2);
        two.forEach((u, i) => {
          u.role = 'builder';
          u.armed = false;
          // (What one of them had in hand is set down where it stood: nothing is lost from the count.)
          if (u.carry && u.carryN > 0) gr.dropLoose(cellX(u.cell), cellY(u.cell), cellZ(u.cell), u.carry, u.carryN);
          u.carry = null;
          u.carryN = 0;
          u.kit = BT.None;
          put(u, x + i, y, z);
          u.posted = false;
          u.station = -1;
        });
        return two;
      };
      /** Ground that may be dug two levels down, all of it (by the sea only so far down as the tide line). */
      const deep = (n: number, m = n) => (x: number, z: number): boolean => {
        for (let j = -1; j <= m; j++) for (let i = -1; i <= n; i++) if (tr.low[colOf(x + i, z + j)] > tr.h[colOf(x + i, z + j)] - 2) return false;
        return true;
      };
      const rocks = (): number => gr.phys.debris.filter((d) => d.kind === DK_ROCK && !d.dead).length;
      const rockWorth = (): number => gr.phys.debris.filter((d) => d.kind === DK_ROCK && !d.dead && d.keep).reduce((a, d) => a + d.worth, 0);
      const digOut = (cols: { x: number; z: number }[], seconds = 60, on?: (e: (typeof w.events)[number]) => void): void => {
        for (let i = 0; i < seconds / 5 && cols.some((c) => w.digMark[colOf(c.x, c.z)]); i++) watch(5, (e) => on && on(e));
      };

      // A tree: the ground is dug from under it, and it goes over.
      {
        const [x, y, z] = level(3, 6, deep(3));
        const tree = w.addNode('tree', x + 1, z + 1, TREE.chops)!;
        const could = w.canDig(x + 1, z + 1);
        const logs0 = logsLying();
        diggers(x - 1, y, z + 1);
        const res = applyCommand(gr, { k: 'dig', cols: [{ x: x + 1, z: z + 1 }], depth: 1 });
        let fell = 0, others = 0, logsThen = -1;
        // (Counted the moment it falls: the diggers are builders, and carry the logs off as soon as they lie still.
        // Its logs may knock a neighbour over on their way down - that is the rule, and is counted apart.)
        digOut([{ x: x + 1, z: z + 1 }], 60, (e) => {
          if (e.t !== 'treeFall') return;
          if (Math.floor(e.x ?? -1) === x + 1 && Math.floor(e.z ?? -1) === z + 1) {
            fell++;
            logsThen = logsLying();
          } else others++;
        });
        watch(4, () => {});
        const again = w.regrow.find((r) => r.kind === 'tree' && r.x === x + 1 && r.z === z + 1);
        const secs = again ? again.at - gr.time : -1;
        check('the ground can be dug from under a tree, and the tree goes over', could && res.n === 1 && fell === 1 && !tree.alive && !w.nodeAtCol(x + 1, z + 1) && tr.h[colOf(x + 1, z + 1)] === y - 1 && logsThen - logs0 === TREE.logs,
          `marked ${res.n}, fell ${fell}${others ? ` (and ${others} beside it, struck by its logs)` : ''}, logs lying ${logs0} -> ${logsThen}, ground ${y} -> ${tr.h[colOf(x + 1, z + 1)]}`);
        // (Half as fast as it was: a tree took 1417 to 2205 seconds, and takes twice that. Flax is back in a minute or two.)
        check('a wood is slow to come back, half as fast as it was, and flax is quick', secs > 2700 && REGROW.tree[0] === 2835 && REGROW.tree[1] === 1575 && REGROW.flax[0] + REGROW.flax[1] <= 130,
          `this tree in ${secs.toFixed(0)} s (${(secs / (DAY_LEN + NIGHT_LEN)).toFixed(1)} days); flax in ${REGROW.flax[0]} to ${REGROW.flax[0] + REGROW.flax[1]} s`);
      }

      // Boulders: each falls into the hole when the ground goes, and some of them break. What they are worth is not lost either way.
      {
        let whole = 0, broke = 0, kept = true, fallen = 0, hole = true;
        const detail: string[] = [];
        for (let i = 0; i < 6; i++) {
          const [x, y, z] = level(3, 6, deep(3));
          const amount = 6;
          const rock = w.addNode('rock', x + 1, z + 1, amount)!;
          // Nobody is to carry any of it off before it has been counted: no hands for carrying, only the two at the digging.
          gr.setJobMax('build', 0);
          diggers(x - 1, y, z + 1);
          const before = rockWorth();
          applyCommand(gr, { k: 'dig', cols: [{ x: x + 1, z: z + 1 }], depth: 1 });
          let landed = -1, fall = 0;
          for (let k = 0; k < 16 && landed < 0; k++) watch(5, (e) => {
            if (e.t === 'rockFall') fall++;
            if (e.t === 'rockLand') landed = e.n ?? 0;
          });
          watch(3, () => {});
          fallen += fall;
          if (landed > 0) broke++;
          else if (landed === 0) whole++;
          const worth = rockWorth() - before;
          if (worth !== amount * NODE_YIELD.rock || rock.alive || w.nodeAtCol(x + 1, z + 1)) kept = false;
          if (tr.h[colOf(x + 1, z + 1)] !== y - 1) hole = false;
          detail.push(`${landed < 0 ? 'never landed' : landed === 0 ? 'whole' : landed + ' pieces'} worth ${worth}`);
        }
        check('a boulder whose ground is dug away falls into the hole, and may break', fallen === 6 && whole + broke === 6 && broke >= 1 && hole, `${broke} broke, ${whole} stayed whole: ${detail.join('; ')}`);
        check('whole or in pieces, the fallen rock is worth what the boulder was', kept, detail.join('; '));
        // And the pieces are fetched like anything else that lies where it fell.
        const lying = rocks();
        // (Gravel left lying by the checks before this one is cleared away, and there is room for all of it.)
        for (const p of [...w.loose.values()]) if (p.kind === 'gravel') w.takeLoose(p, p.n);
        for (let i = 0; i < 14; i++) gr.addPile();
        gr.setJobMax('build', MAX_WORKERS); // those who carry are back
        let baskets = 0;
        for (let i = 0; i < 70 && rocks() > 0; i++) watch(5, (e) => { if (e.t === 'pickup' && e.kind === 'gravel') baskets++; });
        // (All of it, unless the stockpiles are full before that: what is left then lies there until there is room.)
        check('the crew breaks up the fallen rock and carries the gravel home', (rocks() === 0 || gr.roomFor('gravel') === 0) && rocks() < lying / 2 && baskets >= lying / 2,
          `${lying} pieces lay there, ${rocks()} are left, carried off in ${baskets} baskets; gravel ${gr.res.gravel}, stone ${gr.res.stone}, room for gravel ${gr.roomFor('gravel')}`);
      }

      // Flax: dug up, it lies there as cut flax; and it may be built over, when it is pulled up the same way.
      {
        const [x, y, z] = level(3, 6, deep(3));
        const flax = w.addNode('flax', x + 1, z + 1, 5)!;
        const held0 = gr.held('flax');
        diggers(x - 1, y, z + 1);
        applyCommand(gr, { k: 'dig', cols: [{ x: x + 1, z: z + 1 }], depth: 1 });
        digOut([{ x: x + 1, z: z + 1 }]);
        const soon = w.regrow.find((r) => r.kind === 'flax' && r.x === x + 1 && r.z === z + 1);
        const days = soon ? (soon.at - gr.time) / (DAY_LEN + NIGHT_LEN) : -1;
        check('flax whose ground is dug up is left lying as cut flax', !flax.alive && gr.held('flax') - held0 === 5 * NODE_YIELD.flax, `flax in all ${held0} -> ${gr.held('flax')}`);
        check('flax is back within the day', days >= 0 && days <= 0.5, `in ${days.toFixed(2)} of a day`);

        const [bx, by, bz] = level(3, 6);
        const more = w.addNode('flax', bx + 1, bz + 1, 4)!;
        const tree = w.addNode('tree', bx + 2, bz + 2, TREE.chops)!;
        const may = w.canPlace(BT.Stone, bx + 1, by, bz + 1);
        const mayNot = !w.canPlace(BT.Stone, bx + 2, by, bz + 2);
        const held1 = gr.held('flax');
        gr.grant('stone', 4);
        diggers(bx - 1, by, bz + 1);
        const plan = applyCommand(gr, { k: 'plan', cells: [{ x: bx + 1, y: by, z: bz + 1, type: BT.Stone }] });
        for (let i = 0; i < 24 && !w.blockAt(bx + 1, by, bz + 1)?.built; i++) watch(5, () => {});
        check('a block can be built where flax grows: the flax is pulled up, and kept', may && plan.n === 1 && !!w.blockAt(bx + 1, by, bz + 1)?.built && !more.alive && gr.held('flax') - held1 === 4 * NODE_YIELD.flax,
          `may place ${may}, placed ${plan.n}, built ${!!w.blockAt(bx + 1, by, bz + 1)?.built}, flax in all ${held1} -> ${gr.held('flax')}`);
        check('nothing is built where a tree stands', mayNot && tree.alive);
        w.removeNode(tree);
      }

      // Masonry: a block that stands alone falls when the ground under it goes; one in a wall is held by its neighbours.
      {
        const [x, y, z] = level(5, 6, deep(5, 3), 3);
        const alone = w.addBuilt(BT.Stone, x, y, z + 1)!;
        const wall = [2, 3, 4].map((i) => w.addBuilt(BT.Stone, x + i, y, z + 1)!);
        gr.update(TICK);
        const lying0 = blocksLying();
        const can = w.canDig(x, z + 1) && w.canDig(x + 3, z + 1);
        const [px, py, pz] = level(2, 6);
        const pile = w.addBuilt(BT.Depot, px, py, pz)!;
        const notUnder = !w.canDig(pile.x, pile.z) && !w.canDig(w.beacon.x, w.beacon.z);
        diggers(x + 1, y, z);
        applyCommand(gr, { k: 'dig', cols: [{ x, z: z + 1 }, { x: x + 3, z: z + 1 }], depth: 1 });
        let came = 0;
        // (Counted as it comes down: the diggers are builders, and carry a fallen block off at once.)
        digOut([{ x, z: z + 1 }, { x: x + 3, z: z + 1 }], 60, (e) => { if (e.t === 'collapse') came += e.n ?? 0; });
        watch(3, (e) => { if (e.t === 'collapse') came += e.n ?? 0; });
        check('a block that stands alone falls when the ground is dug from under it', can && w.blocks[alone.id] === undefined && came === 1,
          `${came} came down; blocks lying ${lying0} -> ${blocksLying()}, ground ${y} -> ${tr.h[colOf(x, z + 1)]}`);
        check('a block in a wall is held by its neighbours over the hole', wall.every((b) => w.blocks[b.id] === b) && tr.h[colOf(x + 3, z + 1)] === y - 1);
        check('nothing is dug from under a stockpile or the beacon', notUnder);
      }

      // Levelling: high ground is dug down and low ground filled up, to the height the order names.
      {
        const [x, y, z] = level(5, 8, deep(5));
        w.fillAt(x + 1, z + 1);
        w.fillAt(x + 1, z + 1);
        w.fillAt(x + 3, z + 1);
        w.dig(x + 2, z + 3);
        w.dig(x + 2, z + 3);
        w.dig(x + 3, z + 3);
        const cols: { x: number; z: number }[] = [];
        for (let j = 0; j < 5; j++) for (let i = 0; i < 5; i++) cols.push({ x: x + i, z: z + j });
        const rough = cols.filter((c) => tr.h[colOf(c.x, c.z)] !== y).length;
        diggers(x - 1, y, z + 2);
        const res = applyCommand(gr, { k: 'level', cols, y });
        const marks = cols.filter((c) => w.digMark[colOf(c.x, c.z)]).length;
        const earth = [...w.blueprints].filter((id) => w.blocks[id]!.type === BT.Earth && w.blocks[id]!.x >= x && w.blocks[id]!.x < x + 5 && w.blocks[id]!.z >= z && w.blocks[id]!.z < z + 5).length;
        for (let i = 0; i < 40 && cols.some((c) => tr.h[colOf(c.x, c.z)] !== y); i++) watch(5, () => {});
        const flat = cols.filter((c) => tr.h[colOf(c.x, c.z)] === y).length;
        check('levelling digs the high ground down and fills the low ground up', rough === 4 && res.n === 4 && marks === 2 && earth === 3 && flat === 25,
          `${rough} columns off level, ${res.n} took an order (${marks} to dig, ${earth} loads of earth); level in the end: ${flat}/25` +
            cols.filter((c) => tr.h[colOf(c.x, c.z)] !== y).map((c) => ` [${c.x - x},${c.z - z}: ${tr.h[colOf(c.x, c.z)] - y > 0 ? '+' : ''}${tr.h[colOf(c.x, c.z)] - y}, mark ${w.digMark[colOf(c.x, c.z)]}, step ${w.digStep[colOf(c.x, c.z)]}, earth laid out ${[...w.blueprints].filter((id) => w.blocks[id]!.x === c.x && w.blocks[id]!.z === c.z).length}]`).join(''));
        const sane = saneCommand({ k: 'level', cols, y }) && !saneCommand({ k: 'level', cols, y: 0.5 } as unknown as Command) && !saneCommand({ k: 'level', cols: [], y } as unknown as Command);
        check('a levelling order is checked like any other', sane);
      }
    }
  }

  // ---- 6. a night raid ------------------------------------------------------------------------
  g.clock = 0;
  g.grant('iron', 30);
  g.grant('wood', 60);
  g.grant('rope', 10);
  check('the ballista looses slower still', Math.abs(BALLISTA.cd - 14.4) < 1e-9, `every ${BALLISTA.cd} s`);
  // ---- 14. the beginning of a hold: sawhorse, trees, stockpiles ------------------------------------------
  {
    const go = new Game(seed);
    const wo = go.world, to = go.terrain, bo = wo.beacon;
    const used = new Set<number>();
    for (let x = bo.x; x < bo.x + BEACON.size; x++) for (let z = bo.z + 4; z < bo.z + 8; z++) used.add(colOf(x, z));
    /** Level, free ground for a piece, in rings round the beacon, a cell clear of whatever was found before. */
    const spot = (type: BT, rMin: number, rMax: number): PlanCell | null => {
      const [ex, , ez] = extent(type, 0);
      for (let r = rMin; r <= rMax; r++) for (let dz = -r; dz <= r + 3; dz++) for (let dx = -r; dx <= r + 3; dx++) {
        if (dx !== -r && dx !== r + 3 && dz !== -r && dz !== r + 3) continue;
        const x = bo.x + dx, z = bo.z + dz, y = to.h[colOf(x, z)];
        let free = true;
        for (let j = 0; j < ez && free; j++) for (let i = 0; i < ex && free; i++) if (used.has(colOf(x + i, z + j)) || to.h[colOf(x + i, z + j)] !== y || wo.nodeAtCol(x + i, z + j)) free = false;
        if (!free || !wo.canPlace(type, x, y, z, 0)) continue;
        for (let j = -1; j <= ez; j++) for (let i = -1; i <= ex; i++) used.add(colOf(x + i, z + j));
        return { x, y, z, type, dir: 0 };
      }
      return null;
    };
    const sawStands = (): boolean => [...wo.workshops].some((id) => wo.blocks[id]!.built && wo.blocks[id]!.type === BT.Sawhorse);
    const piles = (): number => [...wo.depots].filter((id) => wo.blocks[id]!.built && wo.blocks[id]!.type === BT.Depot).length;
    // What is watched all the way through: how many hands are at one tree, and what is brought in besides timber.
    let mostAtTree = 0;
    let otherBefore = 0;
    const watch = (): void => {
      const at = new Map<number, number>();
      for (const u of go.units) {
        if (!u.alive || u.team !== 0) continue;
        if (u.task && u.task.t === 'gather') {
          const n = wo.nodes[u.task.node];
          if (n && n.kind === 'tree') {
            const k = (at.get(n.id) ?? 0) + 1;
            at.set(n.id, k);
            if (k > mostAtTree) mostAtTree = k;
          } else if (piles() === 0) otherBefore++;
        }
        if (piles() === 0 && u.carry && u.carry !== 'logs' && u.carry !== 'wood') otherBefore++;
      }
    };
    const hints: string[] = [go.openingHint()];
    const laid = applyCommand(go, { k: 'plan', cells: [spot(BT.Sawhorse, 2, 5)!] });
    hints.push(go.openingHint());
    applyCommand(go, { k: 'area', x0: bo.x - 40, z0: bo.z - 40, x1: bo.x + 43, z1: bo.z + 43, res: GATHER_ALL, max: MAX_WORKERS });
    hints.push(go.openingHint());
    let sawAt = -1;
    for (let i = 0; i < 200 / TICK && sawAt < 0; i++) {
      run(go, TICK);
      if (i % 5 === 0) watch();
      if (sawStands()) sawAt = go.time;
    }
    const emptyThen = Object.values(go.res).every((n) => n === 0);
    hints.push(go.openingHint());
    const yard: PlanCell[] = [];
    for (let i = 0; i < 8; i++) {
      const c = spot(BT.Depot, 6, 22);
      if (c) yard.push(c);
    }
    const laidYard = applyCommand(go, { k: 'plan', cells: yard });
    hints.push(go.openingHint());
    let pileAt = -1;
    for (let i = 0; i < 200 / TICK && pileAt < 0; i++) {
      run(go, TICK);
      if (i % 5 === 0) watch();
      if (piles() > 0) pileAt = go.time;
    }
    hints.push(go.openingHint());
    const beforePile = otherBefore;
    run(go, 240, watch);
    const r = go.res;
    console.log(`opening: sawhorse stands at ${sawAt.toFixed(0)} s, first stockpile at ${pileAt.toFixed(0)} s, ${piles()}/${yard.length} stockpiles at ${go.time.toFixed(0)} s; hints ${hints.map((h) => h || '-').join(' > ')}; ` +
      `stores then: logs ${r.logs}, planks ${r.wood}, gravel ${r.gravel}, stone ${r.stone}, flax ${r.flax}, ore ${r.ore}, brimglass ${r.brim}; most hands at one tree ${mostAtTree}`);
    check('a log gives two planks, and a stockpile costs two planks', RECIPES[BT.Sawhorse]![0].n === 2 && BLOCKS[BT.Depot].cost.wood === 2 && Object.keys(BLOCKS[BT.Depot].cost).length === 1 && BLOCKS[BT.Sawhorse].cost.logs === 1);
    check('the crew says what a new hold needs next: a sawhorse, trees to fell, then a stockpile',
      hints.join() === ['sawhorse', 'trees', 'felling', 'stockpile', 'planks', ''].join() && go.begun, hints.map((h) => h || '-').join(' > '));
    check('the sawhorse is built first, from a log that lies where its tree fell', laid.n === 1 && sawAt > 0 && sawAt < 150 && emptyThen, `stands at ${sawAt.toFixed(0)} s, stores empty then: ${emptyThen}`);
    check('the first stockpile is built of planks sawn at the sawhorse and carried over from it', laidYard.n === yard.length && yard.length >= 6 && pileAt > sawAt && pileAt - sawAt < 150, `stands at ${pileAt.toFixed(0)} s`);
    check('until a stockpile stands nothing is gathered but timber', beforePile === 0, `${beforePile} sightings of something else gathered or carried`);
    check('with stockpiles standing the rest is gathered too', piles() >= 6 && r.gravel + r.stone + r.flax + r.ore + r.brim > 0, `${piles()} stockpiles; gravel ${r.gravel}, stone ${r.stone}, flax ${r.flax}, ore ${r.ore}, brimglass ${r.brim}`);
    check('no two hands go for the same tree', mostAtTree === 1, `at most ${mostAtTree} at one tree`);
  }

  // ---- 15. digging goes down a layer at a time ------------------------------------------------------------
  {
    const gd = camp(uncapped(new Game(seed)));
    const wd = gd.world, td = gd.terrain, bd = wd.beacon;
    const N = 6, DEEP = 4;
    let at: { x: number; z: number } | null = null;
    for (let r = 12; r < 44 && !at; r++) {
      for (let dz = -r; dz <= r && !at; dz++) for (let dx = -r; dx <= r && !at; dx++) {
        if (Math.abs(dx) !== r && Math.abs(dz) !== r) continue;
        const x0 = bd.x + dx, z0 = bd.z + dz;
        if (x0 < 3 || z0 < 3 || x0 + N > MAP - 3 || z0 + N > MAP - 3) continue;
        const h0 = td.h[colOf(x0, z0)];
        let ok = true;
        for (let j = -1; j <= N && ok; j++) for (let i = -1; i <= N && ok; i++) {
          const c = colOf(x0 + i, z0 + j);
          const rim = i < 0 || j < 0 || i >= N || j >= N;
          // The pit itself on one level, inland (where the ground may be dug as deep as this); round it, ground to walk on that is no more than a step off.
          if ((rim ? Math.abs(td.h[c] - h0) > 1 : td.h[c] !== h0 || td.low[c] > h0 - DEEP) || td.reach[c] !== 1 || td.massif[c] || wd.nodeAtCol(x0 + i, z0 + j) || wd.blockAt(x0 + i, td.h[c], z0 + j) || wd.digMark[c]) ok = false;
        }
        if (ok) at = { x: x0, z: z0 };
      }
    }
    check('found level ground for a wide pit', at !== null);
    if (at) {
      const cols: { x: number; z: number }[] = [];
      for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) cols.push({ x: at.x + i, z: at.z + j });
      const h0 = td.h[colOf(at.x, at.z)];
      const res = applyCommand(gd, { k: 'dig', cols, depth: DEEP, max: 8 });
      const planned = wd.ladderSet.size;
      gd.clock = 0;
      const wayHome = (u: Unit): boolean => gd.nav.findPath(u.cell, gd.nav.beaconCells(2, false), 20000, bd.x + 1, bd.z + 1) !== null;
      let widest = 0, mostOnCube = 0, stranded = 0, n = 0;
      const look = (): void => {
        gd.clock = 0; // (a day's work: the night is kept away)
        if (++n % 3 !== 0) return;
        // The working layer: the highest column still to be dug that is not left standing as a step.
        let top = 0, low = 99;
        for (const c of cols) {
          const col = colOf(c.x, c.z);
          if (td.h[col] < low) low = td.h[col];
          if (wd.digMark[col] && !wd.digStep[col] && td.h[col] > top) top = td.h[col];
        }
        if (top && top - low > widest) widest = top - low;
        const on = new Map<number, number>();
        for (const u of gd.units) {
          if (!u.alive || u.team !== 0 || !u.task || u.task.t !== 'dig') continue;
          const k = (on.get(u.task.col) ?? 0) + 1;
          on.set(u.task.col, k);
          if (k > mostOnCube) mostOnCube = k;
        }
        if (n % 360 === 0) for (const u of gd.units) if (u.alive && u.team === 0 && !u.seg && !u.rag && !u.inside && !wayHome(u)) stranded++;
      };
      let spent = 0;
      const left = (): number => cols.reduce((a, c) => a + (wd.digMark[colOf(c.x, c.z)] && !wd.digStep[colOf(c.x, c.z)] ? 1 : 0), 0);
      while (spent < 900 && left() > 0) {
        run(gd, 15, look);
        spent += 15;
      }
      let dug = 0, deepest = 0, steps = 0;
      for (const c of cols) {
        const col = colOf(c.x, c.z);
        const d = h0 - td.h[col];
        dug += d;
        if (d > deepest) deepest = d;
        if (wd.digStep[col]) steps++;
      }
      const floors = new Set(cols.map((c) => td.h[colOf(c.x, c.z)]));
      const up = gd.nav.findPath(idx(at.x + 2, h0 - DEEP, at.z + 2), gd.nav.beaconCells(2, false), 20000, bd.x + 1, bd.z + 1);
      console.log(`wide pit: ${res.n} columns marked ${DEEP} deep, ${dug} cubes out in ${spent} s, deepest ${deepest}, floor at ${[...floors].join()}, ${wd.ladderSet.size} ladders (${planned} planned), widest gap between the working layer and the floor ${widest}, most hands on one cube ${mostOnCube}`);
      check('a wide pit is dug, and its floor comes out even', res.n === N * N && dug === N * N * DEEP && deepest === DEEP && floors.size === 1 && steps === 0, `${dug} of ${N * N * DEEP} cubes, deepest ${deepest}, floor at ${[...floors].join()}`);
      check(`it goes down a layer at a time: the floor is never more than ${DIG_SPREAD} below the layer being worked`, widest <= DIG_SPREAD && widest > 0, `widest gap ${widest}`);
      check('one hand to a cube', mostOnCube === 1, `at most ${mostOnCube}`);
      check('ladders are planned at its edge when it is marked, and stand there for the way out: nobody is cut off',
        planned >= 1 && planned <= LADDER.max && wd.ladderSet.size === planned && stranded === 0 && up !== null, `${planned} planned, ${wd.ladderSet.size} standing, ${stranded} sightings of a digger with no way home, the way up from the floor ${up ? up.length + ' steps' : 'not found'}`);

      // A dig counts its depth from the highest ground marked, and only what lies above the floor is dug: over
      // ground that is not level, the floor still comes out even. Beside the pit, a patch four by four, a part of
      // it one lower, a part two lower and one column three lower before anything is marked.
      let patch: { x: number; z: number } | null = null;
      for (let r = 12; r < 60 && !patch; r++) {
        for (let dz = -r; dz <= r && !patch; dz++) for (let dx = -r; dx <= r && !patch; dx++) {
          if (Math.abs(dx) !== r && Math.abs(dz) !== r) continue;
          const x0 = bd.x + dx, z0 = bd.z + dz;
          if (x0 < 3 || z0 < 3 || x0 + 4 > MAP - 3 || z0 + 4 > MAP - 3) continue;
          if (Math.abs(x0 - at.x) < N + 6 && Math.abs(z0 - at.z) < N + 6) continue;
          const hh = td.h[colOf(x0, z0)];
          let ok = true;
          for (let j = -1; j <= 4 && ok; j++) for (let i = -1; i <= 4 && ok; i++) {
            const c = colOf(x0 + i, z0 + j);
            if (td.h[c] !== hh || td.low[c] > hh - 4 || td.reach[c] !== 1 || td.massif[c] || wd.nodeAtCol(x0 + i, z0 + j) || wd.blockAt(x0 + i, td.h[c], z0 + j) || wd.digMark[c]) ok = false;
          }
          if (ok) patch = { x: x0, z: z0 };
        }
      }
      check('found level ground for an uneven dig', patch !== null);
      if (patch) {
        const hh = td.h[colOf(patch.x, patch.z)];
        // Row 0 stays as it lies; row 1 is one lower, row 2 two lower; and one column of row 3 three lower.
        const lowered = (i: number, j: number): number => (j === 1 ? 1 : j === 2 ? 2 : j === 3 && i === 0 ? 3 : 0);
        const patchCols: { x: number; z: number }[] = [];
        for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) {
          for (let k = 0; k < lowered(i, j); k++) wd.dig(patch.x + i, patch.z + j);
          patchCols.push({ x: patch.x + i, z: patch.z + j });
        }
        const ladders0 = wd.ladderSet.size;
        const marks0 = applyCommand(gd, { k: 'dig', cols: patchCols, depth: 2, max: 8 });
        // (A part of the dig that already lies at the floor is no way out of it: it gets its ladder all the same.)
        const uneven = wd.ladderSet.size - ladders0;
        // Two below the highest ground marked: a column takes a mark for what it stands above that floor, and none if it lies at it or under it.
        let marksRight = true;
        for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) {
          const want = Math.max(0, 2 - lowered(i, j));
          if (wd.digMark[colOf(patch.x + i, patch.z + j)] !== want) marksRight = false;
        }
        let spent2 = 0;
        const left2 = (): number => patchCols.reduce((a, c) => a + (wd.digMark[colOf(c.x, c.z)] ? 1 : 0), 0);
        while (spent2 < 400 && left2() > 0) {
          run(gd, 10, () => {
            gd.clock = 0;
          });
          spent2 += 10;
        }
        const ends = patchCols.map((c) => td.h[colOf(c.x, c.z)]);
        const even = ends.every((h, k) => h === (k === 12 ? hh - 3 : hh - 2));
        // (Eleven of the sixteen stand above the floor: the four that lie at it and the one under it take no mark.)
        check('a dig counts its depth from the highest ground marked, and digs only what lies above that floor', marks0.n === 11 && marksRight && uneven >= 1, `${marks0.n} of 16 columns took a mark, ${uneven} ladder planned`);
        check('over uneven ground the floor of a dig comes out even, and ground already below it is left alone', left2() === 0 && even, `ground ${hh}; after ${spent2} s the columns lie at ${[...new Set(ends)].sort().join(' and ')}`);
      }
    }
  }

  // ---- 16. the sandbox: nothing costs, nothing comes ashore ------------------------------------------------
  {
    const gs = new Game(seed, { sandbox: true });
    const ws = gs.world, ts = gs.terrain, bs = ws.beacon;
    const used = new Set<number>();
    for (let x = bs.x; x < bs.x + BEACON.size; x++) for (let z = bs.z + 4; z < bs.z + 8; z++) used.add(colOf(x, z));
    const spot = (type: BT, rMin: number, rMax: number): PlanCell | null => {
      const [ex, , ez] = extent(type, 0);
      for (let r = rMin; r <= rMax; r++) for (let dz = -r; dz <= r + 3; dz++) for (let dx = -r; dx <= r + 3; dx++) {
        if (dx !== -r && dx !== r + 3 && dz !== -r && dz !== r + 3) continue;
        const x = bs.x + dx, z = bs.z + dz, y = ts.h[colOf(x, z)];
        let free = true;
        for (let j = -1; j <= ez && free; j++) for (let i = -1; i <= ex && free; i++) if (used.has(colOf(x + i, z + j)) || ts.h[colOf(x + i, z + j)] !== y || ws.nodeAtCol(x + i, z + j)) free = false;
        if (!free || !ws.canPlace(type, x, y, z, 0)) continue;
        for (let j = -1; j <= ez; j++) for (let i = -1; i <= ex; i++) used.add(colOf(x + i, z + j));
        return { x, y, z, type, dir: 0 };
      }
      return null;
    };
    // One of every piece that can stand on open ground by itself, laid out with nothing in the stores.
    const cells: PlanCell[] = [];
    const skipped: string[] = [];
    for (const type of BUILD_ORDER) {
      if (type === BT.Kindler) continue; // (that one is only taken by a cairn light: it has checks of its own)
      const c = spot(type, 3, 26);
      if (c) cells.push(c);
      else skipped.push(BLOCKS[type].name);
    }
    const laid = applyCommand(gs, { k: 'plan', cells });
    const free = BUILD_ORDER.every((type) => Object.keys(gs.costFor(type)).length === 0);
    run(gs, 150, () => {
      gs.clock = 0;
    });
    let stood = 0;
    const missing: string[] = [];
    for (const c of cells) {
      const b = ws.blockAt(c.x, c.y, c.z);
      if (b && b.built && b.type === c.type) stood++;
      else missing.push(BLOCKS[c.type].name);
    }
    const empty = Object.values(gs.res).every((n) => n === 0);
    // The night: nothing comes ashore.
    gs.day = 3;
    gs.warned = false;
    gs.clock = gs.dayLen - 30;
    let most = 0;
    run(gs, 30 + NIGHT_LEN * 0.6, () => {
      if (gs.enemies > most) most = gs.enemies;
    });
    console.log(`sandbox: ${laid.n} of ${cells.length} pieces laid out (${skipped.length ? 'not on bare ground: ' + skipped.join(', ') : 'every kind'}), ${stood} set in 150 s${missing.length ? ' (not set: ' + missing.join(', ') + ')' : ''}; enemies at night ${most}`);
    check('a sandbox is a hold with no raiders, and says nothing about how to begin', gs.sandbox && gs.peaceful && gs.openingHint() === '' && ws.cairns.every((c) => !c.foe));
    check('in a sandbox no piece costs anything', free && Object.keys(new Game(seed).costFor(BT.Furnace)).length > 0);
    check('every piece is set by the crew with nothing in the stores', laid.n === cells.length && cells.length >= BUILD_ORDER.length - 7 && stood === cells.length && empty, `${stood} of ${cells.length} set, ${skipped.length} kinds need something to stand on or hang from`);
    check('nothing comes ashore at night', most === 0, `${most} enemies`);
  }

  // ---- 17. mountains ----------------------------------------------------------------------------------------
  {
    const tm = g.terrain;
    let cols = 0, walked = 0, faces = 0, facesLode = 0, inside = 0, insideLode = 0, low = 0, highest = 0;
    for (let z = 1; z < MAP - 1; z++) {
      for (let x = 1; x < MAP - 1; x++) {
        const c = colOf(x, z);
        if (!tm.massif[c]) continue;
        cols++;
        if (tm.reach[c] === 1) walked++;
        const H = tm.h[c];
        if (H > highest) highest = H;
        // The lowest open ground beside it tells how high the mountain's foot stands over the plain.
        let step = 99;
        for (let k = 0; k < 8; k++) {
          const n = colOf(x + [1, -1, 0, 0, 1, 1, -1, -1][k], z + [0, 0, 1, -1, 1, -1, 1, -1][k]);
          if (!tm.massif[n] && tm.h[n] >= SEA && H - tm.h[n] < step) step = H - tm.h[n];
        }
        if (step < 3) low++;
        const side = Math.min(tm.h[colOf(x + 1, z)], tm.h[colOf(x - 1, z)], tm.h[colOf(x, z + 1)], tm.h[colOf(x, z - 1)]);
        for (let y = SEA + 2; y < H; y++) {
          const m = tm.materialAt(x, z, y);
          const lode = m === M_ORE || m === M_BRIM;
          // A face in the open: the top of the column, or a cube that looks out over a lower neighbour.
          if (y === H - 1 || y >= side) {
            faces++;
            if (lode) facesLode++;
          } else {
            inside++;
            if (lode) insideLode++;
          }
        }
      }
    }
    const pFace = faces ? facesLode / faces : 0, pIn = inside ? insideLode / inside : 0;
    console.log(`mountains: ${cols} columns up to level ${highest}, ${walked} of them walked to from the beacon, ${low} with open ground less than three below; lode in ${(pFace * 100).toFixed(1)}% of ${faces} open faces and in ${(pIn * 100).toFixed(1)}% of ${inside} cubes inside`);
    check('an island has mountains, standing well over the plain', cols > 400 && highest >= SEA + 14, `${cols} columns, highest ${highest}`);
    check('nobody walks up a mountain: its foot is a cliff all the way round', walked === 0 && low === 0, `${walked} columns walked to, ${low} with a low foot`);
    check('the outside of a mountain is mostly plain rock', pFace < 0.08, `lode in ${(pFace * 100).toFixed(1)}% of the open faces`);
    // (Half of what it was: from island to island a sixth to a fifth of what lies inside is lode, where it was a third to two fifths;
    // the least the old rule asked for was 24%.)
    check('inside, a mountain holds ore and brimglass, half as much as it did', pIn > 0.12 && pIn < 0.24 && pIn > pFace * 5, `lode in ${(pIn * 100).toFixed(1)}% of the cubes inside`);
  }

  // ---- 18. names ---------------------------------------------------------------------------------------------
  {
    const gn = new Game(seed);
    const crewOf = (game: Game): Unit[] => game.units.filter((u) => u.alive && u.team === 0);
    const first = crewOf(gn).map((u) => u.name);
    const other = crewOf(new Game(seed + 1)).map((u) => u.name);
    const again = crewOf(new Game(seed)).map((u) => u.name);
    // Everyone the rock can feed, and then some: no name twice until the list has come round.
    const all = new Set(first);
    let twice = 0;
    for (let i = 0; i < CREW_NAMES.length - first.length; i++) {
      const u = gn.spawnWorker();
      if (!u) break;
      if (all.has(u.name)) twice++;
      all.add(u.name);
    }
    const late = gn.spawnWorker();
    // One who dies keeps the name: the soul that is made again is called out under it.
    const gk = new Game(seed);
    const dead = crewOf(gk)[2];
    const name = dead.name;
    gk.kill(dead);
    run(gk, 1);
    const kept = gk.making.length === 1 && gk.making[0].name === name;
    let back: Unit | undefined;
    for (let d = 0; d < SOULS.days + 2 && !back; d++) {
      gk.clock = gk.dayLen + NIGHT_LEN - 1;
      run(gk, 3);
      const ids = new Set(gk.units.map((u) => u.id));
      applyCommand(gk, { k: 'revive' });
      back = gk.units.find((u) => !ids.has(u.id) && u.name === name);
    }
    console.log(`names: ${first.join(', ')}; on the next island ${other.slice(0, 4).join(', ')}...; ${all.size} given out with ${twice} twice, then ${late ? late.name : '-'}`);
    check('everyone has a name of their own', first.length === START_WORKERS && first.every((n) => n.length > 0 && CREW_NAMES.includes(n)) && new Set(first).size === first.length, first.join(', '));
    check('the same island gives the same names, another island others', first.join() === again.join() && first.join() !== other.join());
    check('no name is given twice until every name is taken, and then it comes with a number', twice === 0 && all.size === CREW_NAMES.length && !!late && / \d+$/.test(late.name), `${all.size} names, then ${late ? late.name : '-'}`);
    check('one who dies comes back from the lamp under the same name', kept && !!back, `${name}: ${kept ? 'kept while made again' : 'lost'}, ${back ? 'called out again' : 'not seen again'}`);
  }

  // ---- 19. the lamp bench works to order ---------------------------------------------------------------------
  {
    const gb = camp(uncapped(new Game(seed)));
    const wb = gb.world, tb = gb.terrain, bb = wb.beacon;
    const bench = gb.addPile(BT.Bench);
    // Somewhere on open ground for a mend lamp, a little way off.
    let at: PlanCell | null = null;
    for (let r = 9; r < 26 && !at; r++) for (let dz = -r; dz <= r && !at; dz++) for (let dx = -r; dx <= r && !at; dx++) {
      if (Math.abs(dx) !== r && Math.abs(dz) !== r) continue;
      const x = bb.x + dx, z = bb.z + dz, y = tb.h[colOf(x, z)];
      if (tb.reach[colOf(x, z)] === 1 && !wb.nodeAtCol(x, z) && !wb.blockAt(x, y, z) && wb.canPlace(BT.Mend, x, y, z)) at = { x, y, z, type: BT.Mend };
    }
    check('found a place for a lamp bench and a lamp', !!bench && !!at);
    if (bench && at) {
      const laid = applyCommand(gb, { k: 'plan', cells: [at] });
      applyCommand(gb, { k: 'job', job: 'craft', max: 3 });
      // (Nothing is gathered meanwhile, so that what the bench uses can be counted.)
      for (const a of [...gb.areas.values()]) if (a.kind === 'gather') gb.removeArea(a.id);
      run(gb, 30, () => {
        gb.clock = 0;
      });
      const lampUp = (): boolean => {
        const b = wb.blockAt(at!.x, at!.y, at!.z);
        return !!b && b.built && b.type === BT.Mend;
      };
      // Nothing is made for it unasked: the lamp that was laid out waits.
      run(gb, 40, () => {
        gb.clock = 0;
      });
      const waited = gb.held('mend') === 0 && !lampUp() && !bench.orders;
      const iron0 = gb.res.iron, brim0 = gb.held('brim');
      const asked = applyCommand(gb, { k: 'order', block: bench.id, out: 'mend', delta: 1 });
      // How long anyone stays on the bench's order once it is taken: the hands are divided anew every second.
      let longest = 0, since = -1, made = -1, set = -1;
      for (let i = 0; i < 240 / TICK && set < 0; i++) {
        gb.clock = 0;
        gb.update(TICK);
        for (const e of wb.events) if (e.t === 'crafted' && e.kind === 'mend' && made < 0) made = gb.time;
        wb.events.length = 0;
        const on = gb.units.some((u) => u.alive && u.team === 0 && u.task && u.task.t === 'craft' && u.task.block === bench.id);
        if (on && since < 0) since = gb.time;
        if (!on && since >= 0) {
          longest = Math.max(longest, gb.time - since);
          since = -1;
        }
        if (set < 0 && lampUp()) set = gb.time;
      }
      if (since >= 0) longest = Math.max(longest, gb.time - since);
      const cost = RECIPES[BT.Bench]!.find((r) => r.out === 'mend')!;
      console.log(`lamp bench: the lamp made after ${made.toFixed(0)} s, set up after ${set.toFixed(0)} s; the longest anyone stayed on the bench's order ${longest.toFixed(1)} s; iron ${iron0} -> ${gb.res.iron}, brimglass ${brim0} -> ${gb.held('brim')}`);
      check('a lamp that is laid out waits: the bench makes none until one is ordered', laid.n === 1 && waited, `${gb.held('mend')} mend lamps after the wait`);
      check('a crafter who takes up an order at the bench stays on it when the hands are divided anew', longest > WORK.every * 4, `${longest.toFixed(1)} s at a stretch`);
      check('the bench makes the lamp that was ordered, of one iron and forty brimglass', asked.n === 1 && made > 0 && cost.in.iron === 1 && cost.in.brim === 40 && gb.res.iron === iron0 - 1 && gb.held('brim') === brim0 - 40 && !bench.orders,
        `made after ${made.toFixed(0)} s; iron ${iron0} -> ${gb.res.iron}, brimglass ${brim0} -> ${gb.held('brim')}`);
      check('and a builder sets the lamp up where it was laid out', set > made && set > 0, `set after ${set.toFixed(0)} s`);
    }
  }

  for (let i = 0; i < 2; i++) g.adjustRole('archer', 1);
  g.adjustRole('knight', 1);
  check('fighters armed', g.countRole('archer') === 2 && g.countRole('knight') === 1);
  // A ballista and a keg on the ground near the wall.
  const tx = bx + 5;
  const tz = bz + 5;
  g.world.addBuilt(BT.Ballista, tx, t.h[colOf(tx, tz)], tz);
  // The first night is quiet: nothing comes ashore.
  {
    const sum = (p: Record<string, number>): number => Object.values(p).reduce((a, b) => a + b, 0);
    const plan1 = g.raidPlan(1), plan2 = g.raidPlan(2);
    const [bronze, silver, gold] = MEDALS.map((n) => g.raidPlan(n));
    let grows = true, maws = '';
    for (let n = 2; n <= FINAL_NIGHT; n++) {
      const p = g.raidPlan(n), q = g.raidPlan(n - 1);
      // (A medal night's maws do not come back the night after: leave them out of the comparison.)
      if (sum(p) - p.maw < sum(q) - q.maw) grows = false;
      if (p.maw) maws += ` ${n}:${p.maw}`;
    }
    check('the first night is quiet, and what comes after grows night by night', sum(plan1) === 0 && plan2.scuttler >= 2 && plan2.breaker === 0 && plan2.maw === 0 && grows && sum(bronze) > sum(plan2) * 3,
      `night 1: ${sum(plan1)}, night 2: ${sum(plan2)}, night ${MEDALS[0]}: ${sum(bronze)}`);
    check('a maw comes on the medal nights and no other: one for bronze, two for silver, three for gold', maws === ' 7:1 14:2 21:3', `maws on${maws}`);
    // After the bronze night the raids grow slowly: gold is a hold built for three weeks, not a race.
    check('the nights after bronze grow slowly: the gold night brings little more than twice the bronze night', sum(gold) > sum(silver) && sum(silver) > sum(bronze) && sum(gold) <= sum(bronze) * 2.5 && RAID_HP.late < RAID_HP.early,
      `night ${MEDALS[0]}: ${sum(bronze)}, night ${MEDALS[1]}: ${sum(silver)}, night ${MEDALS[2]}: ${sum(gold)}; a raider is ${(1 + RAID_HP.early * (MEDALS[0] - 1)).toFixed(2)} times as tough on night ${MEDALS[0]} and ${(1 + RAID_HP.early * (MEDALS[0] - 1) + RAID_HP.late * (MEDALS[2] - MEDALS[0])).toFixed(2)} on night ${MEDALS[2]}`);
  }
  // Skip ahead to the dusk of the second day (the raid is planned at the warning, which has to come again).
  g.day = 2;
  g.warned = false;
  g.clock = g.dayLen - 42;
  let maxEnemies = 0;
  let fieldOk = false;
  let worst = 0;
  const hp0 = g.world.beacon.hp;
  const stepsNight = Math.round((42 + NIGHT_LEN + 5) / TICK);
  let total = 0;
  for (let i = 0; i < stepsNight; i++) {
    const a = performance.now();
    g.update(TICK);
    const el = performance.now() - a;
    total += el;
    if (el > worst) worst = el;
    g.world.events.length = 0;
    if (g.enemies - g.wardens > maxEnemies) maxEnemies = g.enemies - g.wardens;
    if (g.enemies - g.wardens > 0 && !fieldOk) {
      for (const u of g.units) {
        if (u.team === 1 && u.alive && Number.isFinite(g.nav.eDist[u.cell])) fieldOk = true;
      }
    }
    if (g.day === 3) break;
  }
  console.log(
    `night 2: up to ${maxEnemies} raiders ashore, kills ${g.stats.kills}, crew lost ${g.stats.lost}, beacon ${hp0} -> ${g.world.beacon.hp}, ` +
      `avg ${(total / stepsNight).toFixed(3)} ms/tick, worst ${worst.toFixed(2)} ms`,
  );
  // (Three come on the second night, one after another: with a watch and a ballista waiting, seldom two at once.)
  check('raiders come ashore', g.stats.kills + g.enemies - g.wardens >= 3 && maxEnemies >= 1, `${g.stats.kills} killed, up to ${maxEnemies} ashore at once`);
  {
    // A ward: a raider in its light is seared and slowed; one behind a wall is not.
    const w = g.world;
    let ward: ReturnType<typeof w.addBuilt> = null;
    let near = -1;
    let far = -1;
    for (let r = 5; r < 16 && !ward; r++) {
      for (let k = -r; k <= r && !ward; k++) {
        for (const [wx, wz] of [[bx + k, bz + r], [bx + r, bz + k], [bx + k, bz - r], [bx - r, bz + k]] as const) {
          const wy = t.h[colOf(wx, wz)];
          if (!w.canPlace(BT.Ward, wx, wy, wz) || w.digMark[colOf(wx, wz)]) continue;
          // Level, open ground along +x: a raider two cells off, and another four cells off with room for a wall between.
          let open = true;
          for (let i = 1; i <= 4; i++) {
            const c = colOf(wx + i, wz);
            if (t.h[c] !== wy || w.colBlocked[c] || w.cellBlock[idx(wx + i, wy, wz)]) open = false;
          }
          if (!open) continue;
          ward = w.addBuilt(BT.Ward, wx, wy, wz);
          near = idx(wx + 2, wy, wz);
          far = idx(wx + 4, wy, wz);
          for (let y = wy; y < wy + 3; y++) for (const dz2 of [-1, 0, 1]) w.addBuilt(BT.Stone, wx + 3, y, wz + dz2);
          break;
        }
      }
    }
    if (ward && near >= 0) {
      const e = g.spawnEnemy('breaker', near);
      const shaded = g.spawnEnemy('breaker', far);
      e.spawnT = 0;
      shaded.spawnT = 0;
      const hp = e.hp;
      let slowed = false;
      let shadeHit = false;
      run(g, 2, () => {
        if (e.slow > 0) slowed = true;
        // Only while it still stands behind the wall. (Seared is slowed: an arrow from the watch does not count.)
        if (shaded.cell === far && shaded.slow > 0) shadeHit = true;
      });
      check('a ward sears and slows a raider in its light', e.hp < hp - 5 && slowed, `hp ${hp} -> ${Math.round(e.hp)}, slowed ${slowed}`);
      check('a wall shades a raider from the ward', !shadeHit);
      g.kill(e);
      g.kill(shaded);
      for (let y = ward.y + 2; y >= ward.y; y--) for (const dz2 of [-1, 0, 1]) {
        const blk = w.blockAt(ward.x + 3, y, ward.z + dz2);
        if (blk) w.removeBlock(blk, 'vanish');
      }
      w.removeBlock(ward, 'vanish');
    } else check('a ward sears and slows a raider in its light', false, 'no place to test it');
  }
  check('raiders find a way to the beacon', fieldOk);
  check('dawn comes', g.day === 3 && !g.night, `day ${g.day}`);
  check('the game is still on', g.state === 'playing', g.state);
  run(g, 10);
  check('daylight clears the raid', g.enemies - g.wardens === 0, `${g.enemies - g.wardens} left`);
  console.log(`the first island's tally: ${JSON.stringify(g.stats)}`);

  // ---- 21. the menu, the costs and the recipes; the furnace's hopper and plate; a door and two gates ------------
  {
    // The nine sections of the build menu, on the keys 1 to 9.
    const want: readonly (readonly BT[])[] = [
      [BT.Stone, BT.Long],
      [BT.Wood, BT.Post, BT.Brace, BT.Beam, BT.Frame, BT.Window, BT.Palisade, BT.Fence, BT.FenceL, BT.Roof, BT.RoofL, BT.Ridge, BT.RoofCap],
      [
        BT.Pillar, BT.CrownPillar, BT.CrownPier, BT.Bollard, BT.Loop, BT.LoopL, BT.LoopT, BT.LoopX, BT.Niche,
        BT.Parapet, BT.ParapetL, BT.ParapetV, BT.Pier, BT.Merlon, BT.MerlonGable, BT.MerlonSpire, BT.MerlonSlit, BT.Coping, BT.Cap,
        BT.Corbel, BT.CorbelL, BT.Ledge, BT.Channel, BT.ChannelL, BT.ChannelT, BT.ChannelX, BT.ChannelEnd,
        BT.Corner, BT.Bay, BT.LongBay, BT.RoundEnd,
      ],
      [BT.Stairs, BT.StairStone, BT.SideStairs, BT.Winder, BT.WoodStairs],
      [BT.Door, BT.Gate, BT.IronGate, BT.Span],
      [BT.Depot, BT.Rack, BT.Sawhorse, BT.Loom, BT.Furnace, BT.Bench, BT.Armoury, BT.Bowyer, BT.Fitter],
      [BT.Ballista, BT.Catapult, BT.Keg, BT.Spikes, BT.Brazier],
      [BT.Relay, BT.Ward, BT.Spark, BT.Mend, BT.Kindler],
    ];
    const begins = want.every((list, i) => list.every((type, k) => BUILD_CATS[i].pieces[k] === type));
    const exact = want.every((list, i) => BUILD_CATS[i].pieces.length === list.length);
    check('the build menu has nine sections, each with what belongs in it, in order', BUILD_CATS.length === 9 && begins && exact && WORK_CAT === 8 && (BUILD_CATS[8].work ?? []).join() === 'area,dig,mine,fill,level',
      BUILD_CATS.map((c, i) => `${i + 1} ${c.name} (${c.work ? c.work.length : c.pieces.length})`).join(', '));
    check('a new hold has the sawhorse on the key of its section', WORKS_CAT === 5 && QUICK_START[WORKS_CAT] === BT.Sawhorse && QUICK_START.length === 9);

    // What things cost, and what the benches make them of.
    const is = (a: Partial<Record<string, number>> | undefined, b: Record<string, number>): boolean => {
      if (!a) return false;
      const ka = Object.keys(a).filter((k) => a[k]).sort(), kb = Object.keys(b).sort();
      return ka.join() === kb.join() && kb.every((k) => a[k] === b[k]);
    };
    const made = (shop: BT, out: ResKind): Partial<Record<string, number>> | undefined => RECIPES[shop]?.find((r) => r.out === out)?.in;
    check('a stone and a long stone are each built of one stone; a sawhorse of one log, a stockpile of two planks',
      is(BLOCKS[BT.Stone].cost, { stone: 1 }) && is(BLOCKS[BT.Long].cost, { stone: 1 }) && is(BLOCKS[BT.Sawhorse].cost, { logs: 1 }) && is(BLOCKS[BT.Depot].cost, { wood: 2 }));
    check('the lamp bench makes each lamp of one iron and its measure of brimglass: five, five, forty, forty, eighty',
      is(made(BT.Bench, 'relay'), { iron: 1, brim: 5 }) && is(made(BT.Bench, 'sear'), { iron: 1, brim: 5 }) && is(made(BT.Bench, 'spark'), { iron: 1, brim: 40 }) && is(made(BT.Bench, 'mend'), { iron: 1, brim: 40 })
      && is(made(BT.Bench, 'kindle'), { iron: 1, brim: 80 }) && RECIPES[BT.Bench]!.length === 5);
    check('the armourer makes a halberd of a plank and an iron, a sword and shield of five iron, a crossbow of two iron, a rope and two metal parts',
      is(made(BT.Armoury, 'halberd'), { wood: 1, iron: 1 }) && is(made(BT.Armoury, 'sword'), { iron: 5 }) && is(made(BT.Armoury, 'crossbow'), { iron: 2, rope: 1, parts: 2 }) && RECIPES[BT.Armoury]!.length === 3);
    check('the bowyer makes a bow of two planks and a rope, and the fitter makes metal parts',
      is(made(BT.Bowyer, 'bow'), { wood: 2, rope: 1 }) && RECIPES[BT.Bowyer]!.length === 1 && !!made(BT.Fitter, 'parts') && RECIPES[BT.Fitter]!.length === 1);
    check('a ballista takes one metal part and a catapult two', BLOCKS[BT.Ballista].cost.parts === 1 && BLOCKS[BT.Catapult].cost.parts === 2);
    check('the sawhorse saws a log into two planks and the loom works by itself too: only the benches wait to be asked',
      RECIPES[BT.Sawhorse]![0].n === 2 && is(RECIPES[BT.Sawhorse]![0].in, { logs: 1 }) && RECIPES[BT.Loom]![0].out === 'rope');

    // The furnace: a hopper of eighty and eighty, a plate of eight; full, it waits until iron is taken off it.
    const gf = uncapped(new Game(seed));
    const wf = gf.world;
    const piles: Block[] = [];
    for (const [kind, n] of [['ore', 80], ['ore', 80], ['brim', 80], ['brim', 80], [null, 0]] as const) {
      const pile = gf.addPile(BT.Depot)!;
      if (kind) {
        gf.putIn(pile, kind, n);
        pile.want = kind;
      }
      piles.push(pile);
    }
    const fur = gf.addPile(BT.Furnace)!;
    applyCommand(gf, { k: 'job', job: 'craft', max: 4 });
    let most = { ore: 0, brim: 0, plate: 0 };
    const peak = (): void => {
      most = { ore: Math.max(most.ore, fur.got?.ore ?? 0), brim: Math.max(most.brim, fur.got?.brim ?? 0), plate: Math.max(most.plate, fur.stock) };
    };
    let fullAt = -1;
    for (let i = 0; i < 420 / TICK && fullAt < 0; i++) {
      gf.clock = 0;
      gf.update(TICK);
      wf.events.length = 0;
      peak();
      if (fur.stock >= FURNACE.plate) fullAt = gf.time;
    }
    const smelted8 = gf.stats.smelted;
    for (let i = 0; i < 60 / TICK; i++) {
      gf.clock = 0;
      gf.update(TICK);
      wf.events.length = 0;
      peak();
    }
    const waits = fur.stock === FURNACE.plate && gf.stats.smelted === smelted8 && !fur.on;
    console.log(`furnace: the plate full after ${fullAt.toFixed(0)} s; at most ${most.ore} ore and ${most.brim} brimglass in the hopper, ${most.plate} bars on the plate; then it waits: ${waits}`);
    check('a furnace holds eighty ore and eighty brimglass at most, and eight bars on its plate', FURNACE.holds === 80 && FURNACE.plate === 8 && most.ore <= 80 && most.brim <= 80 && most.ore >= 2 * LOAD && most.plate === 8,
      `at most ${most.ore} ore, ${most.brim} brimglass, ${most.plate} bars`);
    check('with its plate full a furnace waits, and nobody carries the iron off unasked', fullAt > 0 && smelted8 === 8 && waits && gf.res.iron === 8 && !gf.ironAside(), `full after ${fullAt.toFixed(0)} s; ${gf.stats.smelted} smelted, ${fur.stock} on the plate`);
    // Three bars are taken (as a bench would take them): it goes on.
    const took = gf.take('iron', 3);
    for (let i = 0; i < 100 / TICK; i++) {
      gf.clock = 0;
      gf.update(TICK);
      wf.events.length = 0;
    }
    check('when iron is taken off the plate the furnace goes on smelting', took === 3 && gf.stats.smelted >= 10 && fur.stock >= 7, `${gf.stats.smelted} smelted in all, ${fur.stock} on the plate`);
    // A stockpile set aside for iron, and the bars are carried there.
    gf.setPileKind([piles[4].id], 'iron');
    for (let i = 0; i < 90 / TICK; i++) {
      gf.clock = 0;
      gf.update(TICK);
      wf.events.length = 0;
    }
    check('a stockpile kept for iron is where the bars are carried', piles[4].store === 'iron' && piles[4].stock >= 4, `${piles[4].stock} bars on the stockpile, ${fur.stock} on the plate`);

    // A door and two gates: the crew walks through, raiders do not.
    const tf = gf.terrain, bf = wf.beacon;
    const sizes = GATES.map((type) => extent(type, 0).join('x')).join(', ');
    let through = 0, shut = 0, placed = 0;
    const taken = new Set<number>();
    for (const type of GATES) {
      const [ex, ey] = extent(type, 0);
      let at: { x: number; y: number; z: number } | null = null;
      for (let r = 8; r < 40 && !at; r++) for (let dz = -r; dz <= r && !at; dz++) for (let dx = -r; dx <= r && !at; dx++) {
        if (Math.abs(dx) !== r && Math.abs(dz) !== r) continue;
        const x = bf.x + dx, z = bf.z + dz, y = tf.h[colOf(x, z)];
        let ok = true;
        for (let j = -1; j <= 1 && ok; j++) for (let i = -1; i <= ex && ok; i++) {
          const c = colOf(x + i, z + j);
          if (tf.h[c] !== y || tf.reach[c] !== 1 || taken.has(c) || wf.nodeAtCol(x + i, z + j) || wf.blockAt(x + i, y, z + j)) ok = false;
        }
        if (ok && wf.canPlace(type, x, y, z, 0)) at = { x, y, z };
      }
      if (!at) continue;
      for (let j = -2; j <= 2; j++) for (let i = -2; i <= ex + 1; i++) taken.add(colOf(at.x + i, at.z + j));
      if (!wf.addBuilt(type, at.x, at.y, at.z, 0)) continue;
      placed++;
      let crewOk = true, foeShut = true;
      for (let i = 0; i < ex; i++) {
        if (!gf.nav.standable(at.x + i, at.y, at.z, false)) crewOk = false;
        if (gf.nav.standable(at.x + i, at.y, at.z, true)) foeShut = false;
        if (wf.blockAt(at.x + i, at.y + ey - 1, at.z) !== wf.blockAt(at.x, at.y, at.z)) crewOk = false;
      }
      // From one side of it to the other, straight through.
      const way = gf.nav.findPath(idx(at.x, at.y, at.z - 1), [idx(at.x, at.y, at.z + 1)], 4000, at.x, at.z + 1);
      if (crewOk && way !== null && way.length <= 3) through++;
      if (foeShut) shut++;
    }
    check('a door is one cell wide and two high, a gate and a reinforced gate two wide and two high', sizes === '1x2x1, 2x2x1, 2x2x1', sizes);
    check('a door of planks, a gate of timber bound with iron, a reinforced gate all of iron, each stronger than the last',
      is(BLOCKS[BT.Door].cost, { wood: 3 }) && is(BLOCKS[BT.Gate].cost, { wood: 8, iron: 2 }) && is(BLOCKS[BT.IronGate].cost, { iron: 10 }) && BLOCKS[BT.Door].hp < BLOCKS[BT.Gate].hp && BLOCKS[BT.Gate].hp < BLOCKS[BT.IronGate].hp,
      `${BLOCKS[BT.Door].hp}, ${BLOCKS[BT.Gate].hp} and ${BLOCKS[BT.IronGate].hp} to break`);
    check('the crew walks straight through a door or a gate, and raiders are shut out by it', placed === 3 && through === 3 && shut === 3, `${placed} set up, ${through} walked through, ${shut} shut to raiders`);
    gf.phys.dispose();
  }

  // ---- 20. nobody is left where there is no walking out ------------------------------------------------------
  {
    const ge = manned(new Game(seed, { sandbox: true }));
    const we = ge.world, te = ge.terrain, be = we.beacon;
    const put = (u: Unit, x: number, y: number, z: number): void => {
      u.task = null; u.path = null; u.seg = null; u.target = 0; u.forced = false;
      u.cell = idx(x, y, z);
      u.ox = 0; u.oz = 0;
      u.x = x + 0.5; u.y = y; u.z = z + 0.5;
      u.sat = false; u.seat = -1; u.lost = 0;
      u.spawnT = 0; u.stun = 0; u.spare = 0; u.wait = 0; u.vx = 0; u.vz = 0;
      u.hp = u.maxHp;
    };
    // Level, open ground near the beacon for a yard five cells square, with room round it.
    const N = 5;
    let site: { x: number; y: number; z: number } | null = null;
    for (let r = 4; r < 44 && !site; r++) for (let dz = -r; dz <= r && !site; dz++) for (let dx = -r; dx <= r && !site; dx++) {
      if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
      const x = be.x + dx, z = be.z + dz, y = te.h[colOf(x, z)];
      let ok = true;
      for (let j = -2; j < N + 2 && ok; j++) for (let i = -2; i < N + 2 && ok; i++) {
        const cx = x + i, cz = z + j;
        if (te.h[colOf(cx, cz)] !== y || we.nodeAtCol(cx, cz) || we.blockAt(cx, y, cz)) ok = false;
        if (cx >= be.x - 3 && cx < be.x + BEACON.size + 3 && cz >= be.z - 3 && cz < be.z + BEACON.size + 3) ok = false;
      }
      if (ok && ge.nav.standable(x - 2, y, z - 2)) site = { x, y, z };
    }
    if (!site) check('level ground for a yard was found near the beacon', false);
    else {
      const { x: sx, y: sy, z: sz } = site;
      // A ring of stone three high with no gate, and one block two high standing apart.
      for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
        if (i > 0 && i < N - 1 && j > 0 && j < N - 1) continue;
        for (let k = 0; k < 3; k++) we.addBuilt(BT.Stone, sx + i, sy + k, sz + j);
      }
      const px = sx - 2, pz = sz + N + 1;
      for (let k = 0; k < 2; k++) we.addBuilt(BT.Stone, px, sy + k, pz);
      const hands = ge.units.filter((u) => u.alive && u.team === 0 && u.kind === 'worker');
      const [onWall, inYard, onBlock, outside] = hands;
      put(onWall, sx + 2, sy + 3, sz); // on the wall's top
      put(inYard, sx + 2, sy, sz + 2); // shut in the yard
      put(onBlock, px, sy + 2, pz); // two up: that is a drop, not a climb
      put(outside, sx - 2, sy, sz - 2); // on open ground
      const home = ge.nav.beaconCells(2, false);
      const walksHome = (u: Unit): boolean => !u.seg && ge.nav.findPath(u.cell, home, 30000) !== null;
      const before = [walksHome(onWall), walksHome(inYard), walksHome(onBlock), walksHome(outside)];
      const climbed = new Set<number>();
      let wallDown = -1, yardOut = -1;
      let t = 0;
      run(ge, 60, () => {
        ge.clock = 0;
        t += TICK;
        for (const u of hands) if (u.task && u.task.t === 'escape') climbed.add(u.id);
        if (wallDown < 0 && walksHome(onWall)) wallDown = t;
        if (yardOut < 0 && walksHome(inYard)) yardOut = t;
      });
      const unhurt = onWall.hp === onWall.maxHp && inYard.hp === inYard.maxHp;
      console.log(
        `stranded: before - wall top ${before[0] ? 'can' : 'cannot'} walk home, yard ${before[1] ? 'can' : 'cannot'}, block ${before[2] ? 'can' : 'cannot'}, open ground ${before[3] ? 'can' : 'cannot'}; ` +
          `off the wall after ${wallDown.toFixed(1)} s, out of the yard after ${yardOut.toFixed(1)} s; climbed: ${[...climbed].map((id) => hands.find((u) => u.id === id)?.name).join(', ') || 'nobody'}`,
      );
      check('a hand on a wall with no way down, and one shut in a yard with no gate, cannot walk home', !before[0] && !before[1] && before[2] && before[3]);
      check('the hand on the wall climbs down its face, unhurt', wallDown > 0 && wallDown < 30 && climbed.has(onWall.id) && unhurt, `${wallDown.toFixed(1)} s`);
      check('the hand in the yard climbs over the wall and out', yardOut > 0 && yardOut < 45 && climbed.has(inYard.id), `${yardOut.toFixed(1)} s`);
      check('whoever can walk - or drop two cells - does not climb', !climbed.has(onBlock.id) && !climbed.has(outside.id) && climbed.size === 2, `${climbed.size} climbed`);
    }
  }

  // ---- 22. the long day, three medals, every light, and where the lighthouse stands ---------------------
  {
    check('daylight lasts eight minutes, and the medal nights are the seventh, the fourteenth and the twenty-first', DAY_LEN === 480 && MEDALS.join() === '7,14,21' && FINAL_NIGHT === 21, `${DAY_LEN} s; nights ${MEDALS.join(', ')}`);
    // The last moment of a night, and then its dawn.
    const dawnAfter = (game: Game, night: number): void => {
      game.day = night;
      game.night = true;
      game.warned = true;
      game.clock = DAY_LEN + NIGHT_LEN - 0.02;
      run(game, 0.1);
    };
    const gm = new Game(seed);
    const seen: string[] = [];
    for (const n of [6, 7, 13, 14, 20, 21]) {
      dawnAfter(gm, n);
      seen.push(`${n}:${gm.medal}${gm.state === 'won' ? ' won' : ''}`);
    }
    check('holding the seventh night gives bronze, the fourteenth silver, and the twenty-first gold and the game', seen.join(' ') === '6:0 7:1 13:1 14:2 20:2 21:3 won', seen.join(' '));
    gm.phys.dispose();
    // A hold where nothing comes ashore earns no medal; nor does one that is after the lights.
    const gq = new Game(seed, { peaceful: true });
    dawnAfter(gq, 7);
    const gl = new Game(seed, { goal: 'lights' });
    dawnAfter(gl, 7);
    dawnAfter(gl, 21);
    const noMedal = gq.medal === 0 && gl.medal === 0 && gl.state === 'playing';
    const sum = (p: Record<string, number>): number => Object.values(p).reduce((a, b) => a + b, 0);
    // In that game the raids stop growing after the twelfth night.
    // (And one maw comes every seventh night, never more.)
    const tide40 = new Game(seed);
    const flat = sum(gl.raidPlan(40)) === sum(gl.raidPlan(RAID_CAP)) && sum(gl.raidPlan(41)) === sum(gl.raidPlan(RAID_CAP)) && sum(gl.raidPlan(RAID_CAP)) > sum(gl.raidPlan(RAID_CAP - 1)) &&
      gl.raidPlan(42).maw === 1 && gl.raidPlan(41).maw === 0 && sum(tide40.raidPlan(40)) > sum(gl.raidPlan(40));
    tide40.phys.dispose();
    const all = gl.world.cairns.length;
    for (const c of gl.world.cairns.slice(0, -1)) gl.lightCairn(c);
    const notYet = gl.state === 'playing';
    gl.lightCairn(gl.world.cairns[all - 1]);
    check('capture the lights: no medals, raids that stop growing, and the game is won when every light on the water is lit',
      noMedal && flat && all >= 3 && notYet && gl.state === 'won' && gl.lights.lit === all, `${all} lights; medal ${gl.medal}; raid on night 40: ${sum(gl.raidPlan(40))}, on night ${RAID_CAP}: ${sum(gl.raidPlan(RAID_CAP))}`);
    // (Lighting them all does not end a game of nights.)
    const gt = new Game(seed);
    for (const c of gt.world.cairns) gt.lightCairn(c);
    check('survive the tide is not won by the lights', gt.state === 'playing' && gt.goal === 'tide' && gl.goal === 'lights');
    for (const x of [gq, gl, gt]) x.phys.dispose();
  }
  // By day, with nothing from the sea ashore, the crew's wounds mend; by night they do not.
  {
    const gh = new Game(seed);
    const hand = gh.units.find((u) => u.alive && u.team === 0)!;
    gh.clock = 0;
    hand.hp = 1;
    run(gh, CREW_MEND / 2);
    const half = hand.hp / hand.maxHp;
    run(gh, CREW_MEND / 2 + 2);
    const whole = hand.hp === hand.maxHp;
    gh.night = true;
    gh.warned = true;
    gh.clock = DAY_LEN + 5;
    hand.hp = 10;
    // (A night with nothing ashore is soon over: these are its first seconds.)
    run(gh, 8);
    check('a wounded hand is whole again after three quarters of a day, and does not mend by night', half > 0.45 && half < 0.56 && whole && gh.night && hand.hp === 10 && CREW_MEND === DAY_LEN * 0.75,
      `after ${CREW_MEND / 2} s of day: ${(half * 100).toFixed(0)}% of its health; after ${CREW_MEND} s: ${whole ? 'whole' : 'not whole'}; after 8 s of night: ${hand.hp} of 10`);
    gh.phys.dispose();
  }

  // ---- 23. the keeper chooses where the lighthouse stands ---------------------------------------------
  {
    const def = new Game(seed);
    const dx0 = def.world.beacon.x, dz0 = def.world.beacon.z;
    def.phys.dispose();
    const gp = new Game(seed, { choose: true });
    const wp = gp.world, tp = gp.terrain;
    const bare = gp.placing && gp.crew === 0 && gp.units.every((u) => u.team !== 0) && wp.structs.size === 0;
    const early = applyCommand(gp, { k: 'plan', cells: [{ x: dx0 + 6, y: tp.h[colOf(dx0 + 6, dz0)], z: dz0, type: BT.Stone }] }).n;
    run(gp, 1.5);
    const waits = gp.time === 0 && gp.day === 1 && gp.clock === 0;
    // Everywhere it may stand is level ground above the sea, and none of it a mountain's.
    let sites = 0, wrong = 0, far = -1, farD = 0, hillTried = 0, seaTried = 0, slopeTried = 0;
    for (let z = 3; z < MAP - 6; z++) {
      for (let x = 3; x < MAP - 6; x++) {
        const y = tp.h[colOf(x, z)];
        let level = true, hill = false, wet = false;
        for (let j = 0; j < BEACON.size; j++) for (let i = 0; i < BEACON.size; i++) {
          const c = colOf(x + i, z + j);
          if (tp.h[c] !== y) level = false;
          if (tp.massif[c]) hill = true;
          if (tp.sea[c] || tp.h[c] <= SEA) wet = true;
        }
        const ok = wp.canFound(x, z);
        if (hill) hillTried++;
        if (wet) seaTried++;
        if (!level) slopeTried++;
        if (!ok) continue;
        sites++;
        if (!level || hill || wet) wrong++;
        const d = Math.hypot(x - dx0, z - dz0);
        if (d > farD) {
          farD = d;
          far = colOf(x, z);
        }
      }
    }
    check('before the lighthouse stands there is nothing on the island, nothing can be ordered and no time passes', bare && early === 0 && waits, `placing ${gp.placing}, ${gp.units.length} units, planned ${early}, time ${gp.time}`);
    check('the lighthouse may stand on any level ground: never on a mountain, a slope or the sea', sites > 2000 && wrong === 0 && hillTried > 100 && seaTried > 100 && slopeTried > 100,
      `${sites} sites; refused all of ${hillTried} on a mountain, ${seaTried} in the sea, ${slopeTried} on uneven ground`);
    // The farthest of them from where a hold would otherwise begin: maybe on another island altogether.
    const fx = far % MAP, fz = (far / MAP) | 0;
    const first = applyCommand(gp, { k: 'found', x: fx, z: fz });
    const again = applyCommand(gp, { k: 'found', x: fx + 8, z: fz });
    const hands = gp.units.filter((u) => u.alive && u.team === 0);
    run(gp, 20);
    const home = gp.nav.beaconCells(2, false);
    const walk = hands.filter((u) => gp.nav.findPath(u.cell, home, 20000) !== null).length;
    check('it is set down where the keeper says, far from the usual place, and three hands walk out of it', first.n === 1 && again.n === 0 && !gp.placing && wp.beacon.x === fx && wp.beacon.z === fz && hands.length === START_WORKERS && walk === START_WORKERS && farD > 40 && gp.time > 19,
      `at ${fx},${fz}, ${farD.toFixed(0)} cells from the usual place; ${hands.length} hands, ${walk} with a way home; a second founding ${again.n ? 'taken' : 'refused'}`);
    // The sea knows where to come ashore there, and the raid finds its way to the new place.
    gp.nav.buildEnemyField();
    let landings = 0;
    for (const s of tp.shore) if (gp.nav.eDist[idx(s % MAP, tp.h[s], (s / MAP) | 0)] < 1e8) landings++;
    check('the raids come ashore on that island and find the way to it', tp.shore.length > 20 && landings > 10, `${landings} of ${tp.shore.length} landing places lead to the lighthouse`);
    gp.phys.dispose();
  }
  // ---- 24. raiders do not climb: they jump one cube, break what is higher, and fill what is deeper ------
  {
    /** A hold with a ring round the beacon, `r` cells out from its sides: of stone `high` cubes high, or (high < 0) a moat that deep. And one raider outside it, at night. */
    const siege = (high: number, raiders: number, seconds: number): { top: number; broke: number; hit: number; moved: number; raised: number; ring: number; climbed: number } => {
      const gs = new Game(seed);
      const ws = gs.world, ts = gs.terrain, b = ws.beacon;
      const r = 4;
      const x0 = b.x - r, x1 = b.x + BEACON.size - 1 + r, z0 = b.z - r, z1 = b.z + BEACON.size - 1 + r;
      const cols: number[] = [];
      for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) if (x === x0 || x === x1 || z === z0 || z === z1) cols.push(colOf(x, z));
      const ids: number[] = [];
      const h0 = new Map<number, number>();
      for (const c of cols) {
        const x = c % MAP, z = (c / MAP) | 0;
        const n = ws.nodeAtCol(x, z);
        if (n) ws.removeNode(n);
        if (high > 0) {
          for (let y = ts.h[c]; y <= b.y + high - 1; y++) {
            const blk = ws.addBuilt(BT.Stone, x, y, z);
            if (blk) ids.push(blk.id);
          }
        } else {
          // (Down to the same floor all the way round, whatever the ground did.)
          while (ts.h[c] > b.y + high) if (ws.dig(x, z) < 0) break;
          h0.set(c, ts.h[c]);
        }
      }
      gs.night = true;
      gs.warned = true;
      gs.clock = DAY_LEN + 2;
      const out: Unit[] = [];
      for (let i = 0; i < raiders; i++) {
        const cell = gs.nav.nearestStandable(x1 + 6, ts.h[colOf(x1 + 6, b.z + i)], b.z + i, 4, true);
        out.push(gs.spawnEnemy('scuttler', cell));
      }
      let top = -99, hit = -1, climbed = 0;
      const last = new Map<number, number>();
      const steps = Math.round(seconds / TICK);
      for (let i = 0; i < steps && hit < 0; i++) {
        gs.update(TICK);
        gs.world.events.length = 0;
        for (const e of out) {
          if (!e.alive) continue;
          // Standing still on something: how high, and did it get there in one step of more than a cube?
          if (!e.seg && !e.rag) {
            const y = cellY(e.cell);
            top = Math.max(top, y - b.y);
            const was = last.get(e.id);
            if (was !== undefined && y - was > 1) climbed++;
            last.set(e.id, y);
          }
        }
        if (ws.beacon.hp < ws.beacon.maxHp) hit = i * TICK;
      }
      let broke = 0;
      for (const id of ids) if (!ws.blocks[id] || ws.blocks[id]!.hp < ws.blocks[id]!.maxHp) broke++;
      let raised = 0;
      for (const [c, h] of h0) if (ts.h[c] > h) raised++;
      const res = { top, broke, hit, moved: gs.stats.moved, raised, ring: cols.length, climbed };
      gs.phys.dispose();
      return res;
    };
    const kerb = siege(1, 1, 60);
    check('a raider jumps a kerb one cube high and goes on to the lighthouse, breaking nothing', kerb.hit > 0 && kerb.broke === 0 && kerb.top >= 1 && kerb.climbed === 0, `first blow after ${kerb.hit.toFixed(1)} s, ${kerb.broke} blocks harmed, stood ${kerb.top} up`);
    const wall = siege(2, 1, 90);
    check('a wall two cubes high is not climbed: it has to be broken through', wall.top < 2 && wall.broke >= 1 && wall.climbed === 0, `never stood higher than ${wall.top}; ${wall.broke} blocks harmed${wall.hit > 0 ? `, first blow after ${wall.hit.toFixed(1)} s` : ', the lighthouse not reached in 90 s'}`);
    const moat = siege(-2, 3, 150);
    check('a moat two deep is filled: raiders take cubes out of the ground and set them down in it', moat.hit > 0 && moat.moved >= 2 && moat.raised >= 1 && moat.climbed === 0, `${moat.moved} cubes moved, ${moat.raised} of ${moat.ring} columns of the moat raised, first blow after ${moat.hit.toFixed(1)} s`);
  }
  // ---- 25. an inner roof with nothing under it comes down ---------------------------------------------
  {
    const gc = manned(new Game(seed));
    const wc = gc.world, tc = gc.terrain, bc = wc.beacon;
    gc.clock = 0;
    // Level ground with rock under it: a room five by five and two high is hollowed out, with one cell of ground left over it.
    const sites: [number, number][] = [];
    for (let r = 8; r < 70 && sites.length < 2; r += 2) {
      for (let a = 0; a < 24 && sites.length < 2; a++) {
        const x = Math.round(bc.x + Math.cos((a * Math.PI) / 12) * r), z = Math.round(bc.z + Math.sin((a * Math.PI) / 12) * r);
        if (x < 6 || z < 6 || x > MAP - 12 || z > MAP - 12) continue;
        const H = tc.h[colOf(x, z)];
        let ok = true;
        for (let dz = -2; dz <= 6 && ok; dz++) for (let dx = -2; dx <= 6 && ok; dx++) {
          const c = colOf(x + dx, z + dz);
          if (tc.h[c] !== H || tc.caveN[c] || wc.colBlocked[c] || !tc.canCarve(x + dx, H - 2, z + dz) || !tc.canCarve(x + dx, H - 3, z + dz)) ok = false;
        }
        if (ok && !sites.some(([sx, sz]) => Math.abs(sx - x) < 14 && Math.abs(sz - z) < 14)) sites.push([x, z]);
      }
    }
    const room = (x: number, z: number, pillar: boolean): number => {
      const y = tc.h[colOf(x, z)] - 3;
      let n = 0;
      for (let dz = 0; dz < 5; dz++) for (let dx = 0; dx < 5; dx++) {
        if (pillar && dx === 2 && dz === 2) continue;
        if (wc.bore(idx(x + dx, y, z + dz)) >= 0 && wc.bore(idx(x + dx, y + 1, z + dz)) >= 0) n++;
      }
      return n;
    };
    const watch = (seconds: number): { creaks: number; falls: number } => {
      let creaks = 0, falls = 0;
      const steps = Math.round(seconds / TICK);
      for (let i = 0; i < steps; i++) {
        gc.update(TICK);
        for (const e of gc.world.events) {
          if (e.t === 'creak') creaks++;
          else if (e.t === 'caveIn') falls++;
        }
        gc.world.events.length = 0;
      }
      return { creaks, falls };
    };
    if (sites.length === 2) {
      const [ax, az] = sites[0];
      const y = tc.h[colOf(ax, az)] - 3; // the floor of the room
      const top0 = tc.h[colOf(ax + 2, az + 2)];
      // With the middle left standing every roof is within two cells of rock: it holds.
      const cut = room(ax, az, true);
      const held = watch(MINE.creak + 6);
      check('a room with a pillar left in the middle holds: every roof is within two cells of standing rock', cut === 24 && gc.loose.size === 0 && held.falls === 0 && gc.stats.caved === 0, `${cut} columns hollowed out, ${gc.loose.size} roofs loose, ${held.falls} fell`);
      // Take the pillar: the roof over the middle hangs on nothing. It creaks, and then it comes down - on whoever stands under it.
      const man = gc.units.find((u) => u.alive && u.team === 0)!;
      wc.bore(idx(ax + 2, y, az + 2));
      wc.bore(idx(ax + 2, y + 1, az + 2));
      run(gc, 0.1);
      const loose = gc.loose.size;
      man.task = null; man.path = null; man.seg = null; man.forced = false;
      man.cell = idx(ax + 2, y, az + 2);
      man.x = ax + 2.5; man.y = y; man.z = az + 2.5; man.ox = 0; man.oz = 0;
      man.hp = man.maxHp;
      man.spare = 999; // (stands where it is put)
      const before = watch(MINE.creak - 2);
      const hp0 = man.hp;
      man.cell = idx(ax + 2, y, az + 2);
      man.x = ax + 2.5; man.y = y; man.z = az + 2.5;
      const after = watch(4);
      const sunk = top0 - tc.h[colOf(ax + 2, az + 2)];
      check('with the pillar gone the roof over the middle creaks for twenty seconds and then comes down, once', loose === 1 && before.falls === 0 && before.creaks >= 3 && after.falls === 1 && gc.stats.caved === 1 && sunk >= 1 && gc.loose.size === 0,
        `${loose} roof loose; ${before.creaks} creaks in ${MINE.creak - 2} s and nothing fell; then ${after.falls} fell, and the ground over it sank ${sunk}`);
      const thrown = Math.max(Math.abs(cellX(man.cell) - ax - 2), Math.abs(cellZ(man.cell) - az - 2));
      check('whoever stands under it is hurt, and is not buried: it is left standing on what fell, or beside it', man.alive && Math.abs(hp0 - man.hp - MINE.hurt) < 1 && thrown <= 1 && gc.nav.standable(cellX(man.cell), cellY(man.cell), cellZ(man.cell)),
        `${hp0} -> ${man.hp.toFixed(0)}; now ${thrown} cells from the middle, ${cellY(man.cell) - y} above the floor of the room`);
      const later = watch(30);
      check('what has come down holds up the roof beside it: nothing more falls', later.falls === 0 && gc.stats.caved === 1);
      // A second room, all of it hollowed out - and a prop set under the middle while it creaks.
      const [px, pz] = sites[1];
      const py = tc.h[colOf(px, pz)] - 3;
      const all = room(px, pz, false);
      run(gc, 0.1);
      const loose2 = gc.loose.size;
      watch(MINE.creak * 0.5);
      // (A post on the floor, and a second on it, up under the roof.)
      wc.addBuilt(BT.Post, px + 2, py, pz + 2);
      const prop = wc.addBuilt(BT.Post, px + 2, py + 1, pz + 2);
      const saved = watch(MINE.creak + 10);
      check('a prop set under a creaking roof in time holds it up', all === 25 && loose2 === 1 && !!prop && saved.falls === 0 && gc.loose.size === 0 && gc.stats.caved === 1, `${all} columns hollowed out, ${loose2} roof loose, prop ${prop ? 'set' : 'refused'}, ${saved.falls} fell`);
    } else check('there is level ground to hollow out two rooms under', false, `${sites.length} sites`);
    gc.phys.dispose();
  }
  // ---- 26. narrow paths: nobody is pushed off an edge ----------------------------------------------------
  {
    const gd = manned(new Game(seed), 12);
    const wd = gd.world, td = gd.terrain, bd = wd.beacon;
    gd.clock = 0;
    // Level, open ground a little way from the beacon, for a wall, a block and a pit.
    let sx = -1, sz = -1;
    look: for (let r = 9; r < 40; r++) {
      for (let a = 0; a < 16; a++) {
        const x = Math.round(bd.x + Math.cos((a * Math.PI) / 8) * r), z = Math.round(bd.z + Math.sin((a * Math.PI) / 8) * r);
        const H = td.h[colOf(x, z)];
        let ok = true;
        for (let dz = -2; dz <= 9 && ok; dz++) for (let dx = -2; dx <= 9 && ok; dx++) {
          const c = colOf(x + dx, z + dz);
          if (td.h[c] !== H || wd.colBlocked[c] || td.caveN[c] || td.massif[c] || td.reach[c] !== 1) ok = false;
        }
        if (ok) {
          sx = x;
          sz = z;
          break look;
        }
      }
    }
    const H = td.h[colOf(sx, sz)];
    for (let dz = -2; dz <= 9; dz++) for (let dx = -2; dx <= 9; dx++) {
      const n = wd.nodeAtCol(sx + dx, sz + dz);
      if (n) wd.removeNode(n);
    }
    // A wall three high and one wide; a block one high; a block two high.
    for (let i = 0; i < 3; i++) for (let k = 0; k < 3; k++) wd.addBuilt(BT.Stone, sx + i, H + k, sz);
    wd.addBuilt(BT.Stone, sx + 6, H, sz);
    for (let k = 0; k < 2; k++) wd.addBuilt(BT.Stone, sx + 8, H + k, sz);
    const nav = gd.nav;
    const edges = [nav.brink(idx(sx + 4, H, sz + 4)), nav.brink(idx(sx + 1, H + 3, sz)), nav.brink(idx(sx + 6, H + 1, sz)), nav.brink(idx(sx + 8, H + 2, sz))];
    check('an edge is where the ground falls two cubes or more: a wall top is one, a single step is not', sx >= 0 && edges.join() === 'false,true,false,true' && nav.nearBrink(idx(sx + 1, H + 3, sz)) && !nav.nearBrink(idx(sx + 4, H, sz + 4)), edges.join());
    // A pit three by three and six deep, with twelve hands at it for seven minutes: nobody is pushed in.
    const pit: { x: number; z: number }[] = [];
    for (let j = 0; j < 3; j++) for (let i = 0; i < 3; i++) pit.push({ x: sx + 2 + i, z: sz + 4 + j });
    const marked = gd.markDig(pit, 6, 12);
    const lost0 = gd.stats.lost, falls0 = gd.stats.falls;
    run(gd, 420);
    let deepest = 0;
    for (const c of pit) deepest = Math.max(deepest, H - td.h[colOf(c.x, c.z)]);
    check('twelve hands dig a pit six deep and nobody falls to their death in it', marked > 0 && deepest >= 3 && gd.stats.lost === lost0 && gd.stats.falls - falls0 <= 2,
      `marked ${marked}, ${deepest} deep after seven minutes; lost ${gd.stats.lost - lost0}, falls ${gd.stats.falls - falls0}, times someone waited at an edge ${gd.stats.jostles}`);
    gd.phys.dispose();
  }

  // ---- 27. the new stairs, and roofs --------------------------------------------------------------------
  {
    const gn = new Game(seed, { sandbox: true });
    const wn = gn.world, tn = gn.terrain, bn = wn.beacon;
    let sx = -1, sz = -1;
    look: for (let r = 8; r < 40; r++) {
      for (let a = 0; a < 16; a++) {
        const x = Math.round(bn.x + Math.cos((a * Math.PI) / 8) * r), z = Math.round(bn.z + Math.sin((a * Math.PI) / 8) * r);
        const H = tn.h[colOf(x, z)];
        let ok = true;
        for (let dz = -2; dz <= 12 && ok; dz++) for (let dx = -2; dx <= 12 && ok; dx++) {
          const c = colOf(x + dx, z + dz);
          if (tn.h[c] !== H || wn.colBlocked[c] || tn.massif[c] || tn.reach[c] !== 1) ok = false;
        }
        if (ok) {
          sx = x;
          sz = z;
          break look;
        }
      }
    }
    const H = tn.h[colOf(sx, sz)];
    for (let dz = -2; dz <= 12; dz++) for (let dx = -2; dx <= 12; dx++) {
      const n = wn.nodeAtCol(sx + dx, sz + dz);
      if (n) wn.removeNode(n);
    }
    /** A flight of `n` pieces of one kind rising towards +x, each on the one before; true if it is walked up without a jump. */
    const flight = (type: BT, z: number, n: number): { ok: boolean; rise: number } => {
      let set = 0;
      for (let k = 0; k < n; k++) {
        // (Under every step but the first: stone, as a keeper would build it. A stair stone brings its own block: the next stands on that.)
        if (type !== BT.StairStone) for (let y = H; y < H + k; y++) wn.addBuilt(BT.Stone, sx + k, y, z);
        if (wn.addBuilt(type, sx + k, H + k, z, 0)) set++;
      }
      if (set !== n) return { ok: false, rise: -set };
      const foot = idx(sx - 1, H, z);
      const head = gn.nav.nearestStandable(sx + n, H + n, z, 1);
      const way = head >= 0 ? gn.nav.findPath(foot, [head], 8000) : null;
      let ok = way !== null && way.length > 0;
      if (way) {
        let at = foot;
        for (const c of way) {
          if (cellY(c) !== cellY(at) && !gn.nav.flightMove(at, c) && !gn.nav.rampMove(at, c)) ok = false;
          at = c;
        }
      }
      return { ok, rise: head >= 0 ? cellY(head) - H : 0 };
    };
    // (Each flight ends on a landing as high as it rises: a block of stone behind its last step.)
    const landing = (z: number, n: number): void => {
      for (let y = H; y < H + n; y++) wn.addBuilt(BT.Stone, sx + n, y, z);
    };
    landing(sz + 3, 3); landing(sz + 6, 3);
    const stone = flight(BT.StairStone, sz, 3), walled = flight(BT.SideStairs, sz + 3, 3), wood = flight(BT.WoodStairs, sz + 6, 3);
    check('a stair stone, walled stairs and wooden stairs are each walked up a cube at a time, with no jump', stone.ok && walled.ok && wood.ok && stone.rise === 3 && walled.rise === 3 && wood.rise === 3,
      `stair stone ${stone.ok ? 'walked' : 'not walked'} up ${stone.rise}, walled ${walled.ok ? 'walked' : 'not walked'} up ${walled.rise}, wooden ${wood.ok ? 'walked' : 'not walked'} up ${wood.rise}`);
    check('a stair stone is steps and a block in one piece, one cell wide and two long', sizeOf(BT.StairStone) === 1 && extent(BT.StairStone, 0).join('x') === '2x1x1' && isStairs(BT.StairStone) && !isFlight(BT.StairStone), extent(BT.StairStone, 0).join('x'));
    // A roof: on a wall top, then up and inwards a course at a time, each piece held by the one below and beside it.
    const rz = sz + 9;
    for (let k = 0; k < 2; k++) wn.addBuilt(BT.Wood, sx, H + k, rz);
    const held = (x: number, y: number): boolean => wn.planSupport([{ x, y, z: rz, type: BT.Roof, dir: 0 }])[0];
    const onWall = held(sx, H + 2);
    const inAir = held(sx + 1, H + 3);
    wn.addBuilt(BT.Roof, sx, H + 2, rz, 0);
    const nextUp = held(sx + 1, H + 3);
    const tooFar = held(sx + 3, H + 3);
    wn.addBuilt(BT.Roof, sx + 1, H + 3, rz, 0);
    run(gn, 1);
    const stands = !!wn.blockAt(sx, H + 2, rz) && !!wn.blockAt(sx + 1, H + 3, rz);
    // Take the wall away: the roof comes down with it.
    wn.removeBlock(wn.blockAt(sx, H, rz)!, 'vanish');
    run(gn, 1);
    const down = !wn.blockAt(sx + 1, H + 3, rz);
    check('a roof starts on a wall top and climbs inwards, each piece held by the one a course below and beside it', onWall && !inAir && nextUp && !tooFar && stands && down && isRoof(BT.Roof) && isRoof(BT.Ridge),
      `on the wall ${onWall}, in the air ${inAir}, a course up and one in ${nextUp}, three in ${tooFar}; stands ${stands}, down with its wall ${down}`);
    // A roof is set from the floor: whoever builds it may stand up to five below.
    const reach = gn.nav.reachCells(sx + 1, H + 3, rz, 1, 1, ROOF_REACH).some((c) => cellY(c) === H) && !gn.nav.reachCells(sx + 1, H + 3, rz).some((c) => cellY(c) === H);
    check('a roof is set from the floor below it, five cubes down at most', reach && ROOF_REACH === 5);
    // Every piece on the menu has a name, a short line of what it is for, a cost and a strength.
    let wordy = '', bare = '';
    for (const type of BUILD_ORDER) {
      const d = BLOCKS[type];
      if (d.desc.length > 84) wordy += ` ${d.name}(${d.desc.length})`;
      if (!d.name || !d.desc || d.hp <= 0 || Object.keys(d.cost).length === 0) bare += ` ${d.name || type}`;
    }
    check('every piece has a name, one short line, a cost and a strength', BUILD_ORDER.length === 75 - 1 + 0 || BUILD_ORDER.length > 70 ? wordy === '' && bare === '' : false, `${BUILD_ORDER.length} pieces;${wordy ? ` too long:${wordy};` : ''}${bare ? ` incomplete:${bare}` : ' all complete'}`);
    gn.phys.dispose();
  }

  // ---- 28. work that stands still says why ---------------------------------------------------------------
  {
    const gs = new Game(seed);
    const ws = gs.world, ts = gs.terrain, bs = ws.beacon;
    gs.clock = 0;
    const signs = (): string[] => gs.placeSigns([]).map((p) => `${p.why}:${p.kind ?? ''}`);
    // A wall is planned and there is no stone anywhere.
    const wx = bs.x + 7, wz = bs.z + 1;
    const cells = [0, 1, 2].map((i) => ({ x: wx, y: ts.h[colOf(wx, wz + i)], z: wz + i, type: BT.Stone }));
    for (const c of cells) {
      const n = ws.nodeAtCol(c.x, c.z);
      if (n) ws.removeNode(n);
    }
    const planned = gs.placeBlueprints(cells).placed;
    run(gs, 2);
    const noStone = signs();
    // Nowhere to put what is gathered: a gather area and not one stockpile.
    gs.addArea('gather', 1, 1, MAP - 2, MAP - 2, GATHER_ALL, 3);
    run(gs, 2);
    const noRoom = signs();
    // With stone in a store the wall is built and its sign goes; with free stores the other goes too.
    for (let i = 0; i < 6; i++) gs.addPile(BT.Depot);
    gs.grant('stone', 4);
    run(gs, 60);
    const after = signs();
    check('a plan nobody can build says what is missing, on the plan itself', planned === 3 && noStone.includes('need:stone') && !after.includes('need:stone'), `before: ${noStone.join(' ') || '-'}; with stone in store: ${after.join(' ') || '-'}`);
    check('a gather area with nowhere to put what it gives says so', noRoom.some((s) => s.startsWith('full:')) && !after.some((s) => s.startsWith('full:')), `with no stockpile: ${noRoom.join(' ') || '-'}; with six: ${after.join(' ') || '-'}`);
    // A hand sent where there is no way: the sign is over its head.
    const pillarX = bs.x - 8, pillarZ = bs.z + 1;
    const pn = ws.nodeAtCol(pillarX, pillarZ);
    if (pn) ws.removeNode(pn);
    const ph = ts.h[colOf(pillarX, pillarZ)];
    for (let k = 0; k < 5; k++) ws.addBuilt(BT.Stone, pillarX, ph + k, pillarZ);
    gs.grant('stone', 4);
    const top = gs.placeBlueprints([{ x: pillarX, y: ph + 5, z: pillarZ, type: BT.Stone }]).placed;
    let stuck = '';
    run(gs, 40, () => {
      for (const u of gs.units) if (u.alive && u.team === 0 && u.stuck === 'path') stuck = u.name;
    });
    const place = signs();
    check('work with no way to it says so, over the hand that tried and on the plan', top === 1 && (stuck !== '' || place.includes('path:')), `${stuck ? `${stuck} is stuck for a way` : 'nobody is marked'}; on the plan: ${place.join(' ') || '-'}`);
    // It is tried less and less while nothing changes (nobody keeps fetching a stone for it), and soon again once the ways change.
    for (const a of [...gs.areas.values()]) gs.removeArea(a.id);
    const topB = ws.blockAt(pillarX, ph + 5, pillarZ);
    let longest = 0, mostTries = 0;
    run(gs, 170, () => {
      if (!topB || topB.built) return;
      longest = Math.max(longest, topB.badUntil - gs.time);
      mostTries = Math.max(mostTries, topB.tries);
    });
    const fx = bs.x - 12, fz = bs.z + 6;
    const fn = ws.nodeAtCol(fx, fz);
    if (fn) ws.removeNode(fn);
    if (topB) topB.badUntil = gs.time + 40;
    ws.addBuilt(BT.Stone, fx, ts.h[colOf(fx, fz)], fz);
    run(gs, 0.6);
    const cut = topB ? topB.badUntil - gs.time : 99;
    check('a plan out of reach is tried less and less while nothing changes, and soon again when something is built', !!topB && !topB.built && mostTries >= 2 && longest > 20 && cut <= 2.01, `left alone for up to ${longest.toFixed(0)} s, after ${mostTries + 1} tries running; ${cut.toFixed(1)} s left once a stone was set elsewhere`);
    gs.phys.dispose();
  }

  // ---- 29. whoever is set down for the watch works until the arms are there ------------------------------
  {
    const gw = new Game(seed, { peaceful: true });
    const ww = gw.world, tw = gw.terrain, bw = ww.beacon;
    const keep = (): void => {
      if (gw.clock > 150) gw.clock = 40;
    };
    // A small yard: logs on two stockpiles, two free ones, a sawhorse, and a weapon rack with nothing on it.
    for (const [kind, n] of [['logs', 4], ['logs', 4], [null, 0], [null, 0]] as const) {
      const b = gw.addPile(BT.Depot);
      if (b && kind) {
        gw.putIn(b, kind, n);
        b.want = kind;
      }
    }
    const rack = gw.addPile(BT.Rack)!;
    gw.addPile(BT.Sawhorse);
    // A plan that wants planks.
    const px = bw.x + 8, pz = bw.z + 1;
    const cells = [0, 1].map((i) => ({ x: px, y: tw.h[colOf(px, pz + i)], z: pz + i, type: BT.Wood }));
    for (const c of cells) {
      const nd = ww.nodeAtCol(c.x, c.z);
      if (nd) ww.removeNode(nd);
    }
    const planned = gw.placeBlueprints(cells).placed;
    // Every hand is set down as an archer, and there is not a bow in the hold.
    const hands = (): Unit[] => gw.units.filter((u) => u.alive && u.team === 0);
    const n0 = hands().length;
    applyCommand(gw, { k: 'role', role: 'archer', delta: n0 });
    const allSet = gw.countRole('archer') === n0 && gw.unarmed('archer') === n0;
    let sawing = 0, counted = 0, signAtWork = 0, signIdle = 0;
    const guises = new Set<string>();
    const each = (): void => {
      keep();
      for (const u of hands()) {
        if (u.task?.t === 'craft') sawing++;
        if (u.task) guises.add(u.guise);
        // The sign for the missing bow is up over those with nothing to do, and never over one with work in hand.
        const sign = u.stuck === 'need' && u.stuckFor === 'bow' && gw.time - u.stuckT < 5;
        if (sign && u.task) signAtWork++;
        else if (sign) signIdle++;
      }
      counted = Math.max(counted, gw.jobCrew.build + gw.jobCrew.craft);
    };
    const builtW = (): number => cells.filter((c) => ww.blockAt(c.x, c.y, c.z)?.built).length;
    // Until the logs are sawn and the timber stands - and a little longer, with nothing left to do.
    for (let i = 0; i < 40 && !(builtW() === 2 && gw.res.logs === 0); i++) run(gw, 10, each);
    run(gw, 8, each);
    check('a hold whose every hand is set down for the watch still saws its planks and builds with them',
      planned === 2 && allSet && sawing > 0 && builtW() === 2 && gw.res.logs === 0 && gw.res.wood > 0 && gw.countRole('archer') === n0,
      `${n0} hands, all archers without a bow: ${builtW()}/2 timber built, logs left ${gw.res.logs}, planks in store ${gw.res.wood}`);
    check('those waiting for arms are counted at their work, seen in its trade, and say what they wait for only with nothing to do',
      counted > 0 && signAtWork === 0 && signIdle > 0 && guises.has('crafter') && hands().every((u) => !u.armed && u.garb === 0),
      `most at work at once ${counted}; seen as ${[...guises].join(', ')}; ticks with the sign over an idle hand ${signIdle}, over one at work ${signAtWork}`);
    // A bow is hung on the rack: one of them takes it up, changes clothes, and leaves the work to the others.
    gw.putIn(rack, 'bow', 1);
    rack.want = 'bow';
    run(gw, 40, keep);
    const armedW = hands().filter((u) => u.armed);
    check('when a weapon is there, one of those waiting takes it up and leaves the work',
      armedW.length === 1 && armedW[0].role === 'archer' && armedW[0].job === JOB_IDLE && armedW[0].garb === GARB_OF.archer && gw.unarmed('archer') === n0 - 1 && gw.res.bow === 0,
      `${armedW.length} armed of ${n0}, still waiting ${gw.unarmed('archer')}`);
    // One fewer archer: it is one of those still waiting who leaves the trade, not the one with the bow.
    applyCommand(gw, { k: 'role', role: 'archer', delta: -1 });
    run(gw, 2, keep);
    check('one fewer under arms takes whoever still waits for theirs, and the one with the bow keeps it',
      gw.countRole('archer') === n0 - 1 && hands().filter((u) => u.armed).length === 1 && gw.res.bow === 0 && gw.unarmed('archer') === n0 - 2,
      `archers ${gw.countRole('archer')}, armed ${hands().filter((u) => u.armed).length}, bows on the rack ${gw.res.bow}`);
    // Sent to a tree by hand: the one who still waits for a bow goes, as a woodcutter; the one with the bow keeps the post.
    const withBow = hands().find((u) => u.armed);
    const noBow = hands().find((u) => u.role === 'archer' && !u.armed);
    let tree = -1;
    let near = 1e9;
    for (let i = 0; i < ww.nodes.length; i++) {
      const nd = ww.nodes[i];
      if (!nd || !nd.alive || nd.kind !== 'tree') continue;
      const d = Math.hypot(nd.x - bw.x, nd.z - bw.z);
      if (d < near) {
        near = d;
        tree = i;
      }
    }
    if (withBow && noBow && tree >= 0) applyCommand(gw, { k: 'gather', ids: [withBow.id, noBow.id], node: tree });
    run(gw, 0.5, keep);
    check('sent to a tree by hand, one who waits for arms goes as a woodcutter, and one under arms stays',
      !!withBow && !!noBow && tree >= 0 && noBow.task?.t === 'gather' && noBow.guise === 'woodcutter' && noBow.role === 'archer' && withBow.task?.t !== 'gather' && withBow.armed,
      `the one without a bow: ${noBow?.task?.t ?? 'no task'}, seen as ${noBow?.guise}; the one with it: ${withBow?.task?.t ?? 'no task'}`);
    // The arms come first. Everything on the island may be gathered, and the one who waits is out at that work
    // when a second bow is hung on the rack: they let go of it within moments, take what they carry to a store,
    // and bear the bow soon after. (When one who waited only built and carried, the watch armed as fast; it must still.)
    gw.addArea('gather', 1, 1, MAP - 2, MAP - 2, GATHER_ALL, 3);
    let atWork = 0;
    for (let i = 0; i < 60 && atWork < 3; i++) {
      run(gw, 1, keep);
      atWork = noBow && noBow.task && noBow.task.t !== 'arm' && noBow.task.t !== 'deposit' && noBow.task.t !== 'goto' ? atWork + 1 : 0;
    }
    const wasAt = noBow?.task?.t ?? 'no task';
    const wasJob = noBow?.job ?? -1;
    gw.putIn(rack, 'bow', 1);
    let letGo = -1, bore = -1;
    const t0 = gw.time;
    for (let i = 0; i < Math.round(150 / TICK) && bore < 0; i++) {
      keep();
      gw.update(TICK);
      ww.events.length = 0;
      if (!noBow) break;
      if (letGo < 0 && (noBow.armed || noBow.task?.t === 'arm' || noBow.task?.t === 'deposit')) letGo = gw.time - t0;
      if (noBow.armed) bore = gw.time - t0;
    }
    check('with a bow hung on the rack, one who waits lets go of the work they are at and goes for it',
      !!noBow && atWork >= 3 && letGo >= 0 && letGo <= 3 && bore >= 0 && noBow.armed && noBow.job === JOB_IDLE && noBow.carryN === 0 && gw.res.bow === 0,
      `was at ${wasAt} (job ${wasJob}); let go after ${letGo.toFixed(1)} s, armed after ${bore.toFixed(1)} s`);
    gw.phys.dispose();
  }

  // ---- 30. an archer on a wall hits what stands at its foot ----------------------------------------------
  {
    const gb = new Game(seed, { peaceful: true });
    const wb = gb.world, tb = gb.terrain, bb = wb.beacon;
    // Level, open ground for a wall nine cells long with room on both sides.
    let at: [number, number, number] | null = null;
    for (let r = 12; r < 70 && !at; r += 2) for (let a = 0; a < 24 && !at; a++) {
      const x = Math.round(bb.x + Math.cos((a * Math.PI) / 12) * r), z = Math.round(bb.z + Math.sin((a * Math.PI) / 12) * r);
      if (x < 10 || z < 10 || x > MAP - 20 || z > MAP - 20) continue;
      const h = tb.h[colOf(x, z)];
      let ok = true;
      for (let dz = -2; dz <= 10 && ok; dz++) for (let dx = -4; dx <= 7 && ok; dx++) {
        const c = colOf(x + dx, z + dz);
        if (tb.h[c] !== h || wb.nodeAtCol(x + dx, z + dz) || wb.colBlocked[c]) ok = false;
      }
      if (ok) at = [x, h, z];
    }
    const [X, h0, Z] = at ?? [0, 0, 0];
    const archer = gb.units.find((u) => u.alive && u.team === 0)!;
    gb.setRole(archer, 'archer');
    archer.armed = true;
    archer.garb = GARB_OF.archer;
    const stand = (q: Unit, x: number, y: number, z: number): void => {
      q.task = null; q.path = null; q.seg = null;
      q.cell = idx(Math.floor(x), y, Math.floor(z));
      q.ox = 0; q.oz = 0;
      q.x = x; q.y = y; q.z = z;
      q.spawnT = 0; q.stun = 0; q.vx = 0; q.vz = 0;
      q.hp = q.maxHp;
    };
    const mark = gb.spawnEnemy('scuttler', idx(X + 1, h0, Z + 3));
    const out: string[] = [];
    let allHit = at !== null;
    let tall = 0;
    for (const upTo of [3, 7]) {
      for (; tall < upTo; tall++) for (let z = Z; z < Z + 9; z++) wb.addBuilt(BT.Stone, X, h0 + tall, z);
      // Straight below, three cells along the foot, and at the foot on the other side of the wall.
      for (const [name, ox, oz] of [['below', 1.35, 3.5], ['along', 1.35, 6.5], ['behind', -0.35, 3.5]] as const) {
        let loosed = 0, hit = 0, stuck = 0;
        const shots = Math.round(11 / TICK), land = Math.round(1.5 / TICK);
        for (let i = 0; i < shots + land; i++) {
          gb.clock = DAY_LEN + 20;
          stand(mark, X + ox, h0, Z + oz);
          mark.alive = true;
          stand(archer, X + 0.5, h0 + tall, Z + 3.5);
          archer.station = archer.cell;
          archer.posted = true;
          // At the end the bow is held, so that every arrow in the air has landed before the raider is moved.
          if (i >= shots) archer.cd = 1;
          gb.update(TICK);
          for (const ev of wb.events) {
            if (ev.t === 'fire' && ev.kind === 'arrow') loosed++;
            else if (ev.t === 'projHit') hit++;
            else if (ev.t === 'projStick') stuck++;
          }
          wb.events.length = 0;
        }
        out.push(`wall ${tall} high, ${name}: ${hit}/${loosed}${stuck ? `, ${stuck} in the wall` : ''}`);
        if (loosed < 4 || hit !== loosed || stuck > 0) allHit = false;
      }
    }
    check('an archer on a wall top hits a raider at the foot of the wall: straight below, along it, and on its other side', allHit, out.join('; '));
    gb.phys.dispose();
  }

  // ---- 31. what lies loose where something is built is set aside ------------------------------------------
  {
    const gs = new Game(seed, { sandbox: true });
    const ws = gs.world, ts = gs.terrain, bs = ws.beacon, ps = gs.phys;
    // Level, open ground for a wall eight cells long with six cells clear before and behind it.
    let at: [number, number, number] | null = null;
    for (let r = 10; r < 70 && !at; r += 2) for (let a = 0; a < 24 && !at; a++) {
      const x = Math.round(bs.x + Math.cos((a * Math.PI) / 12) * r), z = Math.round(bs.z + Math.sin((a * Math.PI) / 12) * r);
      if (x < 12 || z < 12 || x > MAP - 22 || z > MAP - 22) continue;
      const h = ts.h[colOf(x, z)];
      let ok = !ts.sea[colOf(x, z)];
      for (let dz = -6; dz <= 6 && ok; dz++) for (let dx = -3; dx <= 14 && ok; dx++) {
        const c = colOf(x + dx, z + dz);
        if (ts.h[c] !== h || ts.sea[c] || ws.nodeAtCol(x + dx, z + dz) || ws.colBlocked[c]) ok = false;
      }
      if (ok) at = [x, h, z];
    }
    const [X, H, Z] = at ?? [0, 0, 0];
    const P3 = { x: 0, y: 0, z: 0 }, Q4 = { x: 0, y: 0, z: 0, w: 1 };
    const kept = (): typeof ps.debris => ps.debris.filter((d) => d.keep && !d.dead);
    /** How far the loose pieces reach into a box of the world, at most. */
    const deepest = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): number => Math.max(-9, ...kept().map((d) => ps.reach(d, x0, y0, z0, x1, y1, z1)));
    /** How many of them lie on another, and how many cells hold more than one. */
    const heaped = (): [number, number] => {
      const cells = new Map<string, number>();
      let up = 0;
      for (const d of kept()) {
        ps.read(d, P3, Q4);
        if (P3.y > H + 0.9) up++;
        const k = `${Math.floor(P3.x)},${Math.floor(P3.z)}`;
        cells.set(k, (cells.get(k) ?? 0) + 1);
      }
      return [up, [...cells.values()].filter((n) => n > 1).length];
    };
    // A wall three high with a gate in it, and the wall carried on over the gate.
    for (const i of [0, 1, 2, 5, 6, 7]) for (let k = 0; k < 3; k++) ws.addBuilt(BT.Stone, X + i, H + k, Z);
    const gate = ws.addBuilt(BT.Gate, X + 3, H, Z, 0)!;
    for (const i of [3, 4]) ws.addBuilt(BT.Stone, X + i, H + 2, Z);
    run(gs, 0.5);
    // The lightest blow there is - a scuttler's - from the far side of it.
    gs.damageBlock(gate, 99999, 0, 1, 1.5, true);
    run(gs, 3);
    {
      const into = deepest(X + 3, H, Z, X + 5, H + 2, Z + 1);
      const [up] = heaped();
      check('a gate broken down leaves its four timbers lying apart beyond the gateway, even under a wall', !!at && kept().length === 4 && into <= SITE.slack && up === 0,
        `${kept().length} timbers, ${into.toFixed(2)} into the gateway, ${up} lying on another`);
    }
    // It is planned again by itself, and built again: nothing to fetch in a sandbox.
    let secs = 0;
    while (secs < 150 && !ws.blockAt(X + 3, H, Z)?.built) {
      run(gs, 1);
      secs++;
    }
    run(gs, 2);
    {
      const again = ws.blockAt(X + 3, H, Z);
      const into = deepest(X + 3, H, Z, X + 5, H + 2, Z + 1), way = deepest(X + 3, H, Z - 1, X + 5, H + 2, Z + 2);
      check('built again, the gate stands clear: nothing loose in it or in its doorway, and no timber lost', !!again && again.built && again.type === BT.Gate && kept().length === 4 && into <= SITE.slack && way <= SITE.slack,
        `rebuilt after ${secs} s, ${kept().length} timbers, ${into.toFixed(2)} into the gate, ${way.toFixed(2)} into the doorway`);
    }
    // The worst there is: the gate comes down with no blow at all, its timbers drop where it stood,
    // one on another - and a new one is built at once, straight through them.
    {
      ws.removeBlock(ws.blockAt(X + 3, H, Z)!, 'debris');
      run(gs, 2);
      const n = kept().length;
      const lay = deepest(X + 3, H, Z, X + 5, H + 2, Z + 1);
      const made = ws.addBuilt(BT.Gate, X + 3, H, Z, 0);
      run(gs, 1.5);
      const into = deepest(X + 3, H, Z, X + 5, H + 2, Z + 1), way = deepest(X + 3, H, Z - 1, X + 5, H + 2, Z + 2);
      const [up, shared] = heaped();
      check('a gate built where its timbers lie stacked has them set down beside it, each on the ground by itself', n === 8 && lay > 0.3 && !!made && made.built && kept().length === 8 && into <= SITE.slack && way <= SITE.slack && up === 0 && shared === 0 && gs.tidyLoose() === 0,
        `${n} timbers, ${lay.toFixed(2)} into the gateway before; after: ${kept().length} timbers, ${into.toFixed(2)} into the gate, ${way.toFixed(2)} into the doorway, ${up} on another, ${shared} cells shared`);
    }
    // A stone knocked out of a wall lies half in its old place: the new stone is not built through it.
    {
      const x = X + 10, z = Z;
      ps.spawnDebris(BT.Stone, x + 0.5, H + 0.5, z + 0.9, 0, 0, 0);
      run(gs, 1.5);
      const stone = kept()[kept().length - 1];
      const lay = ps.reach(stone, x, H, z, x + 1, H + 1, z + 1);
      const made = ws.addBuilt(BT.Stone, x, H, z);
      run(gs, 1.5);
      ps.read(stone, P3, Q4);
      const into = ps.reach(stone, x, H, z, x + 1, H + 1, z + 1);
      const far = Math.hypot(P3.x - (x + 0.5), P3.z - (z + 0.9));
      check('a stone built where a loose one lies has it set down beside it, within reach', lay > 0.3 && !!made && !stone.dead && stone.keep && into <= SITE.slack && far < 2 && Math.abs(P3.y - (H + stone.size)) < 0.08,
        `${lay.toFixed(2)} in before, ${into.toFixed(2)} after, moved ${far.toFixed(2)}, lying at ${(P3.y - H).toFixed(2)} over the ground`);
    }
    // A log that lies across where a wall goes is laid down beside it.
    {
      const x = X + 10, z = Z + 3;
      const log = ps.spawnLog(x + 1, H + LOG.r + 0.05, z + 0.5, 0, 0, 0, false, 0.3);
      run(gs, 2);
      const lay = ps.reach(log, x, H, z, x + 1, H + 1, z + 1);
      const made = ws.addBuilt(BT.Stone, x, H, z);
      run(gs, 2);
      const ends = { ax: 0, ay: 0, az: 0, bx: 0, by: 0, bz: 0 };
      ps.logEnds(log, ends);
      const into = ps.reach(log, x, H, z, x + 1, H + 1, z + 1);
      check('a log that lies where a stone is built is laid down beside it, level on the ground', lay > 0.2 && !!made && !log.dead && log.keep && into <= SITE.slack && Math.abs(ends.ay - (H + LOG.r)) < 0.1 && Math.abs(ends.by - (H + LOG.r)) < 0.1,
        `${lay.toFixed(2)} in before, ${into.toFixed(2)} after, its ends ${(ends.ay - H).toFixed(2)} and ${(ends.by - H).toFixed(2)} over the ground`);
    }
    // A hold saved before any of this may hold a piece that lies right in something built: taking it up sets that aside.
    {
      const d = kept()[0];
      ps.setDown(d, X + 0.5, H + 0.5, Z + 0.5, 0);
      const lay = ps.reach(d, X, H, Z, X + 1, H + 1, Z + 1);
      const tidied = gs.tidyLoose();
      const into = ps.reach(d, X, H, Z, X + 1, H + 1, Z + 1);
      check('a loose piece found lying inside a built block is set aside when the hold is taken up, and only that one', lay > 0.4 && tidied === 1 && into <= SITE.slack && gs.tidyLoose() === 0, `${lay.toFixed(2)} in before, ${tidied} set aside, ${into.toFixed(2)} in after`);
    }
  }

  // ---- 32. a fence joins the fences beside it -----------------------------------------------------------------
  {
    // Sides as bits: +x 1, +z 2, -x 4, -z 8.
    const stand = new Set<string>();
    const there = (x: number, y: number, z: number): boolean => stand.has(`${x},${y},${z}`);
    const lay = (...xz: [number, number][]): void => {
      stand.clear();
      for (const [x, z] of xz) stand.add(`${x},0,${z}`);
    };
    const sides = (type: BT, dir: number, x: number, z: number): number => fenceSides(type, dir, x, 0, z, there);
    // Two straight runs laid one after the other, as a keeper drags them: along z, then along x from its end.
    lay([0, 0], [0, 1], [0, 2], [0, 3], [1, 3], [2, 3]);
    const corner = sides(BT.Fence, 0, 0, 3), next = sides(BT.Fence, 1, 1, 3), end = sides(BT.Fence, 1, 2, 3), start = sides(BT.Fence, 0, 0, 0);
    check('two straight runs of fence that meet join round the corner, and each free end runs straight on', corner === 9 && next === 5 && end === 5 && start === 10, `corner ${corner}, next ${next}, end ${end}, start ${start}`);
    lay([0, 1], [1, 1], [2, 1], [1, 2]);
    const tee = sides(BT.Fence, 1, 1, 1);
    lay([0, 1], [1, 1], [2, 1], [1, 0], [1, 2]);
    const cross = sides(BT.Fence, 1, 1, 1);
    check('where three runs of fence meet it goes three ways, where four meet four', tee === 7 && cross === 15, `three: ${tee}, four: ${cross}`);
    lay([5, 5]);
    const alone = [sides(BT.Fence, 1, 5, 5), sides(BT.Fence, 0, 5, 5), sides(BT.FenceL, 1, 5, 5), sides(BT.FenceL, 3, 5, 5)];
    lay([5, 5], [6, 5]);
    const led = [sides(BT.FenceL, 1, 5, 5), sides(BT.FenceL, 3, 5, 5), sides(BT.Fence, 0, 5, 5)];
    check('a fence with none beside it stands as it was laid; a corner piece with one beside it runs from that one round its corner', alone.join() === '5,10,3,12' && led.join() === '3,9,5', `alone ${alone.join(' ')}, with one ${led.join(' ')}`);
    // Every way of joining two sides or more has a shape, and a turn that puts its rails exactly there.
    const SHAPES = [5, 3, 7, 15];
    let wrong = 0;
    for (let m = 3; m < 16; m++) {
      if ((m & (m - 1)) === 0) continue;
      const [form, quarters] = fenceForm(m);
      let turned = 0;
      for (let s = 0; s < 4; s++) if (SHAPES[form] & (1 << s)) turned |= 1 << ((s + quarters) & 3);
      if (turned !== m) wrong++;
    }
    check('every way a fence joins has a shape and a turn that put its rails exactly there', wrong === 0, `${wrong} wrong`);
    // In the world: a built fence joins built fences only, at its own level.
    const gf = new Game(seed, { sandbox: true });
    const wf = gf.world;
    const built = (x: number, y: number, z: number): boolean => {
      const n = wf.blockAt(x, y, z);
      return !!n && n.built && (n.type === BT.Fence || n.type === BT.FenceL);
    };
    let fx = 0, fz = 0, fh = 0;
    find: for (let r = 8; r < 60; r++) for (let a = 0; a < 24; a++) {
      const x = Math.round(wf.beacon.x + Math.cos((a * Math.PI) / 12) * r), z = Math.round(wf.beacon.z + Math.sin((a * Math.PI) / 12) * r);
      const h = gf.terrain.h[colOf(x, z)];
      let ok = !gf.terrain.sea[colOf(x, z)];
      for (let dz = -1; dz <= 3 && ok; dz++) for (let dx = -1; dx <= 3 && ok; dx++) {
        const c = colOf(x + dx, z + dz);
        if (gf.terrain.h[c] !== h || wf.nodeAtCol(x + dx, z + dz) || wf.colBlocked[c] || !wf.canPlace(BT.Fence, x + dx, h, z + dz)) ok = false;
      }
      if (ok) {
        fx = x; fz = z; fh = h;
        break find;
      }
    }
    const a1 = wf.addBuilt(BT.Fence, fx, fh, fz, 0), a2 = wf.addBuilt(BT.Fence, fx, fh, fz + 1, 0), plan = wf.addBlueprint(BT.Fence, fx + 1, fh, fz + 1, 1);
    const before = a2 ? fenceSides(a2.type, a2.dir, a2.x, a2.y, a2.z, built) : -1;
    if (plan) wf.finishBlock(plan);
    const after = a2 ? fenceSides(a2.type, a2.dir, a2.x, a2.y, a2.z, built) : -1;
    check('a fence that stands turns its corner when the fence planned beside it is built, not before', !!a1 && !!a2 && !!plan && before === 10 && after === 9, `before ${before}, after ${after}`);
  }

  // ---- 7. a long soak with a fortified hold and heavier raids ---------------------------------
  g = camp(uncapped(new Game(seed + 1)));
  const b2x = g.world.beacon.x;
  const b2z = g.world.beacon.z;
  g.grant('stone', 400);
  g.grant('wood', 300);
  g.grant('iron', 80);
  g.grant('rope', 20);
  g.grant('bow', 2);
  // A ring wall with a gate, drawn the way the player would.
  const ring: PlanCell[] = [];
  const R = 6;
  for (let i = -R; i <= R + 1; i++) {
    for (const [x, z] of [[b2x + i, b2z - R], [b2x + i, b2z + R + 1], [b2x - R, b2z + i], [b2x + R + 1, b2z + i]] as const) {
      const H = g.terrain.h[colOf(x, z)];
      const top = g.terrain.startY + 3;
      for (let y = H; y < top; y++) ring.push({ x, y, z, type: BT.Stone });
    }
  }
  const pr = g.placeBlueprints(ring);
  console.log(`ring wall: ${pr.placed} blueprints`);
  for (let i = 0; i < 8; i++) g.spawnWorker(); // sixteen hands
  for (let i = 0; i < 4; i++) g.adjustRole('archer', 1);
  for (let i = 0; i < 2; i++) g.adjustRole('knight', 1);
  console.log(`soak crew: ${g.crew} (builders ${g.countRole('builder')}, archers ${g.countRole('archer')}, knights ${g.countRole('knight')})`);
  let err: unknown = null;
  let worst2 = 0;
  let sum2 = 0;
  let n2 = 0;
  let maxBodies = 0;
  let forced = false;
  try {
    const steps = Math.round(((DAY_LEN + NIGHT_LEN) * 3 + 60) / TICK);
    for (let i = 0; i < steps; i++) {
      const a = performance.now();
      g.update(TICK);
      const el = performance.now() - a;
      sum2 += el;
      n2++;
      if (el > worst2) worst2 = el;
      if (g.phys.bodyCount > maxBodies) maxBodies = g.phys.bodyCount;
      g.world.events.length = 0;
      if (g.state !== 'playing') break;
      // Keep the pressure on: after the first dawn, jump to the heavier raids.
      if (g.day === 2 && !forced) {
        forced = true;
        g.day = 4;
      }
    }
  } catch (e) {
    err = e;
  }
  if (err) console.log(err);
  let ringBuilt = 0;
  for (const c of ring) {
    const b = g.world.blockAt(c.x, c.y, c.z);
    if (b && b.built) ringBuilt++;
  }
  console.log(
    `soak: day ${g.day}, state ${g.state}, crew ${g.crew}, kills ${g.stats.kills}, lost ${g.stats.lost}, built ${g.stats.built}, ` +
      `collapsed ${g.stats.collapsed}, ring ${ringBuilt}/${pr.placed}, beacon ${Math.round(g.world.beacon.hp)}, ` +
      `avg ${(sum2 / n2).toFixed(3)} ms/tick, worst ${worst2.toFixed(2)} ms, max loose bodies ${maxBodies}`,
  );
  check('long soak runs without throwing', err === null);
  check('tick time stays inside a frame', sum2 / n2 < 4, `${(sum2 / n2).toFixed(3)} ms avg`);

  // Sanity: no unit is left standing inside something solid or out of bounds.
  let bad = 0;
  for (const u of g.units) {
    if (!u.alive || u.rag) continue;
    const x = cellX(u.cell), y = cellY(u.cell), z = cellZ(u.cell);
    if (!Number.isFinite(u.x + u.y + u.z) || x < 0 || z < 0 || x >= MAP || z >= MAP) bad++;
    else if (y < g.terrain.h[colOf(x, z)]) bad++;
    else if (u.cell !== idx(x, y, z)) bad++;
  }
  check('no unit is buried or lost', bad === 0, `${bad} bad`);

  console.log(failures === 0 ? '\nAll checks passed.' : `\n${failures} check(s) FAILED.`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
