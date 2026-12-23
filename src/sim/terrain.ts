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

/** One piece of land. The first is the home island; the rest lie round it, each across a deep channel. */
export interface Isle {
  /** 1 = the home island. The same number is in `reach` for every column of it the crew could walk. */
  id: number;
  x: number;
  z: number;
  /** Rough radius, in cells. */
  r: number;
  /**
   * The narrowest crossing to land that is nearer home: the last cell of land on the near side (hx, hz)
   * and on this island's side (sx, sz), in one straight line, and how many cells of deep water lie between them.
   */
  strait: { hx: number; hz: number; sx: number; sz: number; gap: number } | null;
  /** Where its cairn light stands (-1 on the home island, which has the beacon). */
  cairnX: number;
  cairnZ: number;
  /** 0 the home island, 1 an islet, 2 one of the big islands. */
  ring: number;
  /** The island its strait is crossed from: the home island (1), or another one nearer home. 0 on the home island. */
  from: number;
  /** Its cairn light belongs to the sea already: drowned, guarded, and sending its own on every raid. */
  drowned: boolean;
  /** How it is drawn out of the round (1 = round), and the turn of its long axis, as a cosine and a sine. */
  stretch: number;
  cos: number;
  sin: number;
}

/**
 * A mountain: a ridge along a line from (ax, az), `w` cells to either side of it, rising in steps to
 * `peak` cells above the plain. Nothing walks over one. They wall the land off, and they are what a
 * mine is driven into.
 */
export interface Ridge {
  isle: number;
  ax: number;
  az: number;
  /** From its one end to the other. */
  dx: number;
  dz: number;
  len2: number;
  w: number;
  peak: number;
  seed: number;
}

/**
 * How big the home island is. Round it lie three big islands, off three of its four quarters, and
 * four islets: two close by, and two more that are only reached by way of another island. Every
 * channel is deep water from shore to shore, and wider than a plank will carry: a bridge over it hangs
 * from ropes, and how far it reaches is a matter of how high its posts stand.
 */
