// Headless balance runs: how do different ways of playing fare over the seven nights?
// Run with: npm run balance [seed ...]
import RAPIER from '@dimforge/rapier3d-compat';
import { Game } from '../src/sim/game';
import { BLOCKS, BT, FINAL_NIGHT, LAMP_ITEM, MAP, ROLES, SEA, TICK, cellX, cellY, cellZ, colOf, idx, recipeFor, type ResKind, type Role } from '../src/sim/config';
import * as CONFIG from '../src/sim/config';
import type { PlanCell } from '../src/sim/world';

declare const process: { exit(code: number): never; argv: string[] };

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

/** Cells of a square wall around the beacon, `r` cells out, at least `h` high everywhere, with a gate. */
function ringCells(g: Game, r: number, h: number): { wall: PlanCell[]; gate: PlanCell[]; top: number; cols: { x: number; z: number; top: number }[] } {
  const b = g.world.beacon;
  const t = g.terrain;
  const x0 = b.x - r, x1 = b.x + 1 + r, z0 = b.z - r, z1 = b.z + 1 + r;
  const level = b.y + h - 1;
  const wall: PlanCell[] = [];
  const gate: PlanCell[] = [];
  const cols: { x: number; z: number; top: number }[] = [];
  const gx = b.x, gz = z1;
  for (let z = z0; z <= z1; z++) {
    for (let x = x0; x <= x1; x++) {
      if (x !== x0 && x !== x1 && z !== z0 && z !== z1) continue;
      const ground = t.h[colOf(x, z)];
      const top = Math.max(level, ground + h - 1);
      cols.push({ x, z, top });
      for (let y = ground; y <= top; y++) {
        if (x === gx && z === gz && y < ground + 2) gate.push({ x, y, z, type: BT.Gate });
        else wall.push({ x, y, z, type: BT.Stone });
      }
    }
  }
  return { wall, gate, top: level, cols };
}

/** A free spot for a workshop inside the wall: the nearest open, level ground to the beacon that nothing else wants. */
function spot(g: Game, type: BT, taken: Set<number>, rMin: number, rMax: number): { x: number; y: number; z: number } | null {
  const b = g.world.beacon;
  for (let r = rMin; r <= rMax; r++) {
    for (let dz = -r; dz <= r + 1; dz++) {
      for (let dx = -r; dx <= r + 1; dx++) {
        if (dx !== -r && dx !== r + 1 && dz !== -r && dz !== r + 1) continue;
        const x = b.x + dx, z = b.z + dz;
        const c = colOf(x, z);
        const y = g.terrain.h[c];
        if (taken.has(c) || Math.abs(y - b.y) > 1 || !g.world.canPlace(type, x, y, z)) continue;
        taken.add(c);
        return { x, y, z };
      }
    }
  }
  return null;
}

/** The best 5 x 5 patch for a quarry: outside the wall, close to home, with as little soil over the rock as may be. */
function quarryCols(g: Game): { x: number; z: number }[] {
  const b = g.world.beacon;
  const t = g.terrain;
  let best: { x: number; z: number }[] = [];
  let bestScore = Infinity;
  for (let cz = b.z - 15; cz <= b.z + 16; cz += 2) {
    for (let cx = b.x - 15; cx <= b.x + 16; cx += 2) {
      const d = Math.max(Math.abs(cx - b.x - 0.5), Math.abs(cz - b.z - 0.5));
      if (d < 9) continue;
      const cols: { x: number; z: number }[] = [];
      let soil = 0;
      let bad = false;
      for (let z = cz - 2; z <= cz + 2 && !bad; z++) {
        for (let x = cx - 2; x <= cx + 2; x++) {
          if (!g.world.canDig(x, z) || t.h[colOf(x, z)] < SEA + 3) {
            bad = true;
            break;
          }
          soil += t.soil[colOf(x, z)];
          cols.push({ x, z });
        }
      }
      if (bad) continue;
      const score = soil + d * 1.5;
      if (score < bestScore) {
        bestScore = score;
        best = cols;
      }
    }
  }
  return best;
}

