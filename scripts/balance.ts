// Headless balance runs: how do different ways of playing fare over the twenty-one nights, and which medal do they end with?
// Run with: npm run balance [seed ...] [nothing|fighters|walls|fortress] [nights=N] [jitter=N]
import RAPIER from '@dimforge/rapier3d-compat';
import { Game } from '../src/sim/game';
import { BEACON, BLOCKS, BT, DAY_LEN, FIGHTERS, FINAL_NIGHT, GATHERED, MEDALS, MEDAL_NAMES, NIGHT_LEN, LAMP_ITEM, LOAD, MAP, MAX_WORKERS, ORDERS_MOST, ROLES, TICK, cellX, cellY, cellZ, colOf, extent, idx, recipeFor, type ResKind } from '../src/sim/config';
import * as CONFIG from '../src/sim/config';
import type { PlanCell } from '../src/sim/world';

declare const process: { exit(code: number): never; argv: string[] };

/**
 * Four ways of keeping the rock, each played by orders alone from the bare start (a beacon and three hands, and one more
 * called out of the light every morning):
 *   nothing   no orders at all;
 *   fighters  stockpiles, a gather area, a furnace and the benches that make weapons to order, and nearly half the crew under arms at night;
 *   walls     stockpiles, a gather area, a ring wall with a gate and stairs, and archers on it at night;
 *   fortress  the walls, and ballistas on the corner platforms, lamps of the ward family, and kegs before the gate.
 */
type Policy = 'nothing' | 'fighters' | 'walls' | 'fortress';

interface NightLog {
  night: number;
  beacon: number;
  crew: number;
  kills: number;
  lost: number;
  fighters: number;
  machines: number;
  res: string;
  bp: number;
}

function drain(g: Game): void {
  g.world.events.length = 0;
}

/** The bits of a gather area for these materials. */
const bit = (...kinds: ResKind[]): number => kinds.reduce((a, k) => a | (1 << (GATHERED as readonly ResKind[]).indexOf(k)), 0);

interface Ring {
  wall: PlanCell[];
  gate: PlanCell[];
  /** The level of the wall top where the ground is level with the beacon's. */
  top: number;
  cols: { x: number; z: number; top: number }[];
  /** Where a war machine stands on each corner platform: the lowest corner of its two cells square. */
  platforms: { x: number; y: number; z: number }[];
  x0: number;
  x1: number;
  z0: number;
  z1: number;
  /** The first of the gate's two columns (it stands in the wall on the door side). */
  gx: number;
}

/**
 * A square wall round the beacon, `r` cells out from its sides and at least `h` high everywhere, with a
 * double gate in the door side and a platform two cells square on every corner. A keeper with no furnace
 * has no iron for a gate (`door`): theirs is a plank door, one cell wide, with the wall closed beside it.
 */
function ringCells(g: Game, r: number, h: number, door = false): Ring {
  const b = g.world.beacon;
  const t = g.terrain;
  const x0 = b.x - r, x1 = b.x + BEACON.size - 1 + r, z0 = b.z - r, z1 = b.z + BEACON.size - 1 + r;
  const level = b.y + h - 1;
  const wall: PlanCell[] = [];
  const gate: PlanCell[] = [];
  const cols: { x: number; z: number; top: number }[] = [];
  const seen = new Set<number>();
  const topOf = (x: number, z: number): number => Math.max(level, t.h[colOf(x, z)] + h - 1);
  // The gate: where two columns of the door side stand level with each other, as near the middle as may be.
  let gx = b.x + 1;
  for (const dx of [1, 0, 2, -1, 3, -2, 4]) {
    if (t.h[colOf(b.x + dx, z1)] === t.h[colOf(b.x + dx + 1, z1)]) {
      gx = b.x + dx;
      break;
    }
  }
  const gy = t.h[colOf(gx, z1)];
  gate.push({ x: gx, y: gy, z: z1, type: door ? BT.Door : BT.Gate, dir: 0 });
  const column = (x: number, z: number, top: number): void => {
    const inGate = z === z1 && (x === gx || (!door && x === gx + 1));
    // (The wall runs on over the top of the gate.)
    for (let y = inGate ? gy + 2 : t.h[colOf(x, z)]; y <= top; y++) {
      const k = idx(x, y, z);
      if (seen.has(k)) continue;
      seen.add(k);
      wall.push({ x, y, z, type: BT.Stone });
    }
  };
  for (let z = z0; z <= z1; z++) {
    for (let x = x0; x <= x1; x++) {
      if (x !== x0 && x !== x1 && z !== z0 && z !== z1) continue;
      const top = topOf(x, z);
      cols.push({ x, z, top });
      column(x, z, top);
    }
  }
  // Corner platforms: the corner, the wall cell on either side of it and the cell inside them, raised to one level.
  const platforms: { x: number; y: number; z: number }[] = [];
  for (const [cx, cz] of [[x0, z0], [x1 - 1, z0], [x0, z1 - 1], [x1 - 1, z1 - 1]] as const) {
    let top = 0;
    for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) top = Math.max(top, topOf(cx + i, cz + j));
    for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) column(cx + i, cz + j, top);
    platforms.push({ x: cx, y: top + 1, z: cz });
  }
  return { wall, gate, top: level, cols, platforms, x0, x1, z0, z1, gx };
}

