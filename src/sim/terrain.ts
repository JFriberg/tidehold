import { MAP, MAXY, SEA, GRID_N, M_SAND, M_GRASS, M_ROCK, M_SEABED, M_DIRT, M_ORE, M_BRIM, colOf, idx } from './config';
import { RNG, fbm, hash2, clamp, lerp, smoothstep } from './rng';

export const CHUNK = 16;
export const CHUNKS = MAP / CHUNK;

/** A lode of ore or a pocket of brimstone in the rock, and the column it lies under. */
export interface Lode {
  x: number;
  z: number;
  kind: 'ore' | 'brim';
  /** How many cells of it there are. */
  size: number;
}

/**
 * The island: a heightmap of unit columns. Column (x, z) is solid for y in [0, h) and its top
 * surface is at y = h. Heights are whole numbers so that terrain and built blocks share one grid.
 *
 * Under the turf every cell is made of something: a few cells of soil (or sand), then rock all the
 * way down, with lodes of iron ore and scarce pockets of brimstone in the rock of the hills.
 */
export class Terrain {
  readonly h = new Uint8Array(MAP * MAP);
  /** Height as generated, before any digging or blasting. */
  readonly h0 = new Uint8Array(MAP * MAP);
  /** What shows on top of each column now. */
  readonly mat = new Uint8Array(MAP * MAP);
  /** What showed on top when the island was new. */
  readonly mat0 = new Uint8Array(MAP * MAP);
  /** Cells of soil under the original surface (0 where bare rock shows). */
  readonly soil = new Uint8Array(MAP * MAP);
  /** Cells that are not what their depth says: ore, brimstone, or earth that was tipped back in. 0 = nothing special. */
  readonly vein = new Uint8Array(GRID_N);
  readonly lodes: Lode[] = [];
  /** 1 where the crew could walk to from the start when the island was new. */
  readonly reach = new Uint8Array(MAP * MAP);
  /** Shallow-water columns next to a walkable beach: where raiders come ashore. */
  readonly shore: number[] = [];
  readonly startX = MAP >> 1;
  readonly startZ = MAP >> 1;
  startY = 6;
  readonly dirtyChunks = new Set<number>();
  /** Bumped whenever any height changes (for the water shader's shore map and the minimap). */
  version = 0;

  constructor(readonly seed: number) {
    this.generate();
  }

  inBounds(x: number, z: number): boolean {
    return x >= 0 && z >= 0 && x < MAP && z < MAP;
  }

  height(x: number, z: number): number {
    if (x < 0 || z < 0 || x >= MAP || z >= MAP) return 0;
    return this.h[z * MAP + x];
  }

  markDirty(x: number, z: number): void {
    const cx = (x / CHUNK) | 0;
    const cz = (z / CHUNK) | 0;
    this.dirtyChunks.add(cz * CHUNKS + cx);
    // A column on a chunk edge also changes the side faces of the neighbouring chunk.
    const lx = x % CHUNK;
    const lz = z % CHUNK;
    if (lx === 0 && cx > 0) this.dirtyChunks.add(cz * CHUNKS + cx - 1);
    if (lx === CHUNK - 1 && cx < CHUNKS - 1) this.dirtyChunks.add(cz * CHUNKS + cx + 1);
    if (lz === 0 && cz > 0) this.dirtyChunks.add((cz - 1) * CHUNKS + cx);
    if (lz === CHUNK - 1 && cz < CHUNKS - 1) this.dirtyChunks.add((cz + 1) * CHUNKS + cx);
    this.version++;
  }

  /** Lower a column by one. Returns the material that was removed. */
  lower(x: number, z: number): number {
    const c = colOf(x, z);
    const y = this.h[c] - 1;
    const removed = this.materialAt(x, z, y);
    this.vein[idx(x, y, z)] = 0;
    this.h[c] = y;
    this.refreshSurface(x, z);
    this.markDirty(x, z);
    return removed;
  }

  /** Raise a column by one with earth. */
  raise(x: number, z: number): void {
    const c = colOf(x, z);
    if (this.h[c] >= MAXY - 6) return;
    this.vein[idx(x, this.h[c], z)] = M_DIRT;
    this.h[c]++;
    this.refreshSurface(x, z);
    this.markDirty(x, z);
  }

