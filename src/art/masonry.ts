// Shaped stone: Tidehold's own masonry kit. Every piece is built up from a few cut blocks, like the
// plain stone it stands beside, fills one cell (the long bay stone: two), and is centred on the middle
// of it with its face towards +z. The view turns it to the side `dir` names.
import { BT } from '../sim/config';
import { Convex, type Geo, type Skin, model, topTint } from './kit';
import { P } from './palette';

const PLAIN: Skin = { c: P.stone, vary: 0.06, rough: 0.96 };
const DRESSED: Skin = { c: [P.stone, P.stoneLight], vary: 0.05, rough: 0.94 };
const DARK: Skin = { c: [P.stoneDark, P.stone], vary: 0.07, rough: 0.97 };
const AO = { ground: null, dist: 0.22, strength: 0.75 } as const;
const BEVEL = 0.035;
const Q = Math.SQRT2;

/** One cut block of a piece, and which stone it is of. */
interface Stone {
  c: Convex;
  skin: Skin;
  /** Its top is weathered pale (the stones that end a piece upwards). */
  top?: boolean;
}

/** A block from one corner to the other with its twelve edges cut. */
function slab(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, bevel = BEVEL): Convex {
  const half = [(x1 - x0) / 2, (y1 - y0) / 2, (z1 - z0) / 2];
  const c = Convex.box(half[0] * 2, half[1] * 2, half[2] * 2);
  if (bevel > 0) {
    for (const [i, j] of [[0, 1], [1, 2], [2, 0]] as const) {
      for (const si of [-1, 1]) {
        for (const sj of [-1, 1]) {
          const n = [0, 0, 0];
          n[i] = si;
          n[j] = sj;
          c.cut(n[0], n[1], n[2], (half[i] + half[j] - bevel) / Q);
        }
      }
    }
  }
  return c.move((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
}

/** An eight-sided drum from y0 to y1 about the cell's middle, its top edge cut by `crown`. */
function drum(r: number, y0: number, y1: number, crown = 0.014): Convex {
  const c = Convex.box(r * 2, y1 - y0, r * 2).move(0, (y0 + y1) / 2, 0);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) c.cut(sx / Q, 0, sz / Q, r);
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    c.cut(Math.cos(a) / Q, 1 / Q, Math.sin(a) / Q, (r + y1 - crown) / Q);
  }
  return c;
}

/**
 * Cut the +z side of a solid to a curve: a circle of radius `r` about (0, cz), as `n` flat faces
 * between `-half` and `half` degrees, each with its top and bottom edge cut like the rest.
 */
function bow(c: Convex, r: number, cz: number, half: number, n: number): Convex {
  for (let i = 0; i < n; i++) {
    const a = ((-half + ((i + 0.5) / n) * 2 * half) * Math.PI) / 180;
    const nx = Math.sin(a), nz = Math.cos(a);
    const d = r + cz * nz;
    c.cut(nx, 0, nz, d);
    for (const sy of [-1, 1]) c.cut(nx / Q, sy / Q, nz / Q, (d + 0.5 - BEVEL) / Q);
  }
  return c;
}

/** Split a solid into courses at the given heights, a joint's width apart. */
function courses(c: Convex, at: number[], joint = 0.011): Convex[] {
  const out: Convex[] = [];
  const cuts = [-1, ...at, 1];
  for (let i = 0; i < cuts.length - 1; i++) {
    const part = c.clone();
    if (i > 0) part.cut(0, -1, 0, -(cuts[i] + joint));
    if (i < cuts.length - 2) part.cut(0, 1, 0, cuts[i + 1] - joint);
    out.push(part);
  }
  return out;
}

/** The sill and the head every loop stone has, with the piers of the kind between them. */
function loop(piers: Convex[]): Stone[] {
  return [
    { c: slab(-0.5, -0.5, -0.5, 0.5, -0.3, 0.5), skin: DARK },
    ...piers.map((c) => ({ c, skin: PLAIN })),
    { c: slab(-0.5, 0.3, -0.5, 0.5, 0.5, 0.5), skin: DRESSED, top: true },
  ];
}

/** A pier of a loop stone: from one corner to the other, between sill and head. */
const pier = (x0: number, z0: number, x1: number, z1: number): Convex => slab(x0, -0.3, z0, x1, 0.3, z1, 0.028);

