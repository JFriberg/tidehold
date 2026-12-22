import { MAP, MAXY, SEA, DEEP, GRID_N, M_SAND, M_GRASS, M_ROCK, M_SEABED, M_DIRT, M_ORE, M_BRIM, colOf, idx } from './config';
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
  /** Which island it lies under (1 = the home island). */
  isle: number;
  /** One of the clusters in the deep rock, below the tide: nothing on the surface gives it away. */
  deep: boolean;
}

/** One piece of land. The first is the home island; the rest are skerries, each across a deep channel. */
export interface Isle {
  /** 1 = the home island. The same number is in `reach` for every column of it the crew could walk. */
  id: number;
  x: number;
  z: number;
  /** Rough radius, in cells. */
  r: number;
  /**
   * The narrowest crossing from the home island: the last cell of land on the home side (hx, hz) and on
   * the skerry side (sx, sz), in one straight line, and how many cells of deep water lie between them.
   */
  strait: { hx: number; hz: number; sx: number; sz: number; gap: number } | null;
  /** Where its cairn light stands (-1 on the home island, which has the beacon). */
  cairnX: number;
  cairnZ: number;
  /** 0 the home island, 1 a skerry of the inner ring, 2 one of the outer ring. */
  ring: number;
  /** The island its strait is crossed from: the home island (1), or a skerry nearer home. 0 on the home island. */
  from: number;
}

/**
 * Radius of the home island and how the skerries lie around it: five in an inner ring, each across a
 * channel from the home island, and five more beyond them - larger, and reached from an inner skerry
 * (or, where the land happens to come nearer, from home). The numbers are the cells of deep water in
 * each strait: none is wider than a bridge can reach.
 */
const HOME_R = 50;
const INNER_GAPS = [4, 4, 5, 5, 5];
const OUTER_GAPS = [5, 6, 6, 6, 6];
const STRAIT_H = 4;
/**
 * The island is first shaped as if the sea floor were the bottom of the world: with the tide at this
 * level. Then all of it is lifted by DEEP, onto the rock it stands on.
 */
const SEA0 = SEA - DEEP;
/** The ground may not be opened below the tide this close to the sea (in columns): the water would come in. */
const SEA_WALL = 3;

