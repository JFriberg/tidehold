// What grows and lies on the rock: wind-bent pines, rowans, flax, boulders, ore outcrops, brimstone
// vents, and the small things underfoot. Also the things that fly and fall: arrows, tar, thrown stone.
// Everything stands on y = 0 unless it says otherwise.
import { type Geo, type Skin, ball, boulder, box, cone, cyl, ico, jitter, merge, mesh, model, prism, taper, topTint, tube } from './kit';
import { P } from './palette';

const BARK: Skin = { c: [P.trunk, P.trunkLight], rough: 1, vary: 0.1, smooth: false };
const X90 = Math.PI / 2;

/**
 * The trunk every tree here has, before the game scales it: `r` is its radius at chest height and
 * `h` the length of it that is stout enough to be worth sawing - three logs, each 0.8 thick and two
 * cells long. Up to two thirds of `h` the trunk stands nearly upright; from there to `h` it leans
 * `lean` downwind (the model's +x).
 */
export const TREE_TRUNK = { r: 0.39, h: 6, lean: 0.75 };
/**
 * The trees were drawn for a trunk of 5.5: every one is drawn out upwards by this much, so that the
 * stout part of the trunk is as long as the three logs it comes down as.
 */
const TALL = TREE_TRUNK.h / 5.5;
const tall = (parts: Geo[]): Geo[] => parts.map((g) => g.scale(1, TALL, 1));

/**
 * A tree is cut three ways from the same measures. `full` is the tree as it is seen from near. `far` is the
 * same trunk and the same pads cut coarse, a fifth of the triangles, for trees a long way from the camera:
 * the whole wood is in view when it is zoomed right out. `bare` is that coarse shape without its colours,
 * never seen at all: a tree throws its shadow from wherever the sun's shadow map reaches, which is most of
 * the wood, and the shadow needs no more than the outline.
 */
type Cut = 'full' | 'far' | 'bare';
const BARE: Skin = { c: 0x000000, rough: 1 };

/** A pad of needles: a low faceted dome, darker underneath. */
function pad(r: number, x: number, y: number, z: number, seed: number, light = false, cut: Cut = 'full'): Geo {
  if (cut === 'bare') return ball(r, BARE, 6, 3).scale(1, 0.4, 0.8).translate(x, y, z);
  const fine = cut === 'full';
  const g = ball(r, { c: [P.leafDark, light ? P.leafLight : P.leaf], rough: 1, smooth: false, vary: 0.1 }, fine ? 8 : 6, fine ? 5 : 3).scale(1, 0.4, 0.8);
  jitter(g, r * 0.09, seed);
  return topTint(g, P.leafLight, 0.3).translate(x, y, z);
}

/** How thick a trunk is along its length: stout for the three logs, then running out fast through the crown. */
const girth = (foot: number, top: number) => (t: number): number => (t < 0.72 ? foot - (foot - 0.3) * (t / 0.72) : 0.3 - (0.3 - top) * ((t - 0.72) / 0.28));

/** The foot of a big tree: a flare into the ground and three roots running out along it. */
function foot(skin: Skin, turn: number): Geo[] {
  const out: Geo[] = [cone(0.7, 1.1, 7, skin).translate(0, 0.5, 0)];
  for (let i = 0; i < 3; i++) {
    const a = turn + i * 2.1 + (i === 1 ? 0.3 : 0);
    out.push(tube([[0.26, 0.46, 0], [0.56, 0.2, 0.04], [0.86 + (i % 2) * 0.14, 0.0, 0.1]], (t) => 0.2 - t * 0.13, 5, skin, 4).rotateY(a));
  }
  return out;
}

/** A limb from the trunk out to where a pad of needles sits. */
const limb = (from: [number, number, number], to: [number, number, number], r: number, skin: Skin): Geo =>
  tube([from, [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2 + 0.12, (from[2] + to[2]) / 2], to], (t) => r * (1 - t * 0.6), 5, skin, 4);

