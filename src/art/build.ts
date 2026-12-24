// What the crew builds with: stone, timber and gate blocks, whole and damaged, and the rubble they
// leave. Every block fills a 1 x 1 x 1 cell and is modelled centred on the origin.
import { Convex, type Geo, type Skin, box, cyl, merge, mesh, model, rnd, tint, topTint } from './kit';
import { P } from './palette';

const STONE: Skin = { c: P.stone, vary: 0.06, rough: 0.96 };
const STONE_HEWN: Skin = { c: [P.stoneDark, P.stoneLight], vary: 0.1, rough: 0.98 };
const BEVEL = 0.045;

/** A cube with its twelve edges cut, kept as a solid that can be cut further. */
function cubeSolid(size: number, bevel: number): Convex {
  const c = Convex.box(size, size, size);
  const d = (size - bevel) / Math.SQRT2;
  for (const [i, j] of [[0, 1], [1, 2], [2, 0]] as const) {
    for (const si of [-1, 1]) {
      for (const sj of [-1, 1]) {
        const n = [0, 0, 0];
        n[i] = si;
        n[j] = sj;
        c.cut(n[0], n[1], n[2], d);
      }
    }
  }
  return c;
}

/**
 * The rough-hewn middle of a dressed stone, standing proud of its face. Built facing +z with its
 * foot on z = 0; the caller turns it to the side it belongs on.
 */
function boss(w: number, h: number, proud: number, r: () => number): Geo {
  const hw = w / 2, hh = h / 2;
  const m = 0.035; // how far the sloped edge runs in from the outline
  type V = [number, number, number];
  const pt = (ix: number, iy: number): V => {
    const mid = ix === 1 && iy === 1;
    const x = (ix - 1) * (hw - m) + (mid ? (r() - 0.5) * w * 0.3 : 0);
    const y = (iy - 1) * (hh - m) + (mid ? (r() - 0.5) * h * 0.3 : 0);
    return [x, y, proud * (0.7 + r() * 0.5) + (mid ? proud * 0.4 : 0)];
  };
  const f: V[][] = [0, 1, 2].map((iy) => [0, 1, 2].map((ix) => pt(ix, iy)));
  const out: number[] = [];
  const tri = (a: V, b: V, c: V): void => {
    out.push(...a, ...b, ...c);
  };
  for (let iy = 0; iy < 2; iy++) {
    for (let ix = 0; ix < 2; ix++) {
      const a = f[iy][ix], b = f[iy][ix + 1], c = f[iy + 1][ix + 1], d = f[iy + 1][ix];
      // Split every cell towards the middle point, so the facets meet there.
      if ((ix + iy) % 2 === 0) {
        tri(a, b, c);
        tri(a, c, d);
      } else {
        tri(a, b, d);
        tri(b, c, d);
      }
    }
  }
  const ring: V[] = [f[0][0], f[0][1], f[0][2], f[1][2], f[2][2], f[2][1], f[2][0], f[1][0]];
  const foot: V[] = [[-hw, -hh, 0], [0, -hh, 0], [hw, -hh, 0], [hw, 0, 0], [hw, hh, 0], [0, hh, 0], [-hw, hh, 0], [-hw, 0, 0]];
  for (let i = 0; i < 8; i++) {
    const j = (i + 1) % 8;
    tri(foot[i], foot[j], ring[j]);
    tri(foot[i], ring[j], ring[i]);
  }
  return mesh(out, STONE_HEWN);
}

/** Put a face piece (built facing +z) on each of the four upright sides of a block. */
function onSides(make: (side: number) => Geo[]): Geo[] {
  const out: Geo[] = [];
  for (let side = 0; side < 4; side++) {
    for (const g of make(side)) out.push(g.translate(0, 0, 0.5).rotateY((side * Math.PI) / 2));
  }
  return out;
}

const BLOCK_AO = { ground: null, dist: 0.22, strength: 0.75 } as const;

/**
 * The mortar a stone sits in: a plain cube a hair smaller than the cell. It only shows where the
 * stone's bevelled edges leave room, which turns the joints between blocks into dark pointing
 * instead of slits you can see through.
 */
const mortar = (): Geo => box(0.966, 0.966, 0.966, { c: 0x7d776d, rough: 1 });

/** A whole stone block. Three cuts of stone, so a wall is not a grid of copies. */
export function stoneBlock(variant: number): Geo {
  const r = rnd(101 + variant * 37);
  const body = cubeSolid(1, BEVEL);
  if (variant === 2) {
    // One corner knocked off long ago.
    body.cut(0.62, 0.66, 0.42, 0.74);
  }
  const parts: Geo[] = [body.geo(STONE)];
  if (variant !== 2) parts.push(mortar());
  if (variant === 1) {
    // Two courses of long stones.
    parts.push(...onSides(() => [boss(0.8, 0.37, 0.03, r).translate(0, 0.205, 0), boss(0.8, 0.37, 0.03, r).translate(0, -0.205, 0)]));
  } else if (variant === 2) {
    // Sides 0 (+z) and 1 (+x) meet at the knocked-off corner: keep their stones clear of it.
    parts.push(...onSides((side) => [side < 2 ? boss(0.8, 0.5, 0.032, r).translate(0, -0.15, 0) : boss(0.8, 0.8, 0.036, r)]));
  } else {
    parts.push(...onSides(() => [boss(0.8, 0.8, 0.036, r)]));
  }
  return model(parts, BLOCK_AO);
}

/** A box with its twelve edges cut, kept as a solid that can be cut further. */
function slabSolid(w: number, h: number, d: number, bevel: number): Convex {
  const c = Convex.box(w, h, d);
  const half = [w / 2, h / 2, d / 2];
  for (const [i, j] of [[0, 1], [1, 2], [2, 0]] as const) {
    for (const si of [-1, 1]) {
      for (const sj of [-1, 1]) {
        const n = [0, 0, 0];
        n[i] = si;
        n[j] = sj;
        c.cut(n[0], n[1], n[2], (half[i] + half[j] - bevel) / Math.SQRT2);
      }
    }
  }
  return c;
}

/**
 * A long stone: one ashlar two cells long, lying along x and centred on the middle of its two cells.
 * Whole (level 0) it shows one long rough face on each side, so that it reads as a single stone in a
 * wall of blocks; hard hit (level 1) it has cracked across near the middle and one half has dropped a little.
 */
export function longStone(level: number): Geo {
  const r = rnd(151 + level * 41);
  const parts: Geo[] = [];
  if (level === 0) {
    parts.push(slabSolid(2, 1, 1, BEVEL).geo(STONE));
    parts.push(box(1.966, 0.966, 0.966, { c: 0x7d776d, rough: 1 }));
    for (const side of [0, 1]) {
      // The long faces: one boss from end to end, with a drafted margin round it.
      parts.push(boss(1.8, 0.8, 0.036, r).translate(0, 0, 0.5).rotateY(side * Math.PI));
      // The ends are ordinary block faces.
      parts.push(boss(0.8, 0.8, 0.036, r).translate(0, 0, 1).rotateY(Math.PI / 2 + side * Math.PI));
    }
    return model(parts, BLOCK_AO);
  }
  // Cracked across, a little off the middle, on a slant.
  const whole = slabSolid(2, 1, 1, BEVEL);
  const gap = 0.016;
  const a = whole.clone().cut(0.94, 0.3, 0.16, 0.12 - gap);
  const b = whole.clone().cut(-0.94, -0.3, -0.16, -0.12 - gap);
  b.cut(0.5, 0.7, 0.5, 1.28).move(0.006, -0.028, 0);
  const skin: Skin = { c: P.stone, vary: 0.09, rough: 0.97 };
  parts.push(a.geo(skin), b.geo(skin), box(1.966, 0.93, 0.966, { c: 0x7d776d, rough: 1 }).translate(0, -0.018, 0));
  for (const side of [0, 1]) {
    // What is left of the long faces: a boss on each half, clear of the crack.
    parts.push(boss(0.92, 0.8, 0.034, r).translate(-0.47, 0, 0.5).rotateY(side * Math.PI));
    parts.push(boss(0.66, 0.74, 0.03, r).translate(0.6, -0.03, 0.5).rotateY(side * Math.PI));
  }
  return model(parts, { ground: null, dist: 0.3, strength: 0.9 });
}