/**
 * A free place for a piece near the beacon: the nearest level ground between `rMin` and `rMax` cells from
 * its sides that nothing else wants. A cell is left free all round every piece, to walk by.
 */
function spot(g: Game, type: BT, taken: Set<number>, rMin: number, rMax: number, dir = 0): { x: number; y: number; z: number } | null {
  const b = g.world.beacon;
  const t = g.terrain;
  const [ex, , ez] = extent(type, dir);
  const far = BEACON.size - 1;
  for (let r = rMin; r <= rMax; r++) {
    for (let dz = -r; dz <= r + far; dz++) {
      for (let dx = -r; dx <= r + far; dx++) {
        if (dx !== -r && dx !== r + far && dz !== -r && dz !== r + far) continue;
        const x = b.x + dx, z = b.z + dz;
        if (x < 3 || z < 3 || x + ex >= MAP - 3 || z + ez >= MAP - 3) continue;
        const y = t.h[colOf(x, z)];
        if (Math.abs(y - b.y) > 2) continue;
        let free = true;
        for (let j = 0; j < ez && free; j++) {
          for (let i = 0; i < ex && free; i++) {
            const c = colOf(x + i, z + j);
            if (taken.has(c) || t.h[c] !== y || t.reach[c] !== 1 || g.world.nodeAtCol(x + i, z + j)) free = false;
          }
        }
        if (!free || !g.world.canPlace(type, x, y, z, dir)) continue;
        for (let j = -1; j <= ez; j++) for (let i = -1; i <= ex; i++) taken.add(colOf(x + i, z + j));
        return { x, y, z };
      }
    }
  }
  return null;
}

/** Mark the ground over the nearest lode of a kind to be dug, deep enough to reach it, with three hands at it. */
function markLode(g: Game, kind: 'ore' | 'brim', done: Set<number>): boolean {
  const b = g.world.beacon;
  const t = g.terrain;
  let pick = -1;
  let bestD = Infinity;
  t.lodes.forEach((l, i) => {
    if (l.kind !== kind || done.has(i) || t.reach[colOf(l.x, l.z)] !== 1) return;
    const d = Math.hypot(l.x - b.x, l.z - b.z);
    if (d < bestD) {
      bestD = d;
      pick = i;
    }
  });
  if (pick < 0) return false;
  done.add(pick);
  const l = t.lodes[pick];
  const cols: { x: number; z: number }[] = [];
  for (let z = l.z - 2; z <= l.z + 2; z++) for (let x = l.x - 2; x <= l.x + 2; x++) cols.push({ x, z });
  g.markDig(cols, 5, 3);
  return true;
}

/** Put this many archers and halberdiers under arms: whoever is no longer wanted hangs the weapon back and goes to work. */
function arms(g: Game, archers: number, guards: number): void {
  const want: ['archer' | 'halberdier', number][] = [['archer', archers], ['halberdier', guards]];
  for (const [role, target] of want) while (g.countRole(role) > target) if (!g.adjustRole(role, -1)) break;
  for (const [role, target] of want) while (g.countRole(role) < target) if (!g.adjustRole(role, 1)) break;
}

/**
 * The day at whose dawn every drowned light is kindled clean (`douse=N` on the command line; 0: never).
 * Shows what taking those lights is worth: their raiders stay in the sea, and souls come faster.
 */
let douseDay = 0;
/** `crafts` on the command line: every half minute of daylight, say what the hands and the workshops are at. */
let showCrafts = false;
/** How far out from the beacon's sides the ring wall runs, and how high it stands. */
const RING = { r: 5, h: 3 };

/** `nights=N` on the command line: stop after this many nights (the whole game is twenty-one). */
let lastNight = FINAL_NIGHT;

/**
 * `jitter=N` on the command line: throw the game's dice N times before the first day. The island and the play are
 * the same and the run of luck is another. How far apart such runs end says how much one result is worth.
 */
let jitter = 0;