const HOME_R = 52;
const STRAIT_H = 4;
/** A mountain begins where its ridge stands this high: there the ground goes straight up, in a cliff. */
const FOOT_AT = 2.5;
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
  readonly ridges: Ridge[] = [];
  /** Which island's land (or shallows) each column is; 0 = open sea. */
  readonly own = new Uint8Array(MAP * MAP);
  /** 1 for every column of a mountain. */
  readonly massif = new Uint8Array(MAP * MAP);
  /**
   * Ground nobody has touched lies in slopes, not in steps: each corner of a column's top is drawn up
   * or down towards the ground around it. For every column, its four corners - (x, z), (x+1, z),
   * (x, z+1), (x+1, z+1) - in twelfths of a cell above or below the column's own height. Worked out once,
   * from the land as it first lay.
   */
  readonly lean = new Int8Array(MAP * MAP * 4);
  /**
   * 1 for every column whose top has been worked: dug, filled, levelled or built on. Its top is flat
   * and its edges are hard, whatever the ground around it does.
   */
  readonly cut = new Uint8Array(MAP * MAP);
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
    this.cut[c] = 1;
    this.refreshSurface(x, z);
    this.markDirty(x, z);
    this.markAround(x, z);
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
    this.cut[c] = 1;
    this.refreshSurface(x, z);
    this.markDirty(x, z);
    this.markAround(x, z);
  }

  // ---- slopes ---------------------------------------------------------------------------------------

  /** A column's top is worked from now on: flat, with hard edges. (Something is built on it, say.) */
  flatten(x: number, z: number): void {
    const c = colOf(x, z);
    if (this.cut[c]) return;
    this.cut[c] = 1;
    this.markDirty(x, z);
    this.markAround(x, z);
  }

  /** The chunks of the columns round (x, z) are redrawn too: their sides against this one have changed. */
  private markAround(x: number, z: number): void {
    for (const [dx, dz] of NEIGH4) {
      const x2 = x + dx, z2 = z + dz;
      if (x2 < 0 || z2 < 0 || x2 >= MAP || z2 >= MAP) continue;
      this.dirtyChunks.add(((z2 / CHUNK) | 0) * CHUNKS + ((x2 / CHUNK) | 0));
    }
  }

  /** Does this column still lie as it first lay, in a slope? */
  sloped(c: number): boolean {
    if (this.cut[c]) return false;
    const i = c * 4;
    return (this.lean[i] | this.lean[i + 1] | this.lean[i + 2] | this.lean[i + 3]) !== 0;
  }

  /** The height of one corner of a column's top (k: 0 = (x, z), 1 = (x+1, z), 2 = (x, z+1), 3 = (x+1, z+1)). */
  cornerY(c: number, k: number): number {
    return this.cut[c] ? this.h[c] : this.h[c] + this.lean[c * 4 + k] / 12;
  }

  /**
   * How high the ground lies at a point: the top of the column there, as it is drawn. A column's top
   * is two triangles, folded along whichever of its diagonals lies higher.
   */
  surfY(x: number, z: number): number {
    const ix = Math.floor(x), iz = Math.floor(z);
    if (ix < 0 || iz < 0 || ix >= MAP || iz >= MAP) return 0;
    const c = iz * MAP + ix;
    const hh = this.h[c];
    if (this.cut[c]) return hh;
    const i = c * 4;
    const l = this.lean;
    const y0 = l[i], y1 = l[i + 1], y2 = l[i + 2], y3 = l[i + 3];
    if ((y0 | y1 | y2 | y3) === 0) return hh;
    const fx = x - ix, fz = z - iz;
    let v: number;
    if (y0 + y3 >= y1 + y2) v = fx >= fz ? y0 + (y1 - y0) * fx + (y3 - y1) * fz : y0 + (y3 - y2) * fx + (y2 - y0) * fz;
    else v = fx + fz <= 1 ? y0 + (y1 - y0) * fx + (y2 - y0) * fz : y3 + (y2 - y3) * (1 - fx) + (y1 - y3) * (1 - fz);
    return hh + v / 12;
  }

  /** How far the ground at a point lies above (or below) the level its column counts as. */
  liftAt(x: number, z: number): number {
    const ix = Math.floor(x), iz = Math.floor(z);
    if (ix < 0 || iz < 0 || ix >= MAP || iz >= MAP) return 0;
    return this.surfY(x, z) - this.h[iz * MAP + ix];
  }

  /**
   * Is the step between two neighbouring columns a slope that is simply walked? Both lie as they first
   * lay, one level apart.
   */
  ramp(ca: number, cb: number): boolean {
    if (this.cut[ca] || this.cut[cb]) return false;
    const d = this.h[ca] - this.h[cb];
    return d === 1 || d === -1;
  }

  /**
   * Work out how every column's top leans. Each corner is drawn to the mean height of the columns that
   * meet at it - of those that lie within one level of this one: a cliff stays a cliff. Where all four
   * are within a level of each other they agree on the corner, and the ground runs through unbroken.
   */
  private bakeLean(): void {
    const h = this.h0;
    const lean = this.lean;
    for (let z = 0; z < MAP; z++) {
      for (let x = 0; x < MAP; x++) {
        const c = z * MAP + x;
        const hh = h[c];
        for (let k = 0; k < 4; k++) {
          const px = x + (k & 1), pz = z + (k >> 1);
          let sum = 0, n = 0;
          for (let j = 0; j < 4; j++) {
            const qx = px - 1 + (j & 1), qz = pz - 1 + (j >> 1);
            if (qx < 0 || qz < 0 || qx >= MAP || qz >= MAP) continue;
            const d = h[qz * MAP + qx] - hh;
            if (d > 1 || d < -1) continue;
            sum += d;
            n++;
          }
          lean[c * 4 + k] = Math.round((12 * sum) / n);
        }
      }
    }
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
        // Plenty, and near: finding it is not meant to be the hard part.
        place('ore', 18, isle, [16, 24], [16, 64], 1.1, 5);
        place('brim', 26, isle, [16, 24], [16, 64], 1.1, 10);
        cluster(isle, 12, 9, isle.r);
      } else if (isle.ring === 2) {
        place('ore', 8, isle, [0, 999], [0, 999], 1.3, 3);
        place('brim', 10, isle, [0, 999], [0, 999], 1.3, 4);
        cluster(isle, 5, 0, isle.r);
      } else {
        // An islet is little more than a rock: what it holds is rich.
        place('ore', 2, isle, [0, 999], [0, 999], 1.4, 1);
        place('brim', 3, isle, [0, 999], [0, 999], 1.4, 1);
        cluster(isle, 1, 0, isle.r);
      }
    }
    // The mountains are what a mine is driven into. Inside they are rich: body upon body of ore and
    // brimstone, the bigger the higher the rock stands over them. Their outside is plain rock - every
    // face that lies open, on top and in the cliffs - with only a fleck showing here and there where a
    // body lies right behind it.
    for (const rg of this.ridges) {
      const len = Math.sqrt(rg.len2);
      const want = Math.round((len * rg.w) / 11);
      const nx = -rg.dz / len, nz = rg.dx / len;
      let made = 0;
      for (let tries = 0; made < want && tries < 9000; tries++) {
        const t = rng.next();
        const off = rng.range(-0.8, 0.8) * rg.w;
        const x = Math.round(rg.ax + rg.dx * t + nx * off), z = Math.round(rg.az + rg.dz * t + nz * off);
        if (x < 4 || z < 4 || x >= MAP - 4 || z >= MAP - 4) continue;
        const c = colOf(x, z);
        if (!this.massif[c]) continue;
        const top = h[c] - 1;
        const base = SEA + 2;
        if (top - base < 3) continue;
        const cy = rng.int(base, top - 1);
        const kind = made % 2 === 0 ? 'ore' : 'brim';
        const rich = 1.25 + (top - base) / 14;
        const size = this.blob(x, cy, z, kind === 'ore' ? M_ORE : M_BRIM, rng.range(1.9, 2.8) * rich, rng.range(1.3, 1.9) * rich, rng.range(1.9, 2.8) * rich, seed + 701 + this.lodes.length * 3);
        if (size < 6) continue;
        this.lodes.push({ x, z, kind, size, isle: rg.isle, deep: true });
        made++;
      }
    }
    for (let z = 2; z < MAP - 2; z++) {
      for (let x = 2; x < MAP - 2; x++) {
        const c = colOf(x, z);
        if (!this.massif[c]) continue;
        const top = h[c] - 1;
        // The lowest of the four columns beside it: every cell of this one from there up has a face in the open.
        const open = Math.min(h[c - 1], h[c + 1], h[c - MAP], h[c + MAP], top);
        for (let y = Math.max(open, 1); y <= top; y++) {
          const i = idx(x, y, z);
          if (!this.vein[i]) continue;
          // (The flecks come in small knots, not as a peppering.)
          if (hash2((x >> 1) * 7 + (y >> 1) * 13, (z >> 1) * 5 - (y >> 1) * 3, seed + 733) < 0.055) continue;
          this.vein[i] = 0;
        }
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
      // (Where the way goes through a mountain it is a pass: open ground between two walls.)
      this.massif[c2] = 0;
      x = nx;
      z = nz;
    }
  }

  private generate(): void {
    const rng = new RNG(this.seed ^ 0x51ed270b);
    const seed = this.seed | 0;
    const C = MAP / 2;
    const h = this.h;
    const own = this.own;
    const COAST = 0.8;

    // ---- where the land lies ------------------------------------------------------------------------------
    const mk = (r: number, ring: number, from: number, stretch = 1, rot = 0): Isle => {
      const isle: Isle = {
        id: this.isles.length + 1, x: C, z: C, r, strait: null, cairnX: -1, cairnZ: -1, ring, from,
        drowned: false, stretch, cos: Math.cos(rot), sin: Math.sin(rot),
      };
      this.isles.push(isle);
      return isle;
    };
    const shuffled = (list: readonly number[]): number[] => {
      const out = list.slice();
      for (let i = out.length - 1; i > 0; i--) {
        const j = rng.int(0, i);
        [out[i], out[j]] = [out[j], out[i]];
      }
      return out;
    };
    /**
     * Where a point lies in an island's outline: under COAST it is land, the lower the farther in. The
     * outline is a round (or a drawn-out round) with its edge pushed in and out by noise: bays and headlands.
     */
    const rim = (isle: Isle, x: number, z: number): number => {
      const ce = isle.r / COAST;
      const dx = x + 0.5 - isle.x, dz = z + 0.5 - isle.z;
      const u = dx * isle.cos + dz * isle.sin, v = dz * isle.cos - dx * isle.sin;
      const r = Math.hypot(u / (ce * isle.stretch), (v * isle.stretch) / ce);
      const big = isle.ring !== 1;
      const wf = big ? 0.04 : 0.09;
      return r + (fbm(x * wf, z * wf, seed + 11 + isle.id * 7, 3) - 0.5) * (big ? 0.34 : 0.28);
    };
    /** How far an island's shore lies from its middle, looking the way `ang`. */
    const shoreAt = (isle: Isle, ang: number): number => {
      const cx = Math.cos(ang), cz = Math.sin(ang);
      for (let d = 1; d < isle.r * 2.4; d += 0.5) if (rim(isle, isle.x + cx * d - 0.5, isle.z + cz * d - 0.5) >= COAST) return d;
      return isle.r * 2.4;
    };
    /**
     * Set an island down across `gap` cells of water from another, out from it the way `ang`: by where
     * the two shores really lie, so that the channel between them is as wide as it should be where they
     * come nearest, and wider everywhere else.
     */
    const moor = (isle: Isle, base: Isle, ang: number, gap: number): void => {
      const cx = Math.cos(ang), cz = Math.sin(ang);
      const from = shoreAt(base, ang);
      // (A bridge is laid cell by cell, along the grid: across a channel that runs aslant it is longer than the channel is wide.)
      const water = gap * Math.max(Math.abs(cx), Math.abs(cz)) + 0.5;
      const lim = 7 + isle.r * 1.4;
      let d = from + water + isle.r;
      for (let i = 0; i < 5; i++) {
        isle.x = clamp(Math.round(base.x + cx * d), lim, MAP - lim);
        isle.z = clamp(Math.round(base.z + cz * d), lim, MAP - lim);
        if (i < 4) d = from + water + shoreAt(isle, ang + Math.PI);
      }
    };
    const home = mk(HOME_R, 0, 0);
    /** Cells of deep water in each island's strait, in the order of the islands after home. */
    const gaps: number[] = [];
    const turn = rng.range(-0.15, 0.15);
    // Three big islands, off three of the four quarters. The nearest is nobody's; the two across the
    // widest water are the sea's already.
    const quarters = shuffled([0, 1, 2, 3]);
    const bigGaps = shuffled([10, 12, 14]);
    for (let i = 0; i < 3; i++) {
      const ang = Math.PI / 4 + (quarters[i] * Math.PI) / 2 + turn + rng.range(-0.07, 0.07);
      const isle = mk(rng.range(27, 32), 2, 1, rng.range(1, 1.14), rng.range(0, Math.PI));
      moor(isle, home, ang, bigGaps[i]);
      isle.drowned = bigGaps[i] > 10;
      gaps.push(bigGaps[i]);
    }
    // Two islets close by, off two of the four sides: between the big islands.
    const sides = shuffled([0, 1, 2, 3]);
    for (let i = 0; i < 2; i++) {
      const ang = (sides[i] * Math.PI) / 2 + turn + rng.range(-0.12, 0.12);
      const gap = rng.int(6, 8);
      moor(mk(rng.range(9, 12.5), 1, 1), home, ang, gap);
      gaps.push(gap);
    }
    // In the quarter that has no big island: two islets in a row, the second reached only from the first.
    {
      const ang = Math.PI / 4 + (quarters[3] * Math.PI) / 2 + turn + rng.range(-0.1, 0.1);
      const g1 = rng.int(7, 9), g2 = rng.int(7, 9);
      const first = mk(rng.range(9.5, 12), 1, 1);
      moor(first, home, ang, g1);
      gaps.push(g1);
      moor(mk(rng.range(9, 11.5), 1, first.id), first, ang + rng.range(-0.25, 0.25), g2);
      gaps.push(g2);
    }
    // And one out beyond a big island, reached only from there.
    {
      const near = this.isles[1 + rng.int(0, 2)];
      const ang = Math.atan2(near.z - C, near.x - C) + rng.range(-0.2, 0.2);
      const gap = rng.int(8, 10);
      moor(mk(rng.range(9, 11.5), 1, near.id), near, ang, gap);
      gaps.push(gap);
    }

    // ---- the mountains -------------------------------------------------------------------------------------
    // Home has three ridges in a broken ring round the plain where the beacon stands: between the plain
    // and the sea, with open ground between them - the ways in, for the crew and for what comes out of
    // the water alike. Every big island has one, on the side that looks away from home.
    const ridge = (isle: Isle, cx: number, cz: number, dir: number, half: number, w: number, peak: number): void => {
      const dx = Math.cos(dir) * half, dz = Math.sin(dir) * half;
      this.ridges.push({ isle: isle.id, ax: cx - dx, az: cz - dz, dx: dx * 2, dz: dz * 2, len2: 4 * half * half, w, peak, seed: seed + 801 + this.ridges.length * 13 });
    };
    const a0 = rng.range(0, Math.PI * 2);
    for (let i = 0; i < 3; i++) {
      const a = a0 + (i * Math.PI * 2) / 3 + rng.range(-0.28, 0.28);
      const d = rng.range(35, 38.5);
      ridge(home, C + Math.cos(a) * d, C + Math.sin(a) * d, a + Math.PI / 2 + rng.range(-0.35, 0.35), rng.range(13, 18), rng.range(6.5, 8), rng.range(11, 15));
    }
    for (const isle of this.isles) {
      if (isle.ring !== 2) continue;
      const away = Math.atan2(isle.z - C, isle.x - C);
      const off = isle.r * rng.range(0.28, 0.4);
      ridge(isle, isle.x + Math.cos(away) * off, isle.z + Math.sin(away) * off, away + Math.PI / 2 + rng.range(-0.5, 0.5), isle.r * rng.range(0.42, 0.55), rng.range(5.5, 7), rng.range(9, 13));
    }
    /**
     * How high the mountains of an island stand over the plain at a column, before they are cut into
     * crags: a ridge whose crest rises to summits and dips to saddles along its length, with spurs
     * running down its flanks and gullies between them.
     */
    const mountain = (x: number, z: number, who: number): number => {
      let m = 0;
      for (const rg of this.ridges) {
        if (rg.isle !== who) continue;
        const px = x + 0.5 - rg.ax, pz = z + 0.5 - rg.az;
        const t = clamp((px * rg.dx + pz * rg.dz) / rg.len2, 0, 1);
        // (A ridge is broader in some places than in others.)
        let d = Math.hypot(px - rg.dx * t, pz - rg.dz * t) / (rg.w * (0.72 + 0.6 * fbm(t * 2.7, rg.seed * 0.01, rg.seed + 9, 2)));
        if (d > 1.4) continue;
        d += (fbm(x * 0.075, z * 0.075, rg.seed, 3) - 0.5) * 0.5;
        if (d >= 1) continue;
        if (d < 0) d = 0;
        const along = t * Math.sqrt(rg.len2);
        const crest = 0.8 + 0.42 * fbm(along * 0.11, 3.7, rg.seed + 17, 2);
        const whole = rg.peak * crest * (1 - Math.pow(d, 1.5)) + (fbm(x * 0.14, z * 0.14, rg.seed + 5, 2) - 0.5) * 2;
        // A gully: deepest half-way down the flank, nothing at the crest or at the foot (the foot stays a wall).
        const rib = Math.abs(2 * fbm(along * 0.3, d * 1.3, rg.seed + 31, 2) - 1);
        const gully = (1 - rib) * 4 * d * (1 - d) * 2.8;
        const v = Math.max(Math.min(whole, FOOT_AT + 0.7), whole - gully);
        if (v > m) m = v;
      }
      return m;
    };
    /**
     * A mountain stands in crags. Its foot is a cliff no one climbs, all the way round. Above that it
     * rises in ledges of uneven height - here a wall, there broken steps - that tilt and step a little
     * as they run, to a crest of teeth.
     */
    const cragged = (m: number, x: number, z: number): number => {
      if (m < FOOT_AT) return 0;
      const foot = 3 + 1.3 * fbm(x * 0.06, z * 0.06, seed + 85, 2);
      // How high a ledge stands over the one below, and where on it the riser begins (late: a wall; early: steps).
      const step = 2.3 + 2.3 * fbm(x * 0.05, z * 0.05, seed + 87, 2);
      const sheer = 0.38 + 0.57 * fbm(x * 0.09, z * 0.09, seed + 91, 2);
      const t = (m - FOOT_AT) / step;
      const tier = Math.floor(t);
      const on = t - tier;
      let v = foot + (tier + smoothstep(sheer, 1, on)) * step;
      // A ledge is not a table: a block of rock stands up on it here and there.
      if (on < sheer && fbm(x * 0.37, z * 0.37, seed + 97, 1) > 0.7) v += 1;
      // The crest: teeth of rock along the highest ground.
      const tooth = Math.max(0, 1 - Math.abs(2 * fbm(x * 0.17, z * 0.17, seed + 95, 2) - 1) * 2.2);
      v += tooth * 2.6 * smoothstep(7.5, 11.5, m);
      return Math.min(v, 17);
    };
    /** How high the mountain stands at the column `elev` was last asked about - and at every column, once the land is raised. */
    let crag = 0;
    const cragOf = new Float32Array(MAP * MAP);
    const elev = (isle: Isle, x: number, z: number): number => {
      crag = 0;
      const ce = isle.r / COAST;
      const big = isle.ring !== 1;
      const rr = rim(isle, x, z);
      if (rr >= COAST) return 2.45 - 2.7 * smoothstep(COAST, COAST + (big ? 0.16 : 0.3), rr);
      // How far in from the waterline, in cells (roughly).
      const inland = (COAST - rr) * ce;
      let e = 3.05 + 2.3 * smoothstep(0, 10, inland);
      if (!big) {
        // An islet: low, with a knoll of rock on it.
        return e + 2.4 * smoothstep(0.55, 0.75, fbm(x * 0.1, z * 0.1, seed + 29 + isle.id, 2)) * smoothstep(3, 6, inland);
      }
      // Long, slow swells: over most of the land a step of one cell comes every eight or ten.
      const roll = (fbm(x * 0.021, z * 0.021, seed + 23, 3) - 0.42) * 4.2;
      // And here and there higher ground, with a steeper slope up to it.
      const up = smoothstep(0.57, 0.64, fbm(x * 0.017, z * 0.017, seed + 41, 2)) * 3.4;
      e += (roll + up) * smoothstep(5, 14, inland);
      crag = cragged(mountain(x, z, isle.id) * smoothstep(3, 9, inland), x, z);
      return e + crag;
    };
    for (let z = 0; z < MAP; z++) {
      for (let x = 0; x < MAP; x++) {
        let e = -0.25;
        let who = 0;
        let m = 0;
        for (const isle of this.isles) {
          const reachOf = isle.r * 1.9 + 3;
          if (Math.abs(x - isle.x) > reachOf || Math.abs(z - isle.z) > reachOf) continue;
          const v = elev(isle, x, z);
          if (v > e) {
            e = v;
            who = isle.id;
            m = crag;
          }
        }
        const c = colOf(x, z);
        own[c] = who;
        h[c] = clamp(Math.round(e), 0, 26);
        this.massif[c] = m >= 2 ? 1 : 0;
        cragOf[c] = m;
      }
    }
    // A mountain is crags, not needles: no single column stands far above everything round it, and
    // none lies far below - a spike is cut down to a block on its ledge, a well filled to a notch.
    for (let pass = 0; pass < 2; pass++) {
      for (let z = 1; z < MAP - 1; z++) {
        for (let x = 1; x < MAP - 1; x++) {
          const c = colOf(x, z);
          if (!this.massif[c]) continue;
          let lo = 99, hi = -1;
          for (const [dx, dz] of NEIGH4) {
            const v = h[colOf(x + dx, z + dz)];
            if (v < lo) lo = v;
            if (v > hi) hi = v;
          }
          if (h[c] > hi + 1) h[c] = hi + 1;
          else if (h[c] < lo - 1 && this.massif[c - 1] && this.massif[c + 1] && this.massif[c - MAP] && this.massif[c + MAP]) h[c] = lo - 1;
        }
      }
    }
    // Open land has no pits or bumps a cell or two across: every column takes the middle height of
    // the nine around it. (The mountains keep every crag they have.)
    const nine: number[] = [];
    const smoothed = new Uint8Array(MAP * MAP);
    for (let pass = 0; pass < 2; pass++) {
      smoothed.set(h);
      for (let z = 1; z < MAP - 1; z++) {
        for (let x = 1; x < MAP - 1; x++) {
          const c = colOf(x, z);
          if (h[c] < SEA0 || this.massif[c]) continue;
          nine.length = 0;
          for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) nine.push(h[c + dz * MAP + dx]);
          nine.sort((a, b) => a - b);
          // (Never into the sea: the shore stays where it is.)
          smoothed[c] = Math.max(SEA0, nine[4]);
        }
      }
      h.set(smoothed);
    }
    /** A single cell that stands up out of level ground, or lies sunk in it, is levelled with the rest. */
    const despeckle = (): void => {
      for (let z = 1; z < MAP - 1; z++) {
        for (let x = 1; x < MAP - 1; x++) {
          const c = colOf(x, z);
          if (h[c] < SEA0 || this.massif[c]) continue;
          let lo = 99, hi = -1;
          for (const [dx, dz] of NEIGH4) {
            const v = h[colOf(x + dx, z + dz)];
            if (v < lo) lo = v;
            if (v > hi) hi = v;
          }
          if (lo > h[c]) h[c] = lo;
          else if (hi < h[c] && hi >= SEA0) h[c] = hi;
        }
      }
    };

    // A level shelf, with open ground round it, for the beacon and all that will be built by it.
    const sx = this.startX;
    const sz = this.startZ;
    /** Bring the ground round (cx, cz) to one height: flat out to `flat` cells, easing into the land as it lay by `out`. */
    const shelfAt = (cx: number, cz: number, flat: number, out: number, lo: number, hi: number): number => {
      let sum = 0, n = 0;
      for (let z = cz - 4; z <= cz + 4; z++) {
        for (let x = cx - 4; x <= cx + 4; x++) {
          if (!this.inBounds(x, z) || h[colOf(x, z)] < SEA0) continue;
          sum += h[colOf(x, z)];
          n++;
        }
      }
      const level = clamp(Math.round(n ? sum / n : lo), lo, hi);
      const R = Math.ceil(out);
      for (let z = cz - R; z <= cz + R; z++) {
        for (let x = cx - R; x <= cx + R; x++) {
          if (!this.inBounds(x, z)) continue;
          const d = Math.hypot(x + 0.5 - cx, z + 0.5 - cz);
          if (d > out) continue;
          const c = colOf(x, z);
          if (h[c] < SEA0) continue;
          const t = smoothstep(flat, out, d);
          h[c] = Math.max(SEA0, Math.round(lerp(level, h[c], t)));
          if (t < 0.5) this.massif[c] = 0;
        }
      }
      return level;
    };
    this.startY = shelfAt(sx, sz, 13, 23, 5, 8);
    // Every other island has a cairn light, on open ground of its own: on a big island on the side that
    // looks towards home, on an islet in the middle.
    for (const isle of this.isles) {
      if (isle.id === 1) continue;
      let cx = Math.round(isle.x), cz = Math.round(isle.z);
      if (isle.ring === 2) {
        const away = Math.atan2(isle.z - C, isle.x - C);
        cx = Math.round(isle.x - Math.cos(away) * isle.r * 0.3);
        cz = Math.round(isle.z - Math.sin(away) * isle.r * 0.3);
      }
      isle.cairnX = cx;
      isle.cairnZ = cz;
      if (isle.ring === 2) shelfAt(cx, cz, 6.5, 12, 4, 7);
      else shelfAt(cx, cz, 3.5, 7, 4, 6);
    }

    // ---- the straits ---------------------------------------------------------------------------------
    // Every island lies across deep water that nothing can wade. Around each one a channel is cut,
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
          // A rim of shallows at the shore, where the beach runs into the water; beyond it, the deep.
          h[c2] = d + 1 >= 2 ? 0 : Math.min(h[c2], 2);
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
    /**
     * Whatever the land beside it does - a shelf levelled for a light, a hollow smoothed out - the foot
     * of a mountain is a cliff: three cells straight up from any open ground that touches it, corner
     * to corner included. Nothing walks up onto a mountain.
     */
    const wall = (): void => {
      for (let pass = 0; pass < 6; pass++) {
        let changed = false;
        for (let z = 1; z < MAP - 1; z++) {
          for (let x = 1; x < MAP - 1; x++) {
            const c = colOf(x, z);
            if (!this.massif[c]) continue;
            let need = 0;
            for (let dz = -1; dz <= 1; dz++) {
              for (let dx = -1; dx <= 1; dx++) {
                const n = c + dz * MAP + dx;
                if (n === c || this.massif[n] || h[n] < SEA0) continue;
                if (h[n] + 3 > need) need = h[n] + 3;
              }
            }
            if (h[c] < need) {
              h[c] = Math.min(need, 26);
              changed = true;
            }
          }
        }
        if (!changed) break;
      }
    };
    wall();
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
      if (!st) {
        // Nothing reaches it (it should not happen): it has no light either.
        isle.cairnX = -1;
        isle.cairnZ = -1;
        continue;
      }
      if (this.reach[colOf(isle.cairnX, isle.cairnZ)] === isle.id) continue;
      // The cairn's ground cannot be walked to from the landing: ease a way in.
      this.easeWay(st.sx, st.sz, isle.cairnX, isle.cairnZ, () => false);
      settle();
      if (this.reach[colOf(isle.cairnX, isle.cairnZ)] !== isle.id) {
        isle.cairnX = -1;
        isle.cairnZ = -1;
      }
    }

    despeckle();
    wall();
    settle();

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
        // A mountain is bare rock - but thin turf has taken hold on some of its low, level ledges.
        else if (this.massif[c] && cragOf[c] < 7.2 && slope <= 1 && fbm(x * 0.13, z * 0.13, seed + 99, 2) > 0.47) this.mat[c] = M_GRASS;
        else if (slope >= 2 || this.massif[c]) this.mat[c] = M_ROCK;
        // An islet is bare rock where it stands high: thin turf only on its lower ground.
        else if (own[c] > 1 && this.isles[own[c] - 1].ring === 1 && hh >= 6 + DEEP) this.mat[c] = M_ROCK;
        // And here and there on the open land the rock comes through the turf: stone for the digging.
        else if (fbm(x * 0.06, z * 0.06, seed + 63, 2) > 0.69 && Math.hypot(x + 0.5 - sx, z + 0.5 - sz) > 15) this.mat[c] = M_ROCK;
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

    this.bakeLean();
    // A mountain is rock, and rock stands in crags: its benches are flat and its edges hard from the start.
    for (let c = 0; c < MAP * MAP; c++) if (this.massif[c] && h[c] >= SEA) this.cut[c] = 1;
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
