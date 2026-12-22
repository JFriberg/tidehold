import * as THREE from 'three';
import { MAP, M_SAND, M_GRASS, M_ROCK, M_SEABED, M_DIRT, M_ORE, M_BRIM } from '../sim/config';
import { Terrain, CHUNK, CHUNKS } from '../sim/terrain';
import { hash2 } from '../sim/rng';
import { PAL } from '../art/palette';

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
      case M_ROCK:
        out.copy(PAL.rock);
        break;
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
      // Rock lies in beds: every other level a shade darker.
      out.copy(PAL.rock).multiplyScalar(y & 1 ? 0.8 : 0.88);
    } else if (m === M_SAND) out.copy(PAL.sand).multiplyScalar(0.84);
    else if (m === M_ORE) out.copy(PAL.ore);
    else if (m === M_BRIM) out.copy(PAL.brim);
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

    for (let z = z0; z < z0 + CHUNK; z++) {
      for (let x = x0; x < x0 + CHUNK; x++) {
        const h = H(x, z);
        // Top face, with a little baked shade in corners that have higher ground next to them.
        const occ = (px: number, pz: number): number => {
          // The lattice corner (px, pz) touches four columns; count the ones higher than this one.
          let n = 0;
          if (H(px - 1, pz - 1) > h) n++;
          if (H(px, pz - 1) > h) n++;
          if (H(px - 1, pz) > h) n++;
          if (H(px, pz) > h) n++;
          return 1 - Math.min(n, 3) * 0.17;
        };
        this.surfaceColor(x, z, col);
        quad(
          x, h, z, x, h, z + 1, x + 1, h, z + 1, x + 1, h, z,
          0, 1, 0,
          occ(x, z), occ(x, z + 1), occ(x + 1, z + 1), occ(x + 1, z),
          col.r, col.g, col.b,
        );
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
          const nh = H(nx, nz);
          const theirs = nx >= 0 && nz >= 0 && nx < MAP && nz < MAP && t.caveN[nz * MAP + nx] > 0;
          if (nh >= h && !theirs) continue;
          for (let y = theirs ? 1 : nh; y < h; y++) {
            if (mine && cave[(y * MAP + z) * MAP + x]) continue; // this cell is itself dug out
            const inside = y < nh;
            if (inside && !cave[(y * MAP + nz) * MAP + nx]) continue; // ground against ground
            const m = t.materialAt(x, z, y);
            // Darker where the wall meets the ground below, and darker all over inside a tunnel.
            const lo = inside ? 0.6 : y === nh ? 0.74 : 1;
            if (m === M_ORE || m === M_BRIM) {
              // A lode shows as a seam through the rock: rock, the seam, rock again.
              const a = 0.14 + 0.2 * hash2(x * 5 + y, z * 11 + y, 23);
              const b = a + 0.46 + 0.14 * hash2(x * 3 - y, z * 7 + y, 29);
              this.layerColor(x, z, y, M_ROCK, col);
              const hi = inside ? 0.82 : 1;
              side(dx, dz, x, z, y, y + a, lo, lo + (hi - lo) * a, col);
              side(dx, dz, x, z, y + b, y + 1, lo + (hi - lo) * b, hi, col);
              this.layerColor(x, z, y, m, col);
              side(dx, dz, x, z, y + a, y + b, lo + (hi - lo) * a, lo + (hi - lo) * b, col);
            } else {
              this.layerColor(x, z, y, m, col);
              side(dx, dz, x, z, y, y + 1, lo, inside ? 0.82 : 1, col);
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