let dumped = false;
function play(seed: number, policy: Policy, quiet = false, trace = 0): NightLog[] {
  const g = new Game(seed);
  for (let i = 0; i < jitter; i++) g.rand();
  const bumped = { day: 0, night: 0, up: 0, who: new Map<string, number>() };
  const douse = (): void => {
    if (douseDay > 0 && g.day >= douseDay) for (const c of g.world.cairns) if (c.foe) g.lightCairn(c);
  };
  douse();
  const b = g.world.beacon;
  const logs: NightLog[] = [];
  // (Only a keeper with a furnace has iron for a gate: the one who builds walls and nothing more closes the ring with a plank door.)
  const ring = ringCells(g, RING.r, RING.h, policy === 'walls');
  let machineSpots: { x: number; y: number; z: number }[] = [];
  /** The lamps a fortress sets up, in the order it asks for them. */
  const lampPlan: { x: number; y: number; z: number; type: BT }[] = [];
  let machines = 0;
  let wards = 0;
  let kegs = 0;
  const taken = new Set<number>();
  const lodesDone = new Set<number>();
  const builds = policy !== 'nothing';
  const walls = policy === 'walls' || policy === 'fortress';
  const fort = policy === 'fortress';
  /** A furnace: iron, and halberds for those who stand in the gate. Without one the watch is all archers. */
  const forge = policy === 'fighters' || fort;

  if (builds) {
    // Where the wall runs (or would), with a lane on either side of it, is left clear; so are the door of
    // the beacon and the way from it out through the gate and a little beyond.
    for (const c of ring.cols) for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) taken.add(colOf(c.x + dx, c.z + dz));
    for (let x = b.x; x < b.x + BEACON.size; x++) taken.add(colOf(x, b.z + BEACON.size));
    for (let z = b.z + BEACON.size; z <= ring.z1 + 6; z++) for (const x of [ring.gx, ring.gx + 1]) taken.add(colOf(x, z));
    // And the two spots before the gate where a fortress sets its kegs, each with a cell of clear ground round it.
    for (const kx of [ring.gx + 3, ring.gx - 2]) for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) taken.add(colOf(kx + dx, ring.z1 + 3 + dz));

    // 1. The yard of stockpiles is laid out at once, though none can be built yet: each costs two planks,
    //    and planks want a sawhorse, which wants a felled log. The crew works that out by itself - the
    //    sawhorse first, then stockpile after stockpile as the planks come. Each holds one material, so
    //    there is one for every material and more for those that stand few to a stack: stone above all,
    //    four blocks to a stockpile.
    const yard: PlanCell[] = [];
    const lay = (want: ResKind | undefined, n: number): void => {
      for (let i = 0; i < n; i++) {
        const at = spot(g, BT.Depot, taken, RING.r + 3, 30);
        if (at) yard.push({ ...at, type: BT.Depot, want });
      }
    };
    lay('logs', 1);
    lay('wood', fort ? 3 : 2);
    lay(undefined, fort ? 11 : forge ? 6 : 4);
    lay('stone', walls ? 10 : 2);
    // The lamps each want a stack of their own, and so do the metal parts the ballistas take: left to chance
    // the free ones fill with ore and brimglass, and the benches have nowhere to put what they make.
    if (fort) for (const kind of ['mend', 'sear', 'spark', 'parts'] as const) lay(kind, 1);
    g.placeBlueprints(yard);

    // 2. The works, by the beacon: the sawhorse (one log, taken from where its tree fell), then the loom
    //    and the racks.
    //    Inside the ring where there is room; what does not fit there stands out by the yard.
    const work = (type: BT, want?: ResKind): boolean => {
      for (const [rMin, rMax] of [[1, RING.r - 2], [RING.r + 3, 24]] as const) {
        for (const dir of [0, 1]) {
          const at = spot(g, type, taken, rMin, rMax, dir);
          if (at) return g.placeBlueprints([{ ...at, type, dir, want }]).placed > 0;
        }
      }
      return false;
    };
    work(BT.Sawhorse);
    work(BT.Loom);
    work(BT.Rack, 'bow');
    work(BT.Rack, 'bow');
    // Bows are made at a bowyer's bench, and only when they are asked for.
    work(BT.Bowyer);
    if (fort) {
      const mend = spot(g, BT.Mend, taken, 1, RING.r - 2);
      if (mend) lampPlan.push({ ...mend, type: BT.Mend });
    }
    if (forge) {
      work(BT.Furnace);
      work(BT.Armoury);
      work(BT.Rack, 'halberd');
    }
    if (fort) {
      work(BT.Bench);
      work(BT.Fitter);
      // (A larger watch in the second and third week: a third rack of bows and a second of halberds.)
      work(BT.Rack, 'bow');
      work(BT.Rack, 'halberd');
    }

    // 3. A place to gather in: the ground round the hold, for timber, stone and flax (and ore and
    //    brimglass where there is a furnace to use them), with every hand it can get.
    const reach = 46;
    const kinds: ResKind[] = forge ? ['logs', 'gravel', 'flax', 'ore', 'brim'] : ['logs', 'gravel', 'flax'];
    g.addArea('gather', b.x - reach, b.z - reach, b.x + BEACON.size - 1 + reach, b.z + BEACON.size - 1 + reach, bit(...kinds), MAX_WORKERS);

    // 4. How many hands may build and carry, and how many may stand at the workshops.
    g.setJobMax('build', walls ? 4 : 2);
    g.setJobMax('craft', fort ? 3 : 2);

    // 5. How much of each thing is enough.
    //    (Ore, brimglass and flax come in loads of twenty; iron has no cap: the furnace makes it of what ore there is.)
    const caps: [ResKind, number][] = walls
      ? [['stone', 40], ['wood', fort ? 36 : 24], ['logs', 4], ['rope', 10], ['flax', 2 * LOAD]]
      : [['stone', 8], ['wood', 24], ['logs', 4], ['rope', 10], ['flax', 2 * LOAD]];
    if (forge) caps.push(['ore', fort ? 8 * LOAD : 4 * LOAD], ['brim', fort ? 12 * LOAD : 4 * LOAD]);
    for (const [k, n] of caps) g.setLimit(k, n);
  }

  if (walls) {
    // 6. The wall: the gate, the ring, and a flight of stairs up the inside of the west wall, north of the
    //    beacon (real stairs, with stone under each step; the foot of the flight is open ground).
    g.placeBlueprints(ring.gate);
    g.placeBlueprints(ring.wall);
    const sz = b.z - 2;
    const wallCol = ring.cols.find((c) => c.x === ring.x0 && c.z === sz)!;
    const stairs: PlanCell[] = [];
    for (let k = 1; k <= 6; k++) {
      const x = ring.x0 + k;
      const y = wallCol.top + 1 - k;
      const ground = g.terrain.h[colOf(x, sz)];
      if (y < ground) break;
      for (let yy = ground; yy < y; yy++) stairs.push({ x, y: yy, z: sz, type: BT.Stone });
      stairs.push({ x, y, z: sz, type: BT.Stairs, dir: 2 });
    }
    g.placeBlueprints(stairs);
    if (fort) {
      // The machines on the corners cut the wall walk in four: a keeper who means to hold it for three
      // weeks builds a second flight, up the inside of the east wall, south of the beacon.
      const ez = b.z + BEACON.size + 1;
      const eastCol = ring.cols.find((c) => c.x === ring.x1 && c.z === ez)!;
      const east: PlanCell[] = [];
      for (let k = 1; k <= 6; k++) {
        const x = ring.x1 - k;
        const y = eastCol.top + 1 - k;
        const ground = g.terrain.h[colOf(x, ez)];
        if (y < ground) break;
        for (let yy = ground; yy < y; yy++) east.push({ x, y: yy, z: ez, type: BT.Stone });
        east.push({ x, y, z: ez, type: BT.Stairs, dir: 0 });
      }
      g.placeBlueprints(east);
      for (const c of east) taken.add(colOf(c.x, c.z));
    }
    // Machines on the corner platforms; sear wards on the three sides away from the gate and over it;
    // spark wards on either side of the gate. All of it stands well inside the beacon's light.
    machineSpots = ring.platforms;
    const mid = b.x + 1, midZ = b.z + 1;
    const on = (x: number, z: number): { x: number; y: number; z: number } => ({ x, y: ring.cols.find((c) => c.x === x && c.z === z)!.top + 1, z });
    lampPlan.unshift(
      { ...on(ring.gx, ring.z1), type: BT.Ward }, { ...on(mid, ring.z0), type: BT.Ward }, { ...on(ring.x0, midZ), type: BT.Ward }, { ...on(ring.x1, midZ), type: BT.Ward },
      { ...on(ring.gx - 2, ring.z1), type: BT.Spark }, { ...on(ring.gx + 3, ring.z1), type: BT.Spark },
    );
    // A keeper who is after silver and gold goes on building: two more sear wards to every side of the wall, as the brimglass comes in.
    for (const d of [-3, 3]) {
      lampPlan.push({ ...on(mid + d, ring.z0), type: BT.Ward }, { ...on(ring.x0, midZ + d), type: BT.Ward }, { ...on(ring.x1, midZ + d), type: BT.Ward });
    }
    lampPlan.push({ ...on(ring.x0 + 2, ring.z1), type: BT.Ward }, { ...on(ring.x1 - 2, ring.z1), type: BT.Ward });
  }

  /** The first bench of a kind that stands. */
  const benchOf = (type: BT): { id: number; orders?: ResKind[] | null } | null => {
    for (const id of g.world.workshops) {
      const d = g.world.blocks[id]!;
      if (d.type === type && d.built) return d;
    }
    return null;
  };
  /** Ask a bench for a thing until there are `want` of it, made, borne or on the bench's list (which is eight long at most). */
  const ask = (type: BT, kind: ResKind, want: number): void => {
    const bench = benchOf(type);
    if (!bench) return;
    const listed = (): number => (bench.orders ? bench.orders.filter((k) => k === kind).length : 0);
    while (g.held(kind) + listed() < want && (bench.orders?.length ?? 0) < ORDERS_MOST) if (!g.order(g.world.blocks[bench.id]!, kind, 1)) break;
  };

  const allocate = (phase: 'day' | 'dusk'): void => {
    if (!builds) return;
    const n = g.crew;
    const wanted = Math.max(2, Math.round(n * (policy === 'fighters' ? 0.45 : fort ? 0.5 : 0.4)));
    // By day all hands work but one, who keeps watch from the second day on. At dusk the watch arms.
    const f = phase === 'dusk' ? wanted : g.day === 1 ? 0 : 1;
    const share = forge ? 0.7 : 1;
    const archers = Math.ceil(f * share);
    // The weapons tonight's watch will bear are ordered by day: a bench makes nothing unasked. Each bench is
    // asked for what is still missing, counting what hangs on the racks, what is borne and what is already on its list.
    const bowsTonight = Math.ceil(wanted * share);
    ask(BT.Bowyer, 'bow', bowsTonight);
    if (forge) ask(BT.Armoury, 'halberd', wanted - bowsTonight);
    arms(g, archers, f - archers);
    if (phase === 'dusk') return;
    // From the third day the diggers go down for what lies under the vents and outcrops, when the stores run short of it.
    if (fort && g.day >= 3 && g.world.digSet.size < 12 && (g.res.brim < 2 * LOAD || g.res.ore < 2 * LOAD)) markLode(g, g.res.brim < 2 * LOAD ? 'brim' : 'ore', lodesDone);
    if (!fort) return;
    const can = (type: BT): boolean => g.canAfford(BLOCKS[type].cost);
    // What raiders knock down is planned again by itself, but what it is made of has to be asked for again:
    // a metal part for every ballista waiting to be rebuilt, the lamp itself for every lamp.
    {
      let parts = 0;
      const lamps = new Map<ResKind, number>();
      for (const id of g.world.blueprints) {
        const d = g.world.blocks[id]!;
        if (d.type === BT.Ballista) parts++;
        const item = LAMP_ITEM[d.type];
        if (item) lamps.set(item, (lamps.get(item) ?? 0) + 1);
      }
      if (parts > 0) ask(BT.Fitter, 'parts', parts);
      for (const [item, n] of lamps) ask(BT.Bench, item, n);
    }
    // A ballista on the next free corner platform, when the stores allow (and the platform stands). Each takes
    // a metal part, which the fitter's bench makes of a bar of iron when it is asked to.
    if (machines < machineSpots.length) {
      if (g.res.parts < 1) ask(BT.Fitter, 'parts', 1);
      const s = machineSpots[machines];
      if (can(BT.Ballista) && g.world.canPlace(BT.Ballista, s.x, s.y, s.z) && g.placeBlueprints([{ ...s, type: BT.Ballista }]).placed) machines++;
    }
    // The next lamp, one at a time: ordered at the lamp bench when the stores hold what it is made of, and
    // laid out where it is to stand once it has been made.
    if (wards < lampPlan.length) {
      const next = lampPlan[wards];
      const item = LAMP_ITEM[next.type]!;
      // (What raiders knocked down and the crew is setting up again does not hold the next one back for long.)
      let waiting = 0;
      for (const id of g.world.blueprints) {
        const d = g.world.blocks[id]!;
        if (LAMP_ITEM[d.type]) waiting++;
      }
      if (g.res[item] > waiting) {
        if (waiting < 3 && g.placeBlueprints([next]).placed) wards++;
      } else {
        const cost = recipeFor(item)!.r.in as Partial<Record<string, number>>;
        if (g.res.iron >= (cost.iron ?? 0) && g.res.brim >= (cost.brim ?? 0)) ask(BT.Bench, item, waiting + 1);
      }
    }
    // Kegs out in front of the gate from day 3, when there is brimglass to spare.
    if (g.day >= 3 && g.res.brim >= 4 * LOAD && can(BT.Keg)) {
      const kz = ring.z1 + 3;
      const kx = ring.gx + (g.day % 2 ? 3 : -2);
      if (g.placeBlueprints([{ x: kx, y: g.terrain.h[colOf(kx, kz)], z: kz, type: BT.Keg }]).placed) kegs++;
    }
  };

  allocate('day');
  let lastDay = g.day;
  let lastLook = 0;
  let armed = false;
  const maxT = (lastNight + 1) * (DAY_LEN + NIGHT_LEN + 10);
  while (g.state === 'playing' && g.time < maxT) {
    g.update(TICK);
    // Where and when the crew ran into each other.
    for (const e of g.world.events) {
      if (e.t !== 'bump' || e.x === undefined || e.y === undefined || e.z === undefined) continue;
      if (g.night) bumped.night++;
      else bumped.day++;
      const ex = e.x, ez = e.z;
      if (e.y - 0.6 > g.terrain.h[colOf(Math.floor(ex), Math.floor(ez))] + 0.5) bumped.up++;
      const two = g.units.filter((u) => u.alive && u.team === 0 && u.rag && Math.hypot(u.x - ex, u.z - ez) < 1.3).slice(0, 2);
      const key = two.map((u) => u.role.slice(0, 2)).sort().join('+');
      bumped.who.set(key, (bumped.who.get(key) ?? 0) + 1);
    }
    drain(g);
    // A look round every half minute of daylight: has enough come in for the next machine?
    if (!g.night && !g.warned && g.time - lastLook > 30) {
      lastLook = g.time;
      allocate('day');
      if (showCrafts) {
        const r = g.res;
        const hands = g.units
          .filter((u) => u.alive && u.team === 0 && u.role !== 'halberdier' && u.role !== 'archer')
          .map((u) => `${u.role.slice(0, 2)}:${u.task ? u.task.t + ('phase' in u.task ? u.task.phase : '') + (u.task.t === 'craft' ? '>' + u.task.out : '') : '-'}${u.carryN ? '[' + u.carry + u.carryN + ']' : ''}`)
          .join(' ');
        const shops = [...g.world.workshops].map((id) => g.world.blocks[id]!).map((b) => `${BLOCKS[b.type].key}${b.got ? JSON.stringify(b.got) : ''}>${g.craftable(b)?.out ?? '-'}`).join(' ');
        console.log(`    d${g.day} t${Math.round(g.clock)} logs ${r.logs} wood ${r.wood} flax ${r.flax} rope ${r.rope} ore ${r.ore} iron ${r.iron} brim ${r.brim} parts ${r.parts} halberd ${r.halberd} bow ${r.bow} | room wood ${g.roomFor('wood')} logs ${g.roomFor('logs')} | ${hands} | ${shops}`);
      }
    }
    if (showCrafts && g.night && Math.floor(g.time / 25) !== Math.floor((g.time - TICK) / 25)) {
      const w = (role: 'halberdier' | 'archer'): string => `${g.countRole(role) - g.unarmed(role)}/${g.countRole(role)}`;
      console.log(`    night ${g.day} t${Math.round(g.clock)}: archers armed ${w('archer')}, halberdiers armed ${w('halberdier')}, on racks: bows ${g.res.bow} halberds ${g.res.halberd}, enemies ${g.enemies}, crew ${g.crew}`);
    }
    if (g.warned && !armed) {
      armed = true;
      const was = trace ? ROLES.map((r) => `${r.slice(0, 2)}${g.countRole(r)}`).join(' ') : '';
      allocate('dusk');
      if (trace) console.log(`    dusk of day ${g.day}: crew ${g.crew}, ${was} -> ${ROLES.map((r) => `${r.slice(0, 2)}${g.countRole(r)}`).join(' ')}; stores ${JSON.stringify(g.res)}`);
    }
    if (trace && g.night && g.day === trace && Math.floor(g.time / 8) !== Math.floor((g.time - TICK) / 8)) {
      const bats = new Set(g.battlements());
      const ar = g.units.filter((u) => u.alive && u.team === 0 && u.role === 'archer');
      const en = g.units.filter((u) => u.alive && u.team === 1);
      const inside = en.filter((e) => e.x > ring.x0 + 1 && e.x < ring.x1 && e.z > ring.z0 + 1 && e.z < ring.z1).length;
      console.log(
        `    t+${(g.clock - g.dayLen).toFixed(0).padStart(3)} archers ${ar.length} (on walls ${ar.filter((u) => bats.has(u.cell)).length}, hp ${ar.map((u) => Math.round(u.hp)).join(',')}) ` +
          `halberdiers ${g.countRole('halberdier')} crew ${g.crew} | raiders ${en.length} [${en.map((e) => e.kind[0] + Math.round(e.hp)).join(' ')}] inside ${inside} | blocks ${g.world.structs.size} bats ${bats.size} beacon ${Math.round(b.hp)}`,
      );
      console.log(
        `         raiders at ${en.map((e) => `${e.kind[0]}(${(e.x - b.x - 1).toFixed(0)},${(e.y - b.y).toFixed(0)},${(e.z - b.z - 1).toFixed(0)})${e.breakId ? '*' : ''}${e.target ? '!' : ''}`).join(' ')}` +
          ` | archers at ${ar.map((u) => `(${(u.x - b.x - 1).toFixed(0)},${(u.y - b.y).toFixed(0)},${(u.z - b.z - 1).toFixed(0)})${u.target ? '!' : ''}${u.armed ? '' : '~'}${u.task ? ':' + u.task.t : ''}${u.station >= 0 ? '@' + ((u.station % MAP) - b.x - 1) + ',' + ((((u.station / MAP) | 0) % MAP) - b.z - 1) : ''}${u.path ? 'p' + u.path.length : ''}`).join(' ')}`,
      );
    }
    if (trace && g.night && g.day === trace && !dumped && g.clock - g.dayLen > 20) {
      dumped = true;
      const w = g.world;
      {
        // The way up: which steps of the stairs stand, and whether each archer has a way to a wall top.
        let steps = 0, stepsPlanned = 0;
        for (const bl of w.blocks) {
          if (!bl || bl.type !== BT.Stairs) continue;
          if (bl.built) steps++;
          else stepsPlanned++;
        }
        const bats = g.battlements();
        const ways = g.units.filter((x) => x.alive && x.team === 0 && x.role === 'archer').map((x) => g.nav.findPath(x.cell, bats, 20000)?.length ?? 'none');
        console.log(`    stairs: ${steps} steps stand, ${stepsPlanned} are planned; wall tops ${bats.length}; each archer's way up: ${ways.join(', ')}`);
      }
      for (const u of g.units.filter((x) => x.alive && x.team === 0 && x.role === 'archer')) {
        const goals = g.fetchGoals(['bow']);
        const path = g.nav.findPath(u.cell, goals);
        console.log(`    archer ${u.id} cell ${cellX(u.cell) - b.x},${cellY(u.cell) - b.y},${cellZ(u.cell) - b.z} goals ${goals.length} path ${path ? path.length : 'none'} res.bow ${g.res.bow}`);
      }
      {
        const goals = g.fetchGoals(['bow']);
        console.log(`    goals at ${goals.map((c) => `${cellX(c) - b.x},${cellY(c) - b.y},${cellZ(c) - b.z}`).join(' ')}`);
        const home = idx(b.x - 1, b.y, b.z + 1);
        console.log(`    from the beacon's side (${g.nav.standable(b.x - 1, b.y, b.z + 1) ? 'standable' : 'not standable'}) to the racks: ${g.nav.findPath(home, goals)?.length ?? 'none'}`);
        for (const u of g.units.filter((x) => x.alive && x.team === 0)) {
          const toHome = g.nav.findPath(u.cell, [home]);
          console.log(`    ${u.role} ${u.id} at ${cellX(u.cell) - b.x},${cellY(u.cell) - b.y},${cellZ(u.cell) - b.z} (ground ${w.terrain.h[colOf(cellX(u.cell), cellZ(u.cell))] - b.y}) task ${u.task?.t ?? '-'} to the beacon: ${toHome ? toHome.length : 'none'} standable ${g.nav.standable(cellX(u.cell), cellY(u.cell), cellZ(u.cell))}`);
        }
      }
      {
        const gx = ring.gx, gz = ring.z1;
        for (let x = gx - 2; x <= gx + 3; x++) {
          const ground = w.terrain.h[colOf(x, gz)];
          let col = `    gateway x${x - b.x}: ground ${ground - b.y}`;
          for (let y = Math.min(ground, b.y); y < b.y + 4; y++) {
            const id = w.cellBlock[idx(x, y, gz)];
            const bl = id ? w.blocks[id]! : null;
            col += ` y${y - b.y}:${bl ? BLOCKS[bl.type].key + (bl.built ? '' : '?') : '.'}${g.nav.standable(x, y, gz) ? 's' : ''}`;
          }
          console.log(col);
        }
        const out = idx(gx, w.terrain.h[colOf(gx, gz + 1)], gz + 1);
        const inn = idx(gx, w.terrain.h[colOf(gx, gz - 1)], gz - 1);
        console.log(`    outside the gate to inside it: ${g.nav.findPath(out, [inn])?.length ?? 'none'}; refused so far ${JSON.stringify((g as unknown as { stats: Record<string, number> }).stats)}`);
      }
      const u0 = g.units.find((x) => x.alive && x.team === 0 && x.role === 'archer');
      if (u0) {
        const cx = cellX(u0.cell), cz = cellZ(u0.cell);
        for (let z = cz - 9; z <= cz + 9; z++) {
          let row = '';
          for (let x = cx - 12; x <= cx + 12; x++) {
            const c = colOf(x, z);
            const h = w.terrain.h[c] - b.y;
            let top = 0;
            for (let y = w.terrain.h[c]; y < w.terrain.h[c] + 4; y++) if (w.cellBlock[idx(x, y, z)]) top = w.blocks[w.cellBlock[idx(x, y, z)]]!.type;
            const who = g.units.some((x2) => x2.alive && x2.team === 0 && cellX(x2.cell) === x && cellZ(x2.cell) === z);
            row += who ? ' @ ' : top ? (' ' + BLOCKS[top].key.slice(0, 2)) : w.colBlocked[c] ? ' ^^' : w.digMark[c] ? (' d' + (h < 0 ? -h : h)) : (h < 0 ? ' -' + -h : '  ' + h).slice(-3);
          }
          console.log('    ' + row);
        }
      }
    }
    if (g.day !== lastDay) {
      const fighters = FIGHTERS.reduce((a, r) => a + g.countRole(r), 0);
      let mach = 0;
      for (const id of g.world.devices) {
        const type = g.world.blocks[id]!.type;
        if (type === BT.Ballista || type === BT.Catapult || type === BT.Ward || type === BT.Spark || type === BT.Mend) mach++;
      }
      const r = g.res;
      logs.push({ night: lastDay, beacon: Math.round(b.hp), crew: g.crew, kills: g.stats.kills, lost: g.stats.lost, fighters, machines: mach, res: `${r.wood}/${r.stone}/${r.iron}/${r.rope}/${r.brim}`, bp: g.world.blueprints.size });
      lastDay = g.day;
      armed = false;
      douse();
      // Every morning the souls that are ready are called out of the light.
      if (builds) g.callSouls();
      allocate('day');
    }
    if (g.day > lastNight) break;
  }
  if (g.state === 'lost') {
    logs.push({ night: g.day, beacon: 0, crew: g.crew, kills: g.stats.kills, lost: g.stats.lost, fighters: FIGHTERS.reduce((a, r) => a + g.countRole(r), 0), machines: -1, res: '', bp: 0 });
  }
  if (!quiet) {
    const line = logs.map((l) => `n${l.night}: ${l.machines < 0 ? 'LOST' : `hp ${l.beacon}`} crew ${l.crew} k${l.kills} l${l.lost} f${l.fighters}${l.machines > 0 ? ` m${l.machines}` : ''}${l.res ? ` r${l.res}` : ''}${l.bp ? ` bp${l.bp}` : ''}`).join(' | ');
    const medal = g.medal > 0 ? MEDAL_NAMES[g.medal - 1].toLowerCase() : 'no medal';
    const res = g.state === 'lost' ? `lost on night ${g.day} (${medal})` : g.state === 'won' ? 'WON (gold)' : g.day > lastNight ? `held ${lastNight} nights (${medal})` : 'ran out of time';
    console.log(`  ${policy.padEnd(9)} ${res.padEnd(30)} ${line}`);
    if (policy === 'fortress') console.log(`            ballistas ${machines}, lamps ${wards}, kegs ${kegs}, iron smelted ${g.stats.smelted}; dug ${g.stats.dug}, crafted ${g.stats.crafted}; left: logs ${g.res.logs}, ore ${g.res.ore}, flax ${g.res.flax}, gravel ${g.res.gravel}; stone set ${g.stats.set}, trees felled ${g.stats.felled}, bumps ${g.stats.bumps} (${g.stats.shoves} times someone went on regardless), falls ${g.stats.falls}, salvaged ${g.stats.salvaged}`);
    if (policy === 'fortress' && bumped.day + bumped.night > 0) {
      const who = [...bumped.who].sort((x, y) => y[1] - x[1]).slice(0, 8).map(([k, n]) => `${k || '?'} ${n}`).join(', ');
      console.log(`            ran into each other: ${bumped.day} by day, ${bumped.night} at night; ${bumped.up} of them up on masonry or stairs; by trade: ${who}`);
    }
  }
  g.phys.dispose();
  return logs;
}

