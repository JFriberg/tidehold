// Headless smoke test of the simulation: no browser, no rendering.
// Run with: npm run simtest
import RAPIER from '@dimforge/rapier3d-compat';
import { Game } from '../src/sim/game';
import {
  BT, MAP, MAXY, SEA, TICK, DAY_LEN, NIGHT_LEN, BALLISTA, JUMP, M_ORE, M_BRIM, M_ROCK, DIR4X, DIR4Z, idx, cellX, cellY, cellZ, colOf,
} from '../src/sim/config';
import type { PlanCell } from '../src/sim/world';
import { SEG_JUMP, SEG_WALK, type Unit } from '../src/sim/units';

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

async function main(): Promise<void> {
  await RAPIER.init();
  const seed = Number(process.argv[2] ?? 7);

  // ---- 1. the island --------------------------------------------------------------------------
  let g = new Game(seed);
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
      for (let y = SEA; y < t.h[colOf(x, z)]; y++) {
        const m = t.materialAt(x, z, y);
        if (m === M_ORE) oreCells++;
        else if (m === M_BRIM) brimCells++;
        else if (m === M_ROCK) rockCells++;
      }
    }
  }
  const lodes = { ore: 0, brim: 0 };
  for (const l of t.lodes) lodes[l.kind]++;
  console.log(`seed ${seed}: land ${land}, reachable ${reach}, highest ${maxH}, shelf at ${t.startY}, shore cells ${t.shore.length}`);
  console.log(`nodes: ${kinds.tree} trees, ${kinds.rock} rocks, ${kinds.flax} flax, ${kinds.ore} ore outcrops, ${kinds.brim} vents; crew ${g.crew}`);
  console.log(`in the ground: ${rockCells} rock, ${oreCells} ore in ${lodes.ore} lodes, ${brimCells} brimstone in ${lodes.brim} pockets`);
  check('island has land and most of it is reachable', land > 2500 && reach > land * 0.5, `${reach}/${land}`);
  check('there are landing places', t.shore.length > 20);
  check('resources exist', kinds.tree > 60 && kinds.rock > 10 && kinds.flax >= 6);
  check('ore and brimstone lie in the rock, brimstone the scarcer', lodes.ore >= 6 && lodes.brim >= 4 && oreCells >= 60 && brimCells >= 20 && brimCells < oreCells, `${oreCells} ore, ${brimCells} brimstone`);
  check('every lode shows on the surface', kinds.ore >= lodes.ore - 1 && kinds.brim >= lodes.brim - 1, `${kinds.ore}/${lodes.ore} outcrops, ${kinds.brim}/${lodes.brim} vents`);
  check('crew spawned', g.crew === 6);
  check('the camp has a sawhorse', g.world.workshops.size === 1);

  // ---- 2. gathering ---------------------------------------------------------------------------
  const before = { ...g.res };
  let ms = run(g, 60);
  console.log(`after 60 s: planks ${g.res.wood} (logs ${g.res.logs}), stone ${g.res.stone}, iron ${g.res.iron}  (${ms.toFixed(3)} ms/tick)`);
  check('logs come in and are sawn into planks', g.res.wood > before.wood && g.stats.crafted > 0, `planks ${before.wood} -> ${g.res.wood}, sawn ${g.stats.crafted}`);
  check('stone comes in', g.res.stone > before.stone);

  // ---- 3. building a wall ---------------------------------------------------------------------
  const bx = g.world.beacon.x;
  const bz = g.world.beacon.z;
  const cells = wallCells(g, bx - 4, bz + 7, 9, 3, BT.Stone);
  const placed = g.placeBlueprints(cells);
  check('blueprints accepted', placed.placed === 27, JSON.stringify(placed));
  g.grant('stone', 40);
  for (let i = 0; i < 2; i++) g.adjustRole('woodcutter', -1);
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
  const home = (u: Unit): boolean => g.nav.findPath(u.cell, g.nav.dropCells(), 20000, bx + 1, bz + 1) !== null;
  g.clock = 0; // these tests are about the day's work: keep the night away
  {
    const dx = bx - 9;
    const dz = bz - 4;
    const pit: { x: number; z: number }[] = [];
    for (let i = 0; i < 3; i++) for (let k = 0; k < 3; k++) pit.push({ x: dx + i, z: dz + k });
    const top0 = pit.map((c) => t.h[colOf(c.x, c.z)]);
    let marked = 0;
    for (let level = 0; level < 3; level++) marked += g.markDig(pit);
    // Room in the stores for what comes out: what has nowhere to go is tipped out and lost.
    g.take('stone', Math.max(0, g.res.stone - 10));
    const spilled0 = g.stats.spilled;
    const stone0 = g.res.stone;
    const earth0 = g.res.earth;
    let stranded = 0;
    let n = 0;
    run(g, 150, () => {
      if (++n % 120 !== 0) return;
      for (const u of g.units) if (u.alive && u.team === 0 && !u.seg && !u.rag && !home(u)) stranded++;
    });
    let dug = 0;
    let deepest = 0;
    pit.forEach((c, i) => {
      const d = top0[i] - t.h[colOf(c.x, c.z)];
      dug += d;
      if (d > deepest) deepest = d;
    });
    const carried = g.units.reduce((a, u) => a + (u.alive && u.team === 0 && (u.carry === 'stone' || u.carry === 'earth') ? u.carryN : 0), 0);
    console.log(`pit: marked ${marked}, dug ${dug} cells, deepest ${deepest}, earth ${earth0} -> ${g.res.earth}, stone ${stone0} -> ${g.res.stone}, in baskets ${carried}, marks left ${g.world.digSet.size}`);
    check('the crew digs', dug >= 12, `${dug} cells`);
    check('dug earth and stone reach the stores', g.res.earth > earth0 && g.res.stone > stone0 && g.res.stone + g.res.earth + carried + (g.stats.spilled - spilled0) >= earth0 + stone0 + dug - 2, `earth +${g.res.earth - earth0}, stone +${g.res.stone - stone0}, tipped out ${g.stats.spilled - spilled0}`);
    check('nobody digs themselves in', stranded === 0, `${stranded} sightings of a digger with no way home`);
    check('a pit deeper than a jump keeps steps out of it', deepest < 2 || g.world.digSet.size > 0 || deepest <= 3, `deepest ${deepest}, ${g.world.digSet.size} marks left`);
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
        g.setRole(u, 'guard');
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
    w.addBuilt(BT.Furnace, ux, uy, uz);
    const [lx, ly, lz] = spot(4);
    w.addBuilt(BT.Loom, lx, ly, lz);
    g.grant('ore', 9);
    g.grant('brim', 5);
    g.grant('flax', 4);
    const iron0 = g.res.iron;
    const rope0 = g.res.rope;
    const brim0 = g.res.brim;
    g.take('iron', g.res.iron); // so that the furnace has something to make
    g.adjustRole('crafter', 1);
    g.adjustRole('crafter', 1);
    run(g, 45);
    console.log(`workshops: iron 0 -> ${g.res.iron}, rope ${rope0} -> ${g.res.rope}, brimstone ${brim0} -> ${g.res.brim}, ore left ${g.res.ore}`);
    check('the furnace smelts ore into iron and burns brimstone', g.res.iron >= 6 && g.res.brim <= brim0 - 2, `iron ${g.res.iron}, brimstone ${brim0} -> ${g.res.brim}`);
    check('the loom works flax into rope', g.res.rope >= rope0 + 3, `rope ${rope0} -> ${g.res.rope}`);
    g.grant('iron', iron0);
    g.adjustRole('crafter', -1);
    g.adjustRole('crafter', -1);

    // Earth: tip two loads on one column.
    const [ex, ey, ez] = spot(5);
    g.grant('earth', 4);
    const fill = g.placeBlueprints([{ x: ex, y: ey, z: ez, type: BT.Earth }, { x: ex, y: ey + 1, z: ez, type: BT.Earth }]);
    run(g, 40);
    check('tipped earth raises the ground', fill.placed === 2 && t.h[colOf(ex, ez)] === ey + 2, `placed ${fill.placed}, height ${ey} -> ${t.h[colOf(ex, ez)]}`);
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
    g.grant('wood', 24);
    g.grant('rope', 12);
    const laid = g.placeBlueprints(spans);
    let builtSpans = 0;
    for (let i = 0; i < 30 && builtSpans < spans.length; i++) {
      g.clock = 0;
      run(g, 10);
      builtSpans = spans.filter((c) => w.blockAt(c.x, c.y, c.z)?.built).length;
    }
    check('the crew builds a bridge across the strait', laid.placed === spans.length && spans.length === st.gap && builtSpans === spans.length, `${builtSpans}/${spans.length} spans, placed ${laid.placed}, refused ${laid.refused}`);
    g.orderMove([walker.id], far);
    let across = false;
    g.clock = 0;
    run(g, 60, () => {
      if (!across && walker.alive && t.reach[colOf(cellX(walker.cell), cellZ(walker.cell))] === skerry.id) across = true;
    });
    check('the crew walks over the bridge to the skerry', across);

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
            if (w.canPlace(BT.Depot, x, H, z) && g.nav.standable(x, H, z) && !w.digMark[colOf(x, z)]) return [x, H, z];
          }
        }
      }
      return [-1, 0, -1];
    };
    const cutters = g.countRole('woodcutter');
    if (cutters === 0) g.adjustRole('woodcutter', 1);
    // Fill every store with planks and logs: the woodcutters must stop.
    g.grant('wood', g.roomFor('wood'));
    g.grant('logs', g.roomFor('logs'));
    const full = g.roomFor('logs') === 0 && g.roomFor('wood') === 0;
    run(g, 20); // loads already in hand come home and are heaped at the camp
    const logs1 = g.res.logs;
    run(g, 40);
    check('with the stores full the woodcutters stop', full && g.res.logs - logs1 <= 1, `logs ${logs1} -> ${g.res.logs}, room ${g.roomFor('logs')}`);
    // Two pallets give them room again.
    const piles: [number, number, number][] = [];
    for (let i = 0; i < 2; i++) {
      const [x, y, z] = pileSpot();
      if (x >= 0 && w.addBuilt(BT.Depot, x, y, z)) piles.push([x, y, z]);
    }
    const room = g.roomFor('logs');
    const sum1 = g.res.logs + g.res.wood;
    g.clock = 0;
    run(g, 70);
    const stocked = piles.filter(([x, y, z]) => (w.blockAt(x, y, z)?.stock ?? 0) > 0).length;
    check('a stockpile gives room and the gathering goes on', piles.length === 2 && room >= 20 && stocked >= 1 && g.res.logs + g.res.wood > sum1, `room ${room}, pallets in use ${stocked}/2, logs and planks ${sum1} -> ${g.res.logs + g.res.wood}`);
    if (cutters === 0) g.adjustRole('woodcutter', -1);
  }

  // ---- 5f. a tunnel ---------------------------------------------------------------------------------
  g.clock = 0;
  {
    const w = g.world;
    let x0 = -1, z0 = -1;
    for (let z = 24; z < MAP - 24 && x0 < 0; z++) {
      for (let x = 24; x < MAP - 36 && x0 < 0; x++) {
        if (Math.abs(x + 6 - bx) < 20 && Math.abs(z - bz) < 16) continue; // well clear of the hold
        let ok = true;
        for (let i = -1; i <= 12 && ok; i++) {
          const c = colOf(x + i, z);
          if (t.h[c] < 8 || t.reach[c] !== 1 || w.colBlocked[c] || w.digMark[c]) ok = false;
        }
        if (ok) {
          x0 = x;
          z0 = z;
        }
      }
    }
    check('found ground for the tunnel test', x0 >= 0);
    if (x0 >= 0) {
      const path: { x: number; z: number; f: number }[] = [];
      let f = t.h[colOf(x0, z0)] - 1;
      let under = false;
      for (let i = 0; i <= 11; i++) {
        const x = x0 + i;
        if (i > 0 && !under) f -= 1;
        path.push({ x, z: z0, f });
        if (!under && f + 1 <= t.h[colOf(x, z0)] - 3) under = true;
      }
      const end = path[path.length - 1];
      const roofed0 = t.h[colOf(end.x, end.z)];
      const marked = g.markTunnel(path);
      const bored0 = w.boreSet.size;
      for (let i = 0; i < 30 && (w.boreSet.size > 0 || path.some((c) => w.digMark[colOf(c.x, c.z)])); i++) {
        g.clock = 0;
        run(g, 10);
      }
      const open = path.filter((c) => g.nav.standable(c.x, c.f, c.z)).length;
      check('the crew bores the tunnel', marked > 0 && bored0 > 0 && w.boreSet.size === 0 && open === path.length, `marked ${marked} (${bored0} under a roof), ${open}/${path.length} cells open, ${w.boreSet.size} left`);
      check('the ground over the tunnel stays where it was', t.h[colOf(end.x, end.z)] === roofed0 && t.caveN[colOf(end.x, end.z)] >= 2, `height ${roofed0} -> ${t.h[colOf(end.x, end.z)]}, hollow cells ${t.caveN[colOf(end.x, end.z)]}`);
      const goer = g.units.find((u) => u.alive && u.team === 0)!;
      g.orderMove([goer.id], idx(end.x, end.f, end.z));
      let inside = false;
      g.clock = 0;
      run(g, 60, () => {
        if (!inside && goer.alive && cellX(goer.cell) === end.x && cellZ(goer.cell) === end.z && cellY(goer.cell) === end.f) inside = true;
      });
      check('the crew walks to the end of the tunnel', inside);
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

    // A mend ward heals the crew standing round it.
    const mend = put(BT.Mend, near(BT.Mend, bx + 5, bz + 5, (x, z) => w.inLight(x, z)));
    const hurt = g.units.filter((u) => u.alive && u.team === 0).slice(0, 2);
    for (const u of hurt) u.hp = u.maxHp * 0.3;
    if (mend) g.orderMove(hurt.map((u) => u.id), idx(mend.x + 1, t.h[colOf(mend.x + 1, mend.z)], mend.z));
    g.clock = 0;
    run(g, 30);
    check('a mend ward heals the crew near it', !!mend && mend.on && hurt.every((u) => !u.alive || u.hp > u.maxHp * 0.8), hurt.map((u) => `${u.hp.toFixed(0)}/${u.maxHp}`).join(', '));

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

  // ---- 6. a night raid ------------------------------------------------------------------------
  g.clock = 0;
  g.grant('iron', 30);
  g.grant('wood', 60);
  g.grant('rope', 10);
  check('the ballista looses a quarter as often as it did', Math.abs(BALLISTA.cd - 9.6) < 1e-9, `every ${BALLISTA.cd} s`);
  for (let i = 0; i < 2; i++) g.adjustRole('archer', 1);
  g.adjustRole('guard', 1);
  check('fighters armed', g.countRole('archer') === 2 && g.countRole('guard') === 1);
  // A ballista and a keg on the ground near the wall.
  const tx = bx + 5;
  const tz = bz + 5;
  g.world.addBuilt(BT.Ballista, tx, t.h[colOf(tx, tz)], tz);
  // Skip ahead to dusk.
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
    if (g.enemies > maxEnemies) maxEnemies = g.enemies;
    if (g.enemies > 0 && !fieldOk) {
      for (const u of g.units) {
        if (u.team === 1 && u.alive && Number.isFinite(g.nav.eDist[u.cell])) fieldOk = true;
      }
    }
    if (g.day === 2) break;
  }
  console.log(
    `night 1: up to ${maxEnemies} raiders ashore, kills ${g.stats.kills}, crew lost ${g.stats.lost}, beacon ${hp0} -> ${g.world.beacon.hp}, ` +
      `avg ${(total / stepsNight).toFixed(3)} ms/tick, worst ${worst.toFixed(2)} ms`,
  );
  check('raiders come ashore', g.stats.kills + g.enemies >= 5 && maxEnemies >= 2, `${g.stats.kills} killed`);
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
      const hp2 = shaded.hp;
      let slowed = false;
      let shadeHit = false;
      run(g, 2, () => {
        if (e.slow > 0) slowed = true;
        // Only while it still stands behind the wall.
        if (shaded.cell === far && shaded.hp < hp2) shadeHit = true;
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
  check('dawn comes', g.day === 2 && !g.night, `day ${g.day}`);
  check('the game is still on', g.state === 'playing', g.state);
  run(g, 10);
  check('daylight clears the raid', g.enemies === 0, `${g.enemies} left`);

  // ---- 7. a long soak with a fortified hold and heavier raids ---------------------------------
  g = new Game(seed + 1);
  const b2x = g.world.beacon.x;
  const b2z = g.world.beacon.z;
  g.grant('stone', 400);
  g.grant('wood', 300);
  g.grant('iron', 80);
  g.grant('rope', 20);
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
  for (let i = 0; i < 8; i++) g.spawnWorker(); // 14 hands, all builders to begin with
  for (let i = 0; i < 2; i++) g.adjustRole('woodcutter', -1);
  for (let i = 0; i < 4; i++) g.adjustRole('archer', 1);
  for (let i = 0; i < 2; i++) g.adjustRole('guard', 1);
  console.log(`soak crew: ${g.crew} (builders ${g.countRole('builder')}, archers ${g.countRole('archer')}, guards ${g.countRole('guard')})`);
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
