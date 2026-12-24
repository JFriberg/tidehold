import {
  MAP, MAXY, SEA, GRID_N, F_SOLID_P, F_SOLID_E, F_SUPPORT, F_STAIR, STAIR_SHIFT, DIR4X, DIR4Z, stairLift, BLOCKS, BT, BUMP, FALL, LADDER, SIEGE, extent, idx, cellX, cellY, cellZ, BEACON,
} from './config';
import { World } from './world';

const LAYER = MAP * MAP;
const DIRS8: ReadonlyArray<readonly [number, number]> = [
  [1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1],
];

/** (Exported for the save file, which has to know every class a game is made of.) */
export class MinHeap {
  private keys: number[] = [];
  private vals: number[] = [];
  get size(): number {
    return this.keys.length;
  }
  clear(): void {
    this.keys.length = 0;
    this.vals.length = 0;
  }
  push(key: number, val: number): void {
    const keys = this.keys;
    const vals = this.vals;
    let i = keys.length;
    keys.push(key);
    vals.push(val);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (keys[p] <= key) break;
      keys[i] = keys[p];
      vals[i] = vals[p];
      i = p;
    }
    keys[i] = key;
    vals[i] = val;
  }
  /** Pops the smallest entry; its key is left in `lastKey`. */
  lastKey = 0;
  pop(): number {
    const keys = this.keys;
    const vals = this.vals;
    const top = vals[0];
    this.lastKey = keys[0];
    const key = keys.pop()!;
    const val = vals.pop()!;
    const n = keys.length;
    if (n > 0) {
      let i = 0;
      for (;;) {
        let c = i * 2 + 1;
        if (c >= n) break;
        if (c + 1 < n && keys[c + 1] < keys[c]) c++;
        if (keys[c] >= key) break;
        keys[i] = keys[c];
        vals[i] = vals[c];
        i = c;
      }
      keys[i] = key;
      vals[i] = val;
    }
    return top;
  }
}

export interface EnemyMove {
  to: number;
  /** 0 walk, 1 climb, 2 drop. */
  kind: number;
  /** Path cost of what has to be broken to get into `to` (0 = free). */
  enter: number;
}

/** The highest wall anyone climbs up to get out of where they are shut in. (Down, the whole face is climbed.) */
const CLIMB_MOST = 12;
/** What a climb costs a path, on top of its height: paths take one only where walking does not get there. */
const CLIMB_COST = 40;

/**
 * Where units can stand and how they get about.
 *
 * A unit "stands in" a cell (x, y, z): its feet are at height y, the cell below is solid ground
 * or a block, and the cell itself and the one above are free.
 *
 * The crew gets up one cell at a time. On a flight of stairs that is a walk; anywhere else it is a
 * jump, which costs time (more with a load). Down is easier: a hop for one cell, a drop for two.
 * Raiders can also scale bare rock faces, up and down (slowly), but never climb masonry - so walls
 * have to be broken, while cliffs and ditches only slow them down. Off masonry they can only jump,
 * and a long way down hurts them as it hurts anyone: they would sooner find another way.
 *
 * Ground that lies below the tide is only under water where the sea was to begin with: a pit or a
 * mine sunk inland is dry all the way down.
 */
export class Nav {
  private readonly g = new Float32Array(GRID_N);
  private readonly parent = new Int32Array(GRID_N);
  private readonly openStamp = new Uint32Array(GRID_N);
  private readonly closedStamp = new Uint32Array(GRID_N);
  private readonly goalStamp = new Uint32Array(GRID_N);
  private gen = 0;
  private readonly heap = new MinHeap();

  /** Raiders' cost-to-beacon for every cell they could stand in (Infinity elsewhere). */
  readonly eDist = new Float32Array(GRID_N).fill(Infinity);
  eVersion = -1;

  private dropCache: number[] = [];
  private dropVersion = -1;

  constructor(private readonly w: World) {}

  // ---- standing -----------------------------------------------------------------------------

  private readonly brinkAt = new Int32Array(GRID_N);

  /**
   * Is this standing cell on a brink: is there, on one of its four sides, a drop of two cubes or more
   * with nothing to stop a body going over? (The rim of a pit, a ledge, a wall top without a parapet.)
   */
  brink(cell: number): boolean {
    const w = this.w;
    const stamp = w.navVersion * 2;
    const seen = this.brinkAt[cell];
    if (seen >= stamp) return seen > stamp;
    const x = cellX(cell), y = cellY(cell), z = cellZ(cell);
    const mask = F_SOLID_P | F_SUPPORT;
    let on = false;
    for (let d = 0; d < 4 && !on; d++) {
      const nx = x + DIR4X[d], nz = z + DIR4Z[d];
      if (nx < 1 || nz < 1 || nx >= MAP - 1 || nz >= MAP - 1) continue;
      on = !w.solid(nx, y, nz, mask) && !w.solid(nx, y - 1, nz, mask) && (y < 2 || !w.solid(nx, y - 2, nz, mask));
    }
    this.brinkAt[cell] = stamp + (on ? 1 : 0);
    return on;
  }

  /** On a brink, or one step from one: where a body knocked over could still roll over the edge. */
  nearBrink(cell: number): boolean {
    if (this.brink(cell)) return true;
    const x = cellX(cell), y = cellY(cell), z = cellZ(cell);
    for (let d = 0; d < 4; d++) {
      const nx = x + DIR4X[d], nz = z + DIR4Z[d];
      for (let dy = -1; dy <= 1; dy++) {
        if (this.standable(nx, y + dy, nz) && this.brink(idx(nx, y + dy, nz))) return true;
      }
    }
    return false;
  }