/** The plain bevelled box used for the plan of a long stone. */
export function planLong(): Geo {
  return model([box(2, 1, 1, { c: 0xffffff }, 0.05)], false);
}

/** A stone block that has taken a beating: split through (level 1) or in pieces (level 2). */
export function stoneBroken(level: number): Geo {
  const r = rnd(211 + level * 53);
  const planes: [number, number, number, number][] = level === 1 ? [[0.8, 0.28, 0.53, 0.04]] : [[0.75, 0.3, -0.58, -0.02], [-0.25, 0.86, 0.44, 0.1]];
  let pieces: Convex[] = [cubeSolid(1, BEVEL)];
  const gap = level === 1 ? 0.014 : 0.022;
  for (const [nx, ny, nz, d] of planes) {
    const next: Convex[] = [];
    for (const piece of pieces) {
      const a = piece.clone().cut(nx, ny, nz, d - gap);
      const b = piece.clone().cut(-nx, -ny, -nz, -d - gap);
      if (a.faces.length >= 4) next.push(a);
      if (b.faces.length >= 4) next.push(b);
    }
    pieces = next;
  }
  if (level === 2) {
    // Two top corners gone, and the pieces have settled.
    pieces = pieces.map((p) => p.cut(0.6, 0.62, 0.5, 0.63).cut(-0.55, 0.7, -0.45, 0.66));
    pieces.forEach((p, i) => {
      const c = p.centroid();
      p.shrink(0.975).move((r() - 0.5) * 0.02, c[1] > 0.1 ? -0.03 - r() * 0.02 : 0, (r() - 0.5) * 0.02);
      if (i === 0) p.move(0, -0.01, 0);
    });
  }
  const skin: Skin = { c: level === 1 ? P.stone : P.stoneDark, vary: 0.09, rough: 0.97 };
  const parts = pieces.map((p) => p.geo(skin));
  if (level === 1) parts.push(mortar());
  return model(parts, { ground: null, dist: 0.3, strength: 0.95 });
}

// ---- stairs ----------------------------------------------------------------------------------------

/** Steps in a flight. The feet of someone on the stairs follow a slope; the treads sit half a riser either side of it. */
const STEPS = 4;

/**
 * A flight of stone steps filling one cell, climbing towards +x: its foot is at the -x edge on the
 * floor, its top at the +x edge level with the top of the cell. `level` 0 is whole; 1 has a
 * tread split and a corner gone. `wide` 2 is the long flight: the same steps, each one slab two
 * cells across, centred on the middle of its two cells.
 */
export function stairsBlock(level: number, wide = 1): Geo {
  const r = rnd(431 + level * 19 + (wide - 1) * 7);
  const parts: Geo[] = [];
  const run = 1 / STEPS;
  const more = wide - 1;
  for (let i = 0; i < STEPS; i++) {
    const h = (i + 0.5) / STEPS; // tread height above the floor
    const xc = -0.5 + (i + 0.5) * run;
    const w = more + 0.972 - (i % 2) * 0.014;
    const body = Convex.box(run - 0.006, h, w);
    // Take the sharp edge off the nose and the two ends of the tread.
    const hh = h / 2, hw = w / 2, hr = (run - 0.006) / 2;
    const cut = 0.024 / Math.SQRT2;
    body.cut(-1, 1, 0, (hr + hh) / Math.SQRT2 - cut);
    body.cut(0, 1, 1, (hh + hw) / Math.SQRT2 - cut);
    body.cut(0, 1, -1, (hh + hw) / Math.SQRT2 - cut);
    if (level === 1 && i === 2) body.cut(-0.55, 0.6, 0.58, 0.2 + 0.58 * more * 0.5); // a corner knocked off
    if (level === 1 && i === 1) {
      // Split across, the two halves a hair apart and one settled.
      const a = body.clone().cut(0.2, 0, 1, -0.012);
      const b = body.clone().cut(-0.2, 0, -1, -0.012);
      b.move(0, -0.03, 0);
      for (const piece of [a, b]) parts.push(topTint(piece.geo({ c: P.stoneDark, vary: 0.09, rough: 0.97 }), P.stone, 0.4).translate(xc, -0.5 + hh, 0));
      continue;
    }
    const g = body.geo({ c: i % 2 ? P.stone : [P.stoneDark, P.stone], vary: 0.07, rough: 0.96 });
    // Treads are worn pale by feet.
    topTint(g, P.stoneLight, 0.5 + r() * 0.2, 3);
    parts.push(g.translate(xc, -0.5 + hh, 0));
  }
  // Mortar in the joints between the steps, so they read as dark lines and not as gaps.
  for (let i = 1; i < STEPS; i++) {
    const h = (i - 0.5) / STEPS;
    parts.push(box(0.02, h - 0.03, more + 0.93, { c: 0x7d776d, rough: 1 }).translate(-0.5 + i * run, -0.5 + (h - 0.03) / 2, 0));
  }
  // (The steps are shaded among themselves. The cheeks stand apart from that: a slab that runs
  // from one to the other has no corners but at its ends, and would come out dark all along.)
  const cheeks: Geo[] = [];
  if (more > 0) {
    // A long flight has a cheek stone at either end: a low sloping wall a finger proud of the noses
    // of the steps, which is what tells it from two single flights set side by side.
    for (const sz of [-1, 1]) {
      const cheek = Convex.box(0.996, 0.996, 0.085).cut(-1, 1, 0, 0.2 / Math.SQRT2);
      // Its top edges are eased like every other dressed stone.
      cheek.cut(-1, 1, 1.4, (0.2 + 0.042 * 1.4 - 0.02) / Math.hypot(1, 1, 1.4));
      cheek.cut(-1, 1, -1.4, (0.2 + 0.042 * 1.4 - 0.02) / Math.hypot(1, 1, 1.4));
      const g = cheek.geo({ c: [P.stoneDark, P.stone], vary: 0.08, rough: 0.97 });
      topTint(g, P.stoneLight, 0.35, 3);
      cheeks.push(g.translate(0, 0, sz * (wide / 2 - 0.045)));
    }
  }
  const steps = model(parts, { ground: null, dist: 0.24, strength: 0.8 });
  return cheeks.length ? merge([steps, model(cheeks, false)]) : steps;
}

/**
 * A pit ladder for a wall `rise` cells high: two dark rails and pale rungs, its feet a third of a
 * cell out from the wall and its head leaning on the edge, with half a cell of rail above that to
 * hold on to. Origin: the middle of the cell it stands in, on the pit's floor; the wall is at +x.
 */
export function ladder(rise: number): Geo {
  const parts: Geo[] = [];
  const over = 0.5;
  const x0 = 0.16, x1 = 0.47;
  const top = rise + over;
  const run = ((x1 - x0) * top) / rise;
  const len = Math.hypot(run, top);
  const a = Math.atan2(run, top);
  for (const z of [-0.2, 0.2]) {
    parts.push(box(0.05, len, 0.055, { c: P.woodDark, vary: 0.08, rough: 0.9 }, 0.008).rotateZ(-a).translate(x0 + run / 2, top / 2, z));
    // An iron shoe on each foot, so it does not sink.
    parts.push(box(0.075, 0.07, 0.08, { c: P.ironDark, rough: 0.5, metal: 0.55 }).rotateZ(-a).translate(x0 + 0.004, 0.035, z));
  }
  const rungs = Math.max(2, Math.round((top - 0.3) / 0.32));
  for (let i = 0; i < rungs; i++) {
    const y = 0.28 + (i * (top - 0.5)) / Math.max(1, rungs - 1);
    parts.push(cyl(0.024, 0.024, 0.47, 5, { c: [P.woodLight, P.endGrain], vary: 0.08, rough: 0.9 }).rotateX(Math.PI / 2).translate(x0 + (run * y) / top, y, 0));
  }
  return model(parts, false);
}

