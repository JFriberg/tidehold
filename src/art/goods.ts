// What lies in a store, so that a yard can be read at a glance: what is there, and how much.
//
// What has been carried to a building site or a workshop and waits there is shown as one small heap
// for each material, at five sizes from a first armful to plenty. Every such heap stands on the
// origin and fits a 0.8 x 0.8 footprint. Kinds are told apart by shape first (stacked, coiled,
// heaped, standing) and colour second.
//
// The same materials lying loose on the ground (dropped, dug out with no store to take them, or
// spilled from a smashed stockpile) are not stacked: they lie as they fell, at three sizes.
//
// A stockpile is a stack two cells square and two high for one material (the second half of this
// file): a timber staging with a post at each corner, and on it the goods at their true size -
// whole logs, long dressed blocks, a bin of gravel - counted out one by one wherever they can be.
import { LOG, PILE_CAPS } from '../sim/config';

/**
 * The ten materials: what is gathered, made and built with. Weapons and lamps are kept in stores
 * too, but they are drawn from their own models (see arms.ts), not as heaps.
 */
export type Mat = 'wood' | 'logs' | 'stone' | 'iron' | 'rope' | 'brim' | 'glass' | 'gravel' | 'ore' | 'flax';
type ResKind = Mat;
import { Convex, type Geo, type Skin, ball, boulder, box, cone, cyl, ico, lathe, mesh, model, rnd, taper, torus, tube } from './kit';

/** How many sizes a heap in a store comes in. */
export const FILL_LEVELS = 5;
import { P } from './palette';

const X90 = Math.PI / 2;
const IRON: Skin = { c: P.iron, rough: 0.5, metal: 0.6, vary: 0.06 };
const IRON_D: Skin = { c: P.ironDark, rough: 0.5, metal: 0.55, vary: 0.05 };

/** Sawn planks, stacked criss-cross with a batten between the layers. */
function planks(level: number): Geo[] {
  const r = rnd(41 + level);
  const out: Geo[] = [];
  const layers = [1, 3, 5, 7, 9][level];
  for (let l = 0; l < layers; l++) {
    const turn = l % 2 ? X90 : 0;
    const n = l === layers - 1 && level > 0 ? 3 : level === 0 ? 2 : 4;
    for (let i = 0; i < n; i++) {
      const b = box(0.76 - r() * 0.05, 0.05, 0.168, { c: [P.woodLight, P.endGrain], rough: 0.9, vary: 0.12 }, 0.006);
      out.push(b.translate((r() - 0.5) * 0.03, 0.025 + l * 0.056, -0.285 + i * 0.19 + (r() - 0.5) * 0.012).rotateY(turn));
    }
  }
  // One board left leaning on the stack.
  if (level === 4) out.push(box(0.7, 0.05, 0.168, { c: P.woodLight, rough: 0.9, vary: 0.12 }, 0.006).rotateZ(0.66).translate(0.44, 0.24, 0.12));
  return out;
}

/** Logs, bark on, laid in a pyramid and chocked. */
function logs(level: number): Geo[] {
  const r = rnd(53 + level);
  const out: Geo[] = [];
  const rows = [[2], [4], [4, 3], [4, 3, 2], [4, 3, 2, 1]][level];
  const rad = 0.098;
  rows.forEach((n, row) => {
    for (let i = 0; i < n; i++) {
      const x = (i - (n - 1) / 2) * rad * 2.02;
      const y = rad + row * rad * 1.74;
      const len = 0.74 - r() * 0.08;
      const z = (r() - 0.5) * 0.04;
      out.push(cyl(rad, rad * (0.9 + r() * 0.1), len, 7, { c: [P.trunk, P.trunkLight], rough: 1, vary: 0.1 }, true).rotateX(X90).translate(x, y, z));
      for (const e of [-1, 1]) out.push(cyl(rad * 0.93, rad * 0.93, 0.004, 7, { c: P.endGrain, rough: 1, vary: 0.08 }).rotateX(X90).translate(x, y, z + (e * len) / 2));
    }
  });
  const half = ((rows[0] - 1) / 2) * rad * 2.02 + rad;
  for (const e of [-1, 1]) out.push(box(0.07, 0.07, 0.3, { c: P.woodDark, rough: 0.9 }).rotateZ(e * 0.5).translate(e * (half + 0.01), 0.03, 0));
  return out;
}

/** Cut stone: squared blocks, laid in courses, the top one askew. */
function stone(level: number): Geo[] {
  const r = rnd(67 + level);
  const out: Geo[] = [];
  const courses = [[1], [3], [4, 2], [4, 4], [4, 4, 3]][level];
  courses.forEach((n, course) => {
    const spots: [number, number][] = [[-0.19, -0.19], [0.19, 0.19], [0.19, -0.19], [-0.19, 0.19]];
    for (let i = 0; i < n; i++) {
      const [x, z] = spots[i];
      const b = boulder(0.36, 0.235, 0.36, 2, 600 + course * 9 + i + level * 31, { c: [P.stoneDark, P.stoneLight], rough: 0.97, vary: 0.1 });
      out.push(b.rotateY((r() - 0.5) * (course === courses.length - 1 ? 0.5 : 0.12)).translate(x + (r() - 0.5) * 0.02, 0.118 + course * 0.238, z + (r() - 0.5) * 0.02));
    }
  });
  return out;
}

/** Iron: bars cast with a taper, stacked crosswise in a small tight pile. */
function iron(level: number): Geo[] {
  const out: Geo[] = [];
  const layers = [1, 2, 3, 4, 5][level];
  for (let l = 0; l < layers; l++) {
    const n = Math.max(1, (level === 0 ? 2 : level === 1 ? 3 : 4) - Math.floor(l / 2));
    const turn = l % 2 ? X90 : 0;
    for (let i = 0; i < n; i++) {
      const bar = taper(box(0.5, 0.075, 0.115, IRON, 0.01), 0.82);
      out.push(bar.translate(0, 0.038 + l * 0.078, (i - (n - 1) / 2) * 0.14).rotateY(turn));
    }
  }
  return out;
}

