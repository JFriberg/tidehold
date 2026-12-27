// Shaped stone and carpentry: Tidehold's own kits. Every piece is built up from a few cut blocks or
// timbers, like the plain stone and timber it stands beside, fills one cell (the long bay stone: two),
// and is centred on the middle of it with its face towards +z. The view turns it to the side `dir` names.
import { BT, isTimber } from '../sim/config';
import { Convex, type Geo, type Skin, model, topTint } from './kit';
import { P } from './palette';

const PLAIN: Skin = { c: P.stone, vary: 0.06, rough: 0.96 };
const DRESSED: Skin = { c: [P.stone, P.stoneLight], vary: 0.05, rough: 0.94 };
const DARK: Skin = { c: [P.stoneDark, P.stone], vary: 0.07, rough: 0.97 };
// Timber: pale where it is sawn, dark where it is weathered; daub is limewashed; shingles are split
// from the trunk and go grey-brown in the weather.
const WOOD: Skin = { c: [P.wood, P.woodLight], vary: 0.08, rough: 0.9 };
const WOOD_D: Skin = { c: [P.woodDark, P.wood], vary: 0.09, rough: 0.92 };
const DAUB: Skin = { c: [P.whitewash, P.cream], vary: 0.04, rough: 1 };
const SHINGLE: Skin = { c: [P.trunk, P.woodDark], vary: 0.13, rough: 0.96 };
const AO = { ground: null, dist: 0.22, strength: 0.75 } as const;
const BEVEL = 0.035;
const Q = Math.SQRT2;

/** One cut block of a piece, and which stone it is of. */
interface Stone {
  c: Convex;
  skin: Skin;
  /** Its top is weathered pale (the stones that end a piece upwards). */
  top?: boolean;
  /** ...to this colour (stone: its own pale; timber: sawn wood). */
  tint?: number;
  /** Left out of the baked shade: a panel whose corners lie inside the timber round it would come out dark all over. */
  flat?: boolean;
}

/** Cut a solid by the plane a . p <= b (a need not be of length one). */
const keep = (c: Convex, ax: number, ay: number, az: number, b: number): Convex => c.cut(ax, ay, az, b / Math.hypot(ax, ay, az));

/** A straight timber from (x0, y0) to (x1, y1), `t` thick, between z0 and z1: a brace. Its ends are cut square to the frame. */
function strut(x0: number, y0: number, x1: number, y1: number, z0: number, z1: number, t: number): Convex {
  const c = slab(Math.min(x0, x1), Math.min(y0, y1), z0, Math.max(x0, x1), Math.max(y0, y1), z1, 0);
  const dx = x1 - x0, dy = y1 - y0;
  const d0 = -dy * x0 + dx * y0;
  const len = Math.hypot(dx, dy);
  keep(c, -dy, dx, 0, d0 + (t / 2) * len);
  keep(c, dy, -dx, 0, -d0 + (t / 2) * len);
  return c;
}

/**
 * One course of shingles on a slope of one in one that falls towards +z (`s` -1: towards -z): the
 * part of the roof between the heights y0 and y0 + 1/4, solid down to the floor of its layer. The
 * butt of each course stands a little proud of the one below. The lowest (`eave`) hangs out over the wall.
 */
