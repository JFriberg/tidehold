// What grows and lies on the rock: wind-bent pines, rowans, flax, boulders, ore outcrops, brimstone
// vents, and the small things underfoot. Also the things that fly and fall: arrows, tar, thrown stone.
// Everything stands on y = 0 unless it says otherwise.
import { type Geo, type Skin, ball, boulder, box, cone, cyl, ico, jitter, mesh, model, topTint, tube } from './kit';
import { P } from './palette';

const BARK: Skin = { c: [P.trunk, P.trunkLight], rough: 1, vary: 0.1 };
const X90 = Math.PI / 2;

/** A pad of needles: a low faceted dome, darker underneath. */
function pad(r: number, x: number, y: number, z: number, seed: number, light = false): Geo {
  const g = ball(r, { c: [P.leafDark, light ? P.leafLight : P.leaf], rough: 1, smooth: false, vary: 0.1 }, 7, 4).scale(1, 0.42, 0.82);
  jitter(g, r * 0.1, seed);
  return topTint(g, P.leafLight, 0.3).translate(x, y, z);
}

/**
 * A pine that has grown up in the wind: the trunk leans and the needles sit in flat pads on the
 * sheltered side. Two shapes. About 2.7 m tall; the wind comes from -x.
 */
export function pine(variant: number): Geo {
  const parts: Geo[] = [];
  if (variant === 0) {
    parts.push(tube([[0, 0, 0], [0.04, 0.7, 0], [0.2, 1.45, 0.03], [0.5, 2.2, 0.06]], (t) => 0.17 - t * 0.12, 6, BARK, 7));
    parts.push(cone(0.26, 0.2, 6, BARK).translate(0, 0.08, 0));
    parts.push(pad(0.8, 0.5, 1.35, 0.05, 3), pad(0.68, 0.72, 1.82, -0.02, 5), pad(0.52, 0.82, 2.26, 0.08, 7, true), pad(0.3, 0.86, 2.56, 0.04, 9, true));
    // A dead snag on the windward side.
    parts.push(tube([[0.08, 1.0, 0], [-0.2, 1.22, 0.05], [-0.42, 1.2, 0.1]], (t) => 0.04 - t * 0.03, 4, BARK, 3));
  } else {
    parts.push(tube([[0, 0, 0], [0.1, 0.8, 0.04], [0.16, 1.7, 0.0], [0.34, 2.6, -0.05]], (t) => 0.16 - t * 0.11, 6, BARK, 7));
    parts.push(cone(0.25, 0.2, 6, BARK).translate(0, 0.08, 0));
    parts.push(tube([[0.12, 1.1, 0.02], [0.5, 1.4, 0.2], [0.8, 1.52, 0.34]], (t) => 0.06 - t * 0.035, 4, BARK, 3));
    parts.push(pad(0.6, 0.78, 1.6, 0.34, 13), pad(0.72, 0.42, 2.1, -0.06, 15), pad(0.56, 0.58, 2.55, -0.04, 17, true), pad(0.34, 0.6, 2.9, -0.06, 19, true));
  }
  return model(parts, { dist: 0.5, strength: 0.6, ground: null });
}

/** A rowan: pale forked stem and a small round crown turned rust for the autumn. About 2 m. */
export function rowan(): Geo {
  const stem: Skin = { c: [0x8b8478, P.birch], rough: 1, vary: 0.08 };
  const leafy = (r: number, x: number, y: number, z: number, seed: number, light: boolean): Geo => {
    const g = ball(r, { c: [0x8a3f22, light ? P.rowanLight : P.rowan], rough: 1, smooth: false, vary: 0.12 }, 7, 5).scale(1, 0.8, 1);
    jitter(g, r * 0.12, seed);
    return g.translate(x, y, z);
  };
  return model(
    [
      tube([[0, 0, 0], [0.03, 0.6, 0.02], [-0.06, 1.2, 0.0]], (t) => 0.085 - t * 0.04, 5, stem, 4),
      tube([[0.02, 0.7, 0.01], [0.24, 1.1, 0.1], [0.34, 1.45, 0.12]], (t) => 0.05 - t * 0.02, 4, stem, 3),
      leafy(0.5, -0.1, 1.55, -0.02, 21, false),
      leafy(0.42, 0.36, 1.68, 0.14, 23, true),
      leafy(0.36, 0.06, 1.95, 0.06, 25, true),
    ],
    { dist: 0.45, strength: 0.6, ground: null },
  );
}

