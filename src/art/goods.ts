// What lies in a store: one heap for each material at five sizes, from a first armful to full, so
// that a yard can be read at a glance: what is there, and how much. A stockpile pallet shows one of
// them; the camp by the beacon shows one for each material it holds. Every heap stands on the
// origin and fits a 0.8 x 0.8 footprint, so it sits on a pallet with the stakes clear. Kinds are
// told apart by shape first (stacked, coiled, heaped, standing) and colour second.
//
// The same materials lying loose on the ground (dropped, dug out with no store to take them, or
// spilled from a smashed stockpile) are not stacked: they lie as they fell, at three sizes.
import type { ResKind } from '../sim/config';
import { type Geo, type Skin, ball, boulder, box, cyl, ico, lathe, model, rnd, taper, torus, tube } from './kit';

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

/** Earth: a spoil heap, with a stone or two in it. */
function earth(level: number): Geo[] {
  const k = [0.45, 0.6, 0.75, 0.9, 1][level];
  return [
    ball(0.4, { c: [P.dirtDark, P.dirt], rough: 1, smooth: false, vary: 0.1 }, 9, 5).scale(k, 0.72 * k, 0.94 * k).translate(0, 0.02, 0),
    ball(0.2, { c: [P.dirtDark, P.dirt], rough: 1, smooth: false, vary: 0.1 }, 7, 4).scale(k, 0.6 * k, k).translate(0.24 * k, 0.03, 0.2 * k),
    ico(0.06 * k, 0, { c: P.rock, rough: 1 }).translate(-0.16 * k, 0.24 * k, 0.1 * k),
    ico(0.045 * k, 0, { c: P.rockLight, rough: 1 }).translate(0.1 * k, 0.2 * k, -0.2 * k),
  ];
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

const MAKE: Record<ResKind, (level: number) => Geo[]> = { wood: planks, logs, stone, iron, rope, brim, glass, earth, ore, flax };

/** The kinds a store can hold, in the order the camp lays them out. */
export const GOODS: readonly ResKind[] = ['wood', 'stone', 'iron', 'rope', 'brim', 'glass', 'logs', 'ore', 'flax', 'earth'];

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
    case 'earth':
      return goods('earth', level);
  }
  return model(out, { dist: 0.14, strength: 0.55 });
}

/**
 * The kerb round a stockpile that is kept for one material: four boards on edge, painted in that
 * material's colour by the game (the model itself is white). From above it reads as a coloured
 * square, which is how the yard is seen.
 */
export function pileKerb(): Geo {
  const parts: Geo[] = [];
  const skin: Skin = { c: 0xffffff, rough: 0.85, vary: 0.04 };
  for (const s of [-1, 1]) {
    parts.push(box(0.99, 0.085, 0.07, skin, 0.01).translate(0, 0.0425, s * 0.462));
    parts.push(box(0.07, 0.085, 0.854, skin, 0.01).translate(s * 0.462, 0.0425, 0));
  }
  return model(parts, false);
}