/** Rope: coils laid flat one on another, a tail hanging from the top one. */
function rope(level: number): Geo[] {
  const out: Geo[] = [];
  const stacks: [number, number, number][][] = [
    [[0, 0, 1]],
    [[-0.17, -0.06, 2], [0.19, 0.1, 1]],
    [[-0.19, -0.16, 3], [0.2, -0.1, 2], [0.0, 0.22, 1]],
    [[-0.2, -0.19, 3], [0.2, -0.18, 3], [-0.19, 0.2, 2], [0.2, 0.21, 2]],
    [[-0.2, -0.19, 4], [0.2, -0.18, 3], [-0.19, 0.2, 3], [0.2, 0.21, 4]],
  ];
  for (const [x, z, n] of stacks[level]) {
    for (let i = 0; i < n; i++) out.push(torus(0.15 - (i % 2) * 0.008, 0.036, 10, 5, { c: i % 2 ? P.linen : P.rope, rough: 1, vary: 0.05 }).rotateY(i * 0.9).translate(x, 0.036 + i * 0.066, z));
    out.push(tube([[x + 0.15, n * 0.066 - 0.03, z], [x + 0.22, n * 0.066 - 0.07, z + 0.05], [x + 0.24, 0.015, z + 0.1]], 0.017, 4, { c: P.rope, rough: 1 }, 4));
  }
  return out;
}

/** Brimstone: yellow crystals heaped in an open crate, standing well above its sides when full. */
function brim(level: number): Geo[] {
  const r = rnd(83 + level);
  const out: Geo[] = [];
  const crate: Skin = { c: P.woodDark, rough: 0.9, vary: 0.08 };
  out.push(box(0.74, 0.03, 0.74, crate).translate(0, 0.015, 0));
  for (const s of [-1, 1]) {
    out.push(box(0.74, 0.2, 0.035, crate).translate(0, 0.1, s * 0.352));
    out.push(box(0.035, 0.2, 0.74, crate).translate(s * 0.352, 0.1, 0));
  }
  const n = [4, 8, 11, 15, 18][level];
  const top = [0.1, 0.18, 0.26, 0.34, 0.42][level];
  for (let i = 0; i < n; i++) {
    const a = r() * Math.PI * 2;
    const d = Math.sqrt(r()) * 0.27;
    const y = 0.06 + (1 - d / 0.3) * top * (0.55 + r() * 0.45);
    const sz = 0.075 + r() * 0.05;
    const hue = r();
    out.push(
      ico(sz, 0, { c: hue > 0.8 ? P.brimDark : hue > 0.4 ? P.brim : P.brimLight, rough: 0.6, vary: 0.12, glow: hue > 0.8 ? 0 : 0.3 })
        .scale(0.85, 1.25 + r() * 0.5, 0.85)
        .rotateZ((r() - 0.5) * 0.9)
        .rotateY(a)
        .translate(Math.cos(a) * d, y, Math.sin(a) * d),
    );
  }
  return out;
}

/** Brimglass: lenses in iron hoops, standing on edge in a slotted rack, lit from inside. */
function glass(level: number): Geo[] {
  const out: Geo[] = [];
  const rack: Skin = { c: P.woodTar, rough: 0.9, vary: 0.08 };
  for (const z of [-0.2, 0.2]) {
    out.push(box(0.78, 0.07, 0.07, rack).translate(0, 0.035, z));
    out.push(box(0.78, 0.045, 0.045, rack).translate(0, 0.2, z * 1.45));
    for (const x of [-0.36, 0.36]) out.push(box(0.05, 0.22, 0.05, rack).translate(x, 0.11, z * 1.45));
  }
  const n = [1, 2, 3, 5, 6][level];
  for (let i = 0; i < n; i++) {
    const x = -0.3 + i * 0.12 + (n < 6 ? (6 - n) * 0.06 : 0);
    out.push(torus(0.185, 0.022, 12, 4, IRON_D).rotateZ(X90).translate(x, 0.24, 0));
    const lens = lathe([[0, 0.03], [0.1, 0.022], [0.17, 0.0]], 10, { c: [P.wardLight, 0xffffff], glow: 1.3, rough: 0.4, smooth: false }, 'none');
    out.push(lens.clone().rotateZ(-X90).translate(x, 0.24, 0), lens.rotateZ(X90).translate(x, 0.24, 0));
  }
  return out;
}

/** Gravel: broken rock as it comes out of the diggings, heaped. Grey like the rock it was, and nothing in it square. */
function gravel(level: number): Geo[] {
  const r = rnd(109 + level);
  const k = [0.45, 0.6, 0.75, 0.9, 1][level];
  // A low dark mound, and on it the broken pieces that make it gravel and not a boulder.
  const out: Geo[] = [ball(0.38, { c: [P.rockDark, P.rock], rough: 1, smooth: false, vary: 0.14 }, 8, 4).scale(k, 0.5 * k, 0.94 * k).translate(0, 0.01, 0)];
  const n = [6, 9, 12, 15, 18][level];
  for (let i = 0; i < n; i++) {
    const a = r() * Math.PI * 2;
    const d = Math.sqrt(r()) * 0.34 * k;
    const sz = 0.055 + r() * 0.05;
    const up = Math.max(0, 1 - d / (0.38 * k));
    out.push(
      boulder(sz * 2.2, sz * 1.4, sz * 1.8, 5, 120 + level * 37 + i, { c: mix(P.rock, P.rockLight, r()), rough: 1, vary: 0.14 })
        .rotateY(a * 3)
        .translate(Math.cos(a) * d, 0.03 + up * 0.2 * k, Math.sin(a) * d),
    );
  }
  return out;
}

/** Ore: rust-red lumps with a glint, heaped loose. */
function ore(level: number): Geo[] {
  const r = rnd(97 + level);
  const out: Geo[] = [];
  const n = [3, 6, 9, 12, 15][level];
  const top = [0.08, 0.16, 0.24, 0.32, 0.4][level];
  for (let i = 0; i < n; i++) {
    const a = r() * Math.PI * 2;
    const d = Math.sqrt(r()) * 0.3;
    const sz = 0.1 + r() * 0.05;
    out.push(
      ico(sz, 0, { c: P.ore, rough: 0.7, metal: 0.3, vary: 0.16 })
        .scale(1.15, 0.8, 1)
        .rotateY(a * 2)
        .translate(Math.cos(a) * d, sz * 0.6 + (1 - d / 0.33) * top * r(), Math.sin(a) * d),
    );
    if (i % 3 === 0) out.push(ico(0.035, 0, { c: P.oreGlint, rough: 0.4, metal: 0.6, glow: 0.5 }).translate(Math.cos(a) * d * 0.8, sz * 1.2 + (1 - d / 0.33) * top, Math.sin(a) * d * 0.8));
  }
  return out;
}