/** Mark the ground over the nearest lode of a kind, deep enough to reach it. */
function markLode(g: Game, kind: 'ore' | 'brim', done: Set<number>): boolean {
  const b = g.world.beacon;
  const t = g.terrain;
  let pick = -1;
  let bestD = Infinity;
  t.lodes.forEach((l, i) => {
    if (l.kind !== kind || done.has(i)) return;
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
  for (let i = 0; i < 5; i++) g.markDig(cols);
  return true;
}

/** Bring the trades to the wanted head counts. Shrinks first (that frees builders), then grows in the order given. */
function setRoles(g: Game, want: [Role, number][]): void {
  for (const [role, target] of want) {
    while (g.countRole(role) > target) if (!g.adjustRole(role, -1)) break;
  }
  for (const [role, target] of want) {
    while (g.countRole(role) < target && g.countRole('builder') > 0) if (!g.adjustRole(role, 1)) break;
  }
}

/** Extra brimstone handed out at the start (`brim=N` on the command line): tells a shortage of it from other causes. */
let extraBrim = 0;
/**
 * The day at whose dawn every drowned light is kindled clean (`douse=N` on the command line; 0: never).
 * Shows what taking those lights is worth: their raiders stay in the sea, and islanders follow them in.
 */
let douseDay = 0;
/** `crafts` on the command line: every half minute of daylight, say what the crafters and the workshops are at. */
let showCrafts = false;

let dumped = false;
function play(seed: number, policy: Policy, quiet = false, trace = 0): NightLog[] {
  const g = new Game(seed);
  const bumped = { day: 0, night: 0, up: 0, who: new Map<string, number>() };
  if (extraBrim > 0) g.grant('brim', extraBrim);
  const douse = (): void => {
    if (douseDay > 0 && g.day >= douseDay) for (const c of g.world.cairns) if (c.foe) g.lightCairn(c);
  };
  douse();
  const b = g.world.beacon;
  const logs: NightLog[] = [];
  const ring = ringCells(g, 4, 3);
  let machineSpots: { x: number; y: number; z: number }[] = [];
  /** The lamps a fortress sets up, in the order it asks for them. */
  const lampPlan: { x: number; y: number; z: number; type: BT }[] = [];
  let machines = 0;
  let wards = 0;
  let kegs = 0;
  const taken = new Set<number>();
  const lodesDone = new Set<number>();
  let quarry: { x: number; z: number }[] = [];
  const builds = policy !== 'nothing';
  const walls = policy === 'walls' || policy === 'fortress';

  if (walls) {
    g.placeBlueprints(ring.gate);
    g.placeBlueprints(ring.wall);
    // A staircase up the inside of the west wall: real stairs, with stone under each flight.
    // It stands clear of the beacon: its foot must be open ground, for stairs are walked end to end.
    const wx = b.x - 4;
    const sz = b.z + 3;
    const wallCol = ring.cols.find((c) => c.x === wx && c.z === sz)!;
    const stairs: PlanCell[] = [];
    for (let k = 1; k <= 6; k++) {
      const x = wx + k;
      const y = wallCol.top + 1 - k;
      const ground = g.terrain.h[colOf(x, sz)];
      if (y < ground) break;
      for (let yy = ground; yy < y; yy++) stairs.push({ x, y: yy, z: sz, type: BT.Stone });
      stairs.push({ x, y, z: sz, type: BT.Stairs, dir: 2 });
      taken.add(colOf(x, sz));
    }
    g.placeBlueprints(stairs);
    // Machines on the corners, wards in the middle of each side, all on top of the wall.
    const corners = ring.cols.filter((c) => (c.x === b.x - 4 || c.x === b.x + 5) && (c.z === b.z - 4 || c.z === b.z + 5));
    machineSpots = corners.map((c) => ({ x: c.x, y: c.top + 1, z: c.z }));
    // Sear wards in the middle of each side, then spark wards over the gate. All of it stands well inside the beacon's light.
    const mids = ring.cols.filter((c) => (c.x === b.x + 1 && (c.z === b.z - 4 || c.z === b.z + 5)) || (c.z === b.z + 1 && (c.x === b.x - 4 || c.x === b.x + 5)));
    for (const c of mids) lampPlan.push({ x: c.x, y: c.top + 1, z: c.z, type: BT.Ward });
    for (const c of ring.cols.filter((q) => q.z === b.z + 5 && (q.x === b.x - 2 || q.x === b.x + 3))) lampPlan.push({ x: c.x, y: c.top + 1, z: c.z, type: BT.Spark });
  }
  // Keep the way in through the gate clear of workshops.
  for (let z = b.z + 2; z <= b.z + 5; z++) taken.add(colOf(b.x, z));
  if (builds) {
    const loom = spot(g, BT.Loom, taken, 2, 3);
    if (loom) g.placeBlueprints([{ ...loom, type: BT.Loom }]);
    // More stockpiles beside the yard the game starts with (they cost nothing): most of them kept for
    // stone, which stands only four blocks to a stack. And how much of each thing is enough.
    // The quarry is chosen first, and nothing is laid out on it or right beside it: the pit needs its rim to climb out by.
    quarry = quarryCols(g);
    for (const q of quarry) for (let dz = -3; dz <= 2; dz++) for (let dx = -3; dx <= 2; dx++) taken.add(colOf(q.x + dx, q.z + dz));
    const yard: PlanCell[] = [];
    const more = policy === 'fighters' ? 4 : 12;
    for (let i = 0; i < more; i++) {
      const at = spot(g, BT.Depot, taken, 6, 14);
      if (at) yard.push({ ...at, type: BT.Depot, want: i < (walls ? more - 4 : 1) ? 'stone' : undefined });
    }
    g.placeBlueprints(yard);
    const caps: [ResKind, number][] = walls
      ? [['stone', 48], ['wood', 60], ['logs', 8], ['ore', 20], ['iron', 20], ['brim', 20], ['rope', 10], ['flax', 10]]
      : [['stone', 16], ['wood', 48], ['logs', 8], ['rope', 10], ['flax', 10]];
    for (const [k, n] of caps) g.setLimit(k, n);
    // A second rack for each weapon, by the beacon: the two the game starts with hold four each.
    for (const kind of ['blade', 'bow'] as const) {
      const at = spot(g, BT.Rack, taken, 2, 3);
      if (at) g.placeBlueprints([{ ...at, type: BT.Rack, want: kind }]);
    }
    for (let i = 0; i < 2; i++) g.markDig(quarry);
    // A depot on the home side of the quarry, so that the stone has a short way to go.
    if (quarry.length) {
      let best: { x: number; y: number; z: number } | null = null;
      let bestD = Infinity;
      const mx = quarry.reduce((a, c) => a + c.x, 0) / quarry.length;
      const mz = quarry.reduce((a, c) => a + c.z, 0) / quarry.length;
      for (let z = Math.round(mz) - 4; z <= Math.round(mz) + 4; z++) {
        for (let x = Math.round(mx) - 4; x <= Math.round(mx) + 4; x++) {
          if (Math.max(Math.abs(x - mx), Math.abs(z - mz)) < 3.4) continue;
          // One clear cell between the stack and the pit, all the way round.
          if (quarry.some((q) => q.x >= x - 2 && q.x <= x + 3 && q.z >= z - 2 && q.z <= z + 3)) continue;
          const y = g.terrain.h[colOf(x, z)];
          if (!g.world.canPlace(BT.Depot, x, y, z)) continue;
          const d = Math.hypot(x - b.x, z - b.z) + Math.hypot(x - mx, z - mz) * 2;
          if (d < bestD) {
            bestD = d;
            best = { x, y, z };
          }
        }
      }
      if (best) g.placeBlueprints([{ ...best, type: BT.Depot }]);
    }
  }
  if (policy === 'fortress') {
    const f = spot(g, BT.Furnace, taken, 2, 3);
    if (f) g.placeBlueprints([{ ...f, type: BT.Furnace }]);
    const bench = spot(g, BT.Bench, taken, 2, 3);
    if (bench) g.placeBlueprints([{ ...bench, type: BT.Bench }]);
    const mend = spot(g, BT.Mend, taken, 2, 3);
    if (mend) lampPlan.push({ ...mend, type: BT.Mend });
  }

  const allocate = (phase: 'day' | 'dusk'): void => {
    const n = g.crew;
    if (policy === 'nothing') return;
    const fort = policy === 'fortress';
    const wanted = Math.max(2, Math.round(n * (policy === 'fighters' ? 0.45 : fort ? 0.5 : 0.4)));
    // By day all hands work but one, who keeps watch from the second day on. At dusk the fighters arm.
    const f = phase === 'dusk' ? wanted : g.day === 1 ? 0 : 1;
    const archers = Math.ceil(f * 0.7);
    // The weapons tonight's watch will bear are ordered by day: the workshops make them and hang them on the racks.
    const bowsTonight = Math.ceil(wanted * 0.7);
    g.setLimit('bow', Math.max(3, bowsTonight));
    g.setLimit('blade', Math.max(3, wanted - bowsTonight));
    let rest = n - f;
    const builders = Math.min(rest, policy === 'fighters' ? 1 : Math.max(2, Math.round(rest * 0.28)));
    rest -= builders;
    // The other trades, most needed first: every hand left over takes the next one in the list.
    const order: Role[] = fort
      ? ['quarrier', 'crafter', 'quarrier', 'woodcutter', 'forager', 'miner', 'miner', 'quarrier', 'woodcutter', 'crafter', 'miner']
      : walls
        ? ['quarrier', 'crafter', 'quarrier', 'woodcutter', 'forager', 'woodcutter', 'quarrier']
        : ['crafter', 'woodcutter', 'forager', 'quarrier', 'woodcutter'];
    const want: Record<string, number> = { crafter: 0, woodcutter: 0, quarrier: 0, forager: 0, miner: 0 };
    for (let i = 0; rest > 0; i++, rest--) want[order[i % order.length]]++;
    setRoles(g, [['archer', archers], ['guard', f - archers], ['quarrier', want.quarrier], ['crafter', want.crafter], ['woodcutter', want.woodcutter], ['miner', want.miner], ['forager', want.forager]]);
    if (phase === 'dusk') return;
    // Keep the quarry going: deeper while it can go, then the next lode.
    if (g.world.digSet.size < 5) g.markDig(quarry);
    // The vents and outcrops come first; from the third day the miners go down for what lies under them.
    if (fort && g.day >= 3 && g.world.digSet.size < 12) markLode(g, g.res.brim < 6 ? 'brim' : 'ore', lodesDone);
    if (!fort) return;
    const can = (type: BT): boolean => g.canAfford(BLOCKS[type].cost);
    // A ballista on the next free corner, then a ward on the next side, when the stores allow.
    if (machines < machineSpots.length && can(BT.Ballista)) {
      const s = machineSpots[machines];
      if (g.placeBlueprints([{ ...s, type: BT.Ballista }]).placed) machines++;
    }
    // The next lamp, one at a time: its brimglass is only cast once the lamp has been laid out, so the
    // question is whether the stores hold what the glass and the lamp will take together.
    if (wards < lampPlan.length) {
      const next = lampPlan[wards];
      // A lamp is made at the bench once it has been laid out, and so is the brimglass in it: the question
      // is whether the stores hold what the glass and the lamp will take together.
      const item = LAMP_ITEM[next.type]!;
      const cost = (g.res[item] > 0 ? {} : recipeFor(item)!.r.in) as Partial<Record<string, number>>;
      const toCast = Math.max(0, (cost.glass ?? 0) - g.res.glass);
      let benchUp = false;
      let waiting = false;
      for (const id of g.world.devices) {
        const d = g.world.blocks[id]!;
        if (d.type === BT.Bench && d.built) benchUp = true;
      }
      for (const id of g.world.blueprints) {
        const d = g.world.blocks[id]!;
        if (LAMP_ITEM[d.type]) waiting = true;
      }
      const enough =
        benchUp &&
        g.res.iron >= (cost.iron ?? 0) + toCast &&
        g.res.brim >= toCast * 3 &&
        g.res.stone >= (cost.stone ?? 0) &&
        g.res.rope >= (cost.rope ?? 0);
      if (!waiting && enough && g.placeBlueprints([next]).placed) wards++;
    }
    // Kegs out in front of the gate from day 3, when there is brimstone to spare.
    if (g.day >= 3 && g.res.brim >= 8 && can(BT.Keg)) {
      const kz = b.z + 5 + 3;
      const kx = b.x + ((g.day % 2) * 2 - 1) * 2;
      if (g.placeBlueprints([{ x: kx, y: g.terrain.h[colOf(kx, kz)], z: kz, type: BT.Keg }]).placed) kegs++;
    }
  };

  allocate('day');
  let lastDay = g.day;
  let lastLook = 0;
  let armed = false;
  const maxT = (FINAL_NIGHT + 1) * 340;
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
          .filter((u) => u.alive && u.team === 0 && (u.role === 'crafter' || u.role === 'builder' || u.role === 'woodcutter'))
          .map((u) => `${u.role.slice(0, 2)}:${u.task ? u.task.t + ('phase' in u.task ? u.task.phase : '') + (u.task.t === 'craft' ? '>' + u.task.out : '') : '-'}${u.carryN ? '[' + u.carry + u.carryN + ']' : ''}`)
          .join(' ');
        const shops = [...g.world.workshops].map((id) => g.world.blocks[id]!).map((b) => `${BLOCKS[b.type].key}${b.got ? JSON.stringify(b.got) : ''}>${g.craftable(b)?.out ?? '-'}`).join(' ');
        console.log(`    d${g.day} t${Math.round(g.clock)} logs ${r.logs} wood ${r.wood} flax ${r.flax} rope ${r.rope} ore ${r.ore} iron ${r.iron} brim ${r.brim} glass ${r.glass} blade ${r.blade} bow ${r.bow} | room wood ${g.roomFor('wood')} logs ${g.roomFor('logs')} | ${hands} | ${shops}`);
      }
    }
    if (showCrafts && g.night && Math.floor(g.time / 25) !== Math.floor((g.time - TICK) / 25)) {
      const w = (role: 'guard' | 'archer'): string => `${g.countRole(role) - g.unarmed(role)}/${g.countRole(role)}`;
      console.log(`    night ${g.day} t${Math.round(g.clock)}: archers armed ${w('archer')}, guards armed ${w('guard')}, on racks: bows ${g.res.bow} blades ${g.res.blade}, enemies ${g.enemies}, crew ${g.crew}`);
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
      const inside = en.filter((e) => Math.abs(e.x - (b.x + 1)) < 4.4 && Math.abs(e.z - (b.z + 1)) < 4.4).length;
      console.log(
        `    t+${(g.clock - g.dayLen).toFixed(0).padStart(3)} archers ${ar.length} (on walls ${ar.filter((u) => bats.has(u.cell)).length}, hp ${ar.map((u) => Math.round(u.hp)).join(',')}) ` +
          `guards ${g.countRole('guard')} crew ${g.crew} | raiders ${en.length} [${en.map((e) => e.kind[0] + Math.round(e.hp)).join(' ')}] inside ${inside} | blocks ${g.world.structs.size} bats ${bats.size} beacon ${Math.round(b.hp)}`,
      );
      console.log(
        `         raiders at ${en.map((e) => `${e.kind[0]}(${(e.x - b.x - 1).toFixed(0)},${(e.y - b.y).toFixed(0)},${(e.z - b.z - 1).toFixed(0)})${e.breakId ? '*' : ''}${e.target ? '!' : ''}`).join(' ')}` +
          ` | archers at ${ar.map((u) => `(${(u.x - b.x - 1).toFixed(0)},${(u.y - b.y).toFixed(0)},${(u.z - b.z - 1).toFixed(0)})${u.target ? '!' : ''}${u.armed ? '' : '~'}${u.task ? ':' + u.task.t : ''}${u.station >= 0 ? '@' + ((u.station % MAP) - b.x - 1) + ',' + ((((u.station / MAP) | 0) % MAP) - b.z - 1) : ''}${u.path ? 'p' + u.path.length : ''}`).join(' ')}`,
      );
    }
    if (trace && g.night && g.day === trace && !dumped && g.clock - g.dayLen > 20) {
      dumped = true;
      const w = g.world;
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
        const gx = b.x, gz = b.z + 5;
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
      const fighters = g.countRole('archer') + g.countRole('guard');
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
      allocate('day');
    }
    if (g.day > FINAL_NIGHT) break;
  }
  if (g.state === 'lost') {
    logs.push({ night: g.day, beacon: 0, crew: g.crew, kills: g.stats.kills, lost: g.stats.lost, fighters: g.countRole('archer') + g.countRole('guard'), machines: -1, res: '', bp: 0 });
  }
  if (!quiet) {
    const line = logs.map((l) => `n${l.night}: ${l.machines < 0 ? 'LOST' : `hp ${l.beacon}`} crew ${l.crew} k${l.kills} l${l.lost} f${l.fighters}${l.machines > 0 ? ` m${l.machines}` : ''}${l.res ? ` r${l.res}` : ''}${l.bp ? ` bp${l.bp}` : ''}`).join(' | ');
    const res = g.state === 'lost' ? `lost on night ${g.day}` : g.day > FINAL_NIGHT || g.state === 'won' ? 'WON' : 'ran out of time';
    console.log(`  ${policy.padEnd(9)} ${res.padEnd(18)} ${line}`);
    if (policy === 'fortress') console.log(`            ballistas ${machines}, lamps ${wards}, kegs ${kegs}, brimglass cast ${g.stats.glass}; dug ${g.stats.dug}, crafted ${g.stats.crafted}; left: logs ${g.res.logs}, ore ${g.res.ore}, flax ${g.res.flax}, gravel ${g.res.gravel}; stone set ${g.stats.set}, trees felled ${g.stats.felled}, bumps ${g.stats.bumps} (${g.stats.shoves} times someone went on regardless), falls ${g.stats.falls}, salvaged ${g.stats.salvaged}`);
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
  const brim = raw.find((a) => a.startsWith('brim='));
  if (brim) extraBrim = Number(brim.slice(5)) || 0;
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
    console.log(`island ${seed} (map ${MAP})${douseDay ? `, drowned lights kindled at dawn of day ${douseDay}` : ''}`);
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