/** A boulder with a smaller one against it, moss on top. About a metre across. */
export function rock(variant: number): Geo {
  const seed = 71 + variant * 29;
  const skin: Skin = { c: [P.rockDark, P.rock], rough: 0.97, vary: 0.1 };
  const big = boulder(0.95, 0.72, 0.85, 10, seed, skin).translate(0, 0.3, 0);
  const small = boulder(0.5, 0.36, 0.46, 8, seed + 5, { c: P.rockLight, rough: 0.97, vary: 0.1 }).translate(variant === 1 ? -0.42 : 0.4, 0.14, variant === 2 ? -0.3 : 0.28);
  topTint(big, P.moss, 0.55, 2.2);
  topTint(small, P.moss, 0.3, 2.2);
  return model([big, small], { dist: 0.35, strength: 0.7 });
}

/** Ore: dark rock with rust-red seams of metal that catch the light. */
export function oreRock(): Geo {
  const parts: Geo[] = [boulder(0.9, 0.62, 0.8, 10, 131, { c: [0x3f3a3c, P.rockDark], rough: 0.95, vary: 0.1 }).translate(0, 0.26, 0)];
  const lumps: [number, number, number, number][] = [[0.2, 0.5, 0.14, 0.2], [-0.22, 0.44, -0.1, 0.17], [0.02, 0.36, 0.34, 0.15], [-0.3, 0.26, 0.24, 0.13], [0.34, 0.3, -0.2, 0.14]];
  lumps.forEach(([x, y, z, r], i) => {
    parts.push(jitter(ico(r, 0, { c: P.ore, rough: 0.55, metal: 0.45, vary: 0.18 }), r * 0.25, 140 + i).translate(x, y, z));
    parts.push(ico(r * 0.3, 0, { c: P.oreGlint, rough: 0.35, metal: 0.6, glow: 0.7 }).translate(x * 1.12, y + r * 0.62, z * 1.12));
  });
  return model(parts, { dist: 0.3, strength: 0.7 });
}

/**
 * A brimstone vent: a low cracked mound of dark rock round a black mouth, crusted with yellow.
 * It only marks the place - the brimstone itself lies in the rock underneath.
 */
export function vent(): Geo {
  const parts: Geo[] = [];
  const dark: Skin = { c: [0x3b3a36, 0x5a584c], rough: 0.97, vary: 0.1 };
  // Three slabs leaning together round the mouth.
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + 0.4;
    const slab = boulder(0.52, 0.3, 0.42, 7, 151 + i * 9, dark).rotateZ(0.32).rotateY(-a);
    parts.push(slab.translate(Math.cos(a) * 0.24, 0.1, Math.sin(a) * 0.24));
  }
  parts.push(cyl(0.13, 0.16, 0.02, 7, { c: 0x141210, rough: 1 }).translate(0, 0.19, 0));
  // The crust: thick at the mouth, thinning outwards.
  const lumps: [number, number, number, number][] = [
    [0.13, 0.25, 0.05, 0.075], [-0.1, 0.25, 0.1, 0.07], [-0.04, 0.24, -0.14, 0.068], [0.16, 0.2, -0.11, 0.05],
    [-0.2, 0.19, -0.03, 0.05], [0.05, 0.21, 0.19, 0.055], [0.33, 0.1, 0.12, 0.04], [-0.3, 0.09, 0.22, 0.045], [0.0, 0.08, -0.36, 0.04],
  ];
  lumps.forEach(([x, y, z, r], i) => {
    const g = ico(r, 0, { c: i % 3 === 0 ? P.brimLight : P.brim, rough: 0.6, vary: 0.14, glow: i < 3 ? 0.55 : 0.3 });
    parts.push(jitter(g, r * 0.2, 170 + i).scale(1, i < 3 ? 1.5 : 0.9, 1).translate(x, y, z));
  });
  // A stain of yellow on the ground around it.
  parts.push(cyl(0.44, 0.47, 0.012, 9, { c: P.brimDark, rough: 1 }).translate(0, 0.006, 0));
  return model(parts, { dist: 0.3, strength: 0.7 });
}

/**
 * Flax: a stand of thin stalks with small blue flowers at the top - the only blue thing that grows
 * on the rock. About 0.7 m tall. `variant` 0 and 1 are two stands; 2 is one that has been half cut.
 */