  /** What one cell of the ground is made of. */
  materialAt(x: number, z: number, y: number): number {
    const v = this.vein[idx(x, y, z)];
    if (v) return v;
    const c = colOf(x, z);
    const depth = this.h0[c] - 1 - y;
    if (depth < 0) return M_DIRT;
    if (depth < this.soil[c]) return this.mat0[c] === M_SAND ? M_SAND : M_DIRT;
    return M_ROCK;
  }

  /** What the top cell of a column is made of (what the next spadeful will bring up). */
  topMaterial(x: number, z: number): number {
    const c = colOf(x, z);
    return this.h[c] > 0 ? this.materialAt(x, z, this.h[c] - 1) : M_SEABED;
  }

  /** Set what shows on top of a column from what its top cell is made of. */
  private refreshSurface(x: number, z: number): void {
    const c = colOf(x, z);
    const hh = this.h[c];
    if (hh < SEA) {
      this.mat[c] = M_SEABED;
      return;
    }
    // Untouched ground keeps its turf.
    if (hh === this.h0[c] && !this.vein[idx(x, hh - 1, z)]) this.mat[c] = this.mat0[c];
    else this.mat[c] = this.materialAt(x, z, hh - 1);
  }

  /**
   * Turn a rough ellipsoid of rock around (x, y, z) into `mat`. Only rock that can be dug out
   * (at or above the waterline) is changed. Returns the number of cells.
   */
  private blob(x: number, y: number, z: number, mat: number, rx: number, ry: number, rz: number, seed: number): number {
    let n = 0;
    const ex = Math.ceil(rx), ey = Math.ceil(ry), ez = Math.ceil(rz);
    for (let dy = -ey; dy <= ey; dy++) {
      for (let dz = -ez; dz <= ez; dz++) {
        for (let dx = -ex; dx <= ex; dx++) {
          const vx = x + dx, vy = y + dy, vz = z + dz;
          if (vx < 2 || vz < 2 || vx >= MAP - 2 || vz >= MAP - 2 || vy < SEA) continue;
          const c = colOf(vx, vz);
          if (vy > this.h0[c] - 1 - this.soil[c]) continue; // soil, or air
          const i = idx(vx, vy, vz);
          if (this.vein[i]) continue;
          const d = (dx / rx) ** 2 + (dy / ry) ** 2 + (dz / rz) ** 2;
          if (d > 0.75 + 0.6 * hash2(vx * 5 + vy, vz * 3 - vy, seed)) continue;
          this.vein[i] = mat;
          n++;
        }
      }
    }
    return n;
  }

  /** Put the ore and the brimstone into the hills. */
  private seedLodes(rng: RNG): void {
    const h = this.h;
    const sx = this.startX, sz = this.startZ;
    const seed = this.seed | 0;
    const place = (kind: 'ore' | 'brim', count: number, first: [number, number], rest: [number, number]): void => {
      let made = 0;
      for (let tries = 0; made < count && tries < 12000; tries++) {
        const x = rng.int(6, MAP - 7);
        const z = rng.int(6, MAP - 7);
        const c = colOf(x, z);
        if (!this.reach[c] || this.mat0[c] === M_SAND) continue;
        const d = Math.hypot(x + 0.5 - sx, z + 0.5 - sz);
        const [lo, hi] = made === 0 ? first : rest;
        // Late tries take what they can get, so that every island has its lodes.
        const slack = tries > 6000 ? 8 : 0;
        if (d < lo || d > hi + slack) continue;
        const topRock = h[c] - 1 - this.soil[c];
        const room = topRock - SEA + 1; // layers of rock that can be dug
        if (room < (kind === 'ore' ? 3 : 4) - (tries > 9000 ? 1 : 0)) continue;
        let near = false;
        for (const l of this.lodes) if (Math.hypot(l.x - x, l.z - z) < (tries > 6000 ? 6 : 10)) near = true;
        if (near) continue;
        let size: number;
        if (kind === 'ore') {
          const cy = Math.max(SEA, topRock - rng.int(1, 2));
          size = this.blob(x, cy, z, M_ORE, rng.range(1.7, 2.5), rng.range(1.1, 1.6), rng.range(1.7, 2.5), seed + 301 + made);
        } else {
          const cy = Math.max(SEA, topRock - rng.int(2, 3));
          size = this.blob(x, cy, z, M_BRIM, rng.range(1.25, 1.7), rng.range(0.9, 1.25), rng.range(1.25, 1.7), seed + 401 + made);
        }
        if (size < 3) continue;
        this.lodes.push({ x, z, kind, size });
        made++;
      }
    };
    place('ore', 9, [12, 19], [17, 44]);
    place('brim', 6, [13, 21], [19, 44]);
  }