/** The cut blocks a piece is made of. */
function stones(type: BT): Stone[] {
  switch (type) {
    case BT.Loop: {
      // The slit runs from back to front and narrows towards the front: splayed jambs.
      const k = Math.hypot(1, 0.11);
      const right = pier(0.05, -0.5, 0.5, 0.5).cut(-1, 0, -0.11, -0.105 / k);
      const left = pier(-0.5, -0.5, -0.05, 0.5).cut(1, 0, -0.11, -0.105 / k);
      return loop([left, right]);
    }
    case BT.LoopL:
      return loop([pier(0.07, 0.07, 0.5, 0.5), pier(-0.5, -0.5, -0.07, 0.5), pier(-0.07, -0.5, 0.5, -0.07)]);
    case BT.LoopT:
      return loop([pier(-0.5, -0.5, 0.5, -0.07), pier(-0.5, 0.07, -0.07, 0.5), pier(0.07, 0.07, 0.5, 0.5)]);
    case BT.LoopX:
      return loop([pier(-0.5, -0.5, -0.07, -0.07), pier(0.07, -0.5, 0.5, -0.07), pier(-0.5, 0.07, -0.07, 0.5), pier(0.07, 0.07, 0.5, 0.5)]);
    case BT.Niche: {
      // A recess with a pointed head: two stones lean together over it.
      const k = Math.hypot(0.9, 1);
      return [
        { c: slab(-0.5, -0.5, -0.5, 0.5, 0.5, 0.14), skin: DARK },
        { c: slab(-0.5, -0.5, 0.14, 0.5, -0.27, 0.5), skin: PLAIN },
        { c: slab(-0.5, -0.27, 0.14, -0.25, 0.5, 0.5), skin: PLAIN, top: true },
        { c: slab(0.25, -0.27, 0.14, 0.5, 0.5, 0.5), skin: PLAIN, top: true },
        { c: slab(-0.25, 0.1, 0.14, 0, 0.5, 0.5, 0).cut(0.9, -1, 0, -0.36 / k), skin: DRESSED, top: true },
        { c: slab(0, 0.1, 0.14, 0.25, 0.5, 0.5, 0).cut(-0.9, -1, 0, -0.36 / k), skin: DRESSED, top: true },
      ];
    }
    case BT.Bay: {
      const [lower, upper] = courses(bow(slab(-0.5, -0.5, -0.5, 0.5, 0.5, 0.5), 0.625, -0.125, 53.13, 6), [0]);
      return [{ c: lower, skin: PLAIN }, { c: upper, skin: DRESSED, top: true }];
    }
    case BT.LongBay: {
      // One shallow curve over two cells, in two courses with their joints staggered.
      const whole = bow(slab(-1, -0.5, -0.5, 1, 0.5, 0.5), 2.125, -1.625, 28.07, 8);
      const [lower, upper] = courses(whole, [0]);
      const split = (c: Convex, x: number): Convex[] => [c.clone().cut(1, 0, 0, x - 0.011), c.cut(-1, 0, 0, -x - 0.011)];
      const [a, b] = split(lower, -0.3);
      const [d, e] = split(upper, 0.3);
      return [{ c: a, skin: PLAIN }, { c: b, skin: DRESSED }, { c: d, skin: DRESSED, top: true }, { c: e, skin: PLAIN, top: true }];
    }
    case BT.RoundEnd: {
      const [lower, upper] = courses(bow(slab(-0.5, -0.5, -0.5, 0.5, 0.5, 0.5), 0.5, 0, 90, 7), [0]);
      return [{ c: lower, skin: PLAIN }, { c: upper, skin: DRESSED, top: true }];
    }
    case BT.Corbel:
      // Three courses, each standing out past the one below, their lower edges cut back.
      return [
        { c: slab(-0.5, -0.5, -0.5, 0.5, -0.17, -0.02).cut(0, -1, 1, 0.36 / Q), skin: DARK },
        { c: slab(-0.5, -0.17, -0.5, 0.5, 0.16, 0.24).cut(0, -1, 1, 0.29 / Q), skin: PLAIN },
        { c: slab(-0.5, 0.16, -0.5, 0.5, 0.5, 0.5).cut(0, -1, 1, 0.22 / Q), skin: DRESSED, top: true },
      ];
    case BT.CorbelL:
      return [
        { c: slab(-0.5, -0.5, -0.5, -0.02, -0.17, -0.02).cut(0, -1, 1, 0.36 / Q).cut(1, -1, 0, 0.36 / Q), skin: DARK },
        { c: slab(-0.5, -0.17, -0.5, 0.24, 0.16, 0.24).cut(0, -1, 1, 0.29 / Q).cut(1, -1, 0, 0.29 / Q), skin: PLAIN },
        { c: slab(-0.5, 0.16, -0.5, 0.5, 0.5, 0.5).cut(0, -1, 1, 0.22 / Q).cut(1, -1, 0, 0.22 / Q), skin: DRESSED, top: true },
      ];
    case BT.Ledge: {
      // A slab carried on two haunches that curve down to the wall, with a strip of wall behind them.
      const R = 0.76;
      const haunch = (x: number): Convex => {
        const c = slab(x - 0.13, -0.5, -0.5, x + 0.13, 0.22, 0.3, 0.02);
        for (const deg of [12, 34, 56, 78]) {
          const t = (deg * Math.PI) / 180;
          c.cut(0, -Math.sin(t), Math.cos(t), R - 0.22 * Math.sin(t) - 0.5 * Math.cos(t));
        }
        return c;
      };
      return [
        { c: slab(-0.5, -0.5, -0.5, 0.5, 0.22, -0.38), skin: DARK },
        { c: haunch(-0.27), skin: PLAIN },
        { c: haunch(0.27), skin: PLAIN },
        { c: slab(-0.5, 0.22, -0.5, 0.5, 0.5, 0.5), skin: DRESSED, top: true },
      ];
    }
    case BT.Coping: {
      // A saddle back: the ridge runs across the face, and the rain runs off both ways.
      const k = Math.hypot(0.5, 0.4);
      const cap = slab(-0.5, -0.02, -0.5, 0.5, 0.5, 0.5, 0.02);
      for (const s of [-1, 1]) cap.cut(0, 0.5 / k, (s * 0.4) / k, 0.25 / k);
      return [{ c: slab(-0.5, -0.5, -0.5, 0.5, -0.04, 0.5), skin: PLAIN }, { c: cap, skin: DRESSED, top: true }];
    }
    case BT.Cap: {
      const k = Math.hypot(0.5, 0.4);
      const cap = slab(-0.5, -0.02, -0.5, 0.5, 0.5, 0.5, 0.02);
      for (const s of [-1, 1]) {
        cap.cut(0, 0.5 / k, (s * 0.4) / k, 0.25 / k);
        cap.cut((s * 0.4) / k, 0.5 / k, 0, 0.25 / k);
      }
      return [{ c: slab(-0.5, -0.5, -0.5, 0.5, -0.04, 0.5), skin: PLAIN }, { c: cap, skin: DRESSED, top: true }];
    }
    case BT.Parapet:
      // A breast wall along the face, and a merlon standing on the middle of it under a wider cap.
      return [
        { c: slab(-0.5, -0.5, -0.2, 0.5, 0.02, 0.5), skin: PLAIN, top: true },
        { c: slab(-0.27, 0.02, -0.17, 0.27, 0.39, 0.47), skin: PLAIN },
        { c: slab(-0.31, 0.39, -0.2, 0.31, 0.5, 0.5, 0.025), skin: DRESSED, top: true },
      ];
    case BT.ParapetL:
      // The breast wall goes round the corner, and the merlon stands on the corner.
      return [
        { c: slab(-0.5, -0.5, -0.2, 0.5, 0.02, 0.5), skin: PLAIN, top: true },
        { c: slab(-0.2, -0.5, -0.5, 0.5, 0.02, -0.2), skin: PLAIN, top: true },
        { c: slab(-0.03, 0.02, -0.03, 0.47, 0.39, 0.47), skin: PLAIN },
        { c: slab(-0.07, 0.39, -0.07, 0.5, 0.5, 0.5, 0.025), skin: DRESSED, top: true },
      ];
    case BT.Pier:
      // One merlon the whole width, in two courses under a cap that stands a little proud.
      return [
        { c: slab(-0.5, -0.5, -0.2, 0.5, 0.02, 0.5), skin: PLAIN },
        { c: slab(-0.47, 0.02, -0.17, 0.47, 0.37, 0.47), skin: DARK },
        { c: slab(-0.5, 0.37, -0.22, 0.5, 0.5, 0.5, 0.03), skin: DRESSED, top: true },
      ];
    case BT.Bollard:
      // A square foot, a stout shaft, a collar for the rope, and a domed head.
      return [
        { c: slab(-0.37, -0.5, -0.37, 0.37, -0.36, 0.37), skin: DARK },
        { c: drum(0.26, -0.36, 0.2, 0), skin: PLAIN },
        { c: drum(0.31, 0.2, 0.3, 0.03), skin: DRESSED },
        { c: drum(0.27, 0.3, 0.5, 0.1), skin: DRESSED, top: true },
      ];
    default:
      return [{ c: slab(-0.5, -0.5, -0.5, 0.5, 0.5, 0.5), skin: PLAIN, top: true }];
  }
}