/** Flax: tied sheaves stood on end, leaning together, flowers still on them. */
function flax(level: number): Geo[] {
  const out: Geo[] = [];
  const spots: [number, number][][] = [
    [[0, 0]],
    [[-0.14, -0.05], [0.15, 0.06]],
    [[-0.15, -0.08], [0.15, -0.06], [0, 0.17]],
    [[-0.19, -0.17], [0.19, -0.17], [-0.19, 0.19], [0.19, 0.19]],
    [[-0.2, -0.18], [0.2, -0.18], [-0.2, 0.2], [0.2, 0.2], [0, 0]],
  ];
  spots[level].forEach(([x, z], k) => {
    const n = 7;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + k;
      const top = 0.56 + ((i * 7 + k * 3) % 5) * 0.02;
      const fx = x + Math.cos(a) * 0.035, fz = z + Math.sin(a) * 0.035;
      const tx = x * 0.7 + Math.cos(a) * 0.1, tz = z * 0.7 + Math.sin(a) * 0.1;
      out.push(tube([[fx, 0, fz], [tx, top, tz]], 0.011, 3, { c: [P.flaxDark, P.flax], rough: 1 }, 1));
      if (i % 2 === 0) out.push(ico(0.03, 0, { c: P.flaxFlower, rough: 1 }).translate(tx, top + 0.015, tz));
    }
    out.push(cyl(0.062, 0.062, 0.04, 7, { c: P.rope, rough: 1 }, true).translate(x * 0.86, 0.26, z * 0.86));
  });
  return out;
}

const MAKE: Record<ResKind, (level: number) => Geo[]> = { wood: planks, logs, stone, iron, rope, brim, glass, gravel, ore, flax };

/** The kinds a store can hold, in the order the camp lays them out. */
export const GOODS: readonly ResKind[] = ['wood', 'stone', 'iron', 'rope', 'brim', 'glass', 'logs', 'ore', 'flax', 'gravel'];

/** How full a store looks, in fifths: 0 a first armful, 4 full. */
export const fillLevel = (amount: number, cap: number): number => Math.max(0, Math.min(FILL_LEVELS - 1, Math.floor(((amount - 1) * FILL_LEVELS) / cap)));

/** A heap of one material at one of five sizes, standing on the origin. */
export function goods(kind: ResKind, level: number): Geo {
  return model(MAKE[kind](level), { dist: 0.16, strength: 0.6 });
}

// ---- lying loose -----------------------------------------------------------------------------------

/** How much lies in a loose heap, as a size: 0 a piece or two, 1 an armful, 2 a pile. */
export const looseLevel = (n: number): number => (n >= 8 ? 2 : n >= 4 ? 1 : 0);

/**
 * A material lying loose on the ground, as it fell: nothing stacked, nothing square to anything.
 * Told from a store's heap at a glance by that, and by having no pallet under it.
 */
export function looseGoods(kind: ResKind, level: number): Geo {
  const r = rnd(733 + level * 17 + kind.length * 7 + kind.charCodeAt(0));
  const n = [2, 4, 7][level];
  const out: Geo[] = [];
  const spread = [0.14, 0.24, 0.3][level];
  // Each piece is laid at its own spot and turn; later ones lie across the earlier.
  const lay = (make: (i: number) => Geo, lift: (i: number) => number): void => {
    for (let i = 0; i < n; i++) {
      const a = r() * Math.PI * 2;
      const d = i === 0 ? 0 : Math.sqrt(r()) * spread;
      out.push(make(i).rotateY(r() * Math.PI).translate(Math.cos(a) * d, lift(i), Math.sin(a) * d));
    }
  };
  switch (kind) {
    case 'logs':
      lay(
        (i) => {
          const len = 0.6 - r() * 0.12;
          const g = [cyl(0.085, 0.078, len, 7, { c: [P.trunk, P.trunkLight], rough: 1, vary: 0.1 }, true).rotateZ(X90)];
          for (const e of [-1, 1]) g.push(cyl(0.08, 0.08, 0.004, 7, { c: P.endGrain, rough: 1, vary: 0.08 }).rotateZ(X90).translate((e * len) / 2, 0, 0));
          return model(g, false).rotateZ(i >= 4 ? 0.2 : 0);
        },
        (i) => 0.085 + (i >= 4 ? 0.15 : 0),
      );
      break;
    case 'wood':
      lay(
        (i) => box(0.66 - r() * 0.1, 0.045, 0.16, { c: [P.woodLight, P.endGrain], rough: 0.9, vary: 0.12 }, 0.006).rotateZ(i >= 3 ? 0.12 : 0),
        (i) => 0.024 + Math.floor(i / 2) * 0.046,
      );
      break;
    case 'stone':
      // Broken rock as it comes out of the ground: lumps, not the squared blocks of a store.
      lay((i) => boulder(0.26 - r() * 0.07, 0.17, 0.22, 4, 900 + i * 13 + level * 5, { c: [P.stoneDark, P.stoneLight], rough: 0.98, vary: 0.12 }), (i) => 0.08 + (i >= 5 ? 0.13 : 0));
      break;
    case 'ore':
      lay((i) => ico(0.085 + r() * 0.035, 0, { c: P.ore, rough: 0.7, metal: 0.3, vary: 0.16 }).scale(1.15, 0.8, 1).translate(0, 0, 0), (i) => 0.06 + (i >= 5 ? 0.1 : 0));
      out.push(ico(0.03, 0, { c: P.oreGlint, rough: 0.4, metal: 0.6, glow: 0.5 }).translate(0.03, 0.13, 0.02));
      break;
    case 'brim':
      lay(
        () => ico(0.06 + r() * 0.035, 0, { c: r() > 0.5 ? P.brim : P.brimLight, rough: 0.6, vary: 0.12, glow: 0.3 }).scale(0.85, 1.3 + r() * 0.4, 0.85).rotateZ((r() - 0.5) * 1.2),
        (i) => 0.06 + (i >= 5 ? 0.08 : 0),
      );
      break;
    case 'iron':
      lay((i) => taper(box(0.44, 0.07, 0.11, IRON, 0.01), 0.82).rotateZ(i >= 3 ? 0.18 : 0), (i) => 0.036 + Math.floor(i / 3) * 0.07);
      break;
    case 'rope':
      lay((i) => torus(0.14 - (i % 2) * 0.01, 0.034, 10, 5, { c: i % 2 ? P.linen : P.rope, rough: 1, vary: 0.05 }), (i) => 0.034 + Math.floor(i / 2) * 0.062);
      out.push(tube([[0.12, 0.04, 0], [0.24, 0.02, 0.08], [0.3, 0.015, 0.2]], 0.016, 4, { c: P.rope, rough: 1 }, 4));
      break;
    case 'flax':
      // Sheaves lying down, tied round the middle.
      lay(
        (i) => {
          const g: Geo[] = [];
          for (let k = 0; k < 5; k++) {
            const a = (k / 5) * Math.PI * 2;
            g.push(tube([[-0.26, Math.cos(a) * 0.022, Math.sin(a) * 0.022], [0.26, Math.cos(a) * 0.05, Math.sin(a) * 0.05]], 0.011, 3, { c: [P.flaxDark, P.flax], rough: 1 }, 1));
          }
          g.push(cyl(0.05, 0.05, 0.04, 6, { c: P.rope, rough: 1 }, true).rotateZ(X90));
          g.push(ico(0.03, 0, { c: P.flaxFlower, rough: 1 }).translate(0.27, 0.03, 0));
          return model(g, false).rotateZ(i >= 4 ? 0.2 : 0);
        },
        (i) => 0.055 + (i >= 4 ? 0.09 : 0),
      );
      break;
    case 'glass':
      lay(() => {
        const lens = lathe([[0.15, 0.0], [0.09, 0.02], [0, 0.028]], 10, { c: [P.wardLight, 0xffffff], glow: 1.3, rough: 0.4, smooth: false }, 'none');
        return model([torus(0.165, 0.02, 12, 4, IRON_D), lens], false);
      }, (i) => 0.022 + i * 0.034);
      break;
    case 'gravel':
      // Scattered lumps of broken rock: smaller and more of them than a stone or two, and none of them worked.
      for (let i = 0; i < n * 2 + 1; i++) {
        const a = r() * Math.PI * 2;
        const d = i === 0 ? 0 : Math.sqrt(r()) * (spread + 0.04);
        const sz = 0.045 + r() * 0.045;
        out.push(ico(sz, 0, { c: r() > 0.5 ? P.rockLight : P.rock, rough: 1, vary: 0.16 }).scale(1.2, 0.7, 1).rotateY(a * 3).translate(Math.cos(a) * d, sz * 0.5 + (i > 8 ? 0.07 : 0), Math.sin(a) * d));
      }
      break;
  }
  return model(out, { dist: 0.14, strength: 0.55 });
}

