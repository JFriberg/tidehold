// Headless balance runs: how do different ways of playing fare over the seven nights?
// Run with: npm run balance [seed ...]
import RAPIER from '@dimforge/rapier3d-compat';
import { Game } from '../src/sim/game';
import { BLOCKS, BT, FINAL_NIGHT, MAP, ROLES, SEA, TICK, colOf, idx, type Role } from '../src/sim/config';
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
    // Pallets for what the camp cannot hold, outside the wall where there is room for them.
    const yard: PlanCell[] = [];
    for (let i = 0; i < (policy === 'fighters' ? 3 : 6); i++) {
      const at = spot(g, BT.Depot, taken, walls ? 6 : 3, walls ? 8 : 5);
      if (at) yard.push({ ...at, type: BT.Depot });
    }
    g.placeBlueprints(yard);
    quarry = quarryCols(g);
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
    let rest = n - f;
    const builders = Math.min(rest, policy === 'fighters' ? 1 : Math.max(2, Math.round(rest * 0.28)));
    rest -= builders;
    // The other trades, most needed first: every hand left over takes the next one in the list.
    const order: Role[] = fort
      ? ['quarrier', 'crafter', 'quarrier', 'woodcutter', 'miner', 'forager', 'miner', 'quarrier', 'woodcutter', 'crafter', 'miner']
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
      const cost = BLOCKS[next.type].cost as Partial<Record<string, number>>;
      const toCast = Math.max(0, (cost.glass ?? 0) - g.res.glass);
      let benchUp = false;
      let waiting = false;
      for (const id of g.world.devices) {
        const d = g.world.blocks[id]!;
        if (d.type === BT.Bench && d.built) benchUp = true;
      }
      for (const id of g.world.blueprints) {
        const d = g.world.blocks[id]!;
        if (BLOCKS[d.type].cost.glass) waiting = true;
      }
      const enough =
        (toCast === 0 || benchUp) &&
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
          ` | archers at ${ar.map((u) => `(${(u.x - b.x - 1).toFixed(0)},${(u.y - b.y).toFixed(0)},${(u.z - b.z - 1).toFixed(0)})${u.target ? '!' : ''}`).join(' ')}`,
      );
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