  standable(x: number, y: number, z: number, enemy = false): boolean {
    if (x < 1 || z < 1 || x >= MAP - 1 || z >= MAP - 1 || y < 1 || y >= MAXY - 2) return false;
    const w = this.w;
    const c = z * MAP + x;
    const H = w.terrain.h[c];
    const i = idx(x, y, z);
    if (y < H) {
      // Inside the ground: only in a tunnel, on its floor (or on something built there), with room for a head.
      const cave = w.terrain.cave;
      if (!cave[i] || !cave[i + LAYER]) return false;
      if (cave[i - LAYER] && !(w.flags[i - LAYER] & F_SUPPORT)) return false;
    } else if (y === H) {
      if (H < SEA && w.terrain.sea[c] && H < (enemy ? SEA - 1 : SEA)) return false;
      if (w.colBlocked[c]) return false;
    } else if (!(w.flags[i - LAYER] & F_SUPPORT)) return false;
    const mask = enemy ? F_SOLID_E : F_SOLID_P;
    if (w.flags[i] & mask) return false;
    if (w.flags[i + LAYER] & mask) return false;
    // Asked warily, what is only planned counts as standing already.
    if (this.wary && (this.plannedSolid(i) || this.plannedSolid(i + LAYER))) return false;
    return true;
  }

  /** Set while a way out is looked for: a path across a blueprint is no way out once the thing is built. */
  private wary = false;

  private plannedSolid(i: number): boolean {
    const id = this.w.cellBlock[i];
    if (!id) return false;
    const b = this.w.blocks[id];
    return !!b && !b.built && (BLOCKS[b.type].flags & F_SOLID_P) !== 0;
  }

  standableCell(i: number, enemy = false): boolean {
    return this.standable(cellX(i), cellY(i), cellZ(i), enemy);
  }

  // ---- stairs -------------------------------------------------------------------------------

  /**
   * How the stairs in a cell are walked, or -1 if there are none: the way in at the foot in the low
   * two bits, the way out at the top in the next two (see `stairIn` / `stairOut` in config.ts).
   */
  stairAt(i: number): number {
    const f = this.w.flags[i];
    return f & F_STAIR ? (f >> STAIR_SHIFT) & 15 : -1;
  }

  /**
   * Seen from a cell S with stairs: is going to or from the cell O a move along the flight?
   * There are three: on at the foot, off at the top, and to the step below that leads up into this one.
   */
  private stairOK(sx: number, sy: number, sz: number, code: number, ox: number, oy: number, oz: number, otherCode: number): boolean {
    const i = code & 3, o = (code >> 2) & 3;
    const dx = ox - sx, dz = oz - sz, dy = oy - sy;
    if (dx === -DIR4X[i] && dz === -DIR4Z[i]) return dy === 0 || (dy === -1 && otherCode >= 0 && ((otherCode >> 2) & 3) === i);
    return dx === DIR4X[o] && dz === DIR4Z[o] && dy === 1;
  }

  /** Does the move between two neighbouring cells run along a flight of stairs? */
  flightMove(a: number, b: number): boolean {
    const sa = this.stairAt(a), sb = this.stairAt(b);
    if (sa < 0 && sb < 0) return false;
    const ax = cellX(a), ay = cellY(a), az = cellZ(a);
    const bx = cellX(b), by = cellY(b), bz = cellZ(b);
    return (sa < 0 || this.stairOK(ax, ay, az, sa, bx, by, bz, sb)) && (sb < 0 || this.stairOK(bx, by, bz, sb, ax, ay, az, sa));
  }

  /** Is the lower cell a step that leads up into the upper one? (For raiders, who use stairs but are not bound to them.) */
  private stepsUp(lx: number, ly: number, lz: number, ux: number, uz: number): boolean {
    const code = this.stairAt(idx(lx, ly, lz));
    if (code < 0) return false;
    const o = (code >> 2) & 3;
    return ux - lx === DIR4X[o] && uz - lz === DIR4Z[o];
  }

  /**
   * Is the step between two neighbouring cells a walk up or down a slope? Both stand on ground that
   * lies as it first lay, one level apart: no jump is needed there.
   */
  rampMove(a: number, b: number): boolean {
    const ax = cellX(a), az = cellZ(a), bx = cellX(b), bz = cellZ(b);
    if (ax !== bx && az !== bz) return false;
    const t = this.w.terrain;
    const ca = az * MAP + ax, cb = bz * MAP + bx;
    return cellY(a) === t.h[ca] && cellY(b) === t.h[cb] && t.ramp(ca, cb);
  }

  /** Height of the feet of a unit standing at (x, z) in a cell: half-way up if it is on stairs. */
  footY(cell: number, x: number, z: number): number {
    return cellY(cell) + stairLift(this.stairAt(cell), x - cellX(cell) - 0.5, z - cellZ(cell) - 0.5);
  }

  // ---- how the crew gets from one cell to the next ---------------------------------------------

  /** Can one of the crew go straight from cell a to the neighbouring cell b? */
  canStep(a: number, b: number): boolean {
    return this.stepCost(cellX(a), cellY(a), cellZ(a), cellX(b), cellY(b), cellZ(b)) >= 0 || this.ladderMove(a, b);
  }

  // ---- pit ladders ----------------------------------------------------------------------------

  /**
   * The head of the ladder whose foot is the cell (x, y, z): the cell on top of the column it leans
   * against, or -1 if no ladder stands here that can be climbed - there is none, the pit is not two
   * cells deep here yet, it is deeper than a ladder reaches, something is built over it, or nobody
   * could stand at its head.
   */
  ladderTop(x: number, y: number, z: number): number {
    const w = this.w;
    const c = z * MAP + x;
    const v = w.ladder[c];
    if (!v || y !== w.terrain.h[c]) return -1;
    const nx = x + DIR4X[v - 1], nz = z + DIR4Z[v - 1];
    const top = w.terrain.h[nz * MAP + nx];
    const rise = top - y;
    if (rise < 2 || rise > LADDER.most || !this.standable(x, y, z) || !this.standable(nx, top, nz)) return -1;
    for (let yy = y + 2; yy <= top + 1; yy++) if (w.solid(x, yy, z, F_SOLID_P)) return -1;
    return idx(nx, top, nz);
  }