// ---- the stockpile: a stack two cells square and two high ---------------------------------------------
//
// Everything below shares one origin: the middle of the stockpile's 2 x 2 footprint, on the ground.
// The base shows the cube the stack may fill even when it is empty: a deck, a post at each corner
// and a rail along the two sides that nothing is loaded from. The goods lie on the deck, inside
// the posts and under the rails.

/** How high the deck of a stockpile stands above the ground: the goods rest on it. */
export const PILE_DECK = 0.1;
/** How far out from the middle the four corner posts stand. */
const POST = 0.945;
/** Where the side rails run, and how high their upper face is: the rope poles lie across them. */
const RAIL_TOP = 1.7375;
const D = PILE_DECK;

const LOG_R = LOG.r;
const LOG_LEN = LOG.half * 2;

const TAR: Skin = { c: P.woodTar, rough: 0.88, vary: 0.08 };
const WOOD: Skin = { c: P.wood, rough: 0.9, vary: 0.1 };
const WOOD_D: Skin = { c: P.woodDark, rough: 0.9, vary: 0.08 };

/** A colour part of the way from one to another. */
const mix = (a: number, b: number, t: number): number => {
  const ch = (sh: number): number => Math.round(((a >> sh) & 255) + (((b >> sh) & 255) - ((a >> sh) & 255)) * t);
  return (ch(16) << 16) | (ch(8) << 8) | ch(0);
};

/**
 * The base of a stockpile, drawn empty: three tarred sleepers and a boarded deck, a post at each
 * corner of the two-cell square, and on two sides a rail with knee braces under it, which is what
 * keeps a stack of logs from rolling off. A tally board hangs from one rail.
 */
export function pileBase(): Geo {
  const parts: Geo[] = [];
  for (const z of [-0.72, 0, 0.72]) parts.push(box(1.84, 0.07, 0.13, TAR).translate(0, 0.035, z));
  for (let i = 0; i < 9; i++) {
    parts.push(box(0.186, 0.028, 1.8, i % 2 ? WOOD_D : WOOD, 0.006).translate(-0.8 + i * 0.2, 0.084 + (i % 3) * 0.001, 0));
  }
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const h = 1.88 + (sx * sz > 0 ? 0.03 : -0.02);
      parts.push(taper(box(0.085, h, 0.085, TAR, 0.01), 0.86).translate(sx * POST, h / 2, sz * POST));
      // A knee brace from the post up to the rail.
      parts.push(box(0.05, 0.44, 0.05, TAR).rotateX(-sz * 0.78).translate(sx * POST, RAIL_TOP - 0.2, sz * 0.77));
    }
    parts.push(box(0.06, 0.075, 1.96, WOOD_D, 0.008).translate(sx * POST, RAIL_TOP - 0.0375, 0));
  }
  // The tally board, hung from one rail, and a coil of cord on the other.
  parts.push(box(0.016, 0.26, 0.2, { c: P.endGrain, rough: 0.9, vary: 0.06 }).translate(POST, RAIL_TOP - 0.3, 0.22));
  for (const [y, w] of [[-0.24, 0.13], [-0.3, 0.09], [-0.36, 0.12]] as const) parts.push(box(0.02, 0.018, w, { c: P.woodTar, rough: 0.9 }).translate(POST + 0.004, RAIL_TOP + y, 0.22 - (0.14 - w) / 2));
  for (const z of [0.15, 0.29]) parts.push(box(0.012, 0.11, 0.012, { c: P.rope, rough: 1 }).translate(POST, RAIL_TOP - 0.12, z));
  parts.push(torus(0.085, 0.02, 8, 4, { c: P.rope, rough: 1 }).rotateZ(X90).translate(-POST, RAIL_TOP - 0.18, -0.26));
  return model(parts, { dist: 0.22, strength: 0.65 });
}

/**
 * What marks a stockpile as kept for one material: a kerb of boards on edge round the deck and a
 * band on each post, painted in that material's colour by the game (the model itself is white).
 * From above it reads as a coloured square two cells wide, which is how a yard is seen.
 */
export function pileKerb(): Geo {
  const parts: Geo[] = [];
  const skin: Skin = { c: 0xffffff, rough: 0.85, vary: 0.04 };
  for (const s of [-1, 1]) {
    parts.push(box(1.8, 0.1, 0.06, skin, 0.01).translate(0, 0.05, s * (POST + 0.02)));
    parts.push(box(0.06, 0.1, 1.8, skin, 0.01).translate(s * (POST + 0.02), 0.05, 0));
    for (const t of [-1, 1]) parts.push(box(0.104, 0.16, 0.104, skin, 0.012).translate(s * POST, 1.22, t * POST));
  }
  return model(parts, false);
}