  private generate(): void {
    const rng = new RNG(this.seed ^ 0x51ed270b);
    const seed = this.seed | 0;
    const C = MAP / 2;
    const h = this.h;
    const COAST = 0.8;

    for (let z = 0; z < MAP; z++) {
      for (let x = 0; x < MAP; x++) {
        const nx = (x + 0.5 - C) / C;
        const nz = (z + 0.5 - C) / C;
        const r = Math.hypot(nx, nz);
        const warp = (fbm(x * 0.045, z * 0.045, seed + 11, 3) - 0.5) * 0.36;
        const rr = r + warp;
        let e: number;
        if (rr >= COAST) {
          const t = smoothstep(COAST, COAST + 0.2, rr);
          e = 2.45 - 2.7 * t;
        } else {
          const inland = (COAST - rr) / COAST; // 0 at the waterline, 1 in the middle
          const hills = fbm(x * 0.055, z * 0.055, seed + 23, 4);
          const ridge = 1 - Math.abs(fbm(x * 0.03, z * 0.03, seed + 37, 3) * 2 - 1);
          const rise = smoothstep(0.03, 0.22, inland);
          const high = smoothstep(0.12, 0.5, inland);
          e = 3.05 + rise * (2.1 + 8.5 * Math.pow(hills, 1.7) * high + 2.2 * ridge * ridge * high);
        }
        h[colOf(x, z)] = clamp(Math.round(e), 0, 16);
      }
    }

    // A level shelf in the middle for the beacon and the first buildings.
    const sx = this.startX;
    const sz = this.startZ;
    let sum = 0;
    let n = 0;
    for (let z = sz - 4; z <= sz + 4; z++) {
      for (let x = sx - 4; x <= sx + 4; x++) {
        sum += h[colOf(x, z)];
        n++;
      }
    }
    const shelf = clamp(Math.round(sum / n), 5, 9);
    this.startY = shelf;
    for (let z = sz - 12; z <= sz + 12; z++) {
      for (let x = sx - 12; x <= sx + 12; x++) {
        const d = Math.hypot(x + 0.5 - sx, z + 0.5 - sz);
        if (d > 11.5) continue;
        const c = colOf(x, z);
        const t = smoothstep(6.5, 11.5, d);
        h[c] = Math.round(lerp(shelf, h[c], t));
      }
    }

    // Lanes: natural gullies from the shelf down to the sea in which no step is higher than one
    // cell, so that the crew can always reach the beaches (and raiders have somewhere to come up).
    const theta0 = rng.range(0, Math.PI * 2);
    const laneCount = 4;
    for (let k = 0; k < laneCount; k++) {
      let ang = theta0 + (k * Math.PI * 2) / laneCount + rng.range(-0.3, 0.3);
      let px = sx + 0.5;
      let pz = sz + 0.5;
      let lastX = sx;
      let lastZ = sz;
      let prevH = h[colOf(sx, sz)];
      const chain: number[] = [];
      const visit = (x: number, z: number): boolean => {
        if (!this.inBounds(x, z)) return false;
        const c = colOf(x, z);
        const natural = h[c];
        const nh = clamp(natural, Math.max(prevH - 1, 0), prevH + 1);
        h[c] = nh;
        prevH = nh;
        chain.push(c);
        return natural > 1;
      };
      for (let step = 0; step < MAP * 3; step++) {
        ang += rng.range(-0.045, 0.045);
        px += Math.cos(ang) * 0.5;
        pz += Math.sin(ang) * 0.5;
        const ix = Math.floor(px);
        const iz = Math.floor(pz);
        if (ix === lastX && iz === lastZ) continue;
        let alive = true;
        if (ix !== lastX && iz !== lastZ) alive = visit(lastX, iz); // keep the chain 4-connected
        if (alive) alive = visit(ix, iz);
        lastX = ix;
        lastZ = iz;
        if (!alive) break;
      }
      // Widen the gully by one column on each side.
      for (const c of chain) {
        const x = c % MAP;
        const z = (c / MAP) | 0;
        const ch = h[c];
        for (const [dx, dz] of NEIGH4) {
          const x2 = x + dx;
          const z2 = z + dz;
          if (!this.inBounds(x2, z2)) continue;
          const c2 = colOf(x2, z2);
          if (chain.includes(c2)) continue;
          h[c2] = clamp(h[c2], Math.max(ch - 1, 0), ch + 1);
        }
      }
    }

    this.h0.set(h);

    // Surface materials.
    for (let z = 0; z < MAP; z++) {
      for (let x = 0; x < MAP; x++) {
        const c = colOf(x, z);
        const hh = h[c];
        if (hh < SEA) {
          this.mat[c] = M_SEABED;
          continue;
        }
        let slope = 0;
        let nearWater = false;
        for (const [dx, dz] of NEIGH4) {
          const nh = this.height(x + dx, z + dz);
          slope = Math.max(slope, Math.abs(nh - hh));
        }
        for (let dz = -2; dz <= 2 && !nearWater; dz++) {
          for (let dx = -2; dx <= 2; dx++) {
            if (this.height(x + dx, z + dz) < SEA) {
              nearWater = true;
              break;
            }
          }
        }
        if (hh === SEA || (hh === SEA + 1 && nearWater)) this.mat[c] = M_SAND;
        else if (slope >= 2 || hh >= 12) this.mat[c] = M_ROCK;
        else this.mat[c] = M_GRASS;
      }
    }

    // Soil under the turf: one to three cells, none where the rock is bare.
    for (let z = 0; z < MAP; z++) {
      for (let x = 0; x < MAP; x++) {
        const c = colOf(x, z);
        const m = this.mat[c];
        if (m === M_ROCK || m === M_SEABED) this.soil[c] = 0;
        else if (m === M_SAND) this.soil[c] = 2;
        // Thin soil: this is a rock in the sea. One cell of it, two in the hollows.
        else this.soil[c] = fbm(x * 0.11, z * 0.11, seed + 57, 2) > 0.52 ? 2 : 1;
      }
    }
    this.mat0.set(this.mat);

    // Where can the crew walk to from the shelf?
    const queue: number[] = [colOf(sx, sz)];
    this.reach[queue[0]] = 1;
    for (let qi = 0; qi < queue.length; qi++) {
      const c = queue[qi];
      const x = c % MAP;
      const z = (c / MAP) | 0;
      for (const [dx, dz] of NEIGH4) {
        const x2 = x + dx;
        const z2 = z + dz;
        if (!this.inBounds(x2, z2)) continue;
        const c2 = colOf(x2, z2);
        if (this.reach[c2] || h[c2] < SEA) continue;
        if (Math.abs(h[c2] - h[c]) > 1) continue;
        this.reach[c2] = 1;
        queue.push(c2);
      }
    }

    this.seedLodes(rng);

    // Landing places.
    for (let z = 1; z < MAP - 1; z++) {
      for (let x = 1; x < MAP - 1; x++) {
        const c = colOf(x, z);
        if (h[c] !== SEA - 1) continue;
        for (const [dx, dz] of NEIGH4) {
          const c2 = colOf(x + dx, z + dz);
          if (h[c2] === SEA && this.reach[c2]) {
            this.shore.push(c);
            break;
          }
        }
      }
    }

    for (let i = 0; i < CHUNKS * CHUNKS; i++) this.dirtyChunks.add(i);
  }
}

export const NEIGH4: ReadonlyArray<readonly [number, number]> = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];
export const NEIGH8: ReadonlyArray<readonly [number, number]> = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [1, 1],
  [1, -1],
  [-1, 1],
  [-1, -1],
];