async function main(): Promise<void> {
  await RAPIER.init();
  const raw = process.argv.slice(2);
  // npm run balance -- trace <seed> <policy> <night>
  if (raw[0] === 'trace') {
    play(Number(raw[1]), raw[2] as Policy, false, Number(raw[3]));
    return;
  }
  const only = raw.find((a) => ['nothing', 'fighters', 'walls', 'fortress'].includes(a)) as Policy | undefined;
  showCrafts = raw.includes('crafts');
  const nightsArg = raw.find((a) => a.startsWith('nights='));
  if (nightsArg) lastNight = Math.max(1, Math.min(FINAL_NIGHT, Number(nightsArg.slice(7)) || FINAL_NIGHT));
  const jitterArg = raw.find((a) => a.startsWith('jitter='));
  if (jitterArg) jitter = Math.max(0, Math.floor(Number(jitterArg.slice(7)) || 0));
  if (jitter) console.log(`with the dice thrown ${jitter} times first`);
  const douseArg = raw.find((a) => a.startsWith('douse='));
  if (douseArg) douseDay = Number(douseArg.slice(6)) || 0;
  // For trying a number out: npm run balance -- fortress 7 set=BALLISTA.cd:9.6,BUMP.dist:0
  const setArg = raw.find((a) => a.startsWith('set='));
  if (setArg) {
    for (const one of setArg.slice(4).split(',')) {
      const [name, value] = one.split(':');
      const [table, key] = name.split('.');
      const t = (CONFIG as unknown as Record<string, Record<string, unknown> | undefined>)[table];
      if (!t || typeof t[key] !== 'number' || !Number.isFinite(Number(value))) throw new Error(`set=: there is no number called ${name}`);
      t[key] = Number(value);
    }
    console.log(`with ${setArg.slice(4)}`);
  }
  const args = raw.map(Number).filter((n) => Number.isFinite(n) && n > 0);
  const seeds = args.length ? args : [7, 11907, 71934];
  for (const seed of seeds) {
    console.log(`island ${seed} (map ${MAP}; medals on nights ${MEDALS.join(', ')})${douseDay ? `, drowned lights kindled at dawn of day ${douseDay}` : ''}`);
    for (const p of ['nothing', 'fighters', 'walls', 'fortress'] as Policy[]) {
      if (only && p !== only) continue;
      play(seed, p);
    }
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