type V3 = [number, number, number];

/**
 * A rough-hewn face standing proud of a dressed stone, with a drafted margin round it. Built facing
 * +z with its foot on z = 0; `nx` by `ny` facets, so a long face is not one long flat.
 */
function hewn(w: number, h: number, nx: number, ny: number, proud: number, r: () => number, skin: Skin): Geo {
  const m = 0.04; // how far the sloped edge runs in from the outline
  const pts: V3[][] = [];
  for (let j = 0; j <= ny; j++) {
    const row: V3[] = [];
    for (let i = 0; i <= nx; i++) {
      const edge = i === 0 || j === 0 || i === nx || j === ny;
      const x = -w / 2 + m + (i / nx) * (w - 2 * m) + (edge ? 0 : (r() - 0.5) * ((w - 2 * m) / nx) * 0.4);
      const y = -h / 2 + m + (j / ny) * (h - 2 * m) + (edge ? 0 : (r() - 0.5) * ((h - 2 * m) / ny) * 0.4);
      row.push([x, y, proud * (edge ? 0.7 + r() * 0.4 : 1 + r() * 0.7)]);
    }
    pts.push(row);
  }
  const out: number[] = [];
  const tri = (a: V3, b: V3, c: V3): void => {
    out.push(...a, ...b, ...c);
  };
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const a = pts[j][i], b = pts[j][i + 1], c = pts[j + 1][i + 1], d = pts[j + 1][i];
      if ((i + j) % 2 === 0) {
        tri(a, b, c);
        tri(a, c, d);
      } else {
        tri(a, b, d);
        tri(b, c, d);
      }
    }
  }
  // The sloped edge, down to the outline: once round, anticlockwise as seen from the front.
  const ring: V3[] = [];
  const foot: V3[] = [];
  const add = (i: number, j: number): void => {
    ring.push(pts[j][i]);
    foot.push([i === 0 ? -w / 2 : i === nx ? w / 2 : pts[j][i][0], j === 0 ? -h / 2 : j === ny ? h / 2 : pts[j][i][1], 0]);
  };
  for (let i = 0; i < nx; i++) add(i, 0);
  for (let j = 0; j < ny; j++) add(nx, j);
  for (let i = nx; i > 0; i--) add(i, ny);
  for (let j = ny; j > 0; j--) add(0, j);
  for (let k = 0; k < ring.length; k++) {
    const n = (k + 1) % ring.length;
    tri(foot[k], foot[n], ring[n]);
    tri(foot[k], ring[n], ring[k]);
  }
  return mesh(out, skin);
}