function course(y0: number, s: number, eave: boolean, x0 = -0.5, x1 = 0.5): Convex {
  const y1 = y0 + 0.25;
  const lip = 0.04;
  const out = eave ? 0.12 : 0;
  const zHi = Math.max(-0.5, -y1 - 0.03), zLo = -y0 + out;
  const c = slab(x0, eave ? y0 - 0.1 : y0 - 0.02, s > 0 ? zHi : -zLo, x1, 0.5, s > 0 ? zLo : -zHi, 0);
  keep(c, 0, 0.25, s * (0.25 - lip), lip * y1);
  // (Under the eave it is cut back to a board's thickness.)
  if (eave) keep(c, 0, -1, -s, 0.17);
  return c;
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

/** The cut blocks a piece is made of. (`join`: for a fence, the sides it runs to when those are not the two it is laid with.) */
function stones(type: BT, join = 0): Stone[] {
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
    case BT.ParapetV:
      // Where the breast wall turns an inner corner: a stout block in that corner, its merlon on it.
      return [
        { c: slab(-0.5, -0.5, -0.2, 0.2, 0.02, 0.5), skin: PLAIN, top: true },
        { c: slab(-0.47, 0.02, -0.03, 0.03, 0.39, 0.47), skin: PLAIN },
        { c: slab(-0.5, 0.39, -0.07, 0.07, 0.5, 0.5, 0.025), skin: DRESSED, top: true },
      ];
    case BT.Merlon:
      // A tooth on a foot course, under a flat cap that stands a little proud.
      return [
        { c: slab(-0.5, -0.5, -0.5, 0.5, -0.34, 0.5), skin: DARK },
        { c: slab(-0.43, -0.34, -0.43, 0.43, 0.32, 0.43), skin: PLAIN },
        { c: slab(-0.5, 0.32, -0.5, 0.5, 0.5, 0.5, 0.04), skin: DRESSED, top: true },
      ];
    case BT.MerlonGable:
    case BT.MerlonSpire: {
      // The same under a cap that sheds the rain: pitched two ways, or to a point.
      const cap = slab(-0.5, 0.12, -0.5, 0.5, 0.5, 0.5, 0.02);
      for (const s of [-1, 1]) {
        keep(cap, 0, 1, s * 0.72, 0.48);
        if (type === BT.MerlonSpire) keep(cap, s * 0.72, 1, 0, 0.48);
      }
      return [
        { c: slab(-0.5, -0.5, -0.5, 0.5, -0.34, 0.5), skin: DARK },
        { c: slab(-0.43, -0.34, -0.43, 0.43, 0.12, 0.43), skin: PLAIN },
        { c: cap, skin: DRESSED, top: true },
      ];
    }
    case BT.MerlonSlit:
      // Two cheeks with a slit between them, front to back.
      return [
        { c: slab(-0.5, -0.5, -0.5, 0.5, -0.34, 0.5), skin: DARK },
        { c: slab(-0.43, -0.34, -0.43, -0.065, 0.32, 0.43, 0.028), skin: PLAIN },
        { c: slab(0.065, -0.34, -0.43, 0.43, 0.32, 0.43, 0.028), skin: PLAIN },
        { c: slab(-0.5, 0.32, -0.5, 0.5, 0.5, 0.5, 0.04), skin: DRESSED, top: true },
      ];
    case BT.CrownPillar: {
      // A slender shaft; its head spreads four ways under a square plate.
      const arm = (along: number): Convex => {
        const c = along ? slab(-0.12, 0.1, -0.5, 0.12, 0.43, 0.5, 0.02) : slab(-0.5, 0.1, -0.12, 0.5, 0.43, 0.12, 0.02);
        for (const s of [-1, 1]) keep(c, along ? 0 : s, -1, along ? s : 0, 0.07);
        return c;
      };
      return [
        { c: slab(-0.24, -0.5, -0.24, 0.24, -0.4, 0.24), skin: DARK },
        { c: drum(0.16, -0.4, 0.12, 0), skin: PLAIN },
        { c: arm(0), skin: PLAIN },
        { c: arm(1), skin: PLAIN },
        { c: slab(-0.5, 0.43, -0.5, 0.5, 0.5, 0.5, 0.02), skin: DRESSED, top: true },
      ];
    }
    case BT.CrownPier: {
      // A stout pier, and three courses that step out all round as they rise.
      const step = (r: number, y0: number, y1: number, skin: Skin, top = false): Stone => {
        const c = slab(-r, y0, -r, r, y1, r, 0.02);
        for (const [sx, sz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) keep(c, sx, -1, sz, r - y0 - 0.09);
        return { c, skin, top };
      };
      return [
        { c: slab(-0.33, -0.5, -0.33, 0.33, -0.38, 0.33), skin: DARK },
        { c: slab(-0.27, -0.38, -0.27, 0.27, -0.03, 0.27), skin: PLAIN },
        step(0.36, -0.03, 0.17, DARK),
        step(0.44, 0.17, 0.34, PLAIN),
        step(0.5, 0.34, 0.5, DRESSED, true),
      ];
    }
    case BT.Channel:
    case BT.ChannelL:
    case BT.ChannelT:
    case BT.ChannelX:
    case BT.ChannelEnd: {
      // A channel a hand deep in the top of the stone: straight through, round a corner, three ways, four, or stopped.
      const a = 0.15;
      const land = (x0: number, z0: number, x1: number, z1: number): Stone => ({ c: slab(x0, 0.25, z0, x1, 0.5, z1, 0.028), skin: DRESSED, top: true });
      const lands =
        type === BT.Channel ? [land(-0.5, -0.5, -a, 0.5), land(a, -0.5, 0.5, 0.5)]
          : type === BT.ChannelL ? [land(a, a, 0.5, 0.5), land(-0.5, -0.5, -a, 0.5), land(-a, -0.5, 0.5, -a)]
            : type === BT.ChannelT ? [land(-0.5, -0.5, 0.5, -a), land(-0.5, a, -a, 0.5), land(a, a, 0.5, 0.5)]
              : type === BT.ChannelX ? [land(-0.5, -0.5, -a, -a), land(a, -0.5, 0.5, -a), land(-0.5, a, -a, 0.5), land(a, a, 0.5, 0.5)]
                : [land(-0.5, -0.5, -a, 0.5), land(a, -0.5, 0.5, 0.5), land(-a, -0.5, a, -a)];
      return [{ c: slab(-0.5, -0.5, -0.5, 0.5, 0.25, 0.5), skin: PLAIN }, ...lands];
    }
    // ---- carpentry ----
    case BT.Post:
      // A squared post on a foot block, a head block to take the load.
      return [
        { c: slab(-0.17, -0.5, -0.17, 0.17, -0.42, 0.17, 0.015), skin: WOOD_D },
        { c: slab(-0.105, -0.42, -0.105, 0.105, 0.4, 0.105, 0.02), skin: WOOD },
        { c: slab(-0.22, 0.4, -0.22, 0.22, 0.5, 0.22, 0.02), skin: WOOD_D, top: true },
      ];
    case BT.Beam:
      // A squared beam across the face, at the head of the cell: what stands on the cell rests on it, and one walks under it.
      return [
        { c: slab(-0.5, 0.2, -0.13, 0.5, 0.5, 0.13, 0.03), skin: WOOD, top: true },
        // (Two pegs through it, where it would be pinned to what it lies on.)
        { c: slab(-0.34, 0.3, -0.15, -0.28, 0.4, 0.15, 0.012), skin: WOOD_D },
        { c: slab(0.28, 0.3, -0.15, 0.34, 0.4, 0.15, 0.012), skin: WOOD_D },
      ];
    case BT.Brace:
      // The head of a post: the post, a beam across the face on it, and a brace up to the beam on either side.
      return [
        { c: slab(-0.5, 0.2, -0.13, 0.5, 0.5, 0.13, 0.03), skin: WOOD, top: true },
        { c: slab(-0.105, -0.5, -0.105, 0.105, 0.2, 0.105, 0.02), skin: WOOD },
        { c: strut(-0.44, 0.2, -0.105, -0.2, -0.06, 0.06, 0.1), skin: WOOD_D },
        { c: strut(0.44, 0.2, 0.105, -0.2, -0.06, 0.06, 0.1), skin: WOOD_D },
      ];
    case BT.Frame:
    case BT.Window: {
      // A sill, a head plate and four corner posts, filled with daub that sits a little back from the timber.
      const out: Stone[] = [
        { c: slab(-0.5, -0.5, -0.5, 0.5, -0.38, 0.5, 0.02), skin: WOOD_D },
        { c: slab(-0.5, 0.38, -0.5, 0.5, 0.5, 0.5, 0.02), skin: WOOD_D, top: true },
      ];
      for (const x0 of [-0.5, 0.37]) for (const z0 of [-0.5, 0.37]) out.push({ c: slab(x0, -0.38, z0, x0 + 0.13, 0.38, z0 + 0.13, 0.015), skin: WOOD });
      const d = 0.455;
      if (type === BT.Frame) {
        out.push({ c: slab(-d, -0.38, -d, d, 0.38, d, 0), skin: DAUB, flat: true });
        // A brace across the front and across the back, proud of the daub.
        out.push({ c: strut(-0.37, -0.38, 0.37, 0.38, 0.44, 0.49, 0.085), skin: WOOD });
        out.push({ c: strut(0.37, -0.38, -0.37, 0.38, -0.49, -0.44, 0.085), skin: WOOD });
      } else {
        // The window goes through the wall, front to back: a board under it, a lintel over it, a bar down and a bar across.
        out.push({ c: slab(-d, -0.38, -d, d, -0.14, d, 0), skin: DAUB, flat: true });
        out.push({ c: slab(-d, 0.24, -d, d, 0.38, d, 0), skin: DAUB, flat: true });
        out.push({ c: slab(-d, -0.14, -d, -0.22, 0.24, d, 0), skin: DAUB, flat: true });
        out.push({ c: slab(0.22, -0.14, -d, d, 0.24, d, 0), skin: DAUB, flat: true });
        out.push({ c: slab(-0.27, -0.19, -0.5, 0.27, -0.125, 0.5, 0.012), skin: WOOD });
        out.push({ c: slab(-0.27, 0.225, -0.49, 0.27, 0.29, 0.49, 0.012), skin: WOOD });
        out.push({ c: slab(-0.02, -0.125, -0.05, 0.02, 0.225, 0.05, 0), skin: WOOD_D });
        out.push({ c: slab(-0.22, 0.03, -0.04, 0.22, 0.07, 0.04, 0), skin: WOOD_D });
      }
      return out;
    }
    case BT.Palisade: {
      // Three stakes side by side, pointed, the middle one a little taller; two ties across the back.
      const out: Stone[] = [];
      [-0.335, 0, 0.335].forEach((xc, i) => {
        const tip = i === 1 ? 0.5 : 0.44;
        const c = slab(xc - 0.16, -0.5, -0.2, xc + 0.16, tip, 0.2, 0.05);
        for (const s of [-1, 1]) {
          keep(c, s * 1.5, 1, 0, tip + s * 1.5 * xc);
          keep(c, 0, 1, s * 1.2, tip);
        }
        out.push({ c, skin: i === 1 ? WOOD : WOOD_D, top: true });
      });
      out.push({ c: slab(-0.5, -0.22, -0.27, 0.5, -0.12, -0.19, 0.012), skin: WOOD_D });
      out.push({ c: slab(-0.5, 0.12, -0.27, 0.5, 0.22, -0.19, 0.012), skin: WOOD_D });
      return out;
    }
    case BT.Fence:
    case BT.FenceL: {
      // A post in the middle of the cell and two rails to every side it joins (bits over +x, +z, -x,
      // -z): across the face, round a corner (to +x and +z) - or, where more runs meet, three ways
      // and four. A rail that runs straight through is one length of timber.
      const sides = join || (type === BT.Fence ? 5 : 3);
      const rail = (y: number, x0: number, z0: number, x1: number, z1: number): Stone => ({ c: slab(x0, y - 0.045, z0, x1, y + 0.045, z1, 0.012), skin: WOOD });
      const out: Stone[] = [{ c: slab(-0.07, -0.5, -0.07, 0.07, 0.27, 0.07, 0.015), skin: WOOD_D, top: true }];
      for (const y of [-0.2, 0.1]) {
        if ((sides & 5) === 5) out.push(rail(y, -0.5, -0.03, 0.5, 0.03));
        else if (sides & 1) out.push(rail(y, 0, -0.03, 0.5, 0.03));
        else if (sides & 4) out.push(rail(y, -0.5, -0.03, 0, 0.03));
        if ((sides & 10) === 10) out.push(rail(y, -0.03, -0.5, 0.03, 0.5));
        else if (sides & 2) out.push(rail(y, -0.03, 0, 0.03, 0.5));
        else if (sides & 8) out.push(rail(y, -0.03, -0.5, 0.03, 0));
      }
      return out;
    }
    case BT.Roof: {
      // Four courses of shingles down the slope: the eave at the face, the head at the back. Under
      // them the gable is boarded in, a little back from the edge of the shingles.
      const gable = slab(-0.47, -0.5, -0.5, 0.47, 0.5, 0.5, 0);
      keep(gable, 0, 1, 1, -0.035);
      return [
        { c: gable, skin: WOOD_D },
        ...[0, 1, 2, 3].map((i): Stone => ({ c: course(-0.5 + i * 0.25, 1, i === 0), skin: SHINGLE, top: true, tint: P.trunkLight })),
      ];
    }
    case BT.Ridge: {
      // Two short slopes that meet under a ridge board: the ridge runs across the face.
      const gable = slab(-0.47, -0.5, -0.5, 0.47, 0, 0.5, 0);
      for (const s of [-1, 1]) keep(gable, 0, 1, s, -0.035);
      return [
        { c: gable, skin: WOOD_D },
        ...[1, -1].flatMap((s) => [0, 1].map((i): Stone => ({ c: course(-0.5 + i * 0.25, s, i === 0), skin: SHINGLE, top: true, tint: P.trunkLight }))),
        { c: slab(-0.5, -0.06, -0.085, 0.5, 0.05, 0.085, 0.02), skin: WOOD_D, top: true },
      ];
    }
    case BT.RoofL:
    case BT.RoofCap: {
      // A slope round an outer corner: it falls to the face and to +x, and the two meet in a hip.
      // The peak is four of those corners at half the size, under a turned knob.
      const lip = 0.04;
      if (type === BT.RoofL) {
        const body = slab(-0.5, -0.5, -0.5, 0.47, 0.5, 0.47, 0);
        keep(body, 0, 1, 1, -0.035);
        keep(body, 1, 1, 0, -0.035);
        return [
          { c: body, skin: WOOD_D },
          ...[0, 1, 2, 3].map((i): Stone => {
            const y0 = -0.5 + i * 0.25, y1 = y0 + 0.25;
            const lo = -y0 + (i === 0 ? 0.12 : 0);
            const c = slab(-0.5, i === 0 ? y0 - 0.1 : y0 - 0.02, -0.5, lo, 0.5, lo, 0);
            keep(c, 0, 0.25, 0.25 - lip, lip * y1);
            keep(c, 0.25 - lip, 0.25, 0, lip * y1);
            return { c, skin: SHINGLE, top: true, tint: P.trunkLight };
          }),
        ];
      }
      const out: Stone[] = [];
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          for (const i of [0, 1]) {
            // A quarter of the peak: its high corner is the middle of the cell, its courses half as long.
            const y0 = -0.5 + i * 0.25, y1 = y0 + 0.25;
            const lo = 0.5 - i * 0.25 + (i === 0 ? 0.12 : 0);
            const c = slab(Math.min(0, sx * lo), i === 0 ? y0 - 0.1 : y0 - 0.02, Math.min(0, sz * lo), Math.max(0, sx * lo), 0.5, Math.max(0, sz * lo), 0);
            keep(c, 0, 0.25, sz * (0.25 - lip), lip * y1);
            keep(c, sx * (0.25 - lip), 0.25, 0, lip * y1);
            out.push({ c, skin: SHINGLE, top: true, tint: P.trunkLight });
          }
        }
      }
      out.push({ c: slab(-0.06, -0.04, -0.06, 0.06, 0.1, 0.06, 0.02), skin: WOOD_D, top: true });
      out.push({ c: slab(-0.035, 0.1, -0.035, 0.035, 0.2, 0.035, 0.012), skin: WOOD_D, top: true });
      return out;
    }
    default:
      return [{ c: slab(-0.5, -0.5, -0.5, 0.5, 0.5, 0.5), skin: PLAIN, top: true }];
  }
}