/** A dead branch, broken off short, on the side the wind comes from. */
const snag = (y: number, len: number, z: number, skin: Skin): Geo =>
  tube([[0.1, y, 0], [-0.3 - len * 0.4, y + 0.26, z * 0.5], [-0.38 - len, y + 0.2, z]], (t) => 0.085 - t * 0.06, 4, skin, 4);

/**
 * A pine that has grown up in the wind: a stout bare trunk that stands for most of its height and
 * then bends away, with the needles in flat pads on the sheltered side. Two shapes, about 7.9 and
 * 8.2 m tall; the wind comes from -x. The crown is kept narrow and high so that what stands behind
 * the tree is still seen under it.
 */
export function pine(variant: number): Geo {
  return model(pineParts(variant, 'full'), { dist: 0.9, strength: 0.6, ground: null });
}

/** A pine as it is drawn a long way off: the same tree cut coarse (see Cut). */
export function pineFar(variant: number): Geo {
  return model(pineParts(variant, 'far'), { dist: 0.9, strength: 0.6, ground: null });
}

/** The bare shape of a pine: never seen, it only throws the tree's shadow (see Cut). */
export function pineShade(variant: number): Geo {
  return merge(pineParts(variant, 'bare'));
}

function pineParts(variant: number, cut: Cut): Geo[] {
  const parts: Geo[] = [];
  const bare = cut !== 'full';
  const sides = cut === 'full' ? 7 : cut === 'far' ? 5 : 4;
  const steps = cut === 'full' ? 12 : cut === 'far' ? 6 : 5;
  const skin = cut === 'bare' ? BARE : BARK;
  const p = (r: number, x: number, y: number, z: number, seed: number, light = false): Geo => pad(r, x, y, z, seed, light, cut);
  if (variant === 0) {
    parts.push(tube([[0, 0, 0], [0.03, 1.4, 0], [0.12, 2.8, 0.03], [0.34, 4.1, 0.07], [0.76, 5.4, 0.1], [1.24, 6.4, 0.1], [1.56, 7.0, 0.08]], girth(0.43, 0.06), sides, skin, steps));
    if (!bare) parts.push(...foot(BARK, 0.4));
    parts.push(p(1.72, 1.36, 4.42, 0.1, 3), p(1.46, 1.84, 5.3, -0.06, 5), p(1.14, 2.02, 6.1, 0.12, 7, true), p(0.8, 1.98, 6.78, 0.04, 9, true), p(0.46, 1.86, 7.24, 0.06, 11, true));
    if (!bare) {
      parts.push(limb([0.36, 4.1, 0.06], [1.3, 4.5, 0.1], 0.13, BARK), limb([0.8, 5.3, 0.1], [1.7, 5.36, -0.04], 0.1, BARK));
      parts.push(snag(2.7, 0.5, 0.14, BARK), snag(3.72, 0.26, -0.18, BARK));
    }
  } else {
    parts.push(tube([[0, 0, 0], [0.06, 1.5, 0.03], [0.1, 3.0, 0.02], [0.26, 4.4, -0.02], [0.58, 5.6, -0.08], [0.88, 6.7, -0.1], [1.04, 7.3, -0.1]], girth(0.42, 0.06), sides, skin, steps));
    if (!bare) parts.push(...foot(BARK, 1.3));
    // One long low limb that carries a pad of its own, well out downwind.
    if (!bare) parts.push(limb([0.2, 3.5, 0], [1.56, 4.12, 0.5], 0.15, BARK));
    parts.push(p(1.36, 1.76, 4.22, 0.56, 13), p(1.6, 0.96, 5.06, -0.1, 15), p(1.26, 1.34, 5.94, -0.04, 17, true), p(0.9, 1.36, 6.72, -0.12, 19, true), p(0.5, 1.22, 7.32, -0.1, 21, true));
    if (!bare) {
      parts.push(limb([0.6, 5.5, -0.08], [1.24, 5.9, -0.04], 0.1, BARK));
      parts.push(snag(2.3, 0.34, -0.2, BARK), snag(4.0, 0.44, 0.12, BARK));
    }
  }
  return tall(parts);
}