/** A box with its twelve edges cut, kept as a solid. */
function ashlar(w: number, h: number, d: number, bevel: number): Convex {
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

/** A flat round face looking up (+y), as a fan of triangles. */
function disc(r: number, seg: number, skin: Skin): Geo {
  const tris: number[] = [];
  for (let i = 0; i < seg; i++) {
    const a = (i / seg) * Math.PI * 2, b = ((i + 1) / seg) * Math.PI * 2;
    tris.push(0, 0, 0, Math.sin(a) * r, 0, Math.cos(a) * r, Math.sin(b) * r, 0, Math.cos(b) * r);
  }
  return mesh(tris, skin);
}

/**
 * The pieces of one whole log as it comes off the tree: 0.8 thick and two cells long, bark on, sawn at
 * both ends, with the stubs of a branch or two. Its long axis is y and it is centred on the origin.
 * The stockpile, the loose log and the log a figure carries are all this one log.
 */
export function logParts(seed: number): Geo[] {
  const r = rnd(seed);
  const tone = r();
  const bark: Skin = { c: mix(P.trunk, P.trunkLight, 0.15 + tone * 0.6), rough: 1 };
  const top = LOG_R * (0.9 + r() * 0.05);
  const parts: Geo[] = [cyl(top, LOG_R, LOG_LEN, 10, bark)];
  // The sawn ends: pale wood with a darker heart, the bark left as a rim round it.
  for (const e of [-1, 1]) {
    const rr = e > 0 ? top : LOG_R;
    const flip = (g: Geo): Geo => (e > 0 ? g : g.rotateX(Math.PI));
    parts.push(flip(disc(rr * 0.9, 10, { c: P.endGrain, rough: 1 })).translate(0, e * (LOG_LEN / 2 + 0.004), 0));
    parts.push(flip(disc(rr * 0.4, 8, { c: mix(P.endGrain, P.wood, 0.55), rough: 1 })).translate((r() - 0.5) * 0.05, e * (LOG_LEN / 2 + 0.008), (r() - 0.5) * 0.05));
  }
  // Where branches were lopped off.
  const stubs = 1 + Math.floor(r() * 2);
  for (let i = 0; i < stubs; i++) {
    const a = r() * Math.PI * 2;
    const y = (r() - 0.5) * LOG_LEN * 0.6;
    const len = 0.07 + r() * 0.05;
    const stub = [cyl(0.055, 0.085, len, 6, bark, true).translate(0, len / 2, 0), disc(0.055, 6, { c: P.endGrain, rough: 1 }).translate(0, len, 0)];
    for (const g of stub) parts.push(g.rotateZ(-X90).translate(LOG_R * 0.94, y, 0).rotateY(a));
  }
  return parts;
}

/** One loose log, lying where it fell: what the game draws for a log that is a body of its own. Long axis y, centred on the origin. */
export function logPiece(): Geo {
  return model(logParts(7), { ground: null, dist: 0.25, strength: 0.6 });
}

/** Logs: one to four whole logs, two on the deck side by side and two on those, chocked so they stay. */
function pileLogs(n: number): Geo[] {
  const out: Geo[] = [];
  const spots: [number, number][] = [[-0.41, 0], [0.41, 0], [-0.41, 1], [0.41, 1]];
  for (let i = 0; i < n; i++) {
    const [x, row] = spots[i];
    const r = rnd(531 + i * 7);
    const turn = r() * Math.PI * 2;
    const dz = (r() - 0.5) * 0.05;
    for (const g of logParts(545 + i * 13)) out.push(g.rotateY(turn).rotateX(i % 2 ? X90 : -X90).translate(x, D + LOG_R + row * (LOG_R * 2 - 0.012), dz));
  }
  // Chocks on the deck, wedged under the flanks of the bottom logs.
  const chock = (x: number, lean: number, z: number): Geo => box(0.2, 0.1, 0.26, WOOD_D, 0.01).rotateZ(lean).translate(x, D + 0.07, z);
  for (const z of [-0.5, 0.5]) {
    out.push(chock(-0.765, -0.5, z));
    out.push(n >= 2 ? chock(0.765, 0.5, z) : chock(-0.055, 0.5, z));
  }
  return out;
}

const HEWN: Skin = { c: [P.stoneDark, P.stoneLight], vary: 0.1, rough: 0.98 };
const HEWN_TOP: Skin = { c: mix(P.stone, P.stoneLight, 0.6), vary: 0.1, rough: 0.98 };

/** The dressed block a stockpile keeps: 0.86 wide, 0.88 high and 1.8 long, so that four of them stand clear of the posts and under the rails. */
const BLOCK = { w: 0.86, h: 0.88, l: 1.8 };

/** One dressed block of stone, lying along z and centred on the origin: rough-hewn faces inside a drafted margin. */
function longBlock(seed: number): Geo[] {
  const r = rnd(seed);
  const { w: W, h: H, l: L } = BLOCK;
  const parts: Geo[] = [ashlar(W, H, L, 0.04).geo({ c: mix(P.stone, P.stoneDark, r() * 0.25), vary: 0.06, rough: 0.96 })];
  for (const side of [-1, 1]) {
    parts.push(hewn(L - 0.1, H - 0.1, 4, 2, 0.026, r, HEWN).translate(0, 0, W / 2).rotateY(side * X90));
    parts.push(hewn(W - 0.1, H - 0.1, 2, 2, 0.026, r, HEWN).translate(0, 0, L / 2).rotateY(side > 0 ? 0 : Math.PI));
  }
  parts.push(hewn(W - 0.1, L - 0.1, 2, 4, 0.024, r, HEWN_TOP).translate(0, 0, H / 2).rotateX(-X90));
  return parts;
}

/** Stone: one to four long dressed blocks, two on the deck and two on those. */
function pileStone(n: number): Geo[] {
  const out: Geo[] = [];
  const dx = BLOCK.w / 2 + 0.004;
  const spots: [number, number][] = [[-dx, 0], [dx, 0], [-dx, 1], [dx, 1]];
  for (let i = 0; i < n; i++) {
    const [x, row] = spots[i];
    const r = rnd(617 + i * 5);
    for (const g of longBlock(631 + i * 17)) out.push(g.rotateY((r() - 0.5) * 0.012 + (i % 2 ? Math.PI : 0)).translate(x, D + BLOCK.h / 2 + 0.002 + row * (BLOCK.h + 0.006), (r() - 0.5) * 0.03));
  }
  return out;
}

/** Planks: thick boards as they come off the saw, three to a log, two to a layer with battens between the layers. */
function pilePlanks(n: number): Geo[] {
  const out: Geo[] = [];
  const r = rnd(701);
  const step = 0.275;
  for (let k = 0; k < n; k++) {
    const layer = k >> 1;
    const x = (k & 1 ? 0.445 : -0.445) + (r() - 0.5) * 0.02;
    const board = box(0.85, 0.215, 1.8 - r() * 0.05, { c: mix(P.woodLight, P.endGrain, r() * 0.8), rough: 0.9, vary: 0.1 }, 0.014);
    out.push(board.rotateY((r() - 0.5) * 0.012).translate(x, D + 0.1075 + layer * step, (r() - 0.5) * 0.04));
    if ((k & 1) === 0 && layer > 0) for (const z of [-0.56, 0.56]) out.push(box(1.78, step - 0.215 - 0.004, 0.08, WOOD_D).translate(0, D + layer * step - (step - 0.215) / 2, z));
  }
  return out;
}

/** Iron: heavy cast pigs, cribbed two and two crosswise. */
function pileIron(n: number): Geo[] {
  const out: Geo[] = [];
  const r = rnd(743);
  const step = 0.312;
  for (let k = 0; k < n; k++) {
    const layer = k >> 1;
    const pig = [
      taper(box(0.46, 0.3, 1.72, IRON, 0.022), 0.72, 0.95),
      // The founder's mark, cast into the top.
      box(0.1, 0.02, 0.34, IRON_D).translate(0, 0.152, 0),
    ];
    for (const g of pig) out.push(g.translate((k & 1 ? 0.47 : -0.47) + (r() - 0.5) * 0.02, D + 0.15 + layer * step, (r() - 0.5) * 0.03).rotateY(layer % 2 ? X90 : 0));
  }
  return out;
}

/** Rope: great coils dropped one on another over a spindle, each a hawser's worth. */
function pileRope(n: number): Geo[] {
  const out: Geo[] = [];
  const r = rnd(787);
  // The spindle: a tarred post on a cross foot, with a peg through its head.
  out.push(cyl(0.06, 0.075, 1.74, 6, TAR).translate(0, D + 0.87, 0));
  for (const turn of [0, X90]) out.push(box(1.1, 0.06, 0.12, TAR).rotateY(turn + 0.6).translate(0, D + 0.03, 0));
  out.push(cyl(0.022, 0.022, 0.34, 5, WOOD).rotateZ(X90).translate(0, D + 1.66, 0));
  const pitch = 0.158;
  for (let k = 0; k < n; k++) {
    const tube = 0.082 + r() * 0.01;
    const ring = torus(0.58 + (r() - 0.5) * 0.05, tube, 12, 5, { c: mix(P.rope, P.linen, k % 2 ? 0.55 : 0.1 + r() * 0.2), rough: 1 });
    out.push(ring.rotateY(r() * 6).translate((r() - 0.5) * 0.05, D + 0.085 + k * pitch, (r() - 0.5) * 0.05));
  }
  // The free end of the top coil, hanging down the outside.
  const top = D + 0.085 + (n - 1) * pitch;
  const a = 0.9;
  const ex = Math.cos(a) * 0.6, ez = Math.sin(a) * 0.6;
  out.push(tube([[ex * 0.96, top + 0.06, ez * 0.96], [ex * 1.12, top + 0.03, ez * 1.12], [ex * 1.16, top - 0.12, ez * 1.16], [ex * 1.14, Math.max(D + 0.02, top - 0.3), ez * 1.14]], 0.04, 4, { c: P.rope, rough: 1 }, 6));
  return out;
}

/** Flax: tall tied sheaves stood on end, flowers still on them, leaning together. */
function pileFlax(n: number): Geo[] {
  const out: Geo[] = [];
  const r = rnd(811);
  const spots: [number, number][] = [[-0.21, 0], [0.21, 0], [-0.56, -0.5], [0, -0.52], [0.56, -0.5], [-0.56, 0.5], [0, 0.52], [0.56, 0.5], [-0.64, 0], [0.64, 0]];
  for (let k = 0; k < n; k++) {
    const [x, z] = spots[k];
    const h = 1.34 + r() * 0.16;
    const sheaf: Geo[] = [
      lathe([[0.2, 0], [0.105, h * 0.44], [0.25, h]], 6, { c: [P.flaxDark, P.flax], rough: 1, smooth: false, vary: 0.16 }, 'top'),
      cyl(0.12, 0.12, 0.07, 6, { c: P.rope, rough: 1 }, true).translate(0, h * 0.44, 0),
    ];
    for (let f = 0; f < 4; f++) {
      const a = f * 1.7 + r() * 0.8;
      sheaf.push(cone(0.055, 0.07, 4, { c: P.flaxFlower, rough: 1, vary: 0.12 }).translate(Math.cos(a) * 0.13, h + 0.03, Math.sin(a) * 0.13));
    }
    const turn = r() * Math.PI;
    for (const g of sheaf) out.push(g.rotateY(turn).rotateZ(x * 0.1).rotateX(-z * 0.1).translate(x, D, z));
  }
  return out;
}

/** Brimglass: lenses bound in iron, leaning on both faces of an A-frame, lit from inside. */
function pileGlass(n: number): Geo[] {
  const out: Geo[] = [];
  const foot = 0.6, apex = 1.72; // the frame's legs stand this far out and meet this high
  const lean = Math.atan2(foot, apex - 0.04);
  for (const sx of [-0.84, 0.84]) {
    for (const sz of [-1, 1]) {
      const len = Math.hypot(foot, apex);
      out.push(box(0.06, len, 0.06, WOOD_D).rotateX(sz * lean).translate(sx, D + apex / 2, (sz * foot) / 2));
    }
    out.push(box(0.05, 0.05, 0.8, WOOD_D).translate(sx, D + 0.62, 0));
  }
  out.push(box(1.8, 0.07, 0.07, WOOD_D).translate(0, D + apex, 0));
  // On each face two ledges for the lenses to stand on, and a batten behind their middles.
  const rows = [0.1, 0.86];
  const zAt = (y: number): number => foot * (1 - y / apex);
  for (const sz of [-1, 1]) for (const y of rows) out.push(box(1.74, 0.045, 0.1, WOOD).translate(0, D + y, sz * (zAt(y) + 0.03)));
  // Where each lens goes: three on a lower ledge, two on an upper one, one face and then the other.
  const slots: [number, number, number, number][] = [];
  for (const [row, xs] of [[0, [0, -0.57, 0.57]], [1, [-0.3, 0.3]]] as const) for (const x of xs) for (const sz of [1, -1]) slots.push([x, row, sz, x === 0 ? 0.035 : 0]);
  const R = 0.3;
  for (let k = 0; k < n; k++) {
    const [x, row, sz, proud] = slots[k];
    // An iron hoop with the glass domed inside it; the glass is lit, the hoop keeps one lens apart from the next.
    const lens: Geo[] = [
      lathe([[R, -0.02], [R, 0.036], [R - 0.055, 0.036]], 10, IRON_D, 'none'),
      lathe([[R - 0.055, 0.03], [0.14, 0.052], [0, 0.062]], 10, { c: [mix(P.wardLight, 0x9a8a5a, 0.35), P.wardLight], glow: 0.5, rough: 0.35, smooth: false }, 'none'),
      disc(R - 0.01, 10, { c: mix(P.wardLight, 0x9a8a5a, 0.4), glow: 0.3, rough: 0.4 }).rotateX(Math.PI).translate(0, -0.02, 0),
    ];
    // Lying flat with its face up; stand it against the frame, face out.
    const cy = rows[row] + 0.0225 + R * Math.cos(lean);
    for (const g of lens) {
      g.translate(0, 0.03 + proud, 0).rotateX(X90 - lean).translate(x, D + cy, zAt(cy) + 0.03);
      if (sz < 0) g.rotateY(Math.PI);
      out.push(g);
    }
  }
  return out;
}

/** A heap as a small height field inside a square bin: `edge` high at the sides, `peak` in the middle. */
function heap(edge: number, peak: number, seed: number, skin: Skin): { geo: Geo; at: (x: number, z: number) => number } {
  const r = rnd(seed);
  const N = 6, half = 0.84;
  const cx = (r() - 0.5) * 0.24, cz = (r() - 0.5) * 0.24;
  const noise: number[] = [];
  for (let i = 0; i <= N * N + 2 * N; i++) noise.push(r());
  const at = (x: number, z: number): number => {
    // 1 at the sides of the bin, 0 at the top of the heap: squarer than a cone, so it fills the corners.
    const reach = (v: number, c: number): number => (v >= c ? (v - c) / (half - c) : (c - v) / (half + c));
    const d = Math.min(1, Math.pow(Math.pow(reach(x, cx), 3) + Math.pow(reach(z, cz), 3), 1 / 3));
    return D + edge + (peak - edge) * (1 - d * d * (1.6 - 0.6 * d));
  };
  const y = (i: number, j: number): number => {
    const inner = i > 0 && j > 0 && i < N && j < N;
    return at(-half + (i / N) * 2 * half, -half + (j / N) * 2 * half) + (inner ? (noise[j * (N + 1) + i] - 0.5) * 0.1 * Math.min(1, peak) : 0);
  };
  const tris: number[] = [];
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const x0 = -half + (i / N) * 2 * half, x1 = -half + ((i + 1) / N) * 2 * half;
      const z0 = -half + (j / N) * 2 * half, z1 = -half + ((j + 1) / N) * 2 * half;
      const a: V3 = [x0, y(i, j), z0], b: V3 = [x1, y(i + 1, j), z0], c: V3 = [x1, y(i + 1, j + 1), z1], d: V3 = [x0, y(i, j + 1), z1];
      if ((i + j) % 2 === 0) tris.push(...a, ...d, ...c, ...a, ...c, ...b);
      else tris.push(...a, ...d, ...b, ...b, ...d, ...c);
    }
  }
  return { geo: mesh(tris, skin), at };
}

