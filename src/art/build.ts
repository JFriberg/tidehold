// What the crew builds with: stone, timber and gate blocks, whole and damaged, and the rubble they
// leave. Every block fills a 1 x 1 x 1 cell and is modelled centred on the origin.
import { Convex, type Geo, type Skin, box, mesh, model, rnd, tint, topTint } from './kit';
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
 * tread split and a corner gone.
 */
export function stairsBlock(level: number): Geo {
  const r = rnd(431 + level * 19);
  const parts: Geo[] = [];
  const run = 1 / STEPS;
  for (let i = 0; i < STEPS; i++) {
    const h = (i + 0.5) / STEPS; // tread height above the floor
    const xc = -0.5 + (i + 0.5) * run;
    const w = 0.972 - (i % 2) * 0.014;
    const body = Convex.box(run - 0.006, h, w);
    // Take the sharp edge off the nose and the two ends of the tread.
    const hh = h / 2, hw = w / 2, hr = (run - 0.006) / 2;
    const cut = 0.024 / Math.SQRT2;
    body.cut(-1, 1, 0, (hr + hh) / Math.SQRT2 - cut);
    body.cut(0, 1, 1, (hh + hw) / Math.SQRT2 - cut);
    body.cut(0, 1, -1, (hh + hw) / Math.SQRT2 - cut);
    if (level === 1 && i === 2) body.cut(-0.55, 0.6, 0.58, 0.2); // a corner knocked off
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
    parts.push(box(0.02, h - 0.03, 0.93, { c: 0x7d776d, rough: 1 }).translate(-0.5 + i * run, -0.5 + (h - 0.03) / 2, 0));
  }
  return model(parts, { ground: null, dist: 0.24, strength: 0.8 });
}

/** The plain shape of a flight of stairs, for plans and the placing cursor. Climbs towards +x. */
export function planStairs(): Geo {
  const parts: Geo[] = [];
  const run = 1 / STEPS;
  for (let i = 0; i < STEPS; i++) {
    const h = (i + 0.5) / STEPS;
    parts.push(box(run - 0.004, h, 0.98, { c: 0xffffff }, 0.02).translate(-0.5 + (i + 0.5) * run, -0.5 + h / 2, 0));
  }
  return model(parts, false);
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
export function spanRail(): Geo {
  const parts: Geo[] = [];
  const z = 0.455;
  for (const x of [-0.25, 0.25]) {
    parts.push(box(0.05, 0.56, 0.05, TARRED).translate(x, 0.75, z));
    parts.push(box(0.064, 0.05, 0.064, ROPE).translate(x, 0.95, z));
    parts.push(box(0.064, 0.04, 0.064, ROPE).translate(x, 0.73, z));
  }
  const line = (top: number, dip: number): Geo => {
    const pts: [number, number][] = [[-0.5, top - dip], [-0.25, top], [0, top - dip], [0.25, top], [0.5, top - dip]];
    const tris: number[] = [];
    const w = 0.016;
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
  parts.push(line(0.95, 0.07), line(0.73, 0.05));
  return model(parts, false);
}

// ---- gate ------------------------------------------------------------------------------------------

const GATE_POST: Skin = { c: P.woodTar, vary: 0.08, rough: 0.9 };
const IRON: Skin = { c: P.ironDark, rough: 0.5, metal: 0.55, vary: 0.05 };

/**
 * The fixed part of one gate cell: two posts, a sill on the lower cell, a lintel on the upper one.
 * The opening runs along x; the doors (gateLeaf) hang between the posts.
 */
export function gateFrame(upper: boolean): Geo {
  const parts: Geo[] = [];
  for (const sx of [-1, 1]) parts.push(box(0.17, 1, 0.34, GATE_POST, 0.02).translate(sx * 0.415, 0, 0));
  if (upper) {
    parts.push(box(1, 0.2, 0.42, GATE_POST, 0.022).translate(0, 0.4, 0));
    // Iron straps holding the lintel to the posts.
    for (const sx of [-1, 1]) parts.push(box(0.06, 0.26, 0.44, IRON).translate(sx * 0.415, 0.38, 0));
  } else {
    parts.push(box(0.68, 0.05, 0.3, GATE_POST).translate(0, -0.475, 0));
  }
  return model(parts, { ground: null, dist: 0.2, strength: 0.8 });
}

/**
 * One door leaf for one gate cell, hinged on its left edge (x = 0) and reaching to x = 0.33.
 * A gate cell has two; the second is the same piece turned half round.
 */
export function gateLeaf(upper: boolean): Geo {
  const parts: Geo[] = [];
  const w = 0.328;
  // Three upright boards.
  for (let i = 0; i < 3; i++) {
    parts.push(box(w / 3 - 0.006, upper ? 0.82 : 0.95, 0.07, { c: i === 1 ? P.woodLight : P.wood, vary: 0.1, rough: 0.9 }).translate(w / 6 + (i * w) / 3, upper ? -0.09 : 0, 0));
  }
  // Iron strap across, with a stud at each board.
  parts.push(box(w, 0.075, 0.095, IRON).translate(w / 2, upper ? 0.02 : -0.12, 0));
  if (!upper) {
    // Ring handle near the meeting edge.
    parts.push(box(0.05, 0.11, 0.12, IRON).translate(w - 0.06, 0.17, 0));
  }
  return model(parts, { ground: null, dist: 0.15, strength: 0.7 });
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
