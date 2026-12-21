import { BT, UNITS, JUMP, DIR4X, DIR4Z, cellX, cellY, cellZ, type ResKind, type Role, type UnitKind } from './config';
import type { Nav } from './nav';

export type Task =
  | { t: 'build'; bp: number; phase: number; timer: number }
  | { t: 'gather'; node: number; phase: number; timer: number }
  | { t: 'deposit' }
  | { t: 'dig'; col: number; phase: number; timer: number }
  /** Digging one marked cell out of the inside of the ground (a tunnel). */
  | { t: 'bore'; cell: number; phase: number; timer: number }
  | { t: 'demolish'; block: number; phase: number; timer: number }
  | { t: 'craft'; block: number; phase: number; timer: number }
  | { t: 'goto'; cell: number; hold: number; shelter: boolean };

export const SEG_WALK = 0;
export const SEG_CLIMB = 1;
export const SEG_DROP = 2;
export const SEG_JUMP = 3;
export const SEG_HOP = 4;

/** One move between two neighbouring cells. */
export interface Seg {
  fx: number; fy: number; fz: number;
  tx: number; ty: number; tz: number;
  t: number;
  dur: number;
  /** 0 walk (level ground, or along stairs), 1 scale a rock face, 2 drop, 3 jump up one block, 4 hop down one. */
  kind: number;
  /** The cell the step starts in: column, floor, and which way its stairs climb (-1 = no stairs). */
  ax: number; ay: number; az: number; as: number;
  /** The cell it ends in. */
  bx: number; by: number; bz: number; bs: number;
}

export interface Unit {
  id: number;
  kind: UnitKind;
  /** 0 = the player's crew, 1 = raiders. */
  team: number;
  role: Role;
  /** Feet position in the world. */
  x: number; y: number; z: number;
  /** Estimated velocity (for leading shots). */
  vx: number; vz: number;
  /** The cell this unit occupies (the destination while it is mid-step). */
  cell: number;
  /** Fixed small offset inside the cell so that units sharing a cell do not overlap exactly. */
  ox: number; oz: number;
  yaw: number;
  hp: number; maxHp: number;
  alive: boolean;
  deadT: number;
  speed: number;
  path: number[] | null;
  pi: number;
  seg: Seg | null;
  task: Task | null;
  carry: ResKind | null;
  carryN: number;
  /** The load came out of a digging or a tunnel: if no store has room for it, it is tipped out. */
  spoil: boolean;
  kit: BT;
  cd: number;
  think: number;
  stun: number;
  spawnT: number;
  target: number;
  /** A target the player ordered; kept until it dies. */
  forced: boolean;
  breakId: number;
  /** Post (cell index) of a guard or archer, -1 = none yet. */
  station: number;
  /** The player chose the post; an archer without one finds a place on the walls by itself. */
  posted: boolean;
  postT: number;
  rag: boolean;
  ragT: number;
  ragFromY: number;
  qx: number; qy: number; qz: number; qw: number;
  /** Seconds spent on the current piece of work (drives the work animation). */
  work: number;
  /** >0 for a moment after striking. */
  swing: number;
  /** >0 for a moment after being hit. */
  hurt: number;
  navV: number;
  idle: boolean;
  lastNode: number;
  burn: boolean;
  seed: number;
  repath: number;
  /** Seconds a raider stays slowed after a ward's light last touched it. */
  slow: number;
}

let nextId = 1;
export function resetUnitIds(): void {
  nextId = 1;
}

export function makeUnit(kind: UnitKind, team: number, cell: number, rand: () => number): Unit {
  const def = UNITS[kind];
  const ox = (rand() - 0.5) * 0.44;
  const oz = (rand() - 0.5) * 0.44;
  return {
    id: nextId++, kind, team, role: 'builder',
    x: cellX(cell) + 0.5 + ox, y: cellY(cell), z: cellZ(cell) + 0.5 + oz, vx: 0, vz: 0,
    cell, ox, oz, yaw: rand() * Math.PI * 2,
    hp: def.hp, maxHp: def.hp, alive: true, deadT: 0, speed: def.speed,
    path: null, pi: 0, seg: null, task: null, carry: null, carryN: 0, spoil: false, kit: BT.None,
    cd: rand() * 0.5, think: rand() * 0.4, stun: 0, spawnT: 0, target: 0, forced: false, breakId: 0, station: -1, posted: false, postT: 0,
    rag: false, ragT: 0, ragFromY: 0, qx: 0, qy: 0, qz: 0, qw: 1,
    work: 0, swing: 0, hurt: 0, navV: 0, idle: false, lastNode: 0, burn: false, seed: rand(), repath: 0, slow: 0,
  };
}

