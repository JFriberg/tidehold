import * as THREE from 'three';
import { MAP, SEA, M_SAND, M_GRASS, M_ROCK, M_SEABED, M_DIRT, M_ORE, M_BRIM } from '../sim/config';
import { Terrain, CHUNK, CHUNKS } from '../sim/terrain';
import { hash2, fbm } from '../sim/rng';
import { PAL } from '../art/palette';

/** How far up a mountain a level lies: 0 on the plain, 1 at the crest. */
function highUp(y: number): number {
  const v = (y - (SEA + 7)) / 15;
  return v <= 0 ? 0 : v >= 1 ? 1 : v;
}

const DIRS: ReadonlyArray<readonly [number, number]> = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

/** The island as chunked meshes, rebuilt chunk by chunk when the ground changes. */
export class TerrainView {
  readonly group = new THREE.Group();
  private readonly meshes: (THREE.Mesh | null)[] = new Array(CHUNKS * CHUNKS).fill(null);
  private readonly material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.96, metalness: 0 });
  private readonly col = new THREE.Color();
  /** The cutaway view: everything from this level up is sliced off (null = the whole island is shown). */
  private cut: number | null = null;
  private readonly caps: (THREE.Mesh | null)[] = new Array(CHUNKS * CHUNKS).fill(null);
  private readonly capMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0 });

  constructor(private readonly t: Terrain) {}

  /**
   * Slice the island at a level (or show it whole again). The renderer cuts everything above the
   * level away; what this adds is the cut face itself: a dark cap wherever the slice goes through
   * solid ground, so that tunnels show as open passages in it.
   */
  setCut(level: number | null): void {
    if (level === this.cut) return;
    this.cut = level;
    for (let i = 0; i < CHUNKS * CHUNKS; i++) {
      this.buildCap(i);
      // Ground that has been sliced off must not shade what lies under it.
      const m = this.meshes[i];
      if (m) m.castShadow = level === null;
    }
  }

  private buildCap(ci: number): void {
    const t = this.t;
    const P = this.cut;
    const old = this.caps[ci];
    if (old) {
      old.geometry.dispose();
      this.group.remove(old);
      this.caps[ci] = null;
    }
    if (P === null) return;
    const x0 = (ci % CHUNKS) * CHUNK;
    const z0 = ((ci / CHUNKS) | 0) * CHUNK;
    const pos: number[] = [];
    const colr: number[] = [];
    const ind: number[] = [];
    const y = P - 0.004;
    for (let z = z0; z < z0 + CHUNK; z++) {
      for (let x = x0; x < x0 + CHUNK; x++) {
        // Solid just below the slice and solid just above it: the knife went through ground here.
        if (!t.ground(x, P - 1, z) || !t.ground(x, P, z)) continue;
        const base = pos.length / 3;
        pos.push(x, y, z, x, y, z + 1, x + 1, y, z + 1, x + 1, y, z);
        // Dark, with the beds of the rock showing faintly, and a lode as a stain of its own colour.
        const m = t.materialAt(x, z, P - 1);
        const v = 0.9 + 0.2 * hash2(x, z, 91);
        let r = 0.085 * v, g = 0.095 * v, b = 0.115 * v;
        if (m === M_ORE) { r = 0.3 * v; g = 0.15 * v; b = 0.1 * v; }
        else if (m === M_BRIM) { r = 0.36 * v; g = 0.31 * v; b = 0.08 * v; }
        else if (m !== M_ROCK) { r = 0.13 * v; g = 0.105 * v; b = 0.085 * v; }
        for (let i = 0; i < 4; i++) colr.push(r, g, b);
        ind.push(base, base + 1, base + 2, base, base + 2, base + 3);
      }
    }
    if (ind.length === 0) return;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colr, 3));
    const nor = new Float32Array(pos.length);
    for (let i = 1; i < nor.length; i += 3) nor[i] = 1;
    geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    geo.setIndex(ind);
    const mesh = new THREE.Mesh(geo, this.capMat);
    mesh.receiveShadow = false;
    this.caps[ci] = mesh;
    this.group.add(mesh);
  }

  /** Rebuild whatever changed. Returns the number of chunks rebuilt. */
  update(): number {
    const dirty = this.t.dirtyChunks;
    if (dirty.size === 0) return 0;
    const n = dirty.size;
    for (const c of dirty) {
      this.build(c);
      if (this.cut !== null) this.buildCap(c);
    }
    dirty.clear();
    return n;
  }

  private surfaceColor(x: number, z: number, out: THREE.Color): THREE.Color {
    const t = this.t;
    const c = z * MAP + x;
    const m = t.mat[c];
    const v = 0.93 + 0.14 * hash2(x, z, t.seed);
    switch (m) {
      case M_SAND:
        out.copy(PAL.sand);
        break;
      case M_GRASS:
        out.copy(PAL.grass);
        break;
      case M_ROCK: {
        // Bare rock weathers pale where it stands high, and grows lichen low down: a mountain reads
        // from above as a pale crest over darker flanks.
        const up = highUp(t.h[c]);
        out.copy(PAL.rock).lerp(PAL.rockLight, up * 0.85);
        const li = fbm(x * 0.19, z * 0.19, t.seed + 215, 2);
        if (li > 0.48) out.lerp(PAL.lichen, Math.min(1, (li - 0.48) * 3.6) * (1 - up) * 0.9);
        break;
      }
      case M_SEABED:
        out.copy(PAL.seabed);
        break;
      // A lode laid open: dark rock, stained by what is in it. The lumps on top say the rest.
      case M_ORE:
        out.copy(PAL.oreRock);
        break;
      case M_BRIM:
        out.copy(PAL.brimRock);
        break;
      default:
        out.copy(PAL.dirt);
    }
    return out.multiplyScalar(v);
  }

  /** The colour of the ground in a cut face: soil over rock, the lodes as their own colour. */
  private layerColor(x: number, z: number, y: number, m: number, out: THREE.Color): THREE.Color {
    const t = this.t;
    if (m === M_ROCK) {
      // Rock lies in beds, thick ones and thin: they run level through the hill with a slow roll, some
      // darker, some warm - and the whole weathers paler the higher it stands.
      const roll = (x + z) * 0.03;
      const raw = fbm(y * 0.71 + roll, (x - z) * 0.03, t.seed + 211, 2);
      const bed = raw <= 0.32 ? 0 : raw >= 0.68 ? 1 : (raw - 0.32) / 0.36;
      out.copy(PAL.rock).multiplyScalar(0.66 + 0.36 * bed);
      if (bed > 0.55) out.lerp(PAL.rockWarm, (bed - 0.55) * 1.7);
      // A thin dark parting between two beds, every few levels.
      if (hash2(Math.floor(y + roll), 7, t.seed + 213) < 0.2) out.multiplyScalar(0.8);
      const up = highUp(y);
      out.lerp(PAL.rockLight, up * 0.42);
      // Damp and green at the foot.
      if (up <= 0) out.lerp(PAL.lichen, 0.3 * fbm(x * 0.23 + y, z * 0.23 - y, t.seed + 217, 1));
    } else if (m === M_SAND) out.copy(PAL.sand).multiplyScalar(0.84);
    // A lode in a cut face: its own colour, sunk into the rock's - a stain, not a stripe.
    else if (m === M_ORE) out.copy(PAL.rock).multiplyScalar(0.78).lerp(PAL.ore, 0.62);
    else if (m === M_BRIM) out.copy(PAL.rock).multiplyScalar(0.8).lerp(PAL.brim, 0.6);
    else {
      // Soil: dark with roots at the top, paler below.
      const depth = t.h0[z * MAP + x] - 1 - y;
      out.copy(depth <= 0 ? PAL.dirtDark : PAL.dirt);
    }
    return out.multiplyScalar(0.95 + 0.1 * hash2(x * 7 + y, z * 3 - y, 5));
  }

  private build(ci: number): void {
    const t = this.t;
    const cx = ci % CHUNKS;
    const cz = (ci / CHUNKS) | 0;
    const x0 = cx * CHUNK;
    const z0 = cz * CHUNK;
    const pos: number[] = [];
    const nor: number[] = [];
    const colr: number[] = [];
    const ind: number[] = [];
    const col = this.col;
    const H = (x: number, z: number): number => t.height(x, z);

    const quad = (
      ax: number, ay: number, az: number, bx: number, by: number, bz: number,
      cx_: number, cy: number, cz_: number, dx: number, dy: number, dz: number,
      nx: number, ny: number, nz: number,
      s0: number, s1: number, s2: number, s3: number, r: number, g: number, b: number,
    ): void => {
      const base = pos.length / 3;
      pos.push(ax, ay, az, bx, by, bz, cx_, cy, cz_, dx, dy, dz);
      for (let i = 0; i < 4; i++) nor.push(nx, ny, nz);
      colr.push(r * s0, g * s0, b * s0, r * s1, g * s1, b * s1, r * s2, g * s2, b * s2, r * s3, g * s3, b * s3);
      // Split along the brighter diagonal so that the shading does not show the triangles.
      if (s0 + s2 >= s1 + s3) ind.push(base, base + 1, base + 2, base, base + 2, base + 3);
      else ind.push(base + 1, base + 2, base + 3, base + 1, base + 3, base);
    };

    /** One band of a cut face, from height ya to yb, on the side of column (x, z) that faces (dx, dz). */
    const side = (dx: number, dz: number, x: number, z: number, ya: number, yb: number, sa: number, sb: number, c: THREE.Color): void => {
      if (dx === 1) quad(x + 1, ya, z, x + 1, yb, z, x + 1, yb, z + 1, x + 1, ya, z + 1, 1, 0, 0, sa, sb, sb, sa, c.r, c.g, c.b);
      else if (dx === -1) quad(x, ya, z + 1, x, yb, z + 1, x, yb, z, x, ya, z, -1, 0, 0, sa, sb, sb, sa, c.r, c.g, c.b);
      else if (dz === 1) quad(x + 1, ya, z + 1, x + 1, yb, z + 1, x, yb, z + 1, x, ya, z + 1, 0, 0, 1, sa, sb, sb, sa, c.r, c.g, c.b);
      else quad(x, ya, z, x, yb, z, x + 1, yb, z, x + 1, ya, z, 0, 0, -1, sa, sb, sb, sa, c.r, c.g, c.b);
    };

    // ---- ground that lies as it first lay: in slopes -------------------------------------------------
    const h0 = t.h0;
    const cutA = t.cut;
    /** The colour of every column in and round this chunk, worked out once (the corners of a slope blend their neighbours'). */
    const W = CHUNK + 2;
    const tint = new Float32Array(W * W * 3);
    for (let z = z0 - 1; z <= z0 + CHUNK; z++) {
      for (let x = x0 - 1; x <= x0 + CHUNK; x++) {
        if (x < 0 || z < 0 || x >= MAP || z >= MAP) continue;
        this.surfaceColor(x, z, col);
        const i = ((z - z0 + 1) * W + (x - x0 + 1)) * 3;
        tint[i] = col.r;
        tint[i + 1] = col.g;
        tint[i + 2] = col.b;
      }
    }
    const corner = { nx: 0, ny: 1, nz: 0, r: 0, g: 0, b: 0, s: 1 };
    /**
     * One corner of a sloping top, at the lattice point (px, pz): which way the ground faces there, its
     * colour, and its shade. All three are taken from the columns that meet at the corner - those within
     * a level of this one, and not worked - so that neighbours agree and the ground runs through unbroken.
     */
    const cornerOf = (x: number, z: number, hh: number, px: number, pz: number): void => {
      let r = 0, g = 0, b = 0, n = 0, high = 0;
      // The four columns, as heights: one that is out of it counts as this column's own height.
      let a00 = hh, a10 = hh, a01 = hh, a11 = hh;
      for (let j = 0; j < 4; j++) {
        const qx = px - 1 + (j & 1), qz = pz - 1 + (j >> 1);
        if (qx < 0 || qz < 0 || qx >= MAP || qz >= MAP) continue;
        const q = qz * MAP + qx;
        if (t.h[q] >= hh + 2) high++;
        const d = h0[q] - hh;
        if (d > 1 || d < -1) continue;
        if (j === 0) a00 = h0[q];
        else if (j === 1) a10 = h0[q];
        else if (j === 2) a01 = h0[q];
        else a11 = h0[q];
        if (cutA[q] && !(qx === x && qz === z)) continue;
        const i = ((qz - z0 + 1) * W + (qx - x0 + 1)) * 3;
        r += tint[i];
        g += tint[i + 1];
        b += tint[i + 2];
        n++;
      }
      const gx = (a10 + a11 - a00 - a01) * 0.5, gz = (a01 + a11 - a00 - a10) * 0.5;
      const len = Math.sqrt(gx * gx + 1 + gz * gz);
      corner.nx = -gx / len;
      corner.ny = 1 / len;
      corner.nz = -gz / len;
      corner.r = r / n;
      corner.g = g / n;
      corner.b = b / n;
      corner.s = 1 - Math.min(high, 3) * 0.17;
    };
    const slopeTop = (x: number, z: number, hh: number, c: number): void => {
      const base = pos.length / 3;
      const y0 = t.cornerY(c, 0), y1 = t.cornerY(c, 1), y2 = t.cornerY(c, 2), y3 = t.cornerY(c, 3);
      // In the order of the flat tops: (x, z), (x, z+1), (x+1, z+1), (x+1, z).
      const px = [x, x, x + 1, x + 1], pz = [z, z + 1, z + 1, z], py = [y0, y2, y3, y1];
      for (let i = 0; i < 4; i++) {
        cornerOf(x, z, hh, px[i], pz[i]);
        pos.push(px[i], py[i], pz[i]);
        nor.push(corner.nx, corner.ny, corner.nz);
        colr.push(corner.r * corner.s, corner.g * corner.s, corner.b * corner.s);
      }
      // Folded along whichever diagonal lies higher (the physics and the crew's feet go by the same rule).
      if (y0 + y3 >= y1 + y2) ind.push(base, base + 1, base + 2, base, base + 2, base + 3);
      else ind.push(base + 1, base + 2, base + 3, base + 1, base + 3, base);
    };
    /**
     * One band of a cut face on the side of column (x, z) that faces (dx, dz), between two heights at
     * each end of the edge: (la, ha) at its first lattice point and (lb, hb) at its second.
     */
    const band = (dx: number, dz: number, x: number, z: number, la: number, ha: number, lb: number, hb: number, sl: number, sh: number, c: THREE.Color): void => {
      // The two ends of the edge, in the order that keeps the face turned outwards.
      if (dx === 1) quad(x + 1, la, z, x + 1, ha, z, x + 1, hb, z + 1, x + 1, lb, z + 1, 1, 0, 0, sl, sh, sh, sl, c.r, c.g, c.b);
      else if (dx === -1) quad(x, lb, z + 1, x, hb, z + 1, x, ha, z, x, la, z, -1, 0, 0, sl, sh, sh, sl, c.r, c.g, c.b);
      else if (dz === 1) quad(x + 1, lb, z + 1, x + 1, hb, z + 1, x, ha, z + 1, x, la, z + 1, 0, 0, 1, sl, sh, sh, sl, c.r, c.g, c.b);
      else quad(x, la, z, x, ha, z, x + 1, hb, z, x + 1, lb, z, 0, 0, -1, sl, sh, sh, sl, c.r, c.g, c.b);
    };
    /** Which two corners of a column lie on its edge towards (dx, dz), first lattice point first (the lower x or z). */
    const edgeOf = (dx: number, dz: number): [number, number] => (dx === 1 ? [1, 3] : dx === -1 ? [0, 2] : dz === 1 ? [2, 3] : [0, 1]);

    for (let z = z0; z < z0 + CHUNK; z++) {
      for (let x = x0; x < x0 + CHUNK; x++) {
        const h = H(x, z);
        const c = z * MAP + x;
        const sloping = t.sloped(c);
        const worked = cutA[c] !== 0;
        if (sloping) slopeTop(x, z, h, c);
        else {
          // A level top, with a little baked shade in corners that have higher ground next to them
          // (on untouched ground only a cliff counts: a slope up is no corner).
          const occ = (px: number, pz: number): number => {
            // The lattice corner (px, pz) touches four columns; count the ones higher than this one.
            const up = worked ? 1 : 2;
            let n = 0;
            if (H(px - 1, pz - 1) >= h + up) n++;
            if (H(px, pz - 1) >= h + up) n++;
            if (H(px - 1, pz) >= h + up) n++;
            if (H(px, pz) >= h + up) n++;
            return 1 - Math.min(n, 3) * 0.17;
          };
          if (worked) {
            this.surfaceColor(x, z, col);
            quad(
              x, h, z, x, h, z + 1, x + 1, h, z + 1, x + 1, h, z,
              0, 1, 0,
              occ(x, z), occ(x, z + 1), occ(x + 1, z + 1), occ(x + 1, z),
              col.r, col.g, col.b,
            );
          } else {
            // Level, but untouched: its colour still runs into its neighbours'.
            const base = pos.length / 3;
            const px = [x, x, x + 1, x + 1], pz = [z, z + 1, z + 1, z];
            let s02 = 0, s13 = 0;
            for (let i = 0; i < 4; i++) {
              cornerOf(x, z, h, px[i], pz[i]);
              pos.push(px[i], h, pz[i]);
              nor.push(0, 1, 0);
              colr.push(corner.r * corner.s, corner.g * corner.s, corner.b * corner.s);
              if (i & 1) s13 += corner.s;
              else s02 += corner.s;
            }
            if (s02 >= s13) ind.push(base, base + 1, base + 2, base, base + 2, base + 3);
            else ind.push(base + 1, base + 2, base + 3, base + 1, base + 3, base);
          }
        }
        const cave = t.cave;
        const mine = t.caveN[z * MAP + x] > 0;
        if (mine) {
          // A mine through this column: its floor and its roof. (It may lie below the tide line.)
          for (let y = 1; y < h - 1; y++) {
            if (!cave[(y * MAP + z) * MAP + x]) continue;
            if (!cave[((y - 1) * MAP + z) * MAP + x]) {
              this.layerColor(x, z, y - 1, t.materialAt(x, z, y - 1), col).multiplyScalar(0.78);
              quad(x, y, z, x, y, z + 1, x + 1, y, z + 1, x + 1, y, z, 0, 1, 0, 0.8, 0.8, 0.8, 0.8, col.r, col.g, col.b);
            }
            if (!cave[((y + 1) * MAP + z) * MAP + x]) {
              this.layerColor(x, z, y + 1, t.materialAt(x, z, y + 1), col).multiplyScalar(0.5);
              quad(x, y + 1, z, x + 1, y + 1, z, x + 1, y + 1, z + 1, x, y + 1, z + 1, 0, -1, 0, 1, 1, 1, 1, col.r, col.g, col.b);
            }
          }
        }
        // Side faces down to each lower neighbour, one cell-high band at a time - and, where the
        // neighbour has a tunnel through it, the walls of that tunnel.
        for (const [dx, dz] of DIRS) {
          const nx = x + dx, nz = z + dz;
          const inMap = nx >= 0 && nz >= 0 && nx < MAP && nz < MAP;
          const nh = H(nx, nz);
          const theirs = inMap && t.caveN[nz * MAP + nx] > 0;
          // Where this column's edge and the neighbour's lie, at the two ends of the edge they share.
          const [k1, k2] = edgeOf(dx, dz);
          const a1 = t.cornerY(c, k1), a2 = t.cornerY(c, k2);
          let b1 = 0, b2 = 0;
          if (inMap) {
            const [j1, j2] = edgeOf(-dx, -dz);
            b1 = t.cornerY(nz * MAP + nx, j1);
            b2 = t.cornerY(nz * MAP + nx, j2);
          }
          const open = a1 > b1 + 0.001 || a2 > b2 + 0.001;
          if (!open && !theirs) continue;
          if (theirs) {
            // Inside the neighbour's ground: only where its tunnel lays this column's side bare.
            for (let y = 1; y < Math.min(h, nh); y++) {
              if (mine && cave[(y * MAP + z) * MAP + x]) continue; // this cell is itself dug out
              if (!cave[(y * MAP + nz) * MAP + nx]) continue; // ground against ground
              const m = t.materialAt(x, z, y);
              if (m === M_ORE || m === M_BRIM) {
                const a = 0.14 + 0.2 * hash2(x * 5 + y, z * 11 + y, 23);
                const b = a + 0.46 + 0.14 * hash2(x * 3 - y, z * 7 + y, 29);
                this.layerColor(x, z, y, M_ROCK, col);
                side(dx, dz, x, z, y, y + a, 0.6, 0.6 + 0.22 * a, col);
                side(dx, dz, x, z, y + b, y + 1, 0.6 + 0.22 * b, 0.82, col);
                this.layerColor(x, z, y, m, col);
                side(dx, dz, x, z, y + a, y + b, 0.6 + 0.22 * a, 0.6 + 0.22 * b, col);
              } else {
                this.layerColor(x, z, y, m, col);
                side(dx, dz, x, z, y, y + 1, 0.6, 0.82, col);
              }
            }
          }
          if (!open) continue;
          // In the open air: from the neighbour's edge up to this one's.
          const from = Math.floor(Math.min(b1, b2) + 0.001), to = Math.ceil(Math.max(a1, a2) - 0.001);
          // Untouched ground that does not quite meet its neighbour - where a slope runs into a sharper
          // drop - is a fold in the turf, not a cut bank: it keeps the colour of the ground above it.
          const fold = !worked && inMap && cutA[nz * MAP + nx] === 0 && Math.max(a1 - b1, a2 - b2) <= 1.3;
          for (let y = from; y < to; y++) {
            const yy = y < h ? y : h - 1; // (the part of a slope that lies above its column's own level is of what the top cell is)
            if (yy < 0) continue;
            if (mine && y < h && cave[(y * MAP + z) * MAP + x]) continue;
            const la = Math.max(y, b1), lb = Math.max(y, b2);
            const ha = Math.max(la, Math.min(y + 1, a1)), hb = Math.max(lb, Math.min(y + 1, a2));
            if (ha - la < 0.001 && hb - lb < 0.001) continue;
            const m = t.materialAt(x, z, yy);
            // Darker where the wall meets the ground below.
            const lo = y === from ? 0.74 : 1;
            const whole = la === y && lb === y && ha === y + 1 && hb === y + 1;
            if (whole && (m === M_ORE || m === M_BRIM)) {
              // A lode shows as a seam through the rock: rock, the seam, rock again.
              const a = 0.14 + 0.2 * hash2(x * 5 + y, z * 11 + y, 23);
              const b = a + 0.46 + 0.14 * hash2(x * 3 - y, z * 7 + y, 29);
              this.layerColor(x, z, y, M_ROCK, col);
              side(dx, dz, x, z, y, y + a, lo, lo + (1 - lo) * a, col);
              side(dx, dz, x, z, y + b, y + 1, lo + (1 - lo) * b, 1, col);
              this.layerColor(x, z, y, m, col);
              side(dx, dz, x, z, y + a, y + b, lo + (1 - lo) * a, lo + (1 - lo) * b, col);
            } else if (fold && yy === h - 1) {
              this.surfaceColor(x, z, col).multiplyScalar(0.8);
              band(dx, dz, x, z, la, ha, lb, hb, 0.9, 1, col);
            } else {
              this.layerColor(x, z, yy, m, col);
              band(dx, dz, x, z, la, ha, lb, hb, lo, 1, col);
            }
          }
        }
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colr, 3));
    geo.setIndex(ind);
    geo.computeBoundingSphere();
    let mesh = this.meshes[ci];
    if (mesh) {
      mesh.geometry.dispose();
      mesh.geometry = geo;
    } else {
      mesh = new THREE.Mesh(geo, this.material);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.meshes[ci] = mesh;
      this.group.add(mesh);
    }
  }
}

export { M_GRASS };
