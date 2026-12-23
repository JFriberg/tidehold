// Modelling kit: every model in Tidehold is built in code from the pieces in this file.
//
// A model is one merged geometry. Colour is painted on its vertices, and a second vertex attribute
// (`surf`) says how rough, how metallic and how self-lit each part is, so a whole model, iron bands,
// glowing eyes and all, draws with one material in one call. Soft shade in corners and under overhangs
// is worked out once per model (bakeAO) and stored in the vertex colours.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export type Geo = THREE.BufferGeometry;

export interface Skin {
  /** Colour, or [bottom, top] for a gradient over the piece's own height. */
  c: number | readonly [number, number];
  rough?: number;
  metal?: number;
  /** How strongly the piece gives off its own colour as light. */
  glow?: number;
  /** Tone difference between one flat face and the next, 0..1. */
  vary?: number;
  /** Shade round instead of faceted. */
  smooth?: boolean;
}

const hashF = (a: number, b: number, c: number, d: number): number => {
  let h = (Math.imul(a | 0, 374761393) ^ Math.imul(b | 0, 668265263) ^ Math.imul(c | 0, 2147483647) ^ Math.imul(d | 0, 1274126177)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
};

const cA = new THREE.Color();
const cB = new THREE.Color();
const cT = new THREE.Color();

/** Give a raw piece its normals, colour and surface values. Returns a non-indexed geometry. */
export function dress(input: Geo, s: Skin): Geo {
  let g = input;
  if (g.index) g = g.toNonIndexed();
  if (!s.smooth || !g.getAttribute('normal')) g.computeVertexNormals();
  for (const name of Object.keys(g.attributes)) if (name !== 'position' && name !== 'normal') g.deleteAttribute(name);
  g.clearGroups();
  const pos = g.getAttribute('position');
  const n = pos.count;
  const col = new Float32Array(n * 3);
  const surf = new Float32Array(n * 3);
  let y0 = Infinity, y1 = -Infinity;
  for (let i = 0; i < n; i++) {
    const y = pos.getY(i);
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  }
  const span = Math.max(1e-6, y1 - y0);
  const grad = typeof s.c !== 'number';
  if (grad) {
    cA.setHex((s.c as readonly [number, number])[0]);
    cB.setHex((s.c as readonly [number, number])[1]);
  } else {
    cA.setHex(s.c as number);
  }
  const vary = s.smooth ? 0 : (s.vary ?? 0);
  const rough = s.rough ?? 0.85;
  const metal = s.metal ?? 0;
  const glow = s.glow ?? 0;
  const p = pos.array as Float32Array;
  for (let t = 0; t < n; t += 3) {
    let tone = 1;
    if (vary > 0) {
      // Every triangle lying in the same plane gets the same tone, so a quad stays one face.
      const ax = p[t * 3], ay = p[t * 3 + 1], az = p[t * 3 + 2];
      const ux = p[t * 3 + 3] - ax, uy = p[t * 3 + 4] - ay, uz = p[t * 3 + 5] - az;
      const vx = p[t * 3 + 6] - ax, vy = p[t * 3 + 7] - ay, vz = p[t * 3 + 8] - az;
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const l = Math.hypot(nx, ny, nz) || 1;
      nx /= l; ny /= l; nz /= l;
      const d = nx * ax + ny * ay + nz * az;
      tone = 1 + vary * (hashF(Math.round(nx * 6), Math.round(ny * 6), Math.round(nz * 6), Math.round(d * 50)) - 0.5) * 2;
    }
    for (let k = 0; k < 3; k++) {
      const i = t + k;
      if (grad) cT.copy(cA).lerp(cB, (p[i * 3 + 1] - y0) / span);
      else cT.copy(cA);
      col[i * 3] = cT.r * tone;
      col[i * 3 + 1] = cT.g * tone;
      col[i * 3 + 2] = cT.b * tone;
      surf[i * 3] = rough;
      surf[i * 3 + 1] = metal;
      surf[i * 3 + 2] = glow;
    }
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setAttribute('surf', new THREE.BufferAttribute(surf, 3));
  g.userData.smooth = !!s.smooth;
  return g;
}

/** Positions and normals only, not indexed: what `dress` and `merge` work on. */
function raw(g: Geo, smooth: boolean): Geo {
  let out = g;
  if (out.index) out = out.toNonIndexed();
  if (!smooth || !out.getAttribute('normal')) out.computeVertexNormals();
  for (const name of Object.keys(out.attributes)) if (name !== 'position' && name !== 'normal') out.deleteAttribute(name);
  out.clearGroups();
  return out;
}

export function merge(parts: (Geo | null | undefined | false)[]): Geo {
  const list = parts.filter(Boolean) as Geo[];
  if (list.length === 1) return list[0];
  const g = mergeGeometries(list, false);
  if (!g) throw new Error('merge: pieces do not share the same attributes');
  return g;
}

// ---- pieces --------------------------------------------------------------------------------------

/** A box with its twelve edges cut off, so that every edge catches the light. */
function chamferBox(w: number, h: number, d: number, r: number): Geo {
  const a = w / 2, b = h / 2, c = d / 2;
  const e = Math.min(r, a * 0.98, b * 0.98, c * 0.98);
  const out: number[] = [];
  const tri = (p: number[], q: number[], s: number[]): void => {
    // Wind every triangle outwards (the box is convex and centred).
    const ux = q[0] - p[0], uy = q[1] - p[1], uz = q[2] - p[2];
    const vx = s[0] - p[0], vy = s[1] - p[1], vz = s[2] - p[2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const mx = p[0] + q[0] + s[0], my = p[1] + q[1] + s[1], mz = p[2] + q[2] + s[2];
    if (nx * mx + ny * my + nz * mz >= 0) out.push(...p, ...q, ...s);
    else out.push(...p, ...s, ...q);
  };
  const quad = (p: number[], q: number[], s: number[], t: number[]): void => {
    tri(p, q, s);
    tri(p, s, t);
  };
  const half = [a, b, c];
  // Faces: axis i points out, j and k span the face.
  for (let i = 0; i < 3; i++) {
    const j = (i + 1) % 3, k = (i + 2) % 3;
    for (const si of [-1, 1]) {
      const v = (sj: number, sk: number): number[] => {
        const o = [0, 0, 0];
        o[i] = si * half[i];
        o[j] = sj * (half[j] - e);
        o[k] = sk * (half[k] - e);
        return o;
      };
      quad(v(-1, -1), v(1, -1), v(1, 1), v(-1, 1));
    }
  }
  // Edges: between the faces of axis i and axis j, running along k.
  for (let i = 0; i < 3; i++) {
    const j = (i + 1) % 3, k = (i + 2) % 3;
    for (const si of [-1, 1]) {
      for (const sj of [-1, 1]) {
        const v = (onI: boolean, sk: number): number[] => {
          const o = [0, 0, 0];
          o[i] = si * (onI ? half[i] : half[i] - e);
          o[j] = sj * (onI ? half[j] - e : half[j]);
          o[k] = sk * (half[k] - e);
          return o;
        };
        quad(v(true, -1), v(true, 1), v(false, 1), v(false, -1));
      }
    }
  }
  // Corners.
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      for (const sz of [-1, 1]) {
        tri([sx * a, sy * (b - e), sz * (c - e)], [sx * (a - e), sy * b, sz * (c - e)], [sx * (a - e), sy * (b - e), sz * c]);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(out, 3));
  return g;
}

/** A piece from loose triangles (nine numbers each), wound anticlockwise as seen from outside. */
export function mesh(tris: number[], s: Skin): Geo {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(tris, 3));
  return dress(g, s);
}

/** Box centred on the origin. `bevel` cuts the edges. */
export const box = (w: number, h: number, d: number, s: Skin, bevel = 0): Geo =>
  dress(bevel > 0 ? chamferBox(w, h, d, bevel) : new THREE.BoxGeometry(w, h, d), s);

/** Upright cylinder or cone frustum centred on the origin. Round by default. */
export const cyl = (rTop: number, rBot: number, h: number, seg: number, s: Skin, open = false): Geo =>
  dress(new THREE.CylinderGeometry(rTop, rBot, h, seg, 1, open), { smooth: true, ...s });

export const cone = (r: number, h: number, seg: number, s: Skin): Geo => dress(new THREE.ConeGeometry(r, h, seg), s);

export const ball = (r: number, s: Skin, w = 10, h = 7): Geo => dress(new THREE.SphereGeometry(r, w, h), { smooth: true, ...s });

/** Faceted lump: an icosahedron, optionally subdivided. */
export const ico = (r: number, detail: number, s: Skin): Geo => dress(new THREE.IcosahedronGeometry(r, detail), s);

export const torus = (r: number, tube: number, seg: number, sides: number, s: Skin): Geo =>
  dress(new THREE.TorusGeometry(r, tube, sides, seg).rotateX(Math.PI / 2), { smooth: true, ...s });

/**
 * A shape turned around the Y axis. `profile` lists [radius, y] from the bottom up. Round the way
 * it turns, with a hard edge wherever the profile changes direction.
 */
export function lathe(profile: readonly (readonly [number, number])[], seg: number, s: Skin, caps: 'both' | 'top' | 'bottom' | 'none' = 'both'): Geo {
  const parts: Geo[] = [];
  for (let i = 0; i + 1 < profile.length; i++) {
    const [r0, y0] = profile[i];
    const [r1, y1] = profile[i + 1];
    if (Math.abs(y1 - y0) < 1e-5) {
      if (Math.abs(r1 - r0) < 1e-5) continue;
      // A flat ledge: facing up where the shape narrows, down where it widens.
      const ring = new THREE.RingGeometry(Math.min(r0, r1), Math.max(r0, r1), seg);
      ring.rotateX(r1 < r0 ? -Math.PI / 2 : Math.PI / 2);
      ring.translate(0, y0, 0);
      parts.push(raw(ring, false));
      continue;
    }
    const c = new THREE.CylinderGeometry(Math.max(r1, 1e-4), Math.max(r0, 1e-4), y1 - y0, seg, 1, true);
    c.translate(0, (y0 + y1) / 2, 0);
    parts.push(raw(c, true));
  }
  const first = profile[0];
  const last = profile[profile.length - 1];
  if ((caps === 'both' || caps === 'bottom') && first[0] > 1e-4) {
    parts.push(raw(new THREE.CircleGeometry(first[0], seg).rotateX(Math.PI / 2).translate(0, first[1], 0), false));
  }
  if ((caps === 'both' || caps === 'top') && last[0] > 1e-4) {
    parts.push(raw(new THREE.CircleGeometry(last[0], seg).rotateX(-Math.PI / 2).translate(0, last[1], 0), false));
  }
  return dress(merge(parts), { smooth: true, ...s });
}

/** A flat outline (x, y pairs, anticlockwise) given thickness along z, centred on z = 0. */
export function prism(outline: readonly (readonly [number, number])[], depth: number, s: Skin): Geo {
  const shape = new THREE.Shape(outline.map(([x, y]) => new THREE.Vector2(x, y)));
  const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, steps: 1 });
  g.translate(0, 0, -depth / 2);
  return dress(g, s);
}