  /** The foot of the ladder that comes up to the cell (x, y, z) from the neighbouring column on side `d`, or -1. */
  ladderFoot(x: number, y: number, z: number, d: number): number {
    const w = this.w;
    const nx = x + DIR4X[d], nz = z + DIR4Z[d];
    if (nx < 1 || nz < 1 || nx >= MAP - 1 || nz >= MAP - 1) return -1;
    const c = nz * MAP + nx;
    // (It leans back this way: against the side opposite to the one we look out on.)
    if (w.ladder[c] !== ((d + 2) & 3) + 1) return -1;
    const fy = w.terrain.h[c];
    return this.ladderTop(nx, fy, nz) === idx(x, y, z) ? idx(nx, fy, nz) : -1;
  }

  /** Is the move between two cells a climb up or down a pit ladder? */
  ladderMove(a: number, b: number): boolean {
    if (this.w.ladderSet.size === 0) return false;
    return this.ladderTop(cellX(a), cellY(a), cellZ(a)) === b || this.ladderTop(cellX(b), cellY(b), cellZ(b)) === a;
  }

  /**
   * What it costs one of the crew to go from cell A to the neighbouring cell B, in cells walked;
   * -1 if it cannot be done. Level ground 1, stairs a little more, a jump up or a drop of two
   * more than twice that - so paths go round by the stairs where there are any.
   */
  private stepCost(ax: number, ay: number, az: number, bx: number, by: number, bz: number): number {
    const dx = bx - ax;
    const dz = bz - az;
    const dy = by - ay;
    if (dx > 1 || dx < -1 || dz > 1 || dz < -1 || (dx === 0 && dz === 0)) return -1;
    if (!this.standable(bx, by, bz)) return -1;
    const w = this.w;
    const sa = this.stairAt(idx(ax, ay, az));
    const sb = this.stairAt(idx(bx, by, bz));
    if (sa >= 0 || sb >= 0) {
      // Stairs are walked from end to end, never across.
      if (sa >= 0 && !this.stairOK(ax, ay, az, sa, bx, by, bz, sb)) return -1;
      if (sb >= 0 && !this.stairOK(bx, by, bz, sb, ax, ay, az, sa)) return -1;
      if (dy === 1 && w.solid(ax, ay + 2, az, F_SOLID_P)) return -1;
      if (dy === -1 && w.solid(bx, by + 2, bz, F_SOLID_P)) return -1;
      return dy === 0 ? 1 : 1.08;
    }
    if (dx !== 0 && dz !== 0) {
      if (dy !== 0) return -1;
      return this.standable(ax + dx, ay, az) && this.standable(ax, ay, az + dz) ? 1.4142 : -1;
    }
    if (dy === 0) return 1;
    // A slope in ground nobody has touched is walked like level ground, only a little slower.
    const t = w.terrain;
    const slope = (dy === 1 || dy === -1) && ay === t.h[az * MAP + ax] && by === t.h[bz * MAP + bx] && t.ramp(az * MAP + ax, bz * MAP + bx);
    if (dy === 1) return w.solid(ax, ay + 2, az, F_SOLID_P) ? -1 : slope ? 1.12 : 2.2;
    if (dy === -1) return w.solid(bx, by + 2, bz, F_SOLID_P) ? -1 : slope ? 1.12 : 1.35;
    if (dy === -2) return w.solid(bx, by + 2, bz, F_SOLID_P) || w.solid(bx, by + 3, bz, F_SOLID_P) ? -1 : 2.4;
    return -1;
  }

  /**
   * If the top cell of column (x, z) were dug away, could someone standing on what is left still
   * walk home? Digging that would leave a hole with no way out is put off until there is one.
   */
  wayOutAfterDig(x: number, z: number): boolean {
    const w = this.w;
    const c = z * MAP + x;
    const h = w.terrain.h;
    // Home is the beacon itself. (A stockpile will not do: one may stand right beside the pit, or in it.)
    const goals = this.beaconCells(2, false);
    if (goals.length === 0) return true;
    const H = h[c] - 1;
    if (H < 1) return false;
    h[c] = H;
    let ok = true;
    // What is planned but not built yet is taken as built: a way out across the place where a wall or
    // a stockpile is going to stand would be shut the moment it does.
    this.wary = true;
    if (this.standable(x, H, z)) {
      const bc = w.beacon;
      ok = this.findPath(idx(x, H, z), goals, 7000, bc.x + BEACON.half, bc.z + BEACON.half) !== null;
    }
    this.wary = false;
    h[c] = H + 1;
    return ok;
  }