/** A sloping cheek stone down one side of a flight: a finger proud of the noses of the steps. `z` is its middle. */
function cheekStone(z: number, high = 0.2): Geo {
  const cheek = Convex.box(0.996, 0.996 + Math.max(0, high - 0.2), 0.085).cut(-1, 1, 0, high / Math.SQRT2);
  const k = Math.hypot(1, 1, 1.4);
  cheek.cut(-1, 1, 1.4, (high + 0.042 * 1.4 - 0.02) / k);
  cheek.cut(-1, 1, -1.4, (high + 0.042 * 1.4 - 0.02) / k);
  const g = cheek.geo({ c: [P.stoneDark, P.stone], vary: 0.08, rough: 0.97 });
  topTint(g, P.stoneLight, 0.35, 3);
  return g.translate(0, Math.max(0, high - 0.2) / 2, z);
}

/**
 * A stair stone: a flight and a block cut from one long stone, two cells long. The steps fill the
 * -x cell and climb towards +x, between two cheeks that run on into the block; the block fills the
 * +x cell, and the next stair stone stands on it. Origin: the middle of the two cells.
 * `level` 0 is whole; 1 is hard hit.
 */
export function stairStone(level: number): Geo {
  const steps = stairsBlock(level).translate(-0.5, 0, 0);
  const block = (level ? stoneBroken(1) : stoneBlock(1)).translate(0.5, 0, 0);
  const cheeks = model([cheekStone(-0.455), cheekStone(0.455)], false).translate(-0.5, 0, 0);
  // A landing worn pale where the flight comes up onto the block.
  const landing = box(0.5, 0.012, 0.8, { c: P.stoneLight, vary: 0.04, rough: 0.95 }).translate(0.27, 0.497, 0);
  return merge([steps, block, cheeks, level ? null : model([landing], false)]);
}

/** The plain shape of a stair stone, for plans and the placing cursor: on the floor, about the middle of its two cells. */
export function planStairStone(): Geo {
  return merge([planStairs().translate(-0.5, 0, 0), box(0.98, 0.98, 0.98, { c: 0xffffff }, 0.02).translate(0.5, 0, 0)]);
}

/**
 * Walled stairs: a flight with a cheek wall down one side (`hand` 1: the +z side, -1: the -z side),
 * breast high above the steps all the way up, under a sloping coping. Climbs towards +x.
 */
export function sideStairs(hand: number, level: number): Geo {
  const steps = stairsBlock(level);
  const z = hand * 0.43;
  const rise = 0.44; // how far the wall stands above the line of the steps
  const wall = Convex.box(0.996, 1 + rise, 0.13);
  // Its top follows the flight.
  wall.cut(-1, 1, 0, (rise - rise / 2) / Math.SQRT2);
  if (level === 1) wall.cut(0.5, 0.8, hand * 0.2, 0.5);
  const g = wall.geo({ c: level ? P.stoneDark : [P.stoneDark, P.stone], vary: 0.08, rough: 0.97 }).translate(0, rise / 2, z);
  // The coping: one sloping stone, a little wider than the wall.
  const cope = box(Math.SQRT2 * 0.998, 0.07, 0.19, { c: [P.stone, P.stoneLight], vary: 0.06, rough: 0.94 }, 0.018).rotateZ(Math.PI / 4).translate(-0.025, rise + 0.022, z);
  topTint(cope, P.stoneLight, 0.4, 3);
  return merge([steps, model(level ? [g] : [g, cope], false)]);
}

/** The plain shape of walled stairs, for plans and the placing cursor. */
export function planSideStairs(hand: number): Geo {
  const wall = Convex.box(0.99, 1.44, 0.13).cut(-1, 1, 0, 0.22 / Math.SQRT2);
  return merge([planStairs(), wall.geo({ c: 0xffffff }).translate(0, 0.22, hand * 0.43)]);
}

/**
 * Wooden stairs: four plank treads on two strings, with a post under the head of each string.
 * Fills one cell and climbs towards +x, its treads at the heights of a stone flight's.
 * `level` 0 is whole; 1 has a tread gone and one split.
 */
export function woodStairs(level: number): Geo {
  const r = rnd(613 + level * 23);
  const parts: Geo[] = [];
  const run = 1 / STEPS;
  const DARK: Skin = { c: [P.woodDark, P.wood], vary: 0.09, rough: 0.92 };
  for (let i = 0; i < STEPS; i++) {
    if (level === 1 && i === 2) continue; // a tread gone
    const h = (i + 0.5) / STEPS;
    const split = level === 1 && i === 1;
    const tread = box(run + 0.03, 0.05, 0.9, { c: split ? P.woodDark : [P.wood, P.woodLight], vary: 0.09, rough: 0.9 }, 0.01);
    topTint(tread, P.woodLight, 0.3 + r() * 0.2, 3);
    parts.push(tread.rotateZ(split ? -0.12 : 0).translate(-0.5 + (i + 0.5) * run, -0.5 + h - 0.025, 0));
  }
  for (const z of [-0.4, 0.4]) {
    // The string: a plank on edge, sloping with the flight, under the treads.
    parts.push(box(Math.SQRT2 * 0.96, 0.16, 0.05, DARK, 0.012).rotateZ(Math.PI / 4).translate(0.03, -0.14, z));
    // A post under its head, and a foot block where it lands.
    parts.push(box(0.075, 0.82, 0.075, DARK, 0.012).translate(0.44, -0.09, z));
    parts.push(box(0.16, 0.06, 0.1, DARK, 0.012).translate(-0.4, -0.47, z));
  }
  // A tie between the two posts.
  parts.push(box(0.05, 0.07, 0.8, DARK, 0.01).translate(0.44, -0.3, 0));
  return model(parts, { ground: null, dist: 0.2, strength: 0.7 });
}

/** The plain shape of a flight of stairs, for plans and the placing cursor. Climbs towards +x. */
export function planStairs(wide = 1): Geo {
  const parts: Geo[] = [];
  const run = 1 / STEPS;
  for (let i = 0; i < STEPS; i++) {
    const h = (i + 0.5) / STEPS;
    parts.push(box(run - 0.004, h, wide - 0.02, { c: 0xffffff }, 0.02).translate(-0.5 + (i + 0.5) * run, -0.5 + h / 2, 0));
  }
  return model(parts, false);
}

// ---- corner stairs ---------------------------------------------------------------------------------

/** How far from the inner corner the steps of a corner stair stop, to leave room for the newel. */
const NEWEL = 0.214;
/** Height of tread `i` above the floor of its cell. */
const treadAt = (i: number): number => (i + 0.5) / STEPS;
/**
 * Where the joint between step `k - 1` and step `k` lies, as the share of the way round the inner
 * corner at which the rules (`stairLift`) have lifted a walker `k` steps. The rules ease the climb
 * at both ends; this undoes the easing, so that the stones lie where the feet rise.
 */
function winderJoint(k: number): number {
  const want = k / STEPS;
  let lo = 0, hi = 1;
  for (let i = 0; i < 40; i++) {
    const t = (lo + hi) / 2;
    if (t * t * (3 - 2 * t) < want) lo = t;
    else hi = t;
  }
  return (lo + hi) / 2;
}

/**
 * One stone of a corner stair. The steps fan round the inner corner of the cell, each one the
 * wedge between two rays from that corner; the rays are placed so that the feet of someone
 * walking the stair (see `stairLift` in the rules) rise one step for every wedge they cross.
 * This is the part of wedge `k` between the heights `y0` and `y1` above the floor. `nose` takes
 * the sharp edges off its top, where it is a tread.
 */