export function flaxPlant(variant: number): Geo {
  const parts: Geo[] = [];
  let k = 977 + variant * 131;
  const r = (): number => {
    k = (k * 16807) % 2147483647;
    return k / 2147483647;
  };
  const n = variant === 2 ? 9 : 17;
  for (let i = 0; i < n; i++) {
    const a = r() * Math.PI * 2;
    const d = Math.sqrt(r()) * 0.3;
    const x = Math.cos(a) * d, z = Math.sin(a) * d;
    const h = (variant === 2 && i % 2 ? 0.22 : 0.52) + r() * 0.2;
    const lx = (r() - 0.5) * 0.12 + 0.05, lz = (r() - 0.5) * 0.12;
    const turn = r() * Math.PI;
    for (const g of blade(x, z, h, 0.02, turn, P.flax, P.flaxDark)) parts.push(skewTo(g, lx / h, lz / h));
    if (h > 0.4) {
      // A flower or two at the tip.
      const fx = x + lx, fz = z + lz;
      parts.push(ico(0.036 + r() * 0.012, 0, { c: P.flaxFlower, rough: 1, vary: 0.12 }).scale(1, 0.6, 1).translate(fx, h + 0.01, fz));
      if (r() > 0.5) parts.push(ico(0.024, 0, { c: 0xa9bdf0, rough: 1 }).scale(1, 0.6, 1).translate(fx + 0.04, h - 0.05, fz - 0.03));
    } else parts.push(ico(0.014, 0, { c: P.linen, rough: 1 }).translate(x + lx, h, z + lz));
  }
  return model(parts, false);
}

/** Lean a piece over: every point moves sideways in proportion to its height. */
function skewTo(g: Geo, kx: number, kz: number): Geo {
  const p = g.getAttribute('position');
  for (let i = 0; i < p.count; i++) p.setXYZ(i, p.getX(i) + p.getY(i) * kx, p.getY(i), p.getZ(i) + p.getY(i) * kz);
  return g;
}

/** Loose lumps of ore lying where a lode has been laid open. Flat: it does not stand in anyone's way. */
export function oreLumps(): Geo {
  const parts: Geo[] = [];
  const spots: [number, number, number][] = [[-0.26, 0.2, 0.1], [0.22, 0.26, 0.085], [0.05, -0.24, 0.11], [-0.3, -0.22, 0.07], [0.31, -0.1, 0.075], [-0.02, 0.05, 0.09]];
  spots.forEach(([x, z, sz], i) => {
    parts.push(jitter(ico(sz, 0, { c: P.ore, rough: 0.6, metal: 0.4, vary: 0.18 }), sz * 0.22, 240 + i).scale(1, 0.62, 1).translate(x, sz * 0.4, z));
    if (i % 2 === 0) parts.push(ico(sz * 0.3, 0, { c: P.oreGlint, rough: 0.35, metal: 0.6, glow: 0.7 }).translate(x + sz * 0.3, sz * 0.75, z));
  });
  return model(parts, false);
}

/** Brimstone laid open: a crust of yellow crystals. Flat, like the ore. */
export function brimCrystals(): Geo {
  const parts: Geo[] = [];
  const spots: [number, number, number][] = [[-0.24, 0.22, 0.09], [0.2, 0.25, 0.075], [0.08, -0.2, 0.1], [-0.28, -0.2, 0.065], [0.3, -0.06, 0.07], [0.0, 0.04, 0.08], [-0.08, -0.36, 0.05]];
  spots.forEach(([x, z, sz], i) => {
    const g = ico(sz, 0, { c: i % 3 === 0 ? P.brimLight : P.brim, rough: 0.6, vary: 0.15, glow: 0.4 });
    parts.push(jitter(g, sz * 0.2, 260 + i).scale(0.85, 1.2 + (i % 2) * 0.5, 0.85).translate(x, sz * 0.5, z));
  });
  return model(parts, false);
}

/** A blade of grass as a thin triangle seen from both sides. */
function blade(x: number, z: number, h: number, lean: number, turn: number, tip: number, base: number): Geo[] {
  const w = 0.035;
  const c = Math.cos(turn), s = Math.sin(turn);
  const ax = x - c * w, az = z - s * w, bx = x + c * w, bz = z + s * w;
  const tx = x - s * lean, tz = z + c * lean;
  const front = mesh([ax, 0, az, bx, 0, bz, tx, h, tz], { c: [base, tip], rough: 1 });
  const back = mesh([bx, 0, bz, ax, 0, az, tx, h, tz], { c: [base, tip], rough: 1 });
  // Lit from above whichever way the blade faces.
  for (const g of [front, back]) {
    const n = g.getAttribute('normal');
    for (let i = 0; i < n.count; i++) n.setXYZ(i, 0, 1, 0);
  }
  return [front, back];
}