const BROKEN: Skin = { c: P.stoneDark, vary: 0.09, rough: 0.98 };

/**
 * One of the shaped stones, finished: its stones in their colours, baked shade, tops weathered
 * pale. `level` 0 is whole. 1 is hard hit: an upper corner is knocked off right through the piece
 * and a lower one chipped, and the stones the break went through have settled and show raw.
 */
export function masonryBlock(type: BT, level = 0): Geo {
  const long = type === BT.LongBay ? 2 : 1;
  const parts = stones(type).map((st) => {
    let skin = st.skin;
    if (level === 1) {
      const before = st.c.faces.length;
      // The same two breaks through every stone of the piece, so that it reads as one blow.
      st.c.cut(0.62 / long, 0.66, 0.42, 0.52).cut(-0.5 / long, -0.7, -0.5, 0.6);
      if (st.c.faces.length !== before) {
        skin = BROKEN;
        st.c.move(0.012, -0.016, 0.008);
      }
    }
    const g = st.c.geo(skin);
    return st.top ? topTint(g, P.stoneLight, level === 1 ? 0.2 : 0.35, 3) : g;
  });
  return model(parts, AO);
}

/** The plain shape of a shaped stone, for plans and the placing cursor. */
export function planMasonry(type: BT): Geo {
  return model(stones(type).map((st) => st.c.geo({ c: 0xffffff })), false);
}