/** The bin that loose stuff is heaped in: boards on edge inside the posts, `rows` of them, with cleats in the corners. */
function bin(rows: number, s: Skin): Geo[] {
  const out: Geo[] = [];
  const bh = 0.25;
  for (let k = 0; k < rows; k++) {
    const y = D + bh / 2 + k * (bh + 0.02);
    for (const sd of [-1, 1]) {
      out.push(box(1.8, bh, 0.05, s, 0.008).translate(0, y, sd * 0.875));
      out.push(box(0.05, bh, 1.7, s, 0.008).translate(sd * 0.875, y, 0));
    }
  }
  const h = rows * (bh + 0.02) + 0.03;
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) out.push(box(0.07, h, 0.07, TAR).translate(sx * 0.815, D + h / 2, sz * 0.815));
  return out;
}

/** Gravel: broken rock heaped in a plank bin - a grey mound, nothing in it square. */
function pileGravel(level: number): Geo[] {
  const r = rnd(853 + level);
  const edge = [0.08, 0.22, 0.38, 0.54, 0.7][level - 1];
  const peak = [0.26, 0.56, 0.88, 1.18, 1.46][level - 1];
  const h = heap(edge, peak, 859 + level, { c: [P.rockDark, mix(P.rock, P.rockLight, 0.35)], rough: 1, vary: 0.2, smooth: false });
  const out: Geo[] = [...bin(3, WOOD), h.geo];
  // Broken pieces lying on the heap: big enough to count as rock, none of them dressed.
  const n = 9 + level * 2;
  for (let i = 0; i < n; i++) {
    const x = (r() - 0.5) * 1.26, z = (r() - 0.5) * 1.26;
    const sz = 0.1 + r() * 0.08;
    out.push(
      boulder(sz * 2.2, sz * 1.3, sz * 1.8, 5, 870 + level * 31 + i, { c: mix(P.rock, P.rockLight, 0.2 + r() * 0.8), rough: 1, vary: 0.12 })
        .rotateY(r() * 6)
        .translate(x, h.at(x, z) + sz * 0.4, z),
    );
  }
  return out;
}