function winderStone(k: number, y0: number, y1: number, hand: number, nose = 0): Convex {
  const top = -0.5 + y1;
  const body = Convex.box(0.972, y1 - y0, 0.972).move(0, -0.5 + (y0 + y1) / 2, 0);
  const px = -0.5, pz = 0.5 * hand;
  const ray = (t: number): [number, number, number] => {
    const nx = 1 - t, nz = hand * t, l = Math.hypot(nx, nz);
    return [nx / l, nz / l, (nx * px + nz * pz) / l];
  };
  const q = Math.SQRT2;
  if (k > 0) {
    const [nx, nz, d] = ray(winderJoint(k));
    body.cut(-nx, 0, -nz, -d);
    if (nose > 0) body.cut(-nx / q, 1 / q, -nz / q, (top - d - nose) / q);
  } else if (nose > 0) body.cut(-1 / q, 1 / q, 0, (0.486 + top - nose) / q);
  if (k < STEPS - 1) {
    const [nx, nz, d] = ray(winderJoint(k + 1));
    body.cut(nx, 0, nz, d);
  }
  // Room for the newel in the inner corner.
  if (k < STEPS / 2) body.cut(0, 0, hand, 0.5 - NEWEL);
  else body.cut(-1, 0, 0, 0.5 - NEWEL);
  if (nose > 0) {
    // The two open ends of the tread, as on a straight flight.
    body.cut(1 / q, 1 / q, 0, (0.486 + top - nose) / q);
    body.cut(0, 1 / q, -hand / q, (0.486 + top - nose) / q);
  }
  return body;
}

/** One course of the newel post that stands in the inner corner of a corner stair. */
function newelStone(y0: number, y1: number, hand: number): Convex {
  const w = NEWEL - 0.014;
  return Convex.box(w, y1 - y0, w).move(-0.486 + w / 2, -0.5 + (y0 + y1) / 2, hand * (0.486 - w / 2));
}

/**
 * Corner stairs: one flight that turns a quarter as it climbs, its steps fanning round a square
 * newel in the inner corner. The way in is at the -x edge, on the floor; the way out at the +z
 * edge (`hand` 1, a turn to the right) or the -z edge (`hand` -1), level with the top of the
 * cell. It is laid in courses like the walls: every step is a stone on the stones of the steps
 * below it. `level` 0 is whole; 1 has a tread split and settled, a nose knocked off and the
 * head of the newel gone.
 */
export function winderBlock(hand: number, level = 0): Geo {
  const r = rnd(617 + level * 13 + (hand > 0 ? 0 : 5));
  const parts: Geo[] = [];
  for (let k = 0; k < STEPS; k++) {
    for (let j = 0; j <= k; j++) {
      const tread = j === k;
      const st = winderStone(k, j ? treadAt(j - 1) : 0, treadAt(j), hand, tread ? 0.024 : 0);
      const skin: Skin = { c: (j + k) % 2 ? P.stone : [P.stoneDark, P.stone], vary: 0.07, rough: 0.96 };
      if (level === 1 && tread && k === 2) {
        // Split across, the two halves a hair apart and one settled.
        const c = st.centroid();
        const nx = 0.64, nz = 0.5 * hand;
        const at = nx * c[0] + nz * c[2];
        const a = st.clone().cut(nx, 0, nz, at - 0.009);
        const b = st.cut(-nx, 0, -nz, -at - 0.009).move(0, -0.03, 0);
        for (const piece of [a, b]) parts.push(topTint(piece.geo({ c: P.stoneDark, vary: 0.09, rough: 0.97 }), P.stone, 0.4));
        continue;
      }
      if (level === 1 && tread && k === 1) st.cut(0.55, 0.62, -0.56 * hand, 0.22); // the outer corner knocked off
      const g = st.geo(skin);
      // Treads are worn pale by feet.
      if (tread) topTint(g, P.stoneLight, 0.5 + r() * 0.2, 3);
      parts.push(g);
    }
  }
  // The newel, in courses that line up with the steps, with its head dressed to a low point.
  const marks = [0, treadAt(0), treadAt(1), treadAt(2), treadAt(3), 1];
  for (let j = 0; j + 1 < marks.length; j++) {
    const st = newelStone(marks[j], marks[j + 1], hand);
    if (j === marks.length - 2) {
      if (level === 1) st.cut(0.5, 0.8, -0.35 * hand, 0.2);
      else {
        const q = Math.SQRT2, w = (NEWEL - 0.014) / 2, cx = -0.486 + w, cz = hand * (0.486 - w);
        for (const [sx, sz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) st.cut(sx / q, 1 / q, sz / q, (sx * cx + sz * cz + w + 0.5 - 0.035) / q);
      }
    }
    parts.push(st.geo({ c: j % 2 ? [P.stoneLight, P.stone] : P.stoneLight, vary: 0.05, rough: 0.95 }));
  }
  // Shade gathers where a tread meets the riser above it. The wedges are wide, so it is kept light:
  // at the strength the walls use, every joint of the fan turned into a black spoke.
  return model(parts, { ground: null, dist: 0.2, strength: 0.42 });
}

/** The plain shape of a corner stair, for plans and the placing cursor. */
export function planWinder(hand: number): Geo {
  const parts: Geo[] = [];
  for (let k = 0; k < STEPS; k++) parts.push(winderStone(k, 0, treadAt(k), hand).geo({ c: 0xffffff }));
  parts.push(newelStone(0, 1, hand).geo({ c: 0xffffff }));
  return model(parts, false);
}

// ---- rounded stone ---------------------------------------------------------------------------------

/**
 * A quarter of a round tower: flat on its -x and -z sides, round towards +x +z, the round side an
 * arc about the block's inner corner. Four of them, turned, make a round turret two cells across;
 * one of them rounds the corner where two walls meet.
 */
function roundSolid(size: number, bevel: number, facets = 6): Convex {
  const c = Convex.box(size, size, size);
  const half = size / 2;
  const sides: [number, number, number][] = [[-1, 0, half], [0, -1, half]];
  for (let i = 0; i <= facets; i++) {
    const a = ((i / facets) * Math.PI) / 2;
    const nx = Math.cos(a), nz = Math.sin(a);
    const d = size - half * (nx + nz);
    if (i > 0 && i < facets) c.cut(nx, 0, nz, d);
    sides.push([nx, nz, d]);
  }
  if (bevel > 0) {
    const q = Math.SQRT2;
    for (const [nx, nz, d] of sides) for (const sy of [-1, 1]) c.cut(nx / q, sy / q, nz / q, (d + half - bevel) / q);
    c.cut(-1 / q, 0, -1 / q, (size - bevel) / q);
  }
  return c;
}

/**
 * Rounded stone: two courses of curved ashlar, dressed smooth where the square blocks are left
 * rough, with the joints of one course over the middle of the stones below. `level` 0 is whole;
 * 1 has a stone of the top course broken away and the rest settled.
 */
export function cornerBlock(level = 0): Geo {
  const parts: Geo[] = [];
  const whole = roundSolid(1, BEVEL);
  // A core of mortar behind the joints: a hair smaller, and bevelled deeper than the stones, so
  // that its own edges stay behind theirs.
  parts.push(roundSolid(1, BEVEL + 0.03).shrink(0.955).geo({ c: 0x7d776d, rough: 1 }));
  const joint = 0.011;
  // Each course is split by an upright joint through the inner corner; `at` is where, in degrees round the arc.
  const course = (lower: boolean, at: number): Convex[] => {
    const slab = whole.clone();
    if (lower) slab.cut(0, 1, 0, -joint);
    else slab.cut(0, -1, 0, -joint);
    const a = (at * Math.PI) / 180;
    const nx = -Math.sin(a), nz = Math.cos(a);
    const d = nx * -0.5 + nz * -0.5;
    return [slab.clone().cut(nx, 0, nz, d - joint), slab.cut(-nx, 0, -nz, -d - joint)];
  };
  const stones = [...course(true, 52), ...course(false, 31)];
  stones.forEach((st, i) => {
    let skin: Skin = { c: i % 2 ? [P.stone, P.stoneLight] : P.stone, vary: 0.05, rough: 0.94 };
    if (level === 1) {
      skin = { c: i === 3 ? P.stoneDark : P.stone, vary: 0.09, rough: 0.97 };
      // One stone has lost its upper corner and slipped; its neighbour is chipped where they met.
      if (i === 3) st.cut(0.5, 0.62, 0.6, 0.39).move(0.012, -0.022, 0.01);
      if (i === 2) st.cut(0.9, 0.3, -0.2, 0.6).move(0, -0.012, 0);
    }
    const g = st.geo(skin);
    // The top of the block is weathered pale, like the treads of the stairs.
    if (i >= 2) topTint(g, P.stoneLight, 0.35, 3);
    parts.push(g);
  });
  return model(parts, BLOCK_AO);
}

/** The plain shape of a rounded stone, for plans and the placing cursor. */
export function planCorner(): Geo {
  return model([roundSolid(1, 0.05).geo({ c: 0xffffff })], false);
}

// ---- pillar ----------------------------------------------------------------------------------------

/** An eight-sided drum standing on y = 0. */
function drum(r: number, h: number, bevel = 0): Convex {
  const c = Convex.box(r * 2, h, r * 2).move(0, h / 2, 0);
  const q = Math.SQRT2;
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) c.cut(sx / q, 0, sz / q, r);
  if (bevel > 0) {
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4;
      for (const top of [true, false]) c.cut(Math.cos(a) / q, (top ? 1 : -1) / q, Math.sin(a) / q, (r + (top ? h : 0) - bevel) / q);
    }
  }
  return c;
}