  /** Nearest cell a unit could stand in, searching outward from (x, y, z). -1 if none within r. */
  nearestStandable(x: number, y: number, z: number, r: number, enemy = false): number {
    for (let d = 0; d <= r; d++) {
      let best = -1;
      let bestScore = 1e9;
      for (let dz = -d; dz <= d; dz++) {
        for (let dx = -d; dx <= d; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== d) continue;
          for (let k = 0; k < 9; k++) {
            const dy = k === 0 ? 0 : k & 1 ? -((k + 1) >> 1) : k >> 1;
            const yy = y + dy;
            if (!this.standable(x + dx, yy, z + dz, enemy)) continue;
            const score = dx * dx + dz * dz + Math.abs(dy) * 0.6;
            if (score < bestScore) {
              bestScore = score;
              best = idx(x + dx, yy, z + dz);
            }
            break;
          }
        }
      }
      if (best >= 0) return best;
    }
    return -1;
  }

  /**
   * Cells from which a builder can work on a piece whose lowest corner is (bx, by, bz): next to it, feet
   * within reach. `n` is the edge of the square of cells it stands on (2 for a stockpile). `down` is how
   * far below it the feet may be: two, or more for a roof, which is set from the floor below - from beside
   * it or from right under it.
   */
  reachCells(bx: number, by: number, bz: number, n = 1, nz = n, down = 2): number[] {
    const out: number[] = [];
    for (let dz = -1; dz <= nz; dz++) {
      for (let dx = -1; dx <= n; dx++) {
        const under = dx >= 0 && dx < n && dz >= 0 && dz < nz;
        if (under && down <= 2) continue;
        for (let fy = under ? by - 2 : by + 1; fy >= by - down; fy--) {
          if (fy >= 0 && this.standable(bx + dx, fy, bz + dz)) out.push(idx(bx + dx, fy, bz + dz));
        }
      }
    }
    return out;
  }

  /** Cells beside a built piece, about level with its foot (for handing things to a stockpile). */
  besideBlock(b: { type: BT; x: number; y: number; z: number; dir?: number }): number[] {
    const [n, , nz] = extent(b.type, b.dir ?? 0);
    if (n === 1 && nz === 1) return this.besideColumn(b.x, b.z, b.y);
    const out: number[] = [];
    for (let dz = -1; dz <= nz; dz++) {
      for (let dx = -1; dx <= n; dx++) {
        if (dx >= 0 && dx < n && dz >= 0 && dz < nz) continue;
        for (let fy = b.y + 1; fy >= b.y - 1; fy--) {
          if (this.standable(b.x + dx, fy, b.z + dz)) out.push(idx(b.x + dx, fy, b.z + dz));
        }
      }
    }
    return out;
  }

  /**
   * Cells from which a digger can reach the cell (x, y, z) inside the ground: beside it with feet
   * from two below to one above, or right under it when it is the roof over their head.
   */
  boreCells(x: number, y: number, z: number): number[] {
    const out: number[] = [];
    if (this.standable(x, y - 2, z)) out.push(idx(x, y - 2, z));
    for (let k = 0; k < 4; k++) {
      const nx = x + DIRS8[k][0], nz = z + DIRS8[k][1];
      for (let fy = y + 1; fy >= y - 2; fy--) if (this.standable(nx, fy, nz)) out.push(idx(nx, fy, nz));
    }
    return out;
  }

  /** Cells beside a column, about level with y (for working on a tree, a rock, a dig site). */
  besideColumn(x: number, z: number, y: number, includeSelf = false): number[] {
    const out: number[] = [];
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dz === 0 && !includeSelf) continue;
        for (let fy = y + 1; fy >= y - 1; fy--) {
          if (this.standable(x + dx, fy, z + dz)) out.push(idx(x + dx, fy, z + dz));
        }
      }
    }
    return out;
  }

  /** Cells around the beacon's foot (within `ring` columns of it). */
  beaconCells(ring: number, enemy: boolean): number[] {
    const b = this.w.beacon;
    const out: number[] = [];
    const last = BEACON.size - 1;
    for (let z = b.z - ring; z <= b.z + last + ring; z++) {
      for (let x = b.x - ring; x <= b.x + last + ring; x++) {
        if (x >= b.x && x <= b.x + last && z >= b.z && z <= b.z + last) continue;
        for (let y = b.y + 2; y >= b.y - 2; y--) {
          if (enemy ? this.potential(x, y, z) : this.standable(x, y, z)) out.push(idx(x, y, z));
        }
      }
    }
    return out;
  }

  /** The cells before the beacon's door (it faces +z), where the crew goes in to shelter. Empty when that side is built up or dug away. */
  doorCells(): number[] {
    const b = this.w.beacon;
    const out: number[] = [];
    const z = b.z + BEACON.size;
    for (let x = b.x; x < b.x + BEACON.size; x++) {
      for (let y = b.y + 1; y >= b.y - 1; y--) {
        if (this.standable(x, y, z)) {
          out.push(idx(x, y, z));
          break;
        }
      }
    }
    return out;
  }

  /** Is this cell right up against the beacon's foot (near enough to step in at the door, or to be let in)? */
  byBeacon(cell: number): boolean {
    const b = this.w.beacon;
    const x = cellX(cell), y = cellY(cell), z = cellZ(cell);
    return x >= b.x - 1 && x <= b.x + BEACON.size && z >= b.z - 1 && z <= b.z + BEACON.size && Math.abs(y - b.y) <= 2;
  }

  /** Everywhere the crew can hand in or pick up materials: around the beacon and around depots. */
  dropCells(): number[] {
    const w = this.w;
    if (this.dropVersion === w.navVersion) return this.dropCache;
    this.dropVersion = w.navVersion;
    const out = this.beaconCells(2, false);
    for (const id of w.depots) {
      const d = w.blocks[id]!;
      for (const c of this.besideBlock(d)) out.push(c);
    }
    this.dropCache = out;
    return out;
  }

  /** Is the straight line between two points free of terrain and masonry? */
  los(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): boolean {
    const dx = x1 - x0;
    const dy = y1 - y0;
    const dz = z1 - z0;
    const dist = Math.hypot(dx, dy, dz);
    const steps = Math.ceil(dist / 0.28);
    const w = this.w;
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      if (w.opaque(Math.floor(x0 + dx * t), Math.floor(y0 + dy * t), Math.floor(z0 + dz * t))) return false;
    }
    return true;
  }

  // ---- crew pathfinding (A*) ---------------------------------------------------------------

  /**
   * Where a climb from the cell (ax, ay, az) by way of the neighbouring column (bx, bz) ends, or -1
   * if there is none: down the face below an edge to whatever lies at its foot, three cells or more
   * (a shorter way down is a hop or a drop); or, with `up`, up a sheer wall beside them and onto
   * its top, two cells or more (one is a jump). Nobody climbs for choice - see `findPath`.
   */
  climbLand(ax: number, ay: number, az: number, bx: number, bz: number, up: boolean): number {
    const w = this.w;
    if (up) {
      if (!w.solid(bx, ay, bz, F_SOLID_P)) return -1;
      for (let y = ay + 1; y <= ay + CLIMB_MOST && y < MAXY - 3; y++) {
        // Room over their own head all the way up.
        if (w.solid(ax, y + 1, az, F_SOLID_P)) return -1;
        if (w.solid(bx, y, bz, F_SOLID_P)) continue;
        return y >= ay + 2 && this.standable(bx, y, bz) ? y : -1;
      }
      return -1;
    }
    if (w.solid(bx, ay, bz, F_SOLID_P) || w.solid(bx, ay + 1, bz, F_SOLID_P)) return -1;
    let y = ay - 1;
    while (y >= 1 && !w.solid(bx, y, bz, F_SOLID_P)) y--;
    y++;
    return ay - y >= 3 && this.standable(bx, y, bz) ? y : -1;
  }

  /** Can the step from A to B be climbed (see `climbLand`)? */
  canClimb(a: number, b: number): boolean {
    const ax = cellX(a), ay = cellY(a), az = cellZ(a);
    const bx = cellX(b), by = cellY(b), bz = cellZ(b);
    if (Math.abs(bx - ax) + Math.abs(bz - az) !== 1 || by === ay) return false;
    return this.climbLand(ax, ay, az, bx, bz, by > ay) === by;
  }

  /**
   * Shortest walk from `start` to the nearest of `goals`. Returns the cells to step through
   * (without `start`), [] if already there, or null if there is no way within the search budget.
   * With (aimX, aimZ) the search leans towards that point: quicker when the goals lie around it,
   * and the walk it finds may then be a little longer than the shortest. `avoid` is a cell the walk must
   * not lead through.
   */
  findPath(start: number, goals: readonly number[], maxExpand = 9000, aimX = -1, aimZ = -1, avoid = -1, climb = false): number[] | null {
    if (goals.length === 0) return null;
    const gen = ++this.gen;
    const { g, parent, openStamp, closedStamp, goalStamp, heap } = this;
    for (let i = 0; i < goals.length; i++) goalStamp[goals[i]] = gen;
    if (goalStamp[start] === gen) return [];
    const useH = goals.length <= 10;
    const gx: number[] = [];
    const gz: number[] = [];
    if (useH) {
      for (const c of goals) {
        gx.push(cellX(c));
        gz.push(cellZ(c));
      }
    }
    const hfun = (x: number, z: number): number => {
      if (aimX >= 0) {
        const ddx = Math.abs(aimX - x);
        const ddz = Math.abs(aimZ - z);
        const v = (ddx > ddz ? ddx + ddz * 0.4142 : ddz + ddx * 0.4142) - 4;
        return v > 0 ? v : 0;
      }
      if (!useH) return 0;
      let best = 1e9;
      for (let i = 0; i < gx.length; i++) {
        const ddx = Math.abs(gx[i] - x);
        const ddz = Math.abs(gz[i] - z);
        const v = ddx > ddz ? ddx + ddz * 0.4142 : ddz + ddx * 0.4142;
        if (v < best) best = v;
      }
      return best;
    };
    heap.clear();
    g[start] = 0;
    openStamp[start] = gen;
    parent[start] = -1;
    heap.push(hfun(cellX(start), cellZ(start)), start);
    let expanded = 0;
    const ladders = this.w.ladderSet.size > 0;
    while (heap.size > 0) {
      const cur = heap.pop();
      if (closedStamp[cur] === gen) continue;
      closedStamp[cur] = gen;
      if (goalStamp[cur] === gen) {
        const path: number[] = [];
        for (let c = cur; c !== start; c = parent[c]) path.push(c);
        path.reverse();
        return path;
      }
      if (++expanded > maxExpand) return null;
      const cx = cellX(cur), cy = cellY(cur), cz = cellZ(cur);
      const cg = g[cur];
      for (let d = 0; d < 8; d++) {
        const dx = DIRS8[d][0];
        const dz = DIRS8[d][1];
        const nx = cx + dx;
        const nz = cz + dz;
        const diag = d >= 4;
        for (let k = 0; k < (diag ? 1 : 4); k++) {
          const ny = k === 0 ? cy : k === 1 ? cy + 1 : k === 2 ? cy - 1 : cy - 2;
          if (ny < 1) continue;
          const cost = this.stepCost(cx, cy, cz, nx, ny, nz);
          if (cost < 0) continue;
          const n = idx(nx, ny, nz);
          if (closedStamp[n] === gen || n === avoid) continue;
          // (A way along a brink counts longer: where there is ground on both sides, that way is taken.)
          const ng = Math.fround(cg + cost + (this.brink(n) ? BUMP.brink : 0));
          if (openStamp[n] !== gen || ng < g[n]) {
            g[n] = ng;
            parent[n] = cur;
            openStamp[n] = gen;
            heap.push(ng + hfun(nx, nz), n);
          }
        }
        if (diag) continue;
        // A pit ladder: up from its foot, or down from its head.
        if (ladders) {
          for (let k = 0; k < 2; k++) {
            const n = k === 0 ? (d === 0 ? this.ladderTop(cx, cy, cz) : -1) : this.ladderFoot(cx, cy, cz, d);
            if (n < 0 || closedStamp[n] === gen || n === avoid) continue;
            const ng = Math.fround(cg + LADDER.cost + Math.abs(cellY(n) - cy));
            if (openStamp[n] !== gen || ng < g[n]) {
              g[n] = ng;
              parent[n] = cur;
              openStamp[n] = gen;
              heap.push(ng + hfun(cellX(n), cellZ(n)), n);
            }
          }
        }
        if (!climb) continue;
        // Asked for a way out at any price: down a face or up a wall, dearly, so that it is the last thing tried.
        for (let k = 0; k < 2; k++) {
          const ny = this.climbLand(cx, cy, cz, nx, nz, k === 1);
          if (ny < 0) continue;
          const n = idx(nx, ny, nz);
          if (closedStamp[n] === gen || n === avoid) continue;
          const ng = Math.fround(cg + CLIMB_COST + Math.abs(ny - cy) * (k === 1 ? 2.5 : 1.5));
          if (openStamp[n] !== gen || ng < g[n]) {
            g[n] = ng;
            parent[n] = cur;
            openStamp[n] = gen;
            heap.push(ng + hfun(nx, nz), n);
          }
        }
      }
    }
    return null;
  }

  // ---- raiders: one shared cost field ------------------------------------------------------

  /** Could a raider stand here if it first broke whatever blocks are in the way? */
  potential(x: number, y: number, z: number): boolean {
    if (x < 1 || z < 1 || x >= MAP - 1 || z >= MAP - 1 || y < 1 || y >= MAXY - 2) return false;
    const w = this.w;
    const c = z * MAP + x;
    const H = w.terrain.h[c];
    if (y < H) {
      const cave = w.terrain.cave;
      const i = idx(x, y, z);
      return cave[i] !== 0 && cave[i + LAYER] !== 0 && cave[i - LAYER] === 0;
    }
    if (y === H) {
      if (H < SEA - 1 && w.terrain.sea[c]) return false;
      if (w.colBlocked[c]) return false;
      return true;
    }
    return (w.flags[idx(x, y - 1, z)] & F_SUPPORT) !== 0;
  }

  /** Is a raider in this cell standing on the island's own ground (which it can climb down from), not on masonry or a mine floor? */
  onBareGround(x: number, y: number, z: number): boolean {
    return y === this.w.terrain.h[z * MAP + x];
  }

  /** Cost of breaking into a cell: the blocks standing where the raider's body would be. */
  enterCost(x: number, y: number, z: number): number {
    const w = this.w;
    let cost = 0;
    const i = idx(x, y, z);
    if (w.flags[i] & F_SOLID_E) cost += BLOCKS[w.blocks[w.cellBlock[i]]!.type].breakCost;
    if (w.flags[i + LAYER] & F_SOLID_E) cost += BLOCKS[w.blocks[w.cellBlock[i + LAYER]]!.type].breakCost;
    return cost;
  }

  /** Cost for a raider to go from standing cell A to neighbouring standing cell B; -1 = cannot. */
  private eMove(ax: number, ay: number, az: number, bx: number, by: number, bz: number): number {
    const w = this.w;
    const dx = bx - ax;
    const dz = bz - az;
    const dy = by - ay;
    if (dx !== 0 && dz !== 0) {
      if (dy !== 0) return -1;
      if (this.enterCost(bx, by, bz) > 0) return -1;
      if (!this.standable(ax + dx, ay, az, true) || !this.standable(ax, ay, az + dz, true)) return -1;
      return 1.4142;
    }
    if (dy === 0) return 1;
    // A flight of stairs is as good a way up for a raider as for anyone.
    if (dy === 1) return w.solid(ax, ay + 2, az, F_SOLID_E) ? -1 : this.stepsUp(ax, ay, az, bx, bz) ? 1.05 : 1.25;
    if (dy === -1) return w.solid(bx, by + 2, bz, F_SOLID_E) ? -1 : this.stepsUp(bx, by, bz, ax, az) ? 1.05 : 1.25;
    // What comes out of the sea cannot climb: one cube up is all it steps or jumps.
    if (dy >= 2) return -1;
    if (dy < -SIEGE.drop) return -1;
    for (let y = by + 2; y <= ay + 1; y++) if (w.solid(bx, y, bz, F_SOLID_E)) return -1; // a roof in the way
    // Down it can only let itself drop, and the landing hurts: the longer the drop, the more it would rather not.
    return 1.6 + Math.max(0, -dy - FALL.free) * 3;
  }

  // ---- raiders: filling their way through ground they cannot pass ------------------------------
  //
  // Where the cost field does not reach - behind a moat, at the foot of a cut bank - there is a second
  // field, built only when somebody stands there: the way to where the first field does reach, over
  // ground as it could be made by setting cubes down. A place in it is a cell to stand in; where that
  // cell lies over the column's ground, the ground has to be brought up to it first (one cube for each
  // level, taken out of the ground somewhere behind). It is worked out backward from every place the
  // first field reaches, so one field serves everyone who is stuck. Ground yet to be made is only ever
  // stepped onto from one cube above or below: so the way through is a causeway that can be walked
  // both ways, and whoever is working at the head of it can go back for the next cube.

  private readonly fDist = new Map<number, number>();
  private readonly fNext = new Map<number, number>();
  fVersion = -1;
  private fBox = [0, 0, -1, -1];

  /** May this column's ground be brought up to the level `to` by setting cubes on it? Bare ground only: nothing built, planned or growing there. */
  private canRaise(x: number, z: number, to: number): boolean {
    const w = this.w;
    const c = z * MAP + x;
    const H = w.terrain.h[c];
    if (to <= H || to > H + SIEGE.rise || to >= MAXY - 4) return false;
    if (w.colBlocked[c] || w.colTop[c] || (w.terrain.sea[c] && H < SEA - 1)) return false;
    for (let y = H; y <= to + 1; y++) if (w.cellBlock[idx(x, y, z)]) return false;
    return true;
  }

  /**
   * A step between two standing levels in columns side by side, where one of them is ground yet to be
   * made. Onto made ground (`onto`): one up or down at most. Off it onto ground as it lies: up one at
   * most, down no farther than a drop. -1 = cannot.
   */
  private madeMove(ay: number, by: number, onto: boolean): number {
    const dy = by - ay;
    if (dy > 1 || dy < (onto ? -1 : -SIEGE.drop)) return -1;
    return dy === 0 ? 1 : dy === 1 || dy === -1 ? 1.25 : 1.6 + Math.max(0, -dy - FALL.free) * 3;
  }

  /**
   * Work out the way through for raiders that the cost field does not reach, in the box of columns
   * given (the stuck ones, with room round them).
   */
  buildFillField(x0: number, z0: number, x1: number, z1: number): void {
    const w = this.w;
    const h = w.terrain.h;
    const dist = this.fDist, next = this.fNext, heap = this.heap;
    dist.clear();
    next.clear();
    heap.clear();
    this.fVersion = w.navVersion;
    x0 = Math.max(1, x0);
    z0 = Math.max(1, z0);
    x1 = Math.min(MAP - 2, x1);
    z1 = Math.min(MAP - 2, z1);
    this.fBox = [x0, z0, x1, z1];
    // From every place in the box that the tide's own field reaches.
    for (let z = z0; z <= z1; z++) {
      for (let x = x0; x <= x1; x++) {
        const ys = this.columnNodes(x, z);
        for (let n = 0; n < ys.length; n++) {
          const c = idx(x, ys[n], z);
          if (this.eDist[c] < Infinity) {
            dist.set(c, 0);
            heap.push(0, c);
          }
        }
      }
    }
    const relax = (a: number, nd: number, b: number): void => {
      const old = dist.get(a);
      if (old !== undefined && old <= nd) return;
      dist.set(a, nd);
      next.set(a, b);
      heap.push(nd, a);
    };
    let budget = SIEGE.expand;
    while (heap.size > 0 && budget-- > 0) {
      const b = heap.pop();
      const d = heap.lastKey;
      if (d > (dist.get(b) ?? Infinity)) continue;
      const bx = cellX(b), by = cellY(b), bz = cellZ(b);
      // How many cubes it takes to make the place B, if it is ground yet to be made.
      const cubes = Math.max(0, by - h[bz * MAP + bx]);
      const made = cubes > 0 && !this.potential(bx, by, bz);
      const into = made ? cubes * SIEGE.cube : this.enterCost(bx, by, bz);
      for (let k = 0; k < 8; k++) {
        const ax = bx - DIRS8[k][0];
        const az = bz - DIRS8[k][1];
        if (ax < x0 || az < z0 || ax > x1 || az > z1) continue;
        if (k >= 4) {
          // Aslant: only on the level, and only over ground as it lies.
          if (made || !this.potential(ax, by, az)) continue;
          const c = this.eMove(ax, by, az, bx, by, bz);
          if (c >= 0) relax(idx(ax, by, az), d + c + into, b);
          continue;
        }
        // From where a raider can stand in the column beside it, as the ground lies...
        const ys = this.columnNodes(ax, az);
        for (let n = 0; n < ys.length; n++) {
          const ay = ys[n];
          const c = made ? this.madeMove(ay, by, true) : this.eMove(ax, ay, az, bx, by, bz);
          if (c >= 0) relax(idx(ax, ay, az), d + c + into, b);
        }
        // ...and from that column brought up with cubes.
        const H = h[az * MAP + ax];
        const hi = Math.min(H + SIEGE.rise, by + (made ? 1 : SIEGE.drop));
        for (let ay = Math.max(H + 1, by - 1); ay <= hi; ay++) {
          if (!this.canRaise(ax, az, ay)) break;
          const c = this.madeMove(ay, by, made);
          if (c >= 0) relax(idx(ax, ay, az), d + c + into, b);
        }
      }
    }
  }

  /** Does the way through cover this standing cell (true also when it has been asked for and there is none)? */
  fillCovers(a: number): boolean {
    const x = cellX(a), z = cellZ(a);
    const b = this.fBox;
    return this.fVersion === this.w.navVersion && x >= b[0] + 2 && z >= b[1] + 2 && x <= b[2] - 2 && z <= b[3] - 2;
  }

  /**
   * The next thing for a raider to do that the cost field does not reach: the cell to go to, and
   * whether the ground there has to be brought up first (`raise`: by how many cubes). Null: no way
   * through is known from here.
   */
  fillStep(a: number): { to: number; raise: number; kind: number; enter: number } | null {
    const b = this.fNext.get(a);
    if (b === undefined) return null;
    const bx = cellX(b), by = cellY(b), bz = cellZ(b);
    const raise = this.potential(bx, by, bz) ? 0 : Math.max(0, by - this.w.terrain.h[bz * MAP + bx]);
    return { to: b, raise, kind: by - cellY(a) <= -2 ? 2 : 0, enter: raise ? 0 : this.enterCost(bx, by, bz) };
  }

  /**
   * For a raider that has to fetch a cube: the nearest standing cell `good` accepts, going only by
   * steps it can also take back (one up or down, nothing to break), as the way there from `a` - empty
   * if `a` itself will do. Null: none among the `max` cells nearest.
   */
  fetchWay(a: number, good: (cell: number) => boolean, max: number): number[] | null {
    if (good(a)) return [];
    const prev = new Map<number, number>([[a, -1]]);
    const queue = [a];
    for (let qi = 0; qi < queue.length && qi < max; qi++) {
      const c = queue[qi];
      const cx = cellX(c), cy = cellY(c), cz = cellZ(c);
      for (let k = 0; k < 8; k++) {
        const bx = cx + DIRS8[k][0], bz = cz + DIRS8[k][1];
        for (let dy = -1; dy <= 1; dy++) {
          if (k >= 4 && dy !== 0) continue;
          const by = cy + dy;
          if (!this.standable(bx, by, bz, true)) continue;
          const b = idx(bx, by, bz);
          if (prev.has(b)) continue;
          if (this.eMove(cx, cy, cz, bx, by, bz) < 0 || this.eMove(bx, by, bz, cx, cy, cz) < 0) continue;
          prev.set(b, c);
          if (good(b)) {
            const way: number[] = [];
            for (let n = b; n !== a; n = prev.get(n)!) way.push(n);
            return way.reverse();
          }
          queue.push(b);
        }
      }
    }
    return null;
  }

  /** May a raider step from one standing cell to the one beside it, as the ground lies (nothing to break)? Then how: 0 a step, 2 a drop; -1 no. */
  plainStep(a: number, b: number): number {
    const c = this.eMove(cellX(a), cellY(a), cellZ(a), cellX(b), cellY(b), cellZ(b));
    if (c < 0 || !this.standable(cellX(b), cellY(b), cellZ(b), true)) return -1;
    return cellY(b) - cellY(a) <= -2 ? 2 : 0;
  }

  /** How far (as the way through counts it) a standing cell is from where the tide's own field reaches; Infinity if it is not on any way through. */
  fillDist(a: number): number {
    return this.fDist.get(a) ?? Infinity;
  }

  private eNodes: number[] = [];
  /** Every height a raider could (potentially) stand at in one column. */
  private columnNodes(x: number, z: number): number[] {
    const out = this.eNodes;
    out.length = 0;
    if (x < 1 || z < 1 || x >= MAP - 1 || z >= MAP - 1) return out;
    const w = this.w;
    const c = z * MAP + x;
    const H = w.terrain.h[c];
    if (w.terrain.caveN[c]) {
      // Mine floors under this column.
      const cave = w.terrain.cave;
      for (let y = 1; y < H - 1; y++) {
        const i = idx(x, y, z);
        if (cave[i] && cave[i + LAYER] && !cave[i - LAYER]) out.push(y);
      }
    }
    if ((H >= SEA - 1 || !w.terrain.sea[c]) && !w.colBlocked[c] && H >= 1) out.push(H);
    const top = w.colTop[c];
    for (let y = H + 1; y <= top && y < MAXY - 2; y++) {
      if (w.flags[idx(x, y - 1, z)] & F_SUPPORT) out.push(y);
    }
    return out;
  }

  /** Recompute the raiders' cost field from the beacon outward (reverse Dijkstra). */
  buildEnemyField(): void {
    const w = this.w;
    const dist = this.eDist;
    const heap = this.heap;
    dist.fill(Infinity);
    heap.clear();
    this.eVersion = w.navVersion;
    for (const gcell of this.beaconCells(1, true)) {
      dist[gcell] = 0;
      heap.push(0, gcell);
    }
    while (heap.size > 0) {
      const b = heap.pop();
      const d = heap.lastKey;
      if (d > dist[b]) continue;
      const bx = cellX(b), by = cellY(b), bz = cellZ(b);
      const eb = this.enterCost(bx, by, bz);
      for (let k = 0; k < 8; k++) {
        const ax = bx - DIRS8[k][0];
        const az = bz - DIRS8[k][1];
        if (k >= 4) {
          if (!this.potential(ax, by, az)) continue;
          const c = this.eMove(ax, by, az, bx, by, bz);
          if (c < 0) continue;
          const a = idx(ax, by, az);
          const nd = Math.fround(d + c + eb);
          if (nd < dist[a]) {
            dist[a] = nd;
            heap.push(nd, a);
          }
          continue;
        }
        const ys = this.columnNodes(ax, az);
        for (let n = 0; n < ys.length; n++) {
          const ay = ys[n];
          const c = this.eMove(ax, ay, az, bx, by, bz);
          if (c < 0) continue;
          const a = idx(ax, ay, az);
          const nd = Math.fround(d + c + eb);
          if (nd < dist[a]) {
            dist[a] = nd;
            heap.push(nd, a);
          }
        }
      }
    }
  }

  /** The best next step for a raider standing in cell a, following the cost field. */
  enemyStep(a: number): EnemyMove | null {
    const ax = cellX(a), ay = cellY(a), az = cellZ(a);
    const dist = this.eDist;
    let best = Infinity;
    let out: EnemyMove | null = null;
    for (let k = 0; k < 8; k++) {
      const bx = ax + DIRS8[k][0];
      const bz = az + DIRS8[k][1];
      if (k >= 4) {
        if (!this.potential(bx, ay, bz)) continue;
        const c = this.eMove(ax, ay, az, bx, ay, bz);
        if (c < 0) continue;
        const b = idx(bx, ay, bz);
        const total = dist[b] + c;
        if (total < best) {
          best = total;
          out = { to: b, kind: 0, enter: 0 };
        }
        continue;
      }
      const ys = this.columnNodes(bx, bz);
      for (let n = 0; n < ys.length; n++) {
        const by = ys[n];
        const c = this.eMove(ax, ay, az, bx, by, bz);
        if (c < 0) continue;
        const b = idx(bx, by, bz);
        const enter = this.enterCost(bx, by, bz);
        const total = dist[b] + c + enter;
        if (total < best) {
          best = total;
          const dy = by - ay;
          out = { to: b, kind: dy <= -2 ? 2 : 0, enter };
        }
      }
    }
    return best < Infinity ? out : null;
  }

  /**
   * A raider chasing a unit: the free neighbouring cell that brings it closest to (tx, ty, tz).
   * Returns -1 when no step gets it any closer.
   */
  chaseStep(a: number, tx: number, ty: number, tz: number): number {
    const ax = cellX(a), ay = cellY(a), az = cellZ(a);
    const cur = Math.hypot(ax + 0.5 - tx, az + 0.5 - tz) + Math.abs(ay - ty) * 0.5;
    let best = cur - 0.05;
    let out = -1;
    for (let k = 0; k < 8; k++) {
      const bx = ax + DIRS8[k][0];
      const bz = az + DIRS8[k][1];
      for (let dy = -1; dy <= 1; dy++) {
        const by = ay + dy;
        if (k >= 4 && dy !== 0) continue;
        if (!this.standable(bx, by, bz, true)) continue;
        if (this.eMove(ax, ay, az, bx, by, bz) < 0) continue;
        const dd = Math.hypot(bx + 0.5 - tx, bz + 0.5 - tz) + Math.abs(by - ty) * 0.5;
        if (dd < best) {
          best = dd;
          out = idx(bx, by, bz);
        }
      }
    }
    return out;
  }

  /** The block a raider has to break next to get into cell b (lowest first), if any. */
  blockerOf(b: number): number {
    const w = this.w;
    if (w.flags[b] & F_SOLID_E) return w.cellBlock[b];
    if (w.flags[b + LAYER] & F_SOLID_E) return w.cellBlock[b + LAYER];
    return 0;
  }
}

export { BT };
