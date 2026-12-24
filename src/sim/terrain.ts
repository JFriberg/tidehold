import { MAP, MAXY, SEA, DEEP, GRID_N, M_SAND, M_GRASS, M_ROCK, M_SEABED, M_DIRT, M_ORE, M_BRIM, colOf, idx } from './config';
import { RNG, fbm, hash2, clamp, lerp, smoothstep } from './rng';

export const CHUNK = 16;
export const CHUNKS = MAP / CHUNK;

/** A lode of ore or a pocket of brimglass in the rock, and the column it lies under. */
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
  /**
   * The rounds it is made of, run together into one winding shore, by where their middles lie from
   * its own - or null for an island that is one round. (`r` is then the reach of the whole.)
   */
  lobes: { ox: number; oz: number; r: number }[] | null;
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
 * The home island is broad and winding: a middle round the beacon, a lobe to either side of it that is
 * mostly mountain, and two lobes of open land between those. In the bays between the lobes lie three
 * big islands, and islets: two close by, and others that are only reached by way of another island.
 * Every channel is deep water from shore to shore, and wider than a plank will carry: a bridge over it
 * hangs from ropes, and how far it reaches is a matter of how high its posts stand.
 */
const STRAIT_H = 4;
/** Raiders land no farther from the beacon than this, as the ground is walked: what lands farther off is still on its way at dawn. */
const LANDING_WALK = 70;
/** The land lies in terraces: how far each stands over the plain. Between one and the next is a cliff, with a ramp here and there. */
const TIER = [0, 2, 5, 7];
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
 * way down, with lodes of iron ore and pockets of brimglass in it: some at the surface, more in the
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
  /** Cells that are not what their depth says: ore, brimglass, or earth that was tipped back in. 0 = nothing special. */
  readonly vein = new Uint8Array(GRID_N);
  readonly lodes: Lode[] = [];
  /**
   * Tunnels: 1 for every cell inside the ground that has been dug out. Such a cell lies under the
   * column's top (y < h) and is air all the same. A column's top cell is never one: when digging or a
   * blast takes the roof off, the hollow below simply becomes part of the open air.
   */
  /** The island (its id) the beacon stands on. */
  home = 1;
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

  /**
   * The roof over a mined-out cell comes down: everything above the hollow drops into it, and the
   * ground on top sinks by as much. (x, yT, z) is the hollow's top cell. Returns how many cells high
   * the hollow was (0: there is no roofed hollow there).
   */
  caveIn(x: number, yT: number, z: number): number {
    const c = colOf(x, z);
    const H = this.h[c];
    if (yT < 1 || yT >= H - 1 || !this.cave[idx(x, yT, z)] || this.cave[idx(x, yT + 1, z)]) return 0;
    let yb = yT;
    while (yb > 0 && this.cave[idx(x, yb - 1, z)]) yb--;
    const n = yT - yb + 1;
    // What everything above was made of, before it moves.
    const mat: number[] = [];
    for (let y = yT + 1; y < H; y++) mat.push(this.cave[idx(x, y, z)] ? -1 : this.materialAt(x, z, y));
    let left = 0;
    for (let y = yb; y < H; y++) {
      const i = idx(x, y, z);
      const m = y - yb < mat.length ? mat[y - yb] : -2;
      this.cave[i] = m === -1 ? 1 : 0;
      this.vein[i] = m >= 0 ? m : 0;
      if (m === -1) left++;
    }
    for (let y = 0; y < yb; y++) if (this.cave[idx(x, y, z)]) left++;
    this.caveN[c] = left;
    this.h[c] = H - n;
    this.cut[c] = 1;
    this.refreshSurface(x, z);
    this.markDirty(x, z);
    this.markAround(x, z);
    return n;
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
   * Put the ore and the brimglass into the rock.
   *
   * Near the surface: lodes of ore in the hills, and brimglass in plenty - some of it showing in the bare
   * rock, where it can be seen from above. The home island holds enough for a full defence on its own;
   * the skerries add bigger lodes on top of that.
   *
   * Deep down, below the tide: clusters, where several bodies of ore and brimglass lie close together,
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
        // Enough, and near: finding it is not meant to be the hard part. (Half of what there was: it piled up.)
        place('ore', 11, isle, [16, 24], [16, 78], 1.1, 3);
        place('brim', 15, isle, [16, 24], [16, 78], 1.1, 6);
        cluster(isle, 7, 9, 80);
      } else if (isle.ring === 2) {
        place('ore', 4, isle, [0, 999], [0, 999], 1.3, 2);
        place('brim', 5, isle, [0, 999], [0, 999], 1.3, 2);
        cluster(isle, 3, 0, isle.r);
      } else {
        // An islet is little more than a rock: what it holds is rich.
        place('ore', 1, isle, [0, 999], [0, 999], 1.4, 1);
        place('brim', 2, isle, [0, 999], [0, 999], 1.4, 1);
        cluster(isle, 1, 0, isle.r);
      }
    }
    // The mountains are what a mine is driven into. Inside they are rich: body upon body of ore and
    // brimglass, the bigger the higher the rock stands over them. Their outside is plain rock - every
    // face that lies open, on top and in the cliffs - with only a fleck showing here and there where a
    // body lies right behind it.
    for (const rg of this.ridges) {
      const len = Math.sqrt(rg.len2);
      const want = Math.round((len * rg.w) / 22);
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
        drowned: false, stretch, cos: Math.cos(rot), sin: Math.sin(rot), lobes: null,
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
     * outline is a round (or a drawn-out round, or several rounds run together) with its edge pushed in
     * and out by noise: bays and headlands. They go with the island: it has the same shape wherever it
     * is set down.
     */
    const rim = (isle: Isle, x: number, z: number): number => {
      const dx = x + 0.5 - isle.x, dz = z + 0.5 - isle.z;
      const big = isle.ring !== 1;
      const wf = big ? 0.04 : 0.09;
      let r: number;
      if (isle.lobes) {
        // Where two rounds meet, the land fills the corner between them a little.
        let acc = 0;
        for (const l of isle.lobes) acc += Math.exp((-7 * Math.hypot(dx - l.ox, dz - l.oz) * COAST) / l.r);
        r = -Math.log(acc) / 7;
      } else {
        const ce = isle.r / COAST;
        const u = dx * isle.cos + dz * isle.sin, v = dz * isle.cos - dx * isle.sin;
        r = Math.hypot(u / (ce * isle.stretch), (v * isle.stretch) / ce);
      }
      return r + (fbm((dx + 400) * wf, (dz + 400) * wf, seed + 11 + isle.id * 7, 3) - 0.5) * (big ? 0.34 : 0.28);
    };
    /** The columns of an island's land, by where they lie from its middle (pairs: across, along). */
    const footOf = (isle: Isle): Int16Array => {
      const out: number[] = [];
      const R = Math.ceil(isle.r * 1.5) + 2;
      const kx = isle.x, kz = isle.z;
      isle.x = 0;
      isle.z = 0;
      for (let dz = -R; dz <= R; dz++) for (let dx = -R; dx <= R; dx++) if (rim(isle, dx, dz) < COAST) out.push(dx, dz);
      isle.x = kx;
      isle.z = kz;
      return Int16Array.from(out);
    };
    /** Whose land every column is, as far as the islands have been set down; and how far it is from there to the nearest land (step by step along the grid, as a channel is cut; no farther than CLEAR_MAX). */
    const landOf = new Uint8Array(MAP * MAP);
    const clearOf = new Uint8Array(MAP * MAP);
    const CLEAR_MAX = 24;
    /** No land comes nearer the edge of the map than this. */
    const EDGE = 7;
    const stamp = (isle: Isle, foot: Int16Array): void => {
      for (let i = 0; i < foot.length; i += 2) {
        const x = isle.x + foot[i], z = isle.z + foot[i + 1];
        if (x >= EDGE && z >= EDGE && x < MAP - EDGE && z < MAP - EDGE) landOf[colOf(x, z)] = isle.id;
      }
      clearOf.fill(CLEAR_MAX);
      const queue: number[] = [];
      for (let c = 0; c < MAP * MAP; c++) {
        if (!landOf[c]) continue;
        clearOf[c] = 0;
        queue.push(c);
      }
      for (let qi = 0; qi < queue.length; qi++) {
        const c = queue[qi];
        const d = clearOf[c] + 1;
        if (d >= CLEAR_MAX) continue;
        const x = c % MAP, z = (c / MAP) | 0;
        for (const [dx, dz] of NEIGH4) {
          const x2 = x + dx, z2 = z + dz;
          if (x2 < 0 || z2 < 0 || x2 >= MAP || z2 >= MAP) continue;
          const c2 = colOf(x2, z2);
          if (clearOf[c2] <= d) continue;
          clearOf[c2] = d;
          queue.push(c2);
        }
      }
    };
    const fits = (foot: Int16Array, x: number, z: number, gap: number): boolean => {
      for (let i = 0; i < foot.length; i += 2) {
        const px = x + foot[i], pz = z + foot[i + 1];
        if (px < EDGE || pz < EDGE || px >= MAP - EDGE || pz >= MAP - EDGE) return false;
        if (clearOf[colOf(px, pz)] <= gap) return false;
      }
      return true;
    };
    /**
     * How a bridge could be laid from an island set down here to the island `to`: in a straight line
     * along the grid, over nothing but water. Gives the cells of water under the shortest such line - or
     * 99 if there are not a good many of them (one place is a headland, and a headland may be smoothed away).
     */
    const mine = new Uint8Array(MAP * MAP);
    const crossing = (foot: Int16Array, x: number, z: number, to: number): number => {
      for (let i = 0; i < foot.length; i += 2) mine[colOf(x + foot[i], z + foot[i + 1])] = 1;
      let n = 0;
      let least = 99;
      for (let i = 0; i < foot.length; i += 2) {
        const px = x + foot[i], pz = z + foot[i + 1];
        for (const [dx, dz] of NEIGH4) {
          for (let k = 1; k <= 26; k++) {
            const qx = px + dx * k, qz = pz + dz * k;
            if (qx < EDGE || qz < EDGE || qx >= MAP - EDGE || qz >= MAP - EDGE) break;
            const c = colOf(qx, qz);
            if (mine[c]) break;
            if (!landOf[c]) continue;
            if (landOf[c] === to) {
              n++;
              if (k - 1 < least) least = k - 1;
            }
            break;
          }
        }
      }
      for (let i = 0; i < foot.length; i += 2) mine[colOf(x + foot[i], z + foot[i + 1])] = 0;
      return n >= 6 ? least : 99;
    };
    /**
     * Set an island down out from another the way `ang` (or a little to either side of it): where all of
     * it lies more than `gap` cells from any land there is, and the water to be bridged is as near to
     * `gap` cells as can be had. False if the map has no such place.
     */
    const moor = (isle: Isle, base: Isle, ang: number, gap: number): boolean => {
      const foot = footOf(isle);
      let bx = 0, bz = 0, bw = 99;
      for (const turn of [0, 0.15, -0.15, 0.3, -0.3, 0.45, -0.45, 0.6, -0.6]) {
        const cx = Math.cos(ang + turn), cz = Math.sin(ang + turn);
        let first = -1;
        for (let d = 6; d < 190 && (first < 0 || d < first + 10); d++) {
          const x = Math.round(base.x + cx * d), z = Math.round(base.z + cz * d);
          if (x < EDGE || z < EDGE || x >= MAP - EDGE || z >= MAP - EDGE) break;
          if (!fits(foot, x, z, gap)) continue;
          if (first < 0) first = d;
          // (A turn off the way that was asked for costs a little, so that it is taken only for a better crossing.)
          const w = crossing(foot, x, z, base.id) + Math.abs(turn) * 4;
          if (w < bw) {
            bw = w;
            bx = x;
            bz = z;
          }
        }
        if (bw <= gap + 2) break;
      }
      if (bw > 24) return false;
      isle.x = bx;
      isle.z = bz;
      stamp(isle, foot);
      return true;
    };
    /** Cells of deep water in each island's strait, in the order of the islands after home. */
    const gaps: number[] = [];
    /**
     * Make an island and set it down. One that fits nowhere is made smaller, and in the end left out.
     * `shape` gives the rounds it is made of, for one that is more than a round.
     */
    const add = (r: number, ring: number, base: Isle, ang: number, gap: number, shape?: (r: number) => { ox: number; oz: number; r: number }[]): Isle | null => {
      for (let tries = 0; tries < 5; tries++) {
        const isle = mk(r * Math.pow(0.88, tries), ring, base.id);
        if (shape) {
          isle.lobes = shape(isle.r);
          isle.r = Math.max(...isle.lobes.map((l) => Math.hypot(l.ox, l.oz) + l.r));
        }
        if (moor(isle, base, ang, gap)) {
          gaps.push(gap);
          return isle;
        }
        this.isles.pop();
      }
      return null;
    };

    // Home: a middle round the beacon; a lobe to either side of it for a mountain; two lobes of open land between those.
    const home = mk(0, 0, 0);
    const axis = (rng.int(0, 1) * Math.PI) / 2 + rng.range(-0.2, 0.2);
    const lobes: { ox: number; oz: number; r: number }[] = [{ ox: 0, oz: 0, r: rng.range(40, 44) }];
    /** Where the two mountains of home stand, and the way each lies from the beacon. */
    const peaks: { x: number; z: number; ang: number }[] = [];
    /**
     * High ground: a plateau that rises in terraces towards its middle - on home one on each lobe of
     * open land, with a canyon through it from the plain to the far shore; on a big island a single shelf.
     */
    const plateaus: { isle: number; x: number; z: number; r: number; top: number; ux: number; uz: number; seed: number; canyon: boolean }[] = [];
    for (let k = 0; k < 2; k++) {
      const a = axis + k * Math.PI + rng.range(-0.2, 0.2);
      const d = rng.range(56, 59);
      lobes.push({ ox: Math.cos(a) * d, oz: Math.sin(a) * d, r: rng.range(44, 46.5) });
      peaks.push({ x: C + Math.cos(a) * (d + 5), z: C + Math.sin(a) * (d + 5), ang: a });
    }
    for (let k = 0; k < 2; k++) {
      const a = axis + Math.PI / 2 + k * Math.PI + rng.range(-0.3, 0.3);
      const d = rng.range(44, 52);
      const r = rng.range(31, 37);
      lobes.push({ ox: Math.cos(a) * d, oz: Math.sin(a) * d, r });
      plateaus.push({ isle: 1, x: C + Math.cos(a) * (d + 3), z: C + Math.sin(a) * (d + 3), r: r * 0.95, top: 3, ux: Math.cos(a), uz: Math.sin(a), seed: seed + 211 + k * 17, canyon: true });
    }
    home.lobes = lobes;
    home.r = Math.max(...lobes.map((l) => Math.hypot(l.ox, l.oz) + l.r));
    stamp(home, footOf(home));
    // Three big islands, in three of the four bays between the lobes. The nearest is nobody's; the two
    // across the widest water are the sea's already. Each is a round with a mountain on it, and a
    // foreland of open ground on the side that looks towards home: there its cairn light stands.
    const quarters = shuffled([0, 1, 2, 3]);
    const bigGaps = shuffled([10, 12, 14]);
    const bigs: Isle[] = [];
    for (let i = 0; i < 3; i++) {
      const ang = axis + Math.PI / 4 + (quarters[i] * Math.PI) / 2 + rng.range(-0.08, 0.08);
      const fore = ang + Math.PI + rng.range(-0.8, 0.8);
      const isle = add(rng.range(24, 28), 2, home, ang, bigGaps[i], (r) => {
        const d = r * 0.9;
        return [{ ox: 0, oz: 0, r }, { ox: Math.cos(fore) * d, oz: Math.sin(fore) * d, r: r * 0.66 }];
      });
      if (!isle) continue;
      isle.drowned = bigGaps[i] > 10;
      bigs.push(isle);
    }
    // Two islets close by, off the ends of the open land.
    for (let i = 0; i < 2; i++) {
      const ang = axis + Math.PI / 2 + i * Math.PI + rng.range(-0.3, 0.3);
      add(rng.range(9, 12.5), 1, home, ang, rng.int(6, 8));
    }
    // In the bay that has no big island: two islets in a row, the second reached only from the first.
    {
      const ang = axis + Math.PI / 4 + (quarters[3] * Math.PI) / 2 + rng.range(-0.1, 0.1);
      const first = add(rng.range(10, 13), 1, home, ang, rng.int(7, 9));
      if (first) add(rng.range(9, 11.5), 1, first, ang + rng.range(-0.25, 0.25), rng.int(7, 9));
    }
    // And one out beyond a big island, reached only from there: off whichever of them has the room for it.
    {
      const r = rng.range(9, 11.5);
      const gap = rng.int(8, 10);
      const lean = rng.range(-0.2, 0.2);
      let done = false;
      for (const k of shuffled(bigs.map((_, i) => i))) {
        const near = bigs[k];
        const away = Math.atan2(near.z - C, near.x - C);
        for (const off of [0, 0.7, -0.7, 1.3, -1.3]) {
          const isle = mk(r, 1, near.id);
          if (moor(isle, near, away + lean + off, gap)) {
            gaps.push(gap);
            done = true;
            break;
          }
          this.isles.pop();
        }
        if (done) break;
      }
    }

    // ---- the mountains -------------------------------------------------------------------------------------
    // Home has two: broad massifs, each filling most of its lobe, between the plain and the sea - what
    // lands behind one has a mountain to go round. Every big island has one, on its round, as large as
    // the island has room for.
    const ridge = (isle: Isle, cx: number, cz: number, dir: number, half: number, w: number, peak: number): void => {
      const dx = Math.cos(dir) * half, dz = Math.sin(dir) * half;
      this.ridges.push({ isle: isle.id, ax: cx - dx, az: cz - dz, dx: dx * 2, dz: dz * 2, len2: 4 * half * half, w, peak, seed: seed + 801 + this.ridges.length * 13 });
    };
    for (const pk of peaks) ridge(home, pk.x, pk.z, pk.ang + Math.PI / 2 + rng.range(-0.2, 0.2), rng.range(7, 10), rng.range(34, 37), rng.range(15, 18));
    for (const isle of bigs) {
      const r0 = isle.lobes![0].r;
      const away = Math.atan2(isle.z - C, isle.x - C);
      const along = away + Math.PI / 2 + rng.range(-0.5, 0.5);
      ridge(isle, isle.x + Math.cos(away) * r0 * 0.1, isle.z + Math.sin(away) * r0 * 0.1, along, r0 * rng.range(0.22, 0.3), r0 * rng.range(0.5, 0.58), rng.range(11, 14));
      // And beside the mountain, a shelf of higher ground.
      const side = along + (rng.int(0, 1) ? 0 : Math.PI);
      plateaus.push({ isle: isle.id, x: isle.x + Math.cos(side) * r0 * 0.62, z: isle.z + Math.sin(side) * r0 * 0.62, r: r0 * 0.6, top: 1, ux: 1, uz: 0, seed: seed + 251 + isle.id * 7, canyon: false });
    }
    /**
     * How high the mountains of an island stand over the plain at a column, before they are cut into
     * crags: a massif whose crest rises to summits and dips to saddles along its length, with spurs
     * running down its flanks and gullies between them.
     */
    const mountain = (x: number, z: number, who: number): number => {
      let m = 0;
      for (const rg of this.ridges) {
        if (rg.isle !== who) continue;
        const px = x + 0.5 - rg.ax, pz = z + 0.5 - rg.az;
        const t = clamp((px * rg.dx + pz * rg.dz) / rg.len2, 0, 1);
        // (A mountain is broader in some places than in others.)
        let d = Math.hypot(px - rg.dx * t, pz - rg.dz * t) / (rg.w * (0.78 + 0.44 * fbm(t * 2.7, rg.seed * 0.01, rg.seed + 9, 2)));
        if (d > 1.4) continue;
        d += (fbm(x * 0.075, z * 0.075, rg.seed, 3) - 0.5) * 0.4;
        if (d >= 1) continue;
        if (d < 0) d = 0;
        const along = t * Math.sqrt(rg.len2);
        const crest = 0.8 + 0.42 * fbm(along * 0.11, 3.7, rg.seed + 17, 2);
        // A broad mountain keeps its height a long way out from its middle, and then comes down fast.
        const whole = rg.peak * crest * (1 - Math.pow(d, rg.w > 14 ? 2.3 : 1.6)) + (fbm(x * 0.14, z * 0.14, rg.seed + 5, 2) - 0.5) * 2;
        // A gully: deepest half-way down the flank, nothing at the crest or at the foot (the foot stays a wall).
        const rib = Math.abs(2 * fbm(x * 0.045 + along * 0.02, z * 0.045 + d * 1.3, rg.seed + 31, 2) - 1);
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
      return Math.min(v, 20);
    };

    // ---- how far in, and how far out ------------------------------------------------------------------------
    // For every column of land, how far it is to the sea; for every column of sea, how far to the land, and whose.
    const inl = new Float32Array(MAP * MAP);
    const off = new Float32Array(MAP * MAP);
    const nearest = new Uint8Array(MAP * MAP);
    {
      const FAR = 1e6;
      for (let c = 0; c < MAP * MAP; c++) {
        inl[c] = landOf[c] ? FAR : 0;
        off[c] = landOf[c] ? 0 : FAR;
        nearest[c] = landOf[c];
      }
      const pass = (x: number, z: number, nx: number, nz: number, w: number): void => {
        const c = colOf(x, z);
        if (nx < 0 || nz < 0 || nx >= MAP || nz >= MAP) {
          if (inl[c] > w) inl[c] = w; // beyond the map is sea
          return;
        }
        const n = colOf(nx, nz);
        if (inl[n] + w < inl[c]) inl[c] = inl[n] + w;
        if (off[n] + w < off[c]) {
          off[c] = off[n] + w;
          nearest[c] = nearest[n];
        }
      };
      for (let z = 0; z < MAP; z++) {
        for (let x = 0; x < MAP; x++) {
          pass(x, z, x - 1, z, 1);
          pass(x, z, x, z - 1, 1);
          pass(x, z, x - 1, z - 1, 1.414);
          pass(x, z, x + 1, z - 1, 1.414);
        }
      }
      for (let z = MAP - 1; z >= 0; z--) {
        for (let x = MAP - 1; x >= 0; x--) {
          pass(x, z, x + 1, z, 1);
          pass(x, z, x, z + 1, 1);
          pass(x, z, x + 1, z + 1, 1.414);
          pass(x, z, x - 1, z + 1, 1.414);
        }
      }
    }

    /** How high the mountain stands at the column `elev` was last asked about - and at every column, once the land is raised. */
    let crag = 0;
    const cragOf = new Float32Array(MAP * MAP);
    /** How high a column of an island's land lies, `inland` cells in from the sea. */
    const elev = (isle: Isle, x: number, z: number, inland: number): number => {
      crag = 0;
      const e = 3.05 + 2.3 * smoothstep(0, 10, inland);
      if (isle.ring === 1) {
        // An islet: low, with a knoll of rock on it.
        return e + 2.4 * smoothstep(0.55, 0.75, fbm(x * 0.1, z * 0.1, seed + 29 + isle.id, 2)) * smoothstep(3, 6, inland);
      }
      // Broad terraces: level ground, then a cliff of two or three cells up to the next.
      let tier = 0;
      for (const pl of plateaus) {
        if (pl.isle !== isle.id) continue;
        const px = x + 0.5 - pl.x, pz = z + 0.5 - pl.z;
        const d = Math.hypot(px, pz) / pl.r;
        if (d > 1.6) continue;
        const v = 1 - d + (fbm(x * 0.035, z * 0.035, pl.seed, 3) - 0.5) * 0.7;
        let here = v < 0.1 ? 0 : v < 0.34 ? 1 : v < 0.6 ? 2 : 3;
        if (here > pl.top) here = pl.top;
        if (here > 0 && pl.canyon) {
          // A canyon winds through it, down to the level of the plain: the way through for whatever walks.
          const along = px * pl.ux + pz * pl.uz, side = pz * pl.ux - px * pl.uz;
          const bend = (fbm(along * 0.03 + 9.1, pl.seed * 0.013, pl.seed + 3, 2) - 0.5) * pl.r * 1.3;
          if (Math.abs(side - bend) < 2.2 + 1.5 * fbm(along * 0.09, 4.2, pl.seed + 5, 2)) here = 0;
        }
        if (here > tier) tier = here;
      }
      // The shore is low most of the way round (here and there the high ground stands straight out of
      // the sea), and so is the ground about the beacon: room to build.
      if (tier > 0 && inland < 6.5 + 2.5 * fbm(x * 0.07, z * 0.07, seed + 43, 2) && fbm(x * 0.024, z * 0.024, seed + 49, 2) < 0.6) tier = 0;
      if (isle.id === 1 && Math.hypot(x + 0.5 - C, z + 0.5 - C) < 27 + 9 * fbm(x * 0.05, z * 0.05, seed + 47, 2)) tier = 0;
      const m = mountain(x, z, isle.id) * smoothstep(3, 9, inland);
      crag = cragged(m, x, z);
      // (Under a mountain there are no terraces: it stands on the plain.)
      const lift = TIER[tier] * (1 - smoothstep(0.4, FOOT_AT, m));
      // On a terrace the ground rolls a little: a step of one cell here and there, no more.
      return e + lift + (fbm(x * 0.045, z * 0.045, seed + 41, 2) - 0.5) * 1.7 * smoothstep(4, 12, inland) + crag;
    };
    for (let z = 0; z < MAP; z++) {
      for (let x = 0; x < MAP; x++) {
        const c = colOf(x, z);
        let who = landOf[c];
        let e = -0.25;
        let m = 0;
        if (who) {
          e = elev(this.isles[who - 1], x, z, inl[c]);
          m = crag;
        } else {
          // The sea floor: shallows at the shore, where the beach runs into the water; beyond them, the deep.
          who = nearest[c];
          const out = who && this.isles[who - 1].ring !== 1 ? 8 : 4.5;
          if (who && off[c] <= out + 1) e = 2.45 - 2.7 * smoothstep(0, out, off[c]);
          else who = 0;
        }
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
      // On a big island it stands on the foreland; on an islet in the middle. (Well in from the water, and off the mountain.)
      const fore = isle.lobes ? isle.lobes[1] : null;
      const wx = Math.round(isle.x + (fore ? fore.ox : 0)), wz = Math.round(isle.z + (fore ? fore.oz : 0));
      let cx = wx, cz = wz, best = -1e9;
      for (let dz = -14; dz <= 14; dz++) {
        for (let dx = -14; dx <= 14; dx++) {
          const x = wx + dx, z = wz + dz;
          if (!this.inBounds(x, z)) continue;
          const c = colOf(x, z);
          if (own[c] !== isle.id || h[c] < SEA0 || this.massif[c]) continue;
          const score = Math.min(inl[c], isle.ring === 2 ? 11 : 6) * 3 - Math.hypot(dx, dz);
          if (score > best) {
            best = score;
            cx = x;
            cz = z;
          }
        }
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

    // ---- ramps ----------------------------------------------------------------------------------------
    // The land lies in terraces, and a terrace is no use that cannot be walked up to. Wherever a
    // sizeable piece of open ground is cut off by cliffs, a ramp is laid through the cliff: three cells
    // wide, rising one cell at a step. A broad terrace has two.
    const part = new Int32Array(MAP * MAP);
    const rampUp = (): boolean => {
      part.fill(0);
      let made = false;
      let id = 0;
      for (let c0 = 0; c0 < MAP * MAP; c0++) {
        if (part[c0] || this.reach[c0] || h[c0] < SEA0 || this.massif[c0]) continue;
        const cells = [c0];
        part[c0] = ++id;
        for (let qi = 0; qi < cells.length; qi++) {
          const c = cells[qi];
          const x = c % MAP, z = (c / MAP) | 0;
          for (const [dx, dz] of NEIGH4) {
            if (!this.inBounds(x + dx, z + dz)) continue;
            const n = colOf(x + dx, z + dz);
            if (part[n] || this.reach[n] || h[n] < SEA0 || this.massif[n] || Math.abs(h[n] - h[c]) > 1) continue;
            part[n] = id;
            cells.push(n);
          }
        }
        const who = own[c0];
        if (cells.length < 30 || !who) continue;
        // Where to lay it: a cell of this ground with walked ground of the same island straight across
        // the cliff from it, the ground behind it level for as far as the ramp will run - and rather on
        // the side that looks towards the beacon.
        const found: { x: number; z: number; dx: number; dz: number; score: number }[] = [];
        for (const c of cells) {
          const x = c % MAP, z = (c / MAP) | 0;
          for (const [dx, dz] of NEIGH4) {
            // (A cliff may have a broken step in it: look two cells out.)
            let n = -1;
            for (let i = 1; i <= 2; i++) {
              if (!this.inBounds(x + dx * i, z + dz * i)) break;
              const m = colOf(x + dx * i, z + dz * i);
              if (this.massif[m] || h[m] < SEA0 || part[m] === id) break;
              if (this.reach[m] === who) {
                n = m;
                break;
              }
            }
            if (n < 0) continue;
            const rise = Math.abs(h[c] - h[n]);
            if (rise < 2 || rise > 8) continue;
            // The run: behind this cell the ground is this terrace still, to both sides of the line too.
            let clear = true;
            for (let i = 0; i <= rise && clear; i++) {
              for (let sd = -1; sd <= 1; sd++) {
                const x2 = x - dx * i + dz * sd, z2 = z - dz * i + dx * sd;
                if (!this.inBounds(x2, z2) || part[colOf(x2, z2)] !== id) {
                  clear = false;
                  break;
                }
              }
            }
            if (!clear) continue;
            found.push({ x: n % MAP, z: (n / MAP) | 0, dx: -dx, dz: -dz, score: Math.hypot(x - sx, z - sz) + hash2(x, z, seed + 131) * 6 });
          }
        }
        if (!found.length) continue;
        found.sort((p, q) => p.score - q.score);
        const lay = [found[0]];
        if (cells.length > 500) {
          const far = found.find((f) => Math.hypot(f.x - found[0].x, f.z - found[0].z) > 26);
          if (far) lay.push(far);
        }
        for (const f of lay) {
          let x = f.x, z = f.z;
          let prev = h[colOf(x, z)];
          for (let step = 0; step < 12; step++) {
            x += f.dx;
            z += f.dz;
            if (!this.inBounds(x, z)) break;
            const c = colOf(x, z);
            const v = clamp(h[c], prev - 1, prev + 1);
            if (v === h[c] && part[c] === id) break; // the terrace takes over
            for (let sd = -1; sd <= 1; sd++) {
              const x2 = x + f.dz * sd, z2 = z + f.dx * sd;
              if (!this.inBounds(x2, z2)) continue;
              const c2 = colOf(x2, z2);
              if (h[c2] < SEA0 || this.massif[c2]) continue;
              h[c2] = v;
            }
            prev = v;
          }
          made = true;
        }
      }
      return made;
    };
    for (let round = 0; round < 8; round++) {
      if (!rampUp()) break;
      settle();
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

    this.setHome(sx, sz);

    this.bakeLean();
    // A mountain is rock, and rock stands in crags: its benches are flat and its edges hard from the start.
    for (let c = 0; c < MAP * MAP; c++) if (this.massif[c] && h[c] >= SEA) this.cut[c] = 1;
    for (let i = 0; i < CHUNKS * CHUNKS; i++) this.dirtyChunks.add(i);
  }

  /**
   * Say where the beacon stands (the middle of its foot): the island under it is home, and the raiders
   * come ashore on that island only, and only where the beacon is within a night's walk of the water -
   * the heads of the bays. The far shores see none.
   */
  setHome(sx: number, sz: number): void {
    const h = this.h;
    const home = this.reach[colOf(sx, sz)] || 1;
    this.home = home;
    this.shore.length = 0;
    const walk = new Float32Array(MAP * MAP).fill(-1);
    {
      // (Settled in rounds, nearest first: every step costs 1, or 1.414 aslant.)
      let front = [colOf(sx, sz)];
      walk[front[0]] = 0;
      for (let limit = 2; front.length; limit += 2) {
        const later: number[] = [];
        for (let qi = 0; qi < front.length; qi++) {
          const c = front[qi];
          const d = walk[c];
          if (d >= limit) {
            later.push(c);
            continue;
          }
          const x = c % MAP, z = (c / MAP) | 0;
          for (const [dx, dz] of NEIGH8) {
            if (!this.inBounds(x + dx, z + dz)) continue;
            const n = colOf(x + dx, z + dz);
            if (this.reach[n] !== home || Math.abs(h[n] - h[c]) > 1) continue;
            // (No cutting a corner past a cliff or the water.)
            if (dx && dz && (this.reach[colOf(x + dx, z)] !== home || this.reach[colOf(x, z + dz)] !== home)) continue;
            const nd = d + (dx && dz ? 1.414 : 1);
            if (walk[n] >= 0 && walk[n] <= nd) continue;
            walk[n] = nd;
            front.push(n);
          }
        }
        front = later;
      }
    }
    const landings: { c: number; far: number }[] = [];
    for (let z = 1; z < MAP - 1; z++) {
      for (let x = 1; x < MAP - 1; x++) {
        const c = colOf(x, z);
        if (h[c] !== SEA - 1) continue;
        let far = -1;
        for (const [dx, dz] of NEIGH4) {
          const c2 = colOf(x + dx, z + dz);
          if (h[c2] === SEA && this.reach[c2] === home && walk[c2] >= 0 && (far < 0 || walk[c2] < far)) far = walk[c2];
        }
        if (far >= 0) landings.push({ c, far });
      }
    }
    landings.sort((p, q) => p.far - q.far || p.c - q.c);
    for (let i = 0; i < landings.length; i++) if (landings[i].far <= LANDING_WALK || i < 60) this.shore.push(landings[i].c);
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