const SHAFT = 0.2;

/**
 * A pillar: a slender eight-sided shaft that fills the middle of its cell and leaves the rest to
 * the air, so the crew walks past it and an arcade of them reads as open. Four pieces, so that a
 * tall pillar is one column and not a pile of short ones: `piece` 0 stands alone (foot, shaft and
 * head), 1 is the foot of a taller one, 2 a drum in the middle, 3 the head. `level` 1 is cracked.
 */
export function pillarBlock(piece: number, level = 0): Geo {
  const foot = piece === 0 || piece === 1, head = piece === 0 || piece === 3;
  const parts: Geo[] = [];
  const stone: Skin = { c: [P.stone, P.stoneLight], vary: 0.05, rough: 0.94 };
  const dark: Skin = { c: P.stoneDark, vary: 0.08, rough: 0.97 };
  let y = -0.5;
  if (foot) {
    // A square plinth and a stepped base.
    parts.push(box(0.6, 0.1, 0.6, { c: [P.stoneDark, P.stone], vary: 0.06, rough: 0.96 }, 0.014).translate(0, -0.45, 0));
    parts.push(drum(0.265, 0.07, 0.016).geo(stone).translate(0, -0.4, 0));
    y = -0.33;
  }
  const top = head ? 0.25 : 0.5;
  // The shaft, in two drums with a joint between them, over a core that shows dark in the joint.
  parts.push(drum(SHAFT - 0.02, top - y).geo({ c: 0x7d776d, rough: 1 }).translate(0, y, 0));
  const mid = y + (top - y) * (piece === 2 ? 0.5 : 0.56);
  const lower = drum(SHAFT, mid - y - 0.006, 0.012);
  const upper = drum(SHAFT - 0.006, top - mid - 0.006, 0.012);
  if (level === 1) {
    // Cracked through and shifted: it still stands, and it shows that it should not.
    lower.cut(0.7, 0.5, 0.3, 0.2);
    upper.cut(-0.6, -0.55, 0.4, 0.19).move(0.016, 0, -0.012);
  }
  parts.push(lower.geo(level === 1 ? dark : stone).translate(0, y, 0));
  parts.push(upper.geo(stone).translate(0, mid, 0));
  if (head) {
    // The head flares to carry what stands on it: a collar, a bell, a square slab no wider than the foot.
    parts.push(drum(0.23, 0.04, 0.012).geo(stone).translate(0, 0.25, 0));
    const bell = drum(0.29, 0.11);
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4;
      bell.cut(Math.cos(a) * 0.827, -0.562, Math.sin(a) * 0.827, 0.827 * 0.212);
    }
    parts.push(bell.geo({ c: [P.stone, P.stoneLight], vary: 0.05, rough: 0.94 }).translate(0, 0.29, 0));
    parts.push(box(0.6, 0.1, 0.6, { c: [P.stoneDark, P.stone], vary: 0.06, rough: 0.96 }, 0.014).translate(0, 0.45, 0));
  }
  return model(parts, { ground: null, dist: 0.2, strength: 0.7 });
}

/** The plain shape of a pillar, for plans and the placing cursor. */
export function planPillar(): Geo {
  return model([
    box(0.6, 0.1, 0.6, { c: 0xffffff }, 0.014).translate(0, -0.45, 0),
    drum(SHAFT, 0.8).geo({ c: 0xffffff }).translate(0, -0.4, 0),
    box(0.6, 0.1, 0.6, { c: 0xffffff }, 0.014).translate(0, 0.45, 0),
  ], false);
}

// ---- timber ----------------------------------------------------------------------------------------

const POST: Skin = { c: P.woodDark, vary: 0.08, rough: 0.9 };
const PLANK: Skin = { c: P.woodLight, vary: 0.16, rough: 0.92 };
const DECK: Skin = { c: [P.woodLight, 0xd8b27e], vary: 0.14, rough: 0.92 };

/**
 * A timber block: four posts, a planked deck on top, boarded sides and a brace on each side.
 * `level` 0 is whole; 1 has lost boards and a brace.
 */
export function timberBlock(level: number): Geo {
  const r = rnd(307 + level * 11);
  const parts: Geo[] = [];
  // Boarded sides, set back from the frame. Each board is three faces high so the shade baked
  // into its corners fades towards the middle instead of darkening the whole panel.
  for (let side = 0; side < 4; side++) {
    for (let i = 0; i < 3; i++) {
      if (level === 1 && side === 1 && i === 1) continue; // a board knocked out
      const x0 = -0.36 + i * 0.24, x1 = x0 + 0.24;
      const z = 0.44 + ((i * 7 + side * 3) % 3) * 0.004;
      const tris: number[] = [];
      for (let k = 0; k < 3; k++) {
        const y0 = -0.42 + k * 0.28, y1 = y0 + 0.28;
        tris.push(x0, y0, z, x1, y0, z, x1, y1, z, x0, y0, z, x1, y1, z, x0, y1, z);
      }
      parts.push(mesh(tris, PLANK).rotateY((side * Math.PI) / 2));
    }
  }
  // Something dark behind a missing board.
  parts.push(box(0.84, 0.84, 0.84, { c: P.woodTar, rough: 1 }));
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const snapped = level === 1 && sx === 1 && sz === 1;
      const h = snapped ? 0.62 : 1;
      const p = box(0.15, h, 0.15, POST, 0.016).translate(sx * 0.425, (h - 1) / 2, sz * 0.425);
      parts.push(p);
    }
  }
  // Deck: four planks along x, a hair apart, each its own tone.
  for (let i = 0; i < 4; i++) {
    if (level === 1 && i === 2) continue;
    const w = 0.238;
    const lift = level === 1 && i === 1 ? 0.02 : 0;
    parts.push(box(1, 0.09, w, DECK).translate(0, 0.455 + lift, -0.375 + i * 0.25 + (r() - 0.5) * 0.006));
  }
  // Sill.
  parts.push(box(1, 0.08, 1, POST).translate(0, -0.46, 0));
  // A brace across every side, leaning the other way on the next side round.
  for (let side = 0; side < 4; side++) {
    if (level === 1 && side % 2 === 1) continue;
    const brace = box(0.1, 1.04, 0.05, POST).rotateZ((side % 2 === 0 ? 1 : -1) * 0.72);
    brace.translate(0, 0, 0.462).rotateY((side * Math.PI) / 2);
    parts.push(brace);
  }
  return model(parts, { ground: null, dist: 0.16, strength: 0.62 });
}