/**
 * The island: a heightmap of unit columns. Column (x, z) is solid for y in [0, h) and its top
 * surface is at y = h. Heights are whole numbers so that terrain and built blocks share one grid.
 *
 * Under the turf every cell is made of something: a few cells of soil (or sand), then rock all the
 * way down, with lodes of iron ore and pockets of brimstone in it: some at the surface, more in the
 * hills, and the richest of all, lying together in clusters, in the deep rock below the tide.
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
  /**
   * Tunnels: 1 for every cell inside the ground that has been dug out. Such a cell lies under the
   * column's top (y < h) and is air all the same. A column's top cell is never one: when digging or a
   * blast takes the roof off, the hollow below simply becomes part of the open air.
   */
  readonly cave = new Uint8Array(GRID_N);
  /** How many dug-out cells each column has (most have none). */
  readonly caveN = new Uint8Array(MAP * MAP);
  readonly isles: Isle[] = [];
  /** Which island a column belongs to, for every column the crew could walk when the land was new (0 = sea, or cut off). */
  readonly reach = new Uint8Array(MAP * MAP);
  /** Shallow-water columns next to a walkable beach: where raiders come ashore. */
  readonly shore: number[] = [];
  /** 1 for every column that was open water when the island was new. Only there does ground below the tide lie under water. */
  readonly sea = new Uint8Array(MAP * MAP);
  /**
   * How far down each column may be opened: the lowest its top may come to lie. Bedrock (1) inland, the
   * tide line (SEA) near the sea - so that no pit or mine ever lets the water in.
   */
  readonly low = new Uint8Array(MAP * MAP);
  readonly startX = MAP >> 1;
  readonly startZ = MAP >> 1;
  startY = 6 + DEEP;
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

  /** Does this column lie under water (as far as the tide reaches it)? */
  wet(c: number): boolean {
    return this.sea[c] !== 0 && this.h[c] < SEA;
  }

  /** How many levels a cell lies below the ground as it first was (0 for the top cell of untouched ground). */
  depthOf(x: number, y: number, z: number): number {
    return this.h0[z * MAP + x] - 1 - y;
  }

  /** Is this cell solid ground? (Inside the map; below it everything is solid, above the columns nothing is.) */
  ground(x: number, y: number, z: number): boolean {
    if (y < 0) return true;
    return y < this.h[z * MAP + x] && this.cave[(y * MAP + z) * MAP + x] === 0;
  }

  /** Lower a column by one. Returns the material that was removed. */
  lower(x: number, z: number): number {
    const c = colOf(x, z);
    let y = this.h[c] - 1;
    const removed = this.materialAt(x, z, y);
    this.vein[idx(x, y, z)] = 0;
    // With the roof gone, a tunnel underneath is open to the sky: the column's top drops to its floor.
    while (y > 0 && this.cave[idx(x, y - 1, z)]) {
      y--;
      this.cave[idx(x, y, z)] = 0;
      this.caveN[c]--;
    }
    this.h[c] = y;
    this.refreshSurface(x, z);
    this.markDirty(x, z);
    return removed;
  }

  /** May this cell be mined out from inside the ground: solid, clear of the sea, and with rock left over it? */
  canCarve(x: number, y: number, z: number): boolean {
    if (x < 2 || z < 2 || x >= MAP - 2 || z >= MAP - 2) return false;
    const c = z * MAP + x;
    if (y < this.low[c]) return false;
    return y < this.h[c] - 1 && this.cave[idx(x, y, z)] === 0;
  }

  /** Dig one cell out from inside the ground, leaving the ground above it. Returns the material that was removed. */
  carve(x: number, y: number, z: number): number {
    const removed = this.materialAt(x, z, y);
    const i = idx(x, y, z);
    this.vein[i] = 0;
    this.cave[i] = 1;
    this.caveN[colOf(x, z)]++;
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
    if (hh < SEA && this.sea[c]) {
      this.mat[c] = M_SEABED;
      return;
    }
    // Untouched ground keeps its turf.
    if (hh === this.h0[c] && !this.vein[idx(x, hh - 1, z)]) this.mat[c] = this.mat0[c];
    else this.mat[c] = this.materialAt(x, z, hh - 1);
  }

  /**
   * Turn a rough ellipsoid of rock around (x, y, z) into `mat`. Only rock that can be dug out
   * (not too near the sea below the tide, and never the bedrock) is changed. Returns the number of cells.
   */
  private blob(x: number, y: number, z: number, mat: number, rx: number, ry: number, rz: number, seed: number): number {
    let n = 0;
    const ex = Math.ceil(rx), ey = Math.ceil(ry), ez = Math.ceil(rz);
    for (let dy = -ey; dy <= ey; dy++) {
      for (let dz = -ez; dz <= ez; dz++) {
        for (let dx = -ex; dx <= ex; dx++) {
          const vx = x + dx, vy = y + dy, vz = z + dz;
          if (vx < 2 || vz < 2 || vx >= MAP - 2 || vz >= MAP - 2) continue;
          const c = colOf(vx, vz);
          if (vy < this.low[c] || this.sea[c]) continue;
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

  /**
   * Put the ore and the brimstone into the rock.
   *
   * Near the surface: lodes of ore in the hills, and brimstone in plenty - some of it showing in the bare
   * rock, where it can be seen from above. The home island holds enough for a full defence on its own;
   * the skerries add bigger lodes on top of that.
   *
   * Deep down, below the tide: clusters, where several bodies of ore and brimstone lie close together,
   * the bigger the deeper. Nothing on the surface shows them. They are what a mine is sunk for.
   */
  /** Take the soil off a ragged patch of ground, so that the rock under it - and what lies in the rock - shows. */
  private strip(x: number, z: number, isle: number, r: number, seed: number): void {
    const n = Math.ceil(r + 1);
    for (let dz = -n; dz <= n; dz++) {
      for (let dx = -n; dx <= n; dx++) {
        const vx = x + dx, vz = z + dz;
        if (vx < 2 || vz < 2 || vx >= MAP - 2 || vz >= MAP - 2) continue;
        const c = colOf(vx, vz);
        if (this.reach[c] !== isle || this.soil[c] === 0 || this.mat0[c] === M_SAND) continue;
        if (Math.hypot(dx, dz) + (hash2(vx, vz, seed) - 0.5) * 1.1 > r) continue;
        this.soil[c] = 0;
        this.mat[c] = M_ROCK;
        this.mat0[c] = M_ROCK;
      }
    }
  }

  private seedLodes(rng: RNG): void {
    const h = this.h;
    const sx = this.startX, sz = this.startZ;
    const seed = this.seed | 0;
    const clear = (x: number, z: number, d: number, deep: boolean): boolean => {
      for (const l of this.lodes) if (l.deep === deep && Math.hypot(l.x - x, l.z - z) < d) return false;
      return true;
    };
    const place = (kind: 'ore' | 'brim', count: number, isle: Isle, first: [number, number], rest: [number, number], rich: number, bare: number): void => {
      let made = 0;
      const lo0 = Math.max(6, Math.floor(isle.x - isle.r * 1.4)), hi0 = Math.min(MAP - 7, Math.ceil(isle.x + isle.r * 1.4));
      const lo1 = Math.max(6, Math.floor(isle.z - isle.r * 1.4)), hi1 = Math.min(MAP - 7, Math.ceil(isle.z + isle.r * 1.4));
      for (let tries = 0; made < count && tries < 12000; tries++) {
        const x = rng.int(lo0, hi0);
        const z = rng.int(lo1, hi1);
        const c = colOf(x, z);
        if (this.reach[c] !== isle.id || this.mat0[c] === M_SAND) continue;
        // The first `bare` of them come right up to the surface: the soil over them is gone, and they show in the rock.
        const outcrop = made < bare;
        const d = Math.hypot(x + 0.5 - sx, z + 0.5 - sz);
        const [lo, hi] = made === 0 ? first : rest;
        // Late tries take what they can get, so that every island has its lodes.
        const slack = tries > 6000 ? 8 : 0;
        if (d < lo || d > hi + slack) continue;
        // (Where it is to show, the soil will be stripped: count the rock as if it already were.)
        const topRock = h[c] - 1 - (outcrop ? 0 : this.soil[c]);
        const room = topRock - this.low[c] + 1; // layers of rock that can be dug
        if (room < (kind === 'ore' ? 3 : 4) - (tries > 9000 ? 1 : 0) - (tries > 11000 ? 1 : 0)) continue;
        if (!clear(x, z, tries > 6000 ? 5 : isle.id === 1 ? 8 : 6, false)) continue;
        if (outcrop) this.strip(x, z, isle.id, 2.7 * rich, seed + 601 + this.lodes.length);
        let size: number;
        if (kind === 'ore') {
          const cy = Math.max(this.low[c], topRock - (outcrop ? 0 : rng.int(1, 2)));
          size = this.blob(x, cy, z, M_ORE, rng.range(1.7, 2.5) * rich, rng.range(1.1, 1.6) * rich, rng.range(1.7, 2.5) * rich, seed + 301 + this.lodes.length);
        } else {
          const cy = Math.max(this.low[c], topRock - (outcrop ? 0 : rng.int(1, 3)));
          size = this.blob(x, cy, z, M_BRIM, rng.range(1.6, 2.3) * rich, rng.range(1.1, 1.5) * rich, rng.range(1.6, 2.3) * rich, seed + 401 + this.lodes.length);
        }
        if (size < 3) continue;
        this.lodes.push({ x, z, kind, size, isle: isle.id, deep: false });
        made++;
      }
    };
    const cluster = (isle: Isle, count: number, lo: number, hi: number): void => {
      let made = 0;
      const lo0 = Math.max(8, Math.floor(isle.x - isle.r)), hi0 = Math.min(MAP - 9, Math.ceil(isle.x + isle.r));
      const lo1 = Math.max(8, Math.floor(isle.z - isle.r)), hi1 = Math.min(MAP - 9, Math.ceil(isle.z + isle.r));
      for (let tries = 0; made < count && tries < 8000; tries++) {
        const x = rng.int(lo0, hi0);
        const z = rng.int(lo1, hi1);
        const c = colOf(x, z);
        if (this.reach[c] !== isle.id || this.low[c] !== 1) continue;
        const d = Math.hypot(x + 0.5 - isle.x, z + 0.5 - isle.z);
        if (d < lo || d > hi) continue;
        if (!clear(x, z, isle.id === 1 ? 13 : 8, true)) continue;
        const cy = rng.int(3, SEA - 4);
        const rich = 1 + (SEA - cy) / 18; // the deeper, the bigger
        const bodies = rng.int(4, 6);
        let size = 0;
        let ore = 0;
        for (let b = 0; b < bodies; b++) {
          const a = rng.range(0, Math.PI * 2);
          const r = b === 0 ? 0 : rng.range(2.2, 4.6);
          const bx = Math.round(x + Math.cos(a) * r), bz = Math.round(z + Math.sin(a) * r);
          const by = clamp(cy + rng.int(-2, 2), 2, SEA - 2);
          const m = b % 2 === 0 ? M_ORE : M_BRIM;
          const n = this.blob(bx, by, bz, m, rng.range(1.6, 2.4) * rich, rng.range(1.2, 1.7) * rich, rng.range(1.6, 2.4) * rich, seed + 501 + this.lodes.length * 7 + b);
          size += n;
          if (m === M_ORE) ore += n;
        }
        if (size < 10) continue;
        this.lodes.push({ x, z, kind: ore * 2 >= size ? 'ore' : 'brim', size, isle: isle.id, deep: true });
        made++;
      }
    };
    for (const isle of this.isles) {
      if (isle.id === 1) {
        place('ore', 15, isle, [12, 19], [15, 60], 1, 3);
        place('brim', 24, isle, [11, 19], [13, 60], 1, 10);
        cluster(isle, 11, 7, isle.r);
      } else if (isle.ring === 1) {
        // The skerries are extra: bigger lodes than the home rock has, for whoever bridges out to them.
        place('ore', 2, isle, [0, 999], [0, 999], 1.25, 1);
        place('brim', 3, isle, [0, 999], [0, 999], 1.3, 1);
        cluster(isle, 1, 0, isle.r);
      } else {
        // The far skerries are the richest ground there is.
        place('ore', 4, isle, [0, 999], [0, 999], 1.4, 2);
        place('brim', 5, isle, [0, 999], [0, 999], 1.45, 2);
        cluster(isle, 2, 0, isle.r);
      }
    }
    // Where a lode comes right up through bare rock, it shows on top.
    for (let c = 0; c < MAP * MAP; c++) {
      const top = h[c] - 1;
      if (top < 1 || this.sea[c]) continue;
      const v = this.vein[idx(c % MAP, top, (c / MAP) | 0)];
      if (v === M_ORE || v === M_BRIM) this.mat[c] = v;
    }
  }

  /** Mark every column that can be walked to from (x0, z0) with an island's number. Returns how many. */
  private flood(x0: number, z0: number, id: number): number {
    const h = this.h;
    const c0 = colOf(x0, z0);
    if (h[c0] < SEA0 || this.reach[c0]) return 0;
    const queue: number[] = [c0];
    this.reach[c0] = id;
    for (let qi = 0; qi < queue.length; qi++) {
      const c = queue[qi];
      const x = c % MAP;
      const z = (c / MAP) | 0;
      for (const [dx, dz] of NEIGH4) {
        const x2 = x + dx;
        const z2 = z + dz;
        if (!this.inBounds(x2, z2)) continue;
        const c2 = colOf(x2, z2);
        if (this.reach[c2] || h[c2] < SEA0) continue;
        if (Math.abs(h[c2] - h[c]) > 1) continue;
        this.reach[c2] = id;
        queue.push(c2);
      }
    }
    return queue.length;
  }

  /** Walk from (x, z) towards (tx, tz), easing every step to one cell of rise at most, until `done` says we are there. */
  private easeWay(x: number, z: number, tx: number, tz: number, done: (c: number) => boolean): void {
    const h = this.h;
    for (let guard = 0; guard < MAP * 2; guard++) {
      const c = colOf(x, z);
      if (done(c) || (x === tx && z === tz)) return;
      const dx = tx - x, dz = tz - z;
      let nx = x, nz = z;
      if (Math.abs(dx) >= Math.abs(dz)) nx += Math.sign(dx);
      else nz += Math.sign(dz);
      const c2 = colOf(nx, nz);
      h[c2] = clamp(Math.max(h[c2], SEA0), h[c] - 1, h[c] + 1);
      x = nx;
      z = nz;
    }
  }

  private generate(): void {
    const rng = new RNG(this.seed ^ 0x51ed270b);
    const seed = this.seed | 0;
    const C = MAP / 2;
    const h = this.h;
    const COAST = 0.8;

    // ---- where the land lies: the home island in the middle, and two rings of skerries around it ----
    const home: Isle = { id: 1, x: C, z: C, r: HOME_R, strait: null, cairnX: -1, cairnZ: -1, ring: 0, from: 0 };
    this.isles.push(home);
    const shuffled = (list: readonly number[]): number[] => {
      const out = list.slice();
      for (let i = out.length - 1; i > 0; i--) {
        const j = rng.int(0, i);
        [out[i], out[j]] = [out[j], out[i]];
      }
      return out;
    };
    const gaps = [...shuffled(INNER_GAPS), ...shuffled(OUTER_GAPS)];
    /** How far from the middle of the map a skerry of radius r may lie, looking this way: it has to stay clear of the edge. */
    const room = (ang: number, r: number): number => (C - 6 - r * 1.25) / Math.max(Math.abs(Math.cos(ang)), Math.abs(Math.sin(ang)));
    const turn = rng.range(0, Math.PI * 2);
    const N_RING = INNER_GAPS.length;
    for (let k = 0; k < N_RING; k++) {
      const ang = turn + (k * Math.PI * 2) / N_RING + rng.range(-0.2, 0.2);
      const r = rng.range(10, 13.5);
      const d = Math.min(HOME_R + r + 6, room(ang, r));
      this.isles.push({ id: k + 2, x: Math.round(C + Math.cos(ang) * d), z: Math.round(C + Math.sin(ang) * d), r, strait: null, cairnX: -1, cairnZ: -1, ring: 1, from: 1 });
    }
    for (let k = 0; k < N_RING; k++) {
      // Out beyond an inner skerry, a little to one side of it.
      const near = this.isles[k + 1];
      const r = rng.range(13.5, 17.5);
      const ang = Math.atan2(near.z - C, near.x - C) + rng.range(-0.3, 0.3);
      const d = Math.min(Math.hypot(near.x - C, near.z - C) + near.r + r + 6, room(ang, r));
      this.isles.push({ id: k + 2 + N_RING, x: Math.round(C + Math.cos(ang) * d), z: Math.round(C + Math.sin(ang) * d), r, strait: null, cairnX: -1, cairnZ: -1, ring: 2, from: near.id });
    }
    const elev = (isle: Isle, x: number, z: number): number => {
      const ce = isle.r / COAST;
      const r = Math.hypot((x + 0.5 - isle.x) / ce, (z + 0.5 - isle.z) / ce);
      const isHome = isle.id === 1;
      const wf = isHome ? 0.045 : 0.085;
      const rr = r + (fbm(x * wf, z * wf, seed + 11 + isle.id * 7, 3) - 0.5) * (isHome ? 0.36 : 0.3);
      if (rr >= COAST) return 2.45 - 2.7 * smoothstep(COAST, COAST + (isHome ? 0.2 : 0.32), rr);
      const inland = (COAST - rr) / COAST; // 0 at the waterline, 1 in the middle
      const hills = fbm(x * 0.055, z * 0.055, seed + 23, 4);
      const ridge = 1 - Math.abs(fbm(x * 0.03, z * 0.03, seed + 37, 3) * 2 - 1);
      if (isHome) {
        const rise = smoothstep(0.03, 0.22, inland);
        const high = smoothstep(0.12, 0.5, inland);
        return 3.05 + rise * (2.1 + 8.5 * Math.pow(hills, 1.7) * high + 2.2 * ridge * ridge * high);
      }
      // A skerry is a steep little rock: it comes up fast and stands high for its size.
      const rise = smoothstep(0.04, 0.3, inland);
      const high = smoothstep(0.18, 0.7, inland);
      return 3.05 + rise * (2.0 + 6.5 * Math.pow(hills, 1.3) * high + 1.6 * ridge * ridge * high);
    };
    /** Which island each column's height comes from. */
    const own = new Uint8Array(MAP * MAP);
    for (let z = 0; z < MAP; z++) {
      for (let x = 0; x < MAP; x++) {
        let e = -1;
        let who = 0;
        for (const isle of this.isles) {
          const v = elev(isle, x, z);
          if (v > e) {
            e = v;
            who = isle.id;
          }
        }
        own[colOf(x, z)] = who;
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
    // (Wide enough for the beacon and the yard of stockpiles round it that the keeper starts with.)
    for (let z = sz - 18; z <= sz + 18; z++) {
      for (let x = sx - 18; x <= sx + 18; x++) {
        const d = Math.hypot(x + 0.5 - sx, z + 0.5 - sz);
        if (d > 17) continue;
        const c = colOf(x, z);
        const t = smoothstep(11, 17, d);
        h[c] = Math.round(lerp(shelf, h[c], t));
      }
    }

    // Lanes: natural gullies from the shelf down to the sea in which no step is higher than one
    // cell, so that the crew can always reach the beaches (and raiders have somewhere to come up).
    const theta0 = rng.range(0, Math.PI * 2);
    const laneCount = 5;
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
        if (own[c] !== 1) return false; // a lane stays on the home island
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
          if (chain.includes(c2) || own[c2] !== 1) continue;
          h[c2] = clamp(h[c2], Math.max(ch - 1, 0), ch + 1);
        }
      }
    }

    // ---- the straits ---------------------------------------------------------------------------------
    // Every skerry lies across deep water that nothing can wade. Around each one a channel is cut,
    // at least as many cells wide as its strait, and then the two shores are brought to face each other
    // in one straight line across exactly that much water: the place for a bridge.
    const dist = new Int16Array(MAP * MAP);
    const moat = (isle: Isle, gap: number): void => {
      dist.fill(-1);
      const queue: number[] = [];
      for (let c = 0; c < MAP * MAP; c++) {
        if (own[c] === isle.id && h[c] >= SEA0) {
          dist[c] = 0;
          queue.push(c);
        }
      }
      for (let qi = 0; qi < queue.length; qi++) {
        const c = queue[qi];
        const d = dist[c];
        if (d >= gap) continue;
        const x = c % MAP;
        const z = (c / MAP) | 0;
        for (const [dx, dz] of NEIGH4) {
          const x2 = x + dx;
          const z2 = z + dz;
          if (!this.inBounds(x2, z2)) continue;
          const c2 = colOf(x2, z2);
          if (dist[c2] >= 0) continue;
          dist[c2] = d + 1;
          queue.push(c2);
          h[c2] = d + 1 >= 2 ? 0 : Math.min(h[c2], 1);
        }
      }
    };
    const isLand = (x: number, z: number): boolean => this.inBounds(x, z) && h[colOf(x, z)] >= SEA0;
    /** Islands that can be walked to from home once their bridges are built: a strait may start from any of them. */
    const joined = new Uint8Array(this.isles.length + 1);
    joined[1] = 1;
    for (let k = 1; k < this.isles.length; k++) {
      const isle = this.isles[k];
      const gap = gaps[k - 1];
      moat(isle, gap);
      // The shortest straight crossing from this skerry to land that is already joined to home.
      let best: { x: number; z: number; dx: number; dz: number; n: number; to: number } | null = null;
      let bestScore = 1e9;
      const x0 = Math.max(2, Math.floor(isle.x - isle.r * 1.6)), x1 = Math.min(MAP - 3, Math.ceil(isle.x + isle.r * 1.6));
      const z0 = Math.max(2, Math.floor(isle.z - isle.r * 1.6)), z1 = Math.min(MAP - 3, Math.ceil(isle.z + isle.r * 1.6));
      for (let z = z0; z <= z1; z++) {
        for (let x = x0; x <= x1; x++) {
          const c = colOf(x, z);
          if (own[c] !== isle.id || h[c] < SEA0) continue;
          for (const [dx, dz] of NEIGH4) {
            if (isLand(x + dx, z + dz)) continue;
            for (let i = 1; i <= 30; i++) {
              const x2 = x + dx * i, z2 = z + dz * i;
              if (x2 < 2 || z2 < 2 || x2 >= MAP - 2 || z2 >= MAP - 2) break;
              if (!isLand(x2, z2)) continue;
              const to = own[colOf(x2, z2)];
              if (to === isle.id || !joined[to]) break; // its own far shore, or a skerry that is not joined to home yet
              // Prefer the short crossing; among equals, the one nearest the line between the two islands.
              const other = this.isles[to - 1];
              const mx = x + dx * i * 0.5 - isle.x, mz = z + dz * i * 0.5 - isle.z;
              const tx = other.x - isle.x, tz = other.z - isle.z;
              const off = Math.abs(mx * tz - mz * tx) / Math.max(1, Math.hypot(tx, tz));
              const score = (i - 1) * 4 + off;
              if (score < bestScore) {
                bestScore = score;
                best = { x, z, dx, dz, n: i - 1, to };
              }
              break;
            }
          }
        }
      }
      if (!best) continue;
      // Too wide: run a spit of land out from the skerry until the water left is what the strait should have.
      const fill = best.n - gap;
      const px = best.dz !== 0 ? 1 : 0, pz = best.dx !== 0 ? 1 : 0;
      for (let i = 1; i <= fill; i++) {
        for (let side = -1; side <= 1; side++) {
          const x = best.x + best.dx * i + px * side, z = best.z + best.dz * i + pz * side;
          if (x < 2 || z < 2 || x >= MAP - 2 || z >= MAP - 2) continue;
          const c = colOf(x, z);
          if (h[c] >= SEA0 && own[c] !== isle.id) continue;
          own[c] = isle.id;
          h[c] = Math.max(h[c], side === 0 ? STRAIT_H : STRAIT_H - 1);
        }
      }
      if (fill > 0) moat(isle, gap);
      const ex = best.x + best.dx * Math.max(0, fill), ez = best.z + best.dz * Math.max(0, fill);
      const hx = ex + best.dx * (gap + 1), hz = ez + best.dz * (gap + 1);
      if (!isLand(hx, hz) || own[colOf(hx, hz)] !== best.to) continue; // should not happen
      isle.strait = { hx, hz, sx: ex, sz: ez, gap };
      isle.from = best.to;
      joined[isle.id] = 1;
      // Bring both shores to the same height, with the ground rising away from them one cell at a time.
      for (const [gx, gz, who] of [[hx, hz, best.to], [ex, ez, isle.id]] as const) {
        for (let dz = -13; dz <= 13; dz++) {
          for (let dx = -13; dx <= 13; dx++) {
            const x = gx + dx, z = gz + dz;
            const md = Math.abs(dx) + Math.abs(dz);
            if (md > 13 || !this.inBounds(x, z)) continue;
            const c = colOf(x, z);
            if (h[c] < SEA0 || own[c] !== who) continue;
            h[c] = md === 0 ? STRAIT_H : Math.min(h[c], STRAIT_H + md);
          }
        }
      }
    }

    // ---- where can the crew walk? -----------------------------------------------------------------------
    // Every island is walked from one place: home from the shelf, a skerry from where its bridge lands.
    const settle = (): void => {
      this.reach.fill(0);
      this.flood(sx, sz, 1);
      for (let k = 1; k < this.isles.length; k++) {
        const st = this.isles[k].strait;
        if (st) this.flood(st.sx, st.sz, this.isles[k].id);
      }
    };
    const seedOf = (id: number): [number, number] => {
      const st = this.isles[id - 1].strait;
      return id === 1 || !st ? [sx, sz] : [st.sx, st.sz];
    };
    settle();
    for (let k = 1; k < this.isles.length; k++) {
      const isle = this.isles[k];
      const st = isle.strait;
      if (!st || this.reach[colOf(st.hx, st.hz)] === isle.from) continue;
      // The near end of the strait lies below a cliff: ease a way up from it into the island it starts from.
      const [tx, tz] = seedOf(isle.from);
      this.easeWay(st.hx, st.hz, tx, tz, (c) => this.reach[c] === isle.from);
      settle();
    }
    for (let k = 1; k < this.isles.length; k++) {
      const isle = this.isles[k];
      const st = isle.strait;
      if (!st) continue;
      // The cairn stands on the highest ground near the middle that can be walked to - and not where a
      // bridge to a skerry farther out is to start.
      let top = -1;
      let score = -1e9;
      const pick = (): void => {
        top = -1;
        score = -1e9;
        for (let dz = -6; dz <= 6; dz++) {
          for (let dx = -6; dx <= 6; dx++) {
            const x = isle.x + dx, z = isle.z + dz;
            if (x < 3 || z < 3 || x >= MAP - 3 || z >= MAP - 3) continue;
            const c = colOf(x, z);
            if (this.reach[c] !== isle.id) continue;
            if (Math.abs(x - st.sx) + Math.abs(z - st.sz) < 5) continue;
            let landing = false;
            for (const o of this.isles) if (o.from === isle.id && o.strait && Math.abs(x - o.strait.hx) + Math.abs(z - o.strait.hz) < 5) landing = true;
            if (landing) continue;
            const v = h[c] - Math.hypot(dx, dz) * 0.35;
            if (v > score) {
              score = v;
              top = c;
            }
          }
        }
      };
      pick();
      if (top < 0) {
        // Nothing near the middle can be walked to: ease a way in from the landing.
        this.easeWay(st.sx, st.sz, isle.x, isle.z, () => false);
        settle();
        pick();
      }
      if (top >= 0) {
        isle.cairnX = top % MAP;
        isle.cairnZ = (top / MAP) | 0;
      }
    }

    // ---- lift all of it onto the rock it stands on: DEEP levels that a mine can go down into --------------
    for (let c = 0; c < MAP * MAP; c++) h[c] += DEEP;
    this.startY += DEEP;
    for (let c = 0; c < MAP * MAP; c++) this.sea[c] = h[c] < SEA ? 1 : 0;
    for (let z = 0; z < MAP; z++) {
      for (let x = 0; x < MAP; x++) {
        let near = false;
        for (let dz = -SEA_WALL; dz <= SEA_WALL && !near; dz++) {
          for (let dx = -SEA_WALL; dx <= SEA_WALL; dx++) {
            const x2 = x + dx, z2 = z + dz;
            if (x2 < 0 || z2 < 0 || x2 >= MAP || z2 >= MAP || this.sea[colOf(x2, z2)]) {
              near = true;
              break;
            }
          }
        }
        this.low[colOf(x, z)] = near ? SEA : 1;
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
        if (hh === SEA || (hh === SEA + 1 && nearWater && slope < 2)) this.mat[c] = M_SAND;
        else if (slope >= 2 || hh >= 12 + DEEP) this.mat[c] = M_ROCK;
        // The skerries are bare rock where they stand high: thin turf only on their lower ground.
        else if (own[c] !== 1 && hh >= 8 + DEEP) this.mat[c] = M_ROCK;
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

    this.seedLodes(rng);

    // Landing places: the raiders come ashore on the home island only.
    for (let z = 1; z < MAP - 1; z++) {
      for (let x = 1; x < MAP - 1; x++) {
        const c = colOf(x, z);
        if (h[c] !== SEA - 1) continue;
        for (const [dx, dz] of NEIGH4) {
          const c2 = colOf(x + dx, z + dz);
          if (h[c2] === SEA && this.reach[c2] === 1) {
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