const BROKEN: Skin = { c: P.stoneDark, vary: 0.09, rough: 0.98 };
const SPLIT: Skin = { c: [P.woodDark, P.trunk], vary: 0.1, rough: 0.97 };

/**
 * One of the shaped stones, finished: its stones in their colours, baked shade, tops weathered
 * pale. `level` 0 is whole. 1 is hard hit: an upper corner is knocked off right through the piece
 * and a lower one chipped, and the stones the break went through have settled and show raw.
 */
export function masonryBlock(type: BT, level = 0, join = 0): Geo {
  const long = type === BT.LongBay ? 2 : 1;
  const timber = isTimber(type);
  const flat: Geo[] = [];
  const parts: Geo[] = [];
  for (const st of stones(type, join)) {
    let skin = st.skin;
    if (level === 1) {
      const before = st.c.faces.length;
      // The same two breaks through every stone of the piece, so that it reads as one blow.
      st.c.cut(0.62 / long, 0.66, 0.42, 0.52).cut(-0.5 / long, -0.7, -0.5, 0.6);
      if (st.c.faces.length !== before) {
        skin = timber ? SPLIT : BROKEN;
        st.c.move(0.012, -0.016, 0.008);
      }
    }
    const g = st.c.geo(skin);
    (st.flat ? flat : parts).push(st.top ? topTint(g, st.tint ?? (timber ? P.woodLight : P.stoneLight), (level === 1 ? 0.2 : 0.35) * (timber ? 0.7 : 1), 3) : g);
  }
  const shaded = model(parts, AO);
  return flat.length ? model([shaded, ...flat], false) : shaded;
}

/** The plain shape of a shaped stone, for plans and the placing cursor. */
export function planMasonry(type: BT, join = 0): Geo {
  return model(stones(type, join).map((st) => st.c.geo({ c: 0xffffff })), false);
}