// ---- bridge span -----------------------------------------------------------------------------------

const ROPE: Skin = { c: P.rope, rough: 1 };
const TARRED: Skin = { c: P.woodTar, vary: 0.08, rough: 0.9 };

/**
 * A bridge span: a plank deck on two stringers over an open lattice, lashed with rope. It fills the
 * top half of its cell and leaves the rest to the air, so a row of them reads as a bridge and not as
 * a wall lying down. The bridge runs along x. `level` 0 is whole; 1 has lost planks and a lashing.
 */
export function spanBlock(level: number): Geo {
  const r = rnd(911 + level * 7);
  const parts: Geo[] = [];
  // Deck planks, laid across the bridge, each a hair off line.
  for (let i = 0; i < 5; i++) {
    if (level === 1 && (i === 1 || i === 3)) continue;
    const tilt = level === 1 && i === 2 ? 0.06 : 0;
    parts.push(box(0.188, 0.07, 1.0 - r() * 0.03, DECK, 0.008).rotateX(tilt).translate(-0.4 + i * 0.2, 0.465, (r() - 0.5) * 0.02));
  }
  for (const sz of [-1, 1]) {
    // Stringer under the deck and the lower chord, with a lattice of two crossed braces between them.
    parts.push(box(1.0, 0.13, 0.11, POST).translate(0, 0.365, sz * 0.37));
    parts.push(box(1.0, 0.08, 0.08, TARRED).translate(0, -0.06, sz * 0.37));
    for (const lean of [-1, 1]) {
      if (level === 1 && sz === 1 && lean === 1) continue;
      parts.push(box(0.055, 0.66, 0.04, POST).rotateZ(lean * 0.86).translate(0, 0.15, sz * (0.37 + lean * 0.022)));
    }
    // Rope lashing where the braces cross and at the stringer's ends.
    if (!(level === 1 && sz === -1)) parts.push(box(0.09, 0.09, 0.075, ROPE).rotateZ(0.78).translate(0, 0.15, sz * 0.385));
    for (const sx of [-1, 1]) parts.push(box(0.05, 0.15, 0.125, ROPE).translate(sx * 0.4, 0.365, sz * 0.37));
  }
  // A tie across the bottom, so that the two sides are one frame.
  parts.push(box(0.07, 0.07, 0.8, TARRED).translate(0, -0.06, 0));
  return model(parts, { ground: null, dist: 0.2, strength: 0.6 });
}

/**
 * The rope rail on one open side of a bridge span: two stakes and two ropes looped over them, the
 * ropes dipping to the cell's ends so that they join up along a row. Modelled on the +z side of a
 * cell centred on the origin, standing on the deck; the view turns it to the side it is needed on.
 */
/** How high the rail's upper rope runs, measured from the middle of the deck's cell (the deck's top is at 0.5): waist-high to the crew. */
export const RAIL_TOP = 1.4;

export function spanRail(): Geo {
  const parts: Geo[] = [];
  const z = 0.455;
  for (const x of [-0.25, 0.25]) {
    parts.push(box(0.06, 1.0, 0.06, TARRED).translate(x, 0.98, z));
    parts.push(box(0.076, 0.06, 0.076, ROPE).translate(x, RAIL_TOP, z));
    parts.push(box(0.076, 0.05, 0.076, ROPE).translate(x, 0.96, z));
  }
  const line = (top: number, dip: number): Geo => {
    const pts: [number, number][] = [[-0.5, top - dip], [-0.25, top], [0, top - dip], [0.25, top], [0.5, top - dip]];
    const tris: number[] = [];
    const w = 0.02;
    // A flat ribbon bent twice across its width reads as a rope from above and from the side.
    for (let i = 0; i < pts.length - 1; i++) {
      const [x0, y0] = pts[i], [x1, y1] = pts[i + 1];
      // top face
      tris.push(x0, y0 + w, z - w, x0, y0 + w, z + w, x1, y1 + w, z + w, x0, y0 + w, z - w, x1, y1 + w, z + w, x1, y1 + w, z - w);
      // outer face
      tris.push(x0, y0 - w, z + w, x1, y1 - w, z + w, x1, y1 + w, z + w, x0, y0 - w, z + w, x1, y1 + w, z + w, x0, y0 + w, z + w);
      // inner face
      tris.push(x1, y1 - w, z - w, x0, y0 - w, z - w, x0, y0 + w, z - w, x1, y1 - w, z - w, x0, y0 + w, z - w, x1, y1 + w, z - w);
    }
    return mesh(tris, ROPE);
  };
  parts.push(line(RAIL_TOP, 0.09), line(0.96, 0.07));
  return model(parts, false);
}

/**
 * A length of bridge rope: one unit long, standing on the origin along +y. The view stretches it
 * from point to point - post head to deck, hanger by hanger - so a whole bridge is one mesh.
 */
export function ropeLine(): Geo {
  return model([cyl(0.024, 0.024, 1, 5, ROPE, true).translate(0, 0.5, 0)], false);
}

/**
 * Where a bridge rope is made fast on the head of its post: a short tarred stake let into the post,
 * with the rope wound round it. Stands on the origin (the middle of the post's top).
 */
export function ropeCleat(): Geo {
  const parts: Geo[] = [];
  parts.push(cyl(0.05, 0.06, 0.3, 6, TARRED).translate(0, 0.15, 0));
  parts.push(box(0.2, 0.045, 0.06, TARRED).translate(0, 0.27, 0));
  for (let i = 0; i < 3; i++) parts.push(cyl(0.092 - i * 0.006, 0.092 - i * 0.006, 0.05, 7, ROPE).translate(0, 0.05 + i * 0.052, 0));
  return model(parts, false);
}

/**
 * The bracket a lamp hangs on: a tarred shelf on two iron knees, pinned to the face of a stone wall.
 * Modelled in the lamp's own cell, about the middle of its floor, for a wall on the +x side; the
 * view turns it to the wall the lamp hangs on. The knees reach down past the floor, as a bracket's do.
 */
export function lampBracket(): Geo {
  const parts: Geo[] = [];
  const iron: Skin = { c: P.ironDark, rough: 0.5, metal: 0.55, vary: 0.05 };
  // The shelf, from the wall's face out under the lamp, with a lip so nothing slides off.
  parts.push(box(0.86, 0.06, 0.66, TARRED, 0.012).translate(0.07, -0.03, 0));
  parts.push(box(0.05, 0.05, 0.66, TARRED).translate(-0.335, 0.02, 0));
  for (const z of [-0.24, 0.24]) {
    // Each knee: a strap under the shelf, a strut down to the wall, and the plate that pins it there.
    parts.push(box(0.8, 0.03, 0.055, iron).translate(0.1, -0.075, z));
    parts.push(box(0.87, 0.045, 0.05, iron).rotateZ(-0.49).translate(0.11, -0.29, z));
    parts.push(box(0.03, 0.56, 0.085, iron).translate(0.487, -0.27, z));
    for (const y of [-0.06, -0.48]) parts.push(box(0.05, 0.05, 0.05, iron).translate(0.475, y, z));
  }
  return model(parts, false);
}

// ---- gate ------------------------------------------------------------------------------------------