/** Ore: great rust-red lumps with a glint of metal in them, piled loose: one lump for every load. */
function pileOre(n: number): Geo[] {
  const out: Geo[] = [];
  const r = rnd(881);
  const spots: [number, number, number][] = [
    [-0.42, -0.42, 0], [0.42, 0.42, 0], [0.42, -0.42, 0], [-0.42, 0.42, 0],
    [-0.4, -0.38, 1], [0.4, 0.4, 1], [0.42, -0.4, 1], [-0.38, 0.42, 1],
    [-0.34, 0.06, 2], [0.38, -0.08, 2],
  ];
  for (let k = 0; k < n; k++) {
    const [x, z, layer] = spots[k];
    const turn = r() * Math.PI * 2;
    const y = D + 0.29 + layer * 0.55;
    const lump = boulder(0.74, 0.58, 0.74, 7, 890 + k * 11, { c: [mix(P.ore, 0x30262a, 0.3), mix(P.ore, P.oreGlint, 0.22)], rough: 0.75, metal: 0.3, vary: 0.14 });
    out.push(lump.rotateY(turn).translate(x + (r() - 0.5) * 0.03, y, z + (r() - 0.5) * 0.03));
    for (let g = 0; g < 3; g++) {
      const a = turn + g * 2.1 + r();
      out.push(ico(0.075 + r() * 0.035, 0, { c: P.oreGlint, rough: 0.4, metal: 0.6, glow: 0.6 }).scale(1.5, 0.7, 1).rotateY(a).translate(x + Math.cos(a) * 0.2, y + 0.2 + r() * 0.06, z + Math.sin(a) * 0.2));
    }
  }
  return out;
}

/** Brimstone: tall yellow crystals standing out of a tarred trough, bright in the dark. */
function pileBrim(level: number): Geo[] {
  const r = rnd(907 + level);
  const edge = [0.05, 0.12, 0.2, 0.26, 0.3][level - 1];
  const peak = [0.2, 0.42, 0.68, 0.94, 1.18][level - 1];
  const h = heap(edge, peak, 911 + level, { c: [P.brimDark, P.brim], rough: 0.8, vary: 0.14 });
  const out: Geo[] = [...bin(1, TAR), h.geo];
  const n = 1 + level * 5;
  for (let i = 0; i < n; i++) {
    const a = r() * Math.PI * 2;
    const d = Math.sqrt(r()) * 0.7;
    const x = Math.cos(a) * d, z = Math.sin(a) * d;
    const sz = 0.15 + r() * 0.09;
    const hue = r();
    out.push(
      ico(sz, 0, { c: hue > 0.8 ? P.brimDark : hue > 0.4 ? P.brim : P.brimLight, rough: 0.6, vary: 0.12, glow: hue > 0.8 ? 0 : 0.3 })
        .scale(0.8, 1.5 + r() * 0.7, 0.8)
        .rotateZ((r() - 0.5) * 0.8)
        .rotateY(a)
        .translate(x, h.at(x, z) + sz * 0.5, z),
    );
  }
  return out;
}

/**
 * How many pictures a stockpile of each material has between empty and full. Where the material
 * can be counted - logs, blocks, boards, pigs, hanks, sheaves, lenses, lumps of ore - there is one
 * for every piece, so the stack shows exactly what is in it.
 */
export const PILE_LEVELS: Record<ResKind, number> = { logs: 4, stone: 4, wood: 12, iron: 10, rope: 10, flax: 10, glass: 10, ore: 10, gravel: 5, brim: 5 };

/** Which picture shows `n` of a material in a stockpile: 0 is empty (draw nothing), PILE_LEVELS[kind] is full. */
export const pileLevel = (kind: ResKind, n: number): number =>
  n <= 0 ? 0 : Math.max(1, Math.min(PILE_LEVELS[kind], Math.ceil((n * PILE_LEVELS[kind]) / PILE_CAPS[kind])));

const PILE_MAKE: Record<ResKind, (level: number) => Geo[]> = {
  logs: pileLogs, stone: pileStone, wood: pilePlanks, iron: pileIron, rope: pileRope, flax: pileFlax, glass: pileGlass, ore: pileOre, gravel: pileGravel, brim: pileBrim,
};

/**
 * What lies on a stockpile: one material at one of its levels (1 to PILE_LEVELS[kind]), in the
 * same frame as `pileBase`: the origin is the middle of the 2 x 2 footprint, on the ground.
 */
export function pileGoods(kind: ResKind, level: number): Geo {
  const lv = Math.max(1, Math.min(PILE_LEVELS[kind], Math.round(level)));
  return model(PILE_MAKE[kind](lv), { ground: D, dist: 0.3, strength: 0.6 });
}