/** A tube along a smooth path, with a radius that may change along it. */
export function tube(path: readonly (readonly [number, number, number])[], radius: number | ((t: number) => number), sides: number, s: Skin, steps = 0): Geo {
  const curve = new THREE.CatmullRomCurve3(path.map(([x, y, z]) => new THREE.Vector3(x, y, z)), false, 'catmullrom', 0.5);
  const n = steps || Math.max(4, (path.length - 1) * 4);
  const frames = curve.computeFrenetFrames(n, false);
  const pts = curve.getSpacedPoints(n);
  const rad = (t: number): number => (typeof radius === 'number' ? radius : radius(t));
  const pos: number[] = [];
  const nor: number[] = [];
  const ring = (i: number, k: number, outP: number[], outN: number[]): void => {
    const a = (k / sides) * Math.PI * 2;
    const N = frames.normals[i], B = frames.binormals[i];
    const cx = Math.cos(a), sx = Math.sin(a);
    const nx = N.x * cx + B.x * sx, ny = N.y * cx + B.y * sx, nz = N.z * cx + B.z * sx;
    const r = rad(i / n);
    outP.push(pts[i].x + nx * r, pts[i].y + ny * r, pts[i].z + nz * r);
    outN.push(nx, ny, nz);
  };
  const A: number[] = [], AN: number[] = [], B2: number[] = [], BN: number[] = [], C: number[] = [], CN: number[] = [], D: number[] = [], DN: number[] = [];
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < sides; k++) {
      A.length = AN.length = B2.length = BN.length = C.length = CN.length = D.length = DN.length = 0;
      ring(i, k, A, AN);
      ring(i, k + 1, B2, BN);
      ring(i + 1, k + 1, C, CN);
      ring(i + 1, k, D, DN);
      pos.push(...A, ...B2, ...C, ...A, ...C, ...D);
      nor.push(...AN, ...BN, ...CN, ...AN, ...CN, ...DN);
    }
  }
  // Close both ends with a fan.
  for (const end of [0, n]) {
    const T = frames.tangents[end];
    const sgn = end === 0 ? -1 : 1;
    for (let k = 0; k < sides; k++) {
      A.length = AN.length = B2.length = BN.length = 0;
      ring(end, k, A, AN);
      ring(end, k + 1, B2, BN);
      const c = [pts[end].x, pts[end].y, pts[end].z];
      if (end === 0) pos.push(...c, ...B2, ...A);
      else pos.push(...c, ...A, ...B2);
      for (let q = 0; q < 3; q++) nor.push(T.x * sgn, T.y * sgn, T.z * sgn);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  return dress(g, { smooth: true, ...s });
}

// ---- cut stone -----------------------------------------------------------------------------------

type Pt = [number, number, number];

/**
 * A convex solid kept as a list of flat faces, which can be cut by planes. Boulders, chipped
 * corners, cracked blocks and rubble all start as a box and a few cuts.
 */
export class Convex {
  constructor(public faces: Pt[][]) {}

  static box(w: number, h: number, d: number): Convex {
    const a = w / 2, b = h / 2, c = d / 2;
    const v = (x: number, y: number, z: number): Pt => [x * a, y * b, z * c];
    return new Convex([
      [v(1, -1, -1), v(1, 1, -1), v(1, 1, 1), v(1, -1, 1)],
      [v(-1, -1, 1), v(-1, 1, 1), v(-1, 1, -1), v(-1, -1, -1)],
      [v(-1, 1, -1), v(-1, 1, 1), v(1, 1, 1), v(1, 1, -1)],
      [v(-1, -1, 1), v(-1, -1, -1), v(1, -1, -1), v(1, -1, 1)],
      [v(-1, -1, 1), v(1, -1, 1), v(1, 1, 1), v(-1, 1, 1)],
      [v(1, -1, -1), v(-1, -1, -1), v(-1, 1, -1), v(1, 1, -1)],
    ]).orient();
  }

  clone(): Convex {
    return new Convex(this.faces.map((f) => f.map((p) => [p[0], p[1], p[2]] as Pt)));
  }

  centroid(): Pt {
    let x = 0, y = 0, z = 0, n = 0;
    for (const f of this.faces) for (const p of f) {
      x += p[0]; y += p[1]; z += p[2]; n++;
    }
    return n ? [x / n, y / n, z / n] : [0, 0, 0];
  }

  /** Make every face wind anticlockwise as seen from outside. */
  private orient(): this {
    const c = this.centroid();
    for (const f of this.faces) {
      if (f.length < 3) continue;
      const [p, q, r] = f;
      const nx = (q[1] - p[1]) * (r[2] - p[2]) - (q[2] - p[2]) * (r[1] - p[1]);
      const ny = (q[2] - p[2]) * (r[0] - p[0]) - (q[0] - p[0]) * (r[2] - p[2]);
      const nz = (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
      let mx = 0, my = 0, mz = 0;
      for (const v of f) {
        mx += v[0]; my += v[1]; mz += v[2];
      }
      mx = mx / f.length - c[0]; my = my / f.length - c[1]; mz = mz / f.length - c[2];
      if (nx * mx + ny * my + nz * mz < 0) f.reverse();
    }
    return this;
  }

  /** Cut away everything on the far side of a plane: keeps the part where n . p <= d. */
  cut(nx: number, ny: number, nz: number, d: number): this {
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l; ny /= l; nz /= l;
    // A corner that lies on the plane (to within rounding) counts as on it, not as a hair to one
    // side: otherwise the cut leaves a second corner a hair from the first, and a sliver between them.
    const side = (p: Pt): number => {
      const v = nx * p[0] + ny * p[1] + nz * p[2] - d;
      return v > -1e-7 && v < 1e-7 ? 0 : v;
    };
    // Nothing beyond the plane: a plane that only touches the solid leaves it as it is.
    if (!this.faces.some((f) => f.some((p) => side(p) > 0))) return this;
    const out: Pt[][] = [];
    const cap: Pt[] = [];
    for (const f of this.faces) {
      const res: Pt[] = [];
      for (let i = 0; i < f.length; i++) {
        const a = f[i], b = f[(i + 1) % f.length];
        const da = side(a), db = side(b);
        if (da <= 0) res.push(a);
        if (da === 0) cap.push(a);
        if ((da < 0 && db > 0) || (da > 0 && db < 0)) {
          const t = da / (da - db);
          const p: Pt = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
          res.push(p);
          cap.push(p);
        }
      }
      if (res.length >= 3) out.push(res);
    }
    // Close the hole the cut left.
    const uniq: Pt[] = [];
    for (const p of cap) if (!uniq.some((q) => Math.abs(q[0] - p[0]) + Math.abs(q[1] - p[1]) + Math.abs(q[2] - p[2]) < 1e-5)) uniq.push(p);
    if (uniq.length >= 3) {
      let cx = 0, cy = 0, cz = 0;
      for (const p of uniq) {
        cx += p[0]; cy += p[1]; cz += p[2];
      }
      cx /= uniq.length; cy /= uniq.length; cz /= uniq.length;
      let ux: number, uy: number, uz: number;
      if (Math.abs(ny) < 0.9) {
        ux = nz; uy = 0; uz = -nx;
      } else {
        ux = 0; uy = -nz; uz = ny;
      }
      const ul = Math.hypot(ux, uy, uz) || 1;
      ux /= ul; uy /= ul; uz /= ul;
      const vx = ny * uz - nz * uy, vy = nz * ux - nx * uz, vz = nx * uy - ny * ux;
      const ang = (p: Pt): number => Math.atan2((p[0] - cx) * vx + (p[1] - cy) * vy + (p[2] - cz) * vz, (p[0] - cx) * ux + (p[1] - cy) * uy + (p[2] - cz) * uz);
      uniq.sort((p, q) => ang(p) - ang(q));
      // The new face gets corners of its own. Shared with the faces beside it, they would be moved
      // once for every face that holds them when the solid is moved or shrunk.
      out.push(uniq.map((p) => [p[0], p[1], p[2]] as Pt));
    }
    this.faces = out;
    return this.orient();
  }

  /** Scale about the solid's own middle (below 1 opens a gap to its neighbours). */
  shrink(k: number): this {
    const c = this.centroid();
    for (const f of this.faces) for (const p of f) {
      p[0] = c[0] + (p[0] - c[0]) * k;
      p[1] = c[1] + (p[1] - c[1]) * k;
      p[2] = c[2] + (p[2] - c[2]) * k;
    }
    return this;
  }

  move(x: number, y: number, z: number): this {
    for (const f of this.faces) for (const p of f) {
      p[0] += x; p[1] += y; p[2] += z;
    }
    return this;
  }

  geo(s: Skin): Geo {
    const pos: number[] = [];
    for (const f of this.faces) {
      for (let i = 1; i + 1 < f.length; i++) {
        const p = f[0], q = f[i], r = f[i + 1];
        // Three corners in a line make no triangle: leave it out.
        const ax = q[0] - p[0], ay = q[1] - p[1], az = q[2] - p[2];
        const bx = r[0] - p[0], by = r[1] - p[1], bz = r[2] - p[2];
        if (Math.hypot(ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx) < 1e-9) continue;
        pos.push(...p, ...q, ...r);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    return dress(g, s);
  }
}

/** A small repeatable random source for shaping models (same seed, same model). */
export function rnd(seed: number): () => number {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A boulder: a box with its corners and edges knocked off by random cuts. */
export function boulder(w: number, h: number, d: number, cuts: number, seed: number, s: Skin): Geo {
  const r = rnd(seed);
  const c = Convex.box(w, h, d);
  for (let i = 0; i < cuts; i++) {
    const th = r() * Math.PI * 2;
    const y = r() * 1.7 - 0.75; // more cuts from above than from below
    const q = Math.sqrt(Math.max(0, 1 - Math.min(1, y * y)));
    const nx = Math.cos(th) * q, ny = y, nz = Math.sin(th) * q;
    const reach = Math.abs(nx) * w * 0.5 + Math.abs(ny) * h * 0.5 + Math.abs(nz) * d * 0.5;
    c.cut(nx, ny, nz, reach * (0.62 + r() * 0.24));
  }
  return c.geo(s);
}

// ---- shaping -------------------------------------------------------------------------------------

function reshade(g: Geo): Geo {
  if (!g.userData.smooth) g.computeVertexNormals();
  return g;
}

/** Narrow (or widen) a piece towards its top: x and z are scaled by `sx`, `sz` at the top. */
export function taper(g: Geo, sx: number, sz = sx): Geo {
  const pos = g.getAttribute('position');
  let y0 = Infinity, y1 = -Infinity;
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  }
  const span = Math.max(1e-6, y1 - y0);
  for (let i = 0; i < pos.count; i++) {
    const t = (pos.getY(i) - y0) / span;
    pos.setX(i, pos.getX(i) * (1 + (sx - 1) * t));
    pos.setZ(i, pos.getZ(i) * (1 + (sz - 1) * t));
  }
  pos.needsUpdate = true;
  return reshade(g);
}

/** Lean a piece: x += y * kx, z += y * kz (measured from the piece's lowest point). */
export function skew(g: Geo, kx: number, kz = 0): Geo {
  const pos = g.getAttribute('position');
  let y0 = Infinity;
  for (let i = 0; i < pos.count; i++) y0 = Math.min(y0, pos.getY(i));
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i) - y0;
    pos.setX(i, pos.getX(i) + y * kx);
    pos.setZ(i, pos.getZ(i) + y * kz);
  }
  pos.needsUpdate = true;
  return reshade(g);
}

/** Push every corner a little, the same way wherever corners meet, so the piece stays closed. */
export function jitter(g: Geo, amount: number, seed = 1): Geo {
  const pos = g.getAttribute('position');
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const kx = Math.round(x * 500), ky = Math.round(y * 500), kz = Math.round(z * 500);
    pos.setXYZ(
      i,
      x + (hashF(kx, ky, kz, seed) - 0.5) * 2 * amount,
      y + (hashF(kx, ky, kz, seed + 17) - 0.5) * 2 * amount,
      z + (hashF(kx, ky, kz, seed + 31) - 0.5) * 2 * amount,
    );
  }
  pos.needsUpdate = true;
  g.computeVertexNormals();
  g.userData.smooth = false;
  return g;
}

/** Mirror across the YZ plane (left becomes right), keeping the faces pointing outwards. */
export function mirrorX(g: Geo): Geo {
  const out = g.clone();
  out.userData = { ...g.userData };
  for (const name of Object.keys(out.attributes)) {
    const a = out.getAttribute(name) as THREE.BufferAttribute;
    const arr = a.array as Float32Array;
    const sz = a.itemSize;
    if (name === 'position' || name === 'normal') for (let i = 0; i < a.count; i++) arr[i * sz] = -arr[i * sz];
    for (let t = 0; t + 2 < a.count; t += 3) {
      for (let k = 0; k < sz; k++) {
        const tmp = arr[(t + 1) * sz + k];
        arr[(t + 1) * sz + k] = arr[(t + 2) * sz + k];
        arr[(t + 2) * sz + k] = tmp;
      }
    }
  }
  return out;
}

/** Multiply a piece's colour (after dressing), for a darker or tinted copy. */
export function tint(g: Geo, hex: number, amount = 1): Geo {
  const col = g.getAttribute('color') as THREE.BufferAttribute;
  cT.setHex(hex);
  const a = col.array as Float32Array;
  for (let i = 0; i < col.count; i++) {
    a[i * 3] *= 1 + (cT.r - 1) * amount;
    a[i * 3 + 1] *= 1 + (cT.g - 1) * amount;
    a[i * 3 + 2] *= 1 + (cT.b - 1) * amount;
  }
  return g;
}

/** Lean faces that look up towards a colour: sun-bleached tops, moss, lichen. */
export function topTint(g: Geo, hex: number, amount: number, power = 1.5): Geo {
  const col = g.getAttribute('color') as THREE.BufferAttribute;
  const nor = g.getAttribute('normal') as THREE.BufferAttribute;
  cT.setHex(hex);
  const a = col.array as Float32Array;
  for (let i = 0; i < col.count; i++) {
    const k = amount * Math.pow(Math.max(0, nor.getY(i)), power);
    a[i * 3] += (cT.r - a[i * 3]) * k;
    a[i * 3 + 1] += (cT.g - a[i * 3 + 1]) * k;
    a[i * 3 + 2] += (cT.b - a[i * 3 + 2]) * k;
  }
  return g;
}

// ---- baked shade ---------------------------------------------------------------------------------

export interface AOOpts {
  /** How far to look for something in the way, in metres. */
  dist?: number;
  strength?: number;
  rays?: number;
  /** Height of the ground the model stands on, which also shades it. null: none. */
  ground?: number | null;
  /** The colour that shaded places lean towards. */
  tint?: number;
}

/**
 * Work out, for every corner of a model, how much of the sky above it is blocked by the model itself
 * (and the ground), and darken the vertex colours by that. Rays are cast against the model's own
 * triangles through a coarse grid.
 */
export function bakeAO(g: Geo, o: AOOpts = {}): Geo {
  const pos = (g.getAttribute('position') as THREE.BufferAttribute).array as Float32Array;
  const nor = (g.getAttribute('normal') as THREE.BufferAttribute).array as Float32Array;
  const col = (g.getAttribute('color') as THREE.BufferAttribute).array as Float32Array;
  const nv = pos.length / 3;
  const nt = nv / 3;
  g.computeBoundingBox();
  const bb = g.boundingBox!;
  const size = new THREE.Vector3();
  bb.getSize(size);
  const big = Math.max(size.x, size.y, size.z, 1e-3);
  const dist = o.dist ?? THREE.MathUtils.clamp(big * 0.4, 0.2, 1.1);
  const strength = o.strength ?? 0.72;
  const K = o.rays ?? 14;
  const ground = o.ground === undefined ? 0 : o.ground;
  cT.setHex(o.tint ?? 0x3b3852);
  const tr = cT.r, tg = cT.g, tb = cT.b;

  // Grid over the model.
  const cell = Math.max(big / 14, dist / 3, 1e-3);
  const gx = Math.max(1, Math.min(20, Math.ceil(size.x / cell)));
  const gy = Math.max(1, Math.min(20, Math.ceil(size.y / cell)));
  const gz = Math.max(1, Math.min(20, Math.ceil(size.z / cell)));
  const csx = Math.max(size.x, 1e-4) / gx, csy = Math.max(size.y, 1e-4) / gy, csz = Math.max(size.z, 1e-4) / gz;
  const ox = bb.min.x, oy = bb.min.y, oz = bb.min.z;
  const cellOf = (v: number, o0: number, cs: number, n: number): number => Math.max(0, Math.min(n - 1, Math.floor((v - o0) / cs)));
  const counts = new Int32Array(gx * gy * gz + 1);
  const span = new Int32Array(nt * 6);
  for (let t = 0; t < nt; t++) {
    const i = t * 9;
    const x0 = Math.min(pos[i], pos[i + 3], pos[i + 6]), x1 = Math.max(pos[i], pos[i + 3], pos[i + 6]);
    const y0 = Math.min(pos[i + 1], pos[i + 4], pos[i + 7]), y1 = Math.max(pos[i + 1], pos[i + 4], pos[i + 7]);
    const z0 = Math.min(pos[i + 2], pos[i + 5], pos[i + 8]), z1 = Math.max(pos[i + 2], pos[i + 5], pos[i + 8]);
    const a0 = cellOf(x0, ox, csx, gx), a1 = cellOf(x1, ox, csx, gx);
    const b0 = cellOf(y0, oy, csy, gy), b1 = cellOf(y1, oy, csy, gy);
    const c0 = cellOf(z0, oz, csz, gz), c1 = cellOf(z1, oz, csz, gz);
    span.set([a0, a1, b0, b1, c0, c1], t * 6);
    for (let c = c0; c <= c1; c++) for (let b = b0; b <= b1; b++) for (let a = a0; a <= a1; a++) counts[(c * gy + b) * gx + a + 1]++;
  }
  for (let i = 1; i < counts.length; i++) counts[i] += counts[i - 1];
  const fill = counts.slice(0, counts.length - 1);
  const list = new Int32Array(counts[counts.length - 1]);
  for (let t = 0; t < nt; t++) {
    const s = t * 6;
    for (let c = span[s + 4]; c <= span[s + 5]; c++) for (let b = span[s + 2]; b <= span[s + 3]; b++) for (let a = span[s]; a <= span[s + 1]; a++) list[fill[(c * gy + b) * gx + a]++] = t;
  }

  // Ray directions over the half sphere, more of them near the pole (cosine weighted).
  const dirs = new Float32Array(K * 3);
  for (let i = 0; i < K; i++) {
    const u = (i + 0.5) / K;
    const r = Math.sqrt(u);
    const th = i * 2.399963229728653;
    dirs[i * 3] = r * Math.cos(th);
    dirs[i * 3 + 1] = r * Math.sin(th);
    dirs[i * 3 + 2] = Math.sqrt(1 - u);
  }

  const stamp = new Int32Array(nt);
  let rayId = 0;
  const hit = (px: number, py: number, pz: number, dx: number, dy: number, dz: number): number => {
    // Nearest thing in the way within `dist`, or Infinity.
    let best = Infinity;
    if (ground !== null && dy < -1e-5) {
      const t = (ground - py) / dy;
      if (t > 0 && t < dist) best = t;
    }
    rayId++;
    // Walk the grid cells along the ray.
    const x = px, y = py, z = pz;
    let cx = Math.floor((x - ox) / csx), cy = Math.floor((y - oy) / csy), cz = Math.floor((z - oz) / csz);
    const stepX = dx > 0 ? 1 : -1, stepY = dy > 0 ? 1 : -1, stepZ = dz > 0 ? 1 : -1;
    const invX = Math.abs(dx) > 1e-9 ? 1 / dx : Infinity, invY = Math.abs(dy) > 1e-9 ? 1 / dy : Infinity, invZ = Math.abs(dz) > 1e-9 ? 1 / dz : Infinity;
    let tX = invX === Infinity ? Infinity : ((ox + (cx + (dx > 0 ? 1 : 0)) * csx) - x) * invX;
    let tY = invY === Infinity ? Infinity : ((oy + (cy + (dy > 0 ? 1 : 0)) * csy) - y) * invY;
    let tZ = invZ === Infinity ? Infinity : ((oz + (cz + (dz > 0 ? 1 : 0)) * csz) - z) * invZ;
    const dTX = Math.abs(csx * invX), dTY = Math.abs(csy * invY), dTZ = Math.abs(csz * invZ);
    let tEnter = 0;
    for (let guard = 0; guard < 80; guard++) {
      if (tEnter > dist || tEnter > best) break;
      if (cx >= 0 && cy >= 0 && cz >= 0 && cx < gx && cy < gy && cz < gz) {
        const ci = (cz * gy + cy) * gx + cx;
        for (let q = counts[ci]; q < counts[ci + 1]; q++) {
          const t = list[q];
          if (stamp[t] === rayId) continue;
          stamp[t] = rayId;
          const i = t * 9;
          const e1x = pos[i + 3] - pos[i], e1y = pos[i + 4] - pos[i + 1], e1z = pos[i + 5] - pos[i + 2];
          const e2x = pos[i + 6] - pos[i], e2y = pos[i + 7] - pos[i + 1], e2z = pos[i + 8] - pos[i + 2];
          const hx = dy * e2z - dz * e2y, hy = dz * e2x - dx * e2z, hz = dx * e2y - dy * e2x;
          const det = e1x * hx + e1y * hy + e1z * hz;
          if (det > -1e-9 && det < 1e-9) continue;
          const inv = 1 / det;
          const sx = px - pos[i], sy = py - pos[i + 1], sz = pz - pos[i + 2];
          const u = (sx * hx + sy * hy + sz * hz) * inv;
          if (u < 0 || u > 1) continue;
          const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x;
          const v = (dx * qx + dy * qy + dz * qz) * inv;
          if (v < 0 || u + v > 1) continue;
          const tt = (e2x * qx + e2y * qy + e2z * qz) * inv;
          if (tt > 1e-4 && tt < best) best = tt;
        }
      } else {
        // Outside the grid and heading further out: nothing more to find.
        if ((cx < 0 && stepX < 0) || (cx >= gx && stepX > 0) || (cy < 0 && stepY < 0) || (cy >= gy && stepY > 0) || (cz < 0 && stepZ < 0) || (cz >= gz && stepZ > 0)) break;
      }
      if (tX <= tY && tX <= tZ) {
        tEnter = tX;
        tX += dTX;
        cx += stepX;
      } else if (tY <= tZ) {
        tEnter = tY;
        tY += dTY;
        cy += stepY;
      } else {
        tEnter = tZ;
        tZ += dTZ;
        cz += stepZ;
      }
    }
    return best < dist ? best : Infinity;
  };

  const cache = new Map<string, number>();
  const eps = Math.max(0.0015, big * 0.002);
  for (let i = 0; i < nv; i++) {
    const px = pos[i * 3], py = pos[i * 3 + 1], pz = pos[i * 3 + 2];
    const nx = nor[i * 3], ny = nor[i * 3 + 1], nz = nor[i * 3 + 2];
    const key = `${Math.round(px * 800)},${Math.round(py * 800)},${Math.round(pz * 800)},${Math.round(nx * 6)},${Math.round(ny * 6)},${Math.round(nz * 6)}`;
    let occ = cache.get(key);
    if (occ === undefined) {
      // A frame around the normal.
      let tx: number, ty: number, tz: number;
      if (Math.abs(ny) < 0.9) {
        tx = nz; ty = 0; tz = -nx;
      } else {
        tx = 0; ty = -nz; tz = ny;
      }
      const tl = Math.hypot(tx, ty, tz) || 1;
      tx /= tl; ty /= tl; tz /= tl;
      const bx = ny * tz - nz * ty, by = nz * tx - nx * tz, bz = nx * ty - ny * tx;
      const sx0 = px + nx * eps, sy0 = py + ny * eps, sz0 = pz + nz * eps;
      let sum = 0;
      for (let k = 0; k < K; k++) {
        const a = dirs[k * 3], b = dirs[k * 3 + 1], c = dirs[k * 3 + 2];
        const dx = tx * a + bx * b + nx * c, dy = ty * a + by * b + ny * c, dz = tz * a + bz * b + nz * c;
        const t = hit(sx0, sy0, sz0, dx, dy, dz);
        if (t !== Infinity) {
          const f = 1 - t / dist;
          sum += f * (2 - f); // close things shade much more than far ones
        }
      }
      occ = sum / K;
      cache.set(key, occ);
    }
    const k = Math.min(1, occ * strength * 1.25);
    col[i * 3] *= 1 + (tr - 1) * k;
    col[i * 3 + 1] *= 1 + (tg - 1) * k;
    col[i * 3 + 2] *= 1 + (tb - 1) * k;
  }
  (g.getAttribute('color') as THREE.BufferAttribute).needsUpdate = true;
  return g;
}

/** Merge pieces into a finished model: baked shade, bounds, and a count for the cost report. */
export function model(parts: (Geo | null | undefined | false)[], ao: AOOpts | false = {}): Geo {
  const g = merge(parts);
  if (ao) bakeAO(g, ao);
  g.computeBoundingBox();
  g.computeBoundingSphere();
  g.userData.tris = g.getAttribute('position').count / 3;
  return g;
}

// ---- material ------------------------------------------------------------------------------------

const shared = { uTime: { value: 0 }, uGlow: { value: 1 }, uPeek: { value: new THREE.Vector4(0, 0, 0, 0) } };

let sharedMat: THREE.MeshStandardMaterial | null = null;
/** The material shared by everything that does not need its own settings. */
export function artMaterial(): THREE.MeshStandardMaterial {
  return (sharedMat ??= modelMaterial());
}

/** Moves time for everything that sways, and sets how strongly glowing parts glow. */
export function setArtFrame(time: number, glow: number): void {
  shared.uTime.value = time;
  shared.uGlow.value = glow;
}

/**
 * Where the cursor is in the picture (in its own pixels, counted from the bottom left) and how wide
 * a window round it is kept clear, or a radius of 0 for none. What stands tall and in the way -
 * the crowns of trees - is thinned out to a faint stipple inside it, so that the ground shows.
 */
export function setArtPeek(x: number, y: number, radius: number): void {
  shared.uPeek.value.set(x, y, radius, 0);
}

export interface ModelMaterialOpts {
  /** Sway in the wind: metres of travel per metre of height squared. Trees and grass. */
  wind?: number;
  /** The model gives way round the cursor from this height (in its own metres) up. Trees. */
  peek?: number;
  transparent?: boolean;
  opacity?: number;
  depthWrite?: boolean;
  side?: THREE.Side;
}

/**
 * The one material every model uses. Colour comes from the vertices; roughness, metalness and
 * self-light from the `surf` attribute.
 */
export function modelMaterial(o: ModelMaterialOpts = {}): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 1,
    metalness: 1,
    transparent: o.transparent ?? false,
    opacity: o.opacity ?? 1,
    depthWrite: o.depthWrite ?? true,
    side: o.side ?? THREE.FrontSide,
  });
  const wind = o.wind ?? 0;
  const peek = o.peek ?? 0;
  m.onBeforeCompile = (sh): void => {
    sh.uniforms.uTime = shared.uTime;
    sh.uniforms.uGlow = shared.uGlow;
    if (peek) sh.uniforms.uPeek = shared.uPeek;
    const sway = wind
      ? `
      #ifdef USE_INSTANCING
        vec3 wOrigin = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
      #else
        vec3 wOrigin = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
      #endif
      float wPhase = wOrigin.x * 0.31 + wOrigin.z * 0.23;
      float wAmt = sin(uTime * 1.25 + wPhase) * 0.62 + sin(uTime * 2.7 + wPhase * 2.3) * 0.26 + 0.35;
      float wH = max(transformed.y, 0.0);
      transformed.x += wAmt * ${wind.toFixed(4)} * wH * wH;
      transformed.z += wAmt * ${(wind * 0.55).toFixed(4)} * wH * wH;`
      : '';
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>\nattribute vec3 surf;\nvarying vec3 vSurf;\nuniform float uTime;${peek ? '\nvarying float vPeekH;' : ''}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\nvSurf = surf;${peek ? '\nvPeekH = position.y;' : ''}${sway}`);
    // Inside the window round the cursor only a faint stipple of the model is left, thicker towards the rim.
    const window = peek
      ? `
      if (uPeek.z > 0.0 && vPeekH > ${peek.toFixed(3)}) {
        float pd = distance(gl_FragCoord.xy, uPeek.xy) / uPeek.z;
        if (pd < 1.0) {
          // Thinnest in the middle of the window; solid again at its rim, and where the model first rises past the line.
          float keep = max(0.07, smoothstep(0.5, 1.0, pd));
          keep = max(keep, 1.0 - (vPeekH - ${peek.toFixed(3)}) * 2.0);
          float grain = fract(52.9829189 * fract(dot(floor(gl_FragCoord.xy), vec2(0.06711056, 0.00583715))));
          if (grain >= keep) discard;
        }
      }`
      : '';
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vSurf;\nuniform float uGlow;${peek ? '\nuniform vec4 uPeek;\nvarying float vPeekH;' : ''}`)
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>${window}`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = roughness * vSurf.x;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = metalness * vSurf.y;')
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += diffuseColor.rgb * vSurf.z * uGlow;');
  };
  m.customProgramCacheKey = (): string => `tidehold-model-${wind.toFixed(4)}-${peek.toFixed(3)}`;
  return m;
}