// Tarred oak: dark, but not so dark that the posts and braces lose their shape in shade.
const GATE_POST: Skin = { c: [P.woodTar, P.woodDark], vary: 0.1, rough: 0.9 };
const IRON: Skin = { c: P.ironDark, rough: 0.5, metal: 0.55, vary: 0.05 };

/** How far out from the middle the gate's posts stand, and where its doors hang: the opening is 1.6 wide. */
export const GATE_HINGE = 0.8;

/** Plate and bar of the reinforced gate: black from the forge, worn bright where hands and weather reach. */
const PLATE: Skin = { c: [P.ironDark, P.iron], rough: 0.55, metal: 0.6, vary: 0.07 };
const BAR: Skin = { c: P.iron, rough: 0.42, metal: 0.65, vary: 0.05 };
const RIVET: Skin = { c: P.steel, rough: 0.35, metal: 0.7 };

/** A row of rivet heads along x, from x0 to x1. */
function rivets(x0: number, x1: number, y: number, z: number, n: number, size = 0.034): Geo[] {
  const out: Geo[] = [];
  for (let i = 0; i < n; i++) out.push(box(size, size, size * 0.8, RIVET).translate(x0 + ((x1 - x0) * (i + 0.5)) / n, y, z));
  return out;
}

/**
 * The fixed part of the reinforced gate: the same opening as the timber gate, but posts, lintel and
 * sill all of iron - box posts of riveted plate, and along the lintel a row of short spikes, which
 * from above is the line that says "the iron gate".
 */
function ironFrame(): Geo {
  const parts: Geo[] = [];
  const plates: Geo[] = [];
  for (const sx of [-1, 1]) {
    plates.push(box(0.2, 2, 0.4, PLATE, 0.018).translate(sx * 0.9, 0, 0));
    // A foot plate, a band at the head and one at the middle, with their rivets on both faces.
    parts.push(box(0.25, 0.1, 0.45, BAR).translate(sx * 0.9, -0.94, 0));
    for (const y of [0.78, -0.1]) {
      parts.push(box(0.225, 0.11, 0.425, BAR).translate(sx * 0.9, y, 0));
      for (const fz of [-1, 1]) parts.push(...rivets(sx * 0.9 - 0.08, sx * 0.9 + 0.08, y, fz * 0.215, 2));
    }
  }
  plates.push(box(2, 0.22, 0.46, PLATE, 0.02).translate(0, 0.89, 0));
  for (const fz of [-1, 1]) parts.push(...rivets(-0.92, 0.92, 0.89, fz * 0.232, 11));
  // The crest of spikes.
  for (let i = 0; i < 9; i++) parts.push(taperSpike(0.045, 0.1).translate(-0.8 + i * 0.2, 0.985, 0));
  parts.push(box(1.6, 0.05, 0.3, BAR).translate(0, -0.975, 0));
  return merge([model(parts, { ground: null, dist: 0.24, strength: 0.6 }), model(plates, false)]);
}

/** A short four-sided spike, its foot on y = 0. */
function taperSpike(half: number, h: number): Geo {
  return Convex.box(half * 2, h, half * 2).cut(1, 0.45, 0, half * 0.45).cut(-1, 0.45, 0, half * 0.45).cut(0, 0.45, 1, half * 0.45).cut(0, 0.45, -1, half * 0.45).geo(RIVET).translate(0, h / 2 - 0.004, 0);
}

/**
 * One door of the reinforced gate: a plate on a frame of flat bar, riveted all round, with a middle
 * rail and a cross of bar. Hinged on its left edge like the timber door. Hard hit (level 1) the
 * plate has buckled below the rail and the cross hangs by one rivet.
 */
function ironLeaf(level: number): Geo {
  const parts: Geo[] = [];
  // (The plates are left out of the shading among the parts: a plate has corners only where the
  // bars lie on it, and would come out black all over.)
  const plates: Geo[] = [];
  const w = GATE_HINGE - 0.012;
  const top = 0.775, foot = -0.945;
  const mid = -0.12;
  if (level === 1) {
    // Buckled: the lower half of the plate is pushed in at the meeting edge.
    plates.push(box(w, top - mid, 0.045, PLATE).translate(w / 2, (top + mid) / 2, 0));
    plates.push(box(w, mid - foot, 0.045, PLATE).translate(-w / 2, 0, 0).rotateY(0.2).translate(w, (mid + foot) / 2, 0));
  } else plates.push(box(w, top - foot, 0.045, PLATE).translate(w / 2, (top + foot) / 2, 0));
  // The frame: a bar along every edge, on the outer face, and the rail across the middle.
  for (const y of [top - 0.045, foot + 0.045, mid]) {
    parts.push(box(w * 0.98, 0.09, 0.075, BAR).translate(w / 2, y, 0));
    for (const fz of [-1, 1]) parts.push(...rivets(0.04, w - 0.04, y, fz * 0.04, 5));
  }
  for (const x of [0.045, w - 0.045]) parts.push(box(0.09, top - foot - 0.02, 0.07, BAR).translate(x, (top + foot) / 2, 0));
  // A cross of bar in the upper panel: the gate's one flourish, and what tells it from a bare plate at a distance.
  const ph = top - mid - 0.2, pw = w - 0.2;
  for (const sgn of [-1, 1]) {
    const bar = box(Math.hypot(ph, pw) - 0.02, 0.06, 0.06, BAR).rotateZ(sgn * Math.atan2(ph, pw));
    if (level === 1 && sgn > 0) bar.rotateZ(-0.5).translate(w / 2 + 0.06, (top + mid) / 2 - 0.12, 0.05);
    else bar.translate(w / 2, (top + mid) / 2, 0);
    parts.push(bar);
  }
  // Three hinge knuckles on the post side, and a ring handle near the meeting edge.
  for (const y of [0.6, -0.1, -0.78]) parts.push(box(0.07, 0.15, 0.13, BAR).translate(0.02, y, 0));
  parts.push(box(0.06, 0.16, 0.15, RIVET).translate(w - 0.1, -0.42, 0));
  return merge([model(parts, { ground: null, dist: 0.18, strength: 0.7 }), model(plates, false)]);
}

/**
 * The fixed part of the gate: two cells wide and two high, centred on the middle of its four cells.
 * Two stout posts, a lintel beam strapped to them with iron and braced at both corners, and a sill.
 * The opening runs along x; the doors (gateLeaf) hang between the posts. `kind` 1 is the reinforced
 * gate, all of iron.
 */
export function gateFrame(kind = 0): Geo {
  if (kind === 1) return ironFrame();
  const parts: Geo[] = [];
  for (const sx of [-1, 1]) {
    // The posts stand a hand proud of the wall on both faces, so the gate reads as a frame set into it.
    parts.push(box(0.2, 2, 0.4, GATE_POST, 0.022).translate(sx * 0.9, 0, 0));
    // Iron shoes at the foot and straps at the head.
    parts.push(box(0.23, 0.12, 0.43, IRON).translate(sx * 0.9, -0.93, 0));
    parts.push(box(0.07, 0.3, 0.47, IRON).translate(sx * 0.9, 0.84, 0));
    // A knee brace under each end of the lintel.
    parts.push(box(0.4, 0.09, 0.2, GATE_POST, 0.015).rotateZ(sx * Math.PI * 0.25).translate(sx * 0.67, 0.66, 0));
  }
  parts.push(box(2, 0.22, 0.46, GATE_POST, 0.024).translate(0, 0.89, 0));
  // A weather board over the lintel, lighter than the tarred frame: from above it is the line that says "gate".
  parts.push(box(1.96, 0.03, 0.52, { c: P.woodLight, vary: 0.08, rough: 0.9 }).translate(0, 0.978, 0));
  parts.push(box(1.6, 0.05, 0.3, GATE_POST).translate(0, -0.975, 0));
  return model(parts, { ground: null, dist: 0.24, strength: 0.6 });
}