/** How far up a flight of stairs a point is: 0 at its foot, 1 at its top. (dx, dz) is measured from the middle of the cell. */
function stairLift(dir: number, dx: number, dz: number): number {
  if (dir < 0) return 0;
  const t = 0.5 + dx * DIR4X[dir] + dz * DIR4Z[dir];
  return t < 0 ? 0 : t > 1 ? 1 : t;
}

/**
 * Begin a step into a neighbouring cell. `kind` is how the caller means to get there (0 walk,
 * 1 scale a rock face, 2 drop); a walk that changes level becomes a walk up or down the stairs
 * where there are stairs, and a jump or a hop where there are none.
 */
export function stepInto(nav: Nav, u: Unit, to: number, kind = SEG_WALK, speedMul = 1): void {
  const from = u.cell;
  const ax = cellX(from), ay = cellY(from), az = cellZ(from);
  const bx = cellX(to), by = cellY(to), bz = cellZ(to);
  const rise = by - ay;
  let as = nav.stairAt(from);
  let bs = nav.stairAt(to);
  // Only a move along the flight follows its slope (a raider scrambling across one does not).
  if ((as >= 0 || bs >= 0) && !nav.flightMove(from, to)) {
    as = -1;
    bs = -1;
  }
  const onStairs = as >= 0 || bs >= 0;
  if (kind === SEG_WALK && !onStairs) {
    if (rise === 1) kind = SEG_JUMP;
    else if (rise === -1) kind = SEG_HOP;
    else if (rise <= -2) kind = SEG_DROP;
  }
  const tx = bx + 0.5 + u.ox;
  const tz = bz + 0.5 + u.oz;
  const ty = by + stairLift(bs, u.ox, u.oz);
  const dx = tx - u.x;
  const dz = tz - u.z;
  const flat = Math.hypot(dx, dz);
  const speed = Math.max(0.2, u.speed * speedMul);
  const crew = u.team === 0;
  let dur = flat / speed;
  if (kind === SEG_CLIMB) dur += Math.abs(rise) * 0.85;
  else if (kind === SEG_DROP) dur += Math.sqrt(Math.abs(rise)) * 0.22 + (crew ? 0.2 : 0);
  else if (kind === SEG_JUMP) dur += crew ? JUMP.time * (u.carryN > 0 || u.kit ? JUMP.loaded : 1) : 0.1;
  else if (kind === SEG_HOP) dur += crew ? JUMP.down : 0.1;
  u.seg = { fx: u.x, fy: u.y, fz: u.z, tx, ty, tz, t: 0, dur: Math.max(dur, 0.05), kind, ax, ay, az, as, bx, by, bz, bs };
  u.cell = to;
  if (flat > 0.01) {
    u.vx = (dx / flat) * speed;
    u.vz = (dz / flat) * speed;
  }
}

const smooth = (a: number, b: number, v: number): number => {
  const t = v <= a ? 0 : v >= b ? 1 : (v - a) / (b - a);
  return t * t * (3 - 2 * t);
};