function blades(n: number, seed: number, tip: number, base: number, height: number): Geo[] {
  const out: Geo[] = [];
  let k = seed;
  const r = (): number => {
    k = (k * 16807) % 2147483647;
    return k / 2147483647;
  };
  for (let i = 0; i < n; i++) {
    const a = r() * Math.PI * 2;
    const d = r() * 0.12;
    out.push(...blade(Math.cos(a) * d, Math.sin(a) * d, height * (0.6 + r() * 0.5), 0.05 + r() * 0.08, r() * Math.PI, tip, base));
  }
  return out;
}

/** Small things on the turf. 0: grass tuft, 1: heather in flower, 2: tall dry grass. */
export function tuft(variant: number): Geo {
  if (variant === 1) {
    const parts = blades(5, 77, 0x6f8a52, P.grassDark, 0.2);
    for (const [x, y, z] of [[0.05, 0.17, 0.02], [-0.06, 0.14, 0.05], [0.0, 0.2, -0.05], [-0.03, 0.11, -0.08], [0.08, 0.12, -0.03]] as const) {
      parts.push(ico(0.034, 0, { c: P.heather, rough: 1, vary: 0.15 }).translate(x, y, z));
    }
    return model(parts, false);
  }
  if (variant === 2) return model(blades(6, 131, 0xc9c283, P.grass, 0.36), false);
  return model(blades(6, 31, P.grassLight, P.grassDark, 0.24), false);
}

/** A few pebbles. */
export function pebbles(): Geo {
  return model(
    [
      ico(0.07, 0, { c: P.rock, rough: 1, vary: 0.14 }).scale(1.2, 0.6, 1).translate(0.05, 0.03, 0.0),
      ico(0.05, 0, { c: P.rockLight, rough: 1, vary: 0.14 }).scale(1, 0.6, 1.2).translate(-0.09, 0.02, 0.07),
      ico(0.035, 0, { c: P.rock, rough: 1, vary: 0.14 }).translate(0.0, 0.015, -0.11),
    ],
    false,
  );
}

/** An arrow lying along z with its head at +z, half a metre long. A bolt is the same, larger. */
export function arrow(): Geo {
  const parts: Geo[] = [cyl(0.011, 0.011, 0.44, 5, { c: P.woodLight, rough: 0.9 }).rotateX(X90), cone(0.026, 0.09, 5, { c: P.steel, rough: 0.4, metal: 0.6 }).rotateX(X90).translate(0, 0, 0.26)];
  for (let i = 0; i < 3; i++) parts.push(box(0.003, 0.04, 0.09, { c: P.cream, rough: 1 }).translate(0, 0.025, 0).rotateZ((i * Math.PI * 2) / 3).translate(0, 0, -0.17));
  return model(parts, false);
}

/** A ball of tar, one unit in radius, lit from inside. */
export function tarBall(): Geo {
  const parts: Geo[] = [ico(0.82, 1, { c: P.tar, rough: 0.3, vary: 0.2 })];
  for (const [x, y, z] of [[1, 0.2, 0.1], [-0.7, 0.6, 0.3], [0.1, -0.9, 0.4], [0.2, 0.5, -0.85], [-0.4, -0.3, -0.85], [-0.2, 0.1, 0.97]] as const) {
    const l = Math.hypot(x, y, z);
    parts.push(ico(0.34, 0, { c: P.tarGlow, glow: 2.6, rough: 1 }).translate((x / l) * 0.62, (y / l) * 0.62, (z / l) * 0.62));
  }
  return model(parts, false);
}

/** What a spark ward throws: a mote of pale light, one unit in radius, longer than it is wide. */
export function sparkMote(): Geo {
  return model([ico(1, 1, { c: [P.wardLight, 0xffffff], glow: 2.8, rough: 1 }).scale(0.7, 0.7, 1.5)], false);
}

/** The stone a catapult throws: one unit in radius. */
export function shotStone(): Geo {
  return model([boulder(1.9, 1.7, 1.8, 12, 207, { c: [P.rockDark, P.rockLight], rough: 0.96, vary: 0.12 })], false);
}