/**
 * One door of the gate, hinged on its left edge (x = 0) and reaching almost to the middle of the
 * opening. Upright boards on two iron straps, with a brace between them; the second door is the same
 * piece turned half round. Hard hit (level 1) a board has been stove in and the lower strap hangs loose.
 */
export function gateLeaf(level: number, kind = 0): Geo {
  if (kind === 1) return ironLeaf(level);
  const parts: Geo[] = [];
  const w = GATE_HINGE - 0.012;
  const top = 0.775, foot = -0.945;
  const n = 5;
  for (let i = 0; i < n; i++) {
    // Board 3 is broken off half way up on a damaged door.
    const short = level === 1 && i === 3;
    const hi = short ? -0.12 : top - (i === 0 || i === n - 1 ? 0 : 0.012);
    const skin: Skin = { c: i % 2 ? P.woodLight : P.wood, vary: 0.1, rough: 0.9 };
    const board = box(w / n - 0.008, hi - foot, 0.07, skin).translate(w / (2 * n) + (i * w) / n, (hi + foot) / 2, 0);
    parts.push(board);
    if (short) parts.push(box(w / n - 0.02, 0.2, 0.06, skin).rotateZ(0.5).translate(w / (2 * n) + (i * w) / n + 0.03, -0.02, 0.03));
  }
  // Two straps from the hinge edge, each with a hinge knuckle on the post side.
  for (const [y, loose] of [[0.47, false], [-0.6, level === 1]] as const) {
    const strap = box(w * 0.94, 0.085, 0.1, IRON);
    if (loose) strap.rotateZ(-0.16).translate(w * 0.47, y - 0.06, 0);
    else strap.translate(w * 0.47, y, 0);
    parts.push(strap);
    parts.push(box(0.07, 0.16, 0.13, IRON).translate(0.02, y, 0));
  }
  // The brace runs up from the hinge side, as a brace should.
  const rise = 0.47 - -0.6, run = w * 0.86;
  parts.push(
    box(Math.hypot(rise, run) - 0.1, 0.09, 0.085, { c: P.wood, vary: 0.08, rough: 0.92 })
      .rotateZ(Math.atan2(rise, run))
      .translate(w * 0.5, (0.47 - 0.6) / 2, 0),
  );
  // Ring handle near the meeting edge.
  parts.push(box(0.06, 0.14, 0.14, IRON).translate(w - 0.09, -0.12, 0));
  return model(parts, { ground: null, dist: 0.18, strength: 0.7 });
}

// ---- door -------------------------------------------------------------------------------------------

/** Where the plank door hangs: its one leaf swings on the post at -x. The opening is 0.74 wide. */
export const DOOR_HINGE = 0.37;
const DOOR_WOOD: Skin = { c: [P.wood, P.woodLight], vary: 0.1, rough: 0.92 };

/**
 * The fixed part of the door: one cell wide and two high, centred on the middle of its two cells.
 * Two slim posts and a lintel, all of timber and pegged, with a pale drip board over the lintel as
 * the gate has. The opening runs along x.
 */
export function doorFrame(): Geo {
  const parts: Geo[] = [];
  for (const sx of [-1, 1]) {
    parts.push(box(0.12, 2, 0.34, GATE_POST, 0.018).translate(sx * 0.44, 0, 0));
    // Pegs through the joint with the lintel, on both faces.
    for (const fz of [-1, 1]) parts.push(cyl(0.022, 0.022, 0.03, 6, { c: P.woodLight, rough: 0.9 }).rotateX(Math.PI / 2).translate(sx * 0.44, 0.9, fz * 0.172));
  }
  parts.push(box(1, 0.18, 0.38, GATE_POST, 0.02).translate(0, 0.91, 0));
  parts.push(box(0.98, 0.028, 0.44, { c: P.woodLight, vary: 0.08, rough: 0.9 }).translate(0, 0.984, 0));
  parts.push(box(0.76, 0.045, 0.26, GATE_POST).translate(0, -0.9775, 0));
  return model(parts, { ground: null, dist: 0.24, strength: 0.6 });
}

/**
 * The door itself, hinged on its left edge (x = 0): four upright planks on two ledges with a brace
 * between them, a wooden latch and a pull - no iron in it. Hard hit (level 1) a plank is stove in
 * and the brace has sprung.
 */
export function doorLeaf(level: number): Geo {
  const parts: Geo[] = [];
  const w = DOOR_HINGE * 2 - 0.02;
  const top = 0.79, foot = -0.945;
  const n = 4;
  for (let i = 0; i < n; i++) {
    const short = level === 1 && i === 2;
    const hi = short ? -0.2 : top - (i === 0 || i === n - 1 ? 0 : 0.01);
    const skin: Skin = { c: i % 2 ? P.woodLight : P.wood, vary: 0.1, rough: 0.92 };
    parts.push(box(w / n - 0.008, hi - foot, 0.06, skin).translate(w / (2 * n) + (i * w) / n, (hi + foot) / 2, 0));
    if (short) parts.push(box(w / n - 0.02, 0.22, 0.05, skin).rotateZ(-0.45).translate(w / (2 * n) + (i * w) / n - 0.02, -0.08, 0.03));
  }
  // Two ledges, on the inner face, with their pegs showing on the outer.
  for (const y of [0.5, -0.62]) {
    parts.push(box(w * 0.96, 0.11, 0.045, DOOR_WOOD).translate(w / 2, y, -0.05));
    for (let i = 0; i < n; i++) parts.push(cyl(0.016, 0.016, 0.02, 6, { c: P.woodDark, rough: 0.9 }).rotateX(Math.PI / 2).translate(w / (2 * n) + (i * w) / n, y, 0.034));
  }
  const rise = 0.5 - -0.62, run = w * 0.8;
  const brace = box(Math.hypot(rise, run) - 0.12, 0.1, 0.045, DOOR_WOOD).rotateZ(Math.atan2(rise, run));
  if (level === 1) brace.rotateZ(0.2).translate(w * 0.5 - 0.04, -0.12, -0.07);
  else brace.translate(w * 0.5, -0.06, -0.05);
  parts.push(brace);
  // Wooden hinge blocks on the post side; a latch bar and a pull on the other.
  for (const y of [0.5, -0.62]) parts.push(box(0.06, 0.15, 0.1, { c: P.woodDark, vary: 0.06, rough: 0.9 }).translate(0.015, y, 0));
  parts.push(box(0.24, 0.05, 0.03, { c: P.woodDark, rough: 0.9 }).translate(w - 0.13, -0.02, 0.045));
  parts.push(box(0.04, 0.16, 0.05, { c: P.woodDark, rough: 0.9 }).translate(w - 0.1, -0.22, 0.05));
  return model(parts, { ground: null, dist: 0.18, strength: 0.7 });
}

// ---- rubble and plans ------------------------------------------------------------------------------

/** A shard for loose rubble, about one unit across; the view scales and tints it. */
export function shard(seed: number): Geo {
  const r = rnd(seed);
  const c = Convex.box(1, 0.8, 1);
  for (let i = 0; i < 5; i++) {
    const th = r() * Math.PI * 2;
    const y = r() * 1.6 - 0.8;
    const q = Math.sqrt(Math.max(0, 1 - y * y));
    c.cut(Math.cos(th) * q, y, Math.sin(th) * q, 0.3 + r() * 0.12);
  }
  return model([c.geo({ c: 0xffffff, vary: 0.12, rough: 0.95 })], false);
}

/** The plain bevelled cube used for plans (blueprints) and the placing cursor. */
export function planBlock(): Geo {
  return model([box(1, 1, 1, { c: 0xffffff }, 0.05)], false);
}

/** Lean a finished block towards another colour (used for mossy or sooty copies). */
export function tinted(g: Geo, hex: number, amount: number): Geo {
  return tint(g.clone(), hex, amount);
}