/**
 * A rowan grown old on the rock: a pale stout stem that forks high up, and a rust crown for the
 * autumn. About 7.5 m; it leans less than the pines and its crown is rounder.
 */
export function rowan(): Geo {
  return model(rowanParts('full'), { dist: 0.9, strength: 0.6, ground: null });
}

/** The rowan as it is drawn a long way off: the same tree cut coarse (see Cut). */
export function rowanFar(): Geo {
  return model(rowanParts('far'), { dist: 0.9, strength: 0.6, ground: null });
}

/** The bare shape of the rowan: never seen, it only throws the tree's shadow (see Cut). */
export function rowanShade(): Geo {
  return merge(rowanParts('bare'));
}

function rowanParts(cut: Cut): Geo[] {
  const bare = cut !== 'full';
  const stem: Skin = cut === 'bare' ? BARE : { c: [0x7d766b, P.birch], rough: 1, vary: 0.08, smooth: false };
  const leafy = (r: number, x: number, y: number, z: number, seed: number, light: boolean): Geo => {
    if (cut === 'bare') return ball(r, BARE, 6, 3).scale(1, 0.72, 0.9).translate(x, y, z);
    const fine = cut === 'full';
    const g = ball(r, { c: [0x8a3f22, light ? P.rowanLight : P.rowan], rough: 1, smooth: false, vary: 0.12 }, fine ? 8 : 6, fine ? 5 : 3).scale(1, 0.72, 0.9);
    jitter(g, r * 0.11, seed);
    return g.translate(x, y, z);
  };
  const parts: Geo[] = [
    tube([[0, 0, 0], [0.02, 1.5, 0.02], [0.08, 3.0, 0.0], [0.26, 4.4, -0.04], [0.6, 5.5, -0.06], [0.84, 6.1, -0.04]], girth(0.4, 0.09), cut === 'full' ? 7 : cut === 'far' ? 5 : 4, stem, cut === 'full' ? 11 : cut === 'far' ? 6 : 5),
    ...(bare ? [] : foot(stem, 2.2)),
    // The fork: one limb carries on downwind, one goes back up into the wind.
    ...(bare ? [] : [limb([0.24, 4.3, -0.04], [-0.7, 5.3, 0.3], 0.16, stem), limb([0.4, 4.9, -0.05], [1.5, 5.5, -0.3], 0.14, stem)]),
    leafy(1.45, 0.86, 5.86, -0.08, 21, false),
    leafy(1.12, -0.7, 5.5, 0.32, 23, false),
    leafy(1.16, 1.84, 5.46, -0.34, 25, true),
    leafy(0.95, 0.3, 6.56, 0.18, 27, true),
    // Bark that has split dark near the foot, as old rowan does.
    ...(bare ? [] : [snag(3.1, 0.3, 0.16, stem)]),
  ];
  return tall(parts);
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
export function sparkMote(glow = 2.8): Geo {
  return model([ico(1, 1, { c: [P.wardLight, 0xffffff], glow, rough: 1 }).scale(0.7, 0.7, 1.5)], false);
}

/**
 * One of the fallen, waiting by the beacon's lamp: a pale wisp, head first, with a tail that thins away
 * behind it. It flies along +z; about half a metre long. Its own light, so it reads by day and at night.
 */
export function spiritWisp(): Geo {
  // (Lit, but not so much that the bloom rounds head and tail off into one white ball.)
  const skin: Skin = { c: [0x86c8f5, 0xe2f4ff], glow: 0.62, rough: 1, smooth: true };
  const head = ball(0.115, skin, 8, 6).scale(0.86, 0.86, 1.08).translate(0, 0, 0.1);
  // The tail: a cone with its point trailing, a little bent, so that a ring of them does not look like darts.
  const tail = cone(0.094, 0.46, 6, { ...skin, glow: 0.34 }).rotateX(-Math.PI / 2).translate(0, 0, -0.16);
  const wisp = merge([head, tail]);
  // (Bent in the flat: the far end of the tail swings out.)
  const pos = wisp.getAttribute('position');
  for (let i = 0; i < pos.count; i++) {
    const z = pos.getZ(i);
    if (z < 0) pos.setX(i, pos.getX(i) + z * z * 0.7);
  }
  pos.needsUpdate = true;
  wisp.computeVertexNormals();
  return model([wisp], false);
}

/**
 * The mark that hangs over something the keeper pointed at - this tree, that boulder, the block lying
 * there: a small pennon on a pin, point down. One accent colour, lit, so it is found at a glance.
 */
export function orderMark(): Geo {
  // (Lit only a little: brighter than this the bloom washes pin and pennon out to one white dart.)
  const pin: Skin = { c: 0xf2e2b0, glow: 0.28, rough: 0.6 };
  const flag: Skin = { c: [0x3fc765, 0x8cf29a], glow: 0.42, rough: 0.8 };
  return model([
    cone(0.085, 0.3, 4, pin).rotateX(Math.PI).translate(0, 0.15, 0),
    cyl(0.018, 0.018, 0.42, 4, pin).translate(0, 0.5, 0),
    prism([[0, 0], [0.34, 0.1], [0, 0.2]], 0.02, flag).translate(0.012, 0.5, -0.01),
  ], false);
}

/**
 * A peg that stakes out a place of work: a short squared stake driven into the ground, with a strip of
 * cloth knotted round its head. Pale all over - the view tints it, a colour for every area - and lit a
 * little, so that the row of them reads as a line on the ground from far off.
 */
export function areaPeg(): Geo {
  const wood: Skin = { c: [0xd9d2c0, 0xf2ecdc], rough: 0.9, glow: 0.1 };
  const cloth: Skin = { c: [0xf4f0e6, 0xffffff], rough: 0.8, glow: 0.3 };
  return model([
    taper(box(0.09, 0.56, 0.09, wood, 0.012), 0.72).translate(0, 0.28, 0),
    box(0.13, 0.07, 0.13, cloth, 0.012).translate(0, 0.47, 0),
    prism([[0, 0], [0.26, 0.05], [0.2, 0.11], [0.3, 0.17], [0, 0.14]], 0.016, cloth).translate(0.06, 0.4, -0.008),
  ], false);
}

/**
 * A rock that has come loose - a boulder whose ground was dug away, or one of the pieces it broke
 * into. One unit in radius, and pale all over (the view tints it: grey stone, rusty ore, yellow
 * brimstone). It has rolled, so it bears no moss; one flank is the brighter stone of a fresh break.
 */
export function fallenRock(): Geo {
  const body = boulder(1.95, 1.62, 1.8, 11, 311, { c: [0x8e8a84, 0xb9b4ab], rough: 0.97, vary: 0.12 });
  // The break: faces that look one way (down one flank) are fresher and paler.
  const col = body.getAttribute('color');
  const nor = body.getAttribute('normal');
  const a = col.array as Float32Array;
  const bx = 0.74, by = 0.2, bz = 0.64;
  for (let i = 0; i < col.count; i++) {
    const k = 0.75 * Math.pow(Math.max(0, nor.getX(i) * bx + nor.getY(i) * by + nor.getZ(i) * bz), 2.2);
    for (let j = 0; j < 3; j++) a[i * 3 + j] += (0.93 - a[i * 3 + j]) * k;
  }
  return model([body], false);
}

/** The stone a catapult throws: one unit in radius. */
export function shotStone(): Geo {
  return model([boulder(1.9, 1.7, 1.8, 12, 207, { c: [P.rockDark, P.rockLight], rough: 0.96, vary: 0.12 })], false);
}