/** Advance the current step. Returns true when the step has just finished. */
export function advanceSeg(u: Unit, dt: number): boolean {
  const s = u.seg;
  if (!s) return false;
  s.t += dt;
  const k = s.t >= s.dur ? 1 : s.t / s.dur;
  let hx = k; // horizontal progress
  let y: number;
  if (s.kind === SEG_CLIMB) {
    // scale a rock face: up to the wall, straight up, then over the edge
    hx = k < 0.15 ? (k / 0.15) * 0.3 : k < 0.85 ? 0.3 : 0.3 + ((k - 0.85) / 0.15) * 0.7;
    y = s.fy + (s.ty - s.fy) * smooth(0.12, 0.88, k);
  } else if (s.kind === SEG_DROP) {
    // jump down: out over the edge, then fall
    hx = smooth(0, 0.6, k);
    const f = k < 0.3 ? 0 : (k - 0.3) / 0.7;
    y = s.fy + (s.ty - s.fy) * f * f;
  } else if (s.kind === SEG_JUMP) {
    // gather, then spring: the feet are above the edge before the body crosses it
    const j = k < JUMP_PREP ? 0 : (k - JUMP_PREP) / (1 - JUMP_PREP);
    hx = j;
    y = s.fy + (s.ty - s.fy) * smooth(0, 0.5, j) + Math.sin(j * Math.PI) * 0.3;
  } else if (s.kind === SEG_HOP) {
    // a small skip off the edge, then down
    const f = k < 0.45 ? 0 : (k - 0.45) / 0.55;
    y = s.fy + (s.ty - s.fy) * f * f + (k < 0.45 ? Math.sin((k / 0.45) * Math.PI) * 0.1 : 0);
  } else y = s.fy;
  u.x = s.fx + (s.tx - s.fx) * hx;
  u.z = s.fz + (s.tz - s.fz) * hx;
  if (s.kind === SEG_WALK) {
    if (s.as < 0 && s.bs < 0) y = s.fy + (s.ty - s.fy) * k;
    else {
      // On stairs the feet follow the slope of whichever cell they are in.
      const cx = Math.floor(u.x), cz = Math.floor(u.z);
      if (cx === s.bx && cz === s.bz) y = s.by + stairLift(s.bs, u.x - s.bx - 0.5, u.z - s.bz - 0.5);
      else if (cx === s.ax && cz === s.az) y = s.ay + stairLift(s.as, u.x - s.ax - 0.5, u.z - s.az - 0.5);
      else y = s.fy + (s.ty - s.fy) * k;
    }
  }
  u.y = y;
  const dx = s.tx - s.fx;
  const dz = s.tz - s.fz;
  if (dx * dx + dz * dz > 1e-4) u.yaw = turnToward(u.yaw, Math.atan2(dx, dz), dt * 12);
  if (k >= 1) {
    u.seg = null;
    u.x = s.tx;
    u.y = s.ty;
    u.z = s.tz;
    return true;
  }
  return false;
}

/** The share of a jump spent gathering for it, before the feet leave the ground. */
export const JUMP_PREP = 0.24;

export function turnToward(cur: number, target: number, maxStep: number): number {
  let d = target - cur;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  if (d > maxStep) d = maxStep;
  else if (d < -maxStep) d = -maxStep;
  return cur + d;
}

export function faceTo(u: Unit, x: number, z: number, dt: number): void {
  const dx = x - u.x;
  const dz = z - u.z;
  if (dx * dx + dz * dz < 1e-4) return;
  u.yaw = turnToward(u.yaw, Math.atan2(dx, dz), dt * 10);
}

export const WALKING = 0;
export const ARRIVED = 1;
export const BLOCKED = 2;

/**
 * Walk a crew member along its path, one cell at a time.
 * WALKING while under way, ARRIVED when the path is used up, BLOCKED if the next step has become impossible.
 */
export function walk(nav: Nav, u: Unit, dt: number): number {
  if (u.seg) {
    advanceSeg(u, dt);
    if (u.seg) return WALKING;
  }
  if (!u.path || u.pi >= u.path.length) {
    u.path = null;
    u.vx = 0;
    u.vz = 0;
    return ARRIVED;
  }
  const next = u.path[u.pi];
  if (!nav.canStep(u.cell, next)) {
    u.path = null;
    u.vx = 0;
    u.vz = 0;
    return BLOCKED;
  }
  stepInto(nav, u, next, SEG_WALK, u.carryN > 0 || u.kit ? 0.88 : 1);
  u.pi++;
  return WALKING;
}
