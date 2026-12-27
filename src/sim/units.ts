import { BT, BUMP, MAP, UNITS, JUMP, LADDER, stairLift, loadPace, isFighter, cellX, cellY, cellZ, type ResKind, type Role, type UnitKind } from './config';
import type { Nav } from './nav';
import type { Terrain } from './terrain';

export type Task =
  /**
   * Building a blueprint. Phase 0: to a stockpile for what it lacks; 1: to the place with it; 2: setting it;
   * 3: fetching the lamp that is to be moved here; 4: fetching what it lacks from where it lies on the
   * ground (`piece`: a fallen log; `loose`: a heap) - only a sawhorse and a stockpile are made that way.
   */
  | { t: 'build'; bp: number; phase: number; timer: number; piece?: number; loose?: number; tries?: number }
  | { t: 'gather'; node: number; phase: number; timer: number }
  | { t: 'deposit' }
  | { t: 'dig'; col: number; phase: number; timer: number }
  /** Digging one marked cell out of the inside of the ground (a tunnel). */
  | { t: 'bore'; cell: number; phase: number; timer: number }
  | { t: 'demolish'; block: number; phase: number; timer: number }
  /**
   * Working a workshop. `out` is what is being made (null until it is settled). Phase 0: to a stockpile
   * for what the charge is made of; 1: to the workshop with it; 2: at work; 3: to a log that lies where
   * it fell (`piece`, or `loose` for a heap of them), for a sawhorse when no stockpile has one.
   */
  | { t: 'craft'; block: number; phase: number; timer: number; out: ResKind | null; piece?: number; loose?: number; tries?: number }
  /**
   * Feeding a furnace: a load of ore or brimglass from a stockpile (phase 0: to the stockpile for it;
   * 1: to the furnace with it).
   */
  | { t: 'stoke'; block: number; kind: ResKind; phase: number }
  /** A fighter without arms going to a weapon rack for them. */
  | { t: 'arm' }
  /** Fetching goods that lie loose on the ground (`loose`), or on a stockpile now set aside for something else (`block`). */
  | { t: 'haul'; loose: number; block: number }
  /** Fetching one thing that lies where it fell: a log, or a block that came off a wall (`piece` is its id in the physics). */
  | { t: 'collect'; piece: number; timer: number; tries: number }
  | { t: 'goto'; cell: number; hold: number; shelter: boolean; order?: boolean }
  /**
   * Getting out of a place there is no walking out of - up on a wall whose way down was built up,
   * shut in a yard that has no gate yet: along `way`, cell by cell, climbing where that is the only
   * way (`i`: the next cell of it; `wait`: how long they have stood waiting for the foot of a climb to clear). It ends where the last climb lands.
   */
  | { t: 'escape'; way: number[]; i: number; wait: number };

export const SEG_WALK = 0;
export const SEG_CLIMB = 1;
export const SEG_DROP = 2;
export const SEG_JUMP = 3;
export const SEG_HOP = 4;
/** Up or down a pit ladder. */
export const SEG_LADDER = 5;

/** One move between two neighbouring cells. */
export interface Seg {
  fx: number; fy: number; fz: number;
  tx: number; ty: number; tz: number;
  t: number;
  dur: number;
  /** 0 walk (level ground, or along stairs), 1 scale a rock face, 2 drop, 3 jump up one block, 4 hop down one. */
  kind: number;
  /** The cell the step starts in: column, floor, and how its stairs are walked (a stair code, -1 = no stairs). */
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
  /**
   * Where in its cell the unit stands or is heading, measured from the middle. Raiders keep the one they
   * were given. The crew change theirs at every step: they keep to the right of their way.
   */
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
  /** How many walks in a row found no way (a walk that does find one clears it). Enough of them, and the game looks whether this one can still get home at all. */
  lost: number;
  carry: ResKind | null;
  carryN: number;
  /** The load came out of a digging or a tunnel: if no store has room for it, it is tipped out. */
  spoil: boolean;
  /** The load was taken off a stockpile to build or to make something with. Only such a load goes into a blueprint or a workshop. */
  issued: boolean;
  /** A guard has a blade in hand, an archer a bow: taken from a weapon rack. Without one they do not fight. */
  armed: boolean;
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
  /** A warden: the drowned light (cairn id) it came out of the water to defend. 0 for everyone else. */
  gloom: number;
  /** Seconds for which a crew member that has just got back up cannot be knocked over by another. */
  spare: number;
  /** Seconds it has stood waiting for a place in the next cell to come free. */
  wait: number;
  /** The step it is about to take leads close past somebody standing beside it: at a careful pace. */
  careful: boolean;
  /** The health of the lamp it is carrying to a new place (0 when the kit in hand is a new one). */
  kitHp: number;
  /**
   * The crew: the work it has been put to. 0 none (it idles by the beacon), 1 building and carrying,
   * 2 the workshops, and from 10 up the id of a work area. The game divides the crew over the work.
   */
  job: number;
  /** Game time at which it was put to that work. */
  jobT: number;
  /** What it wears: 0 a worker's clothes, 1 a guard's, 2 an archer's. It changes at the weapon rack - when the weapon is taken, and when it is hung back. */
  garb: number;
  /**
   * One of the watch whose arms are not there yet works like the rest meanwhile: this is the trade it is
   * seen in while it does (its `role` stays the calling it was set down for). Not set in holds saved before there was one.
   */
  guise: Role;
  /** The seat by the beacon it is heading for or sitting on with nothing to do (a cell), or -1. */
  seat: number;
  /** Sitting on its stool. */
  sat: boolean;
  /** Sheltering inside the beacon tower: not seen, and out of reach of everything, until the all-clear. */
  inside: boolean;
  /** What one of the crew is called ('' for everything else). It is theirs for good: a soul the lamp makes again comes back with it. */
  name: string;
  /** A raider with a cube of earth in hand: taken out of the ground to fill its way through ground it cannot pass. */
  cube: boolean;
  /** A raider gone for a cube: the column it means to take it out of (-1: none). */
  src: number;
  /** One of the crew that cannot get on with its work, and why: '' or 'path' (no way there), 'need' (nothing to build or make it from), 'full' (no room in the stores). */
  stuck: '' | 'path' | 'need' | 'full';
  /** What it lacks, when `stuck` is 'need' or 'full'. */
  stuckFor: ResKind | null;
  /** The game time `stuck` was last found to hold: it shows for a little while after. */
  stuckT: number;
}

/** Does this one fight? One of a fighting trade with their arms in hand. Without them they work, and shelter, like the rest. */
export const fights = (u: Unit): boolean => u.armed && isFighter(u.role);

export function makeUnit(id: number, kind: UnitKind, team: number, cell: number, rand: () => number): Unit {
  const def = UNITS[kind];
  const ox = (rand() - 0.5) * 0.44;
  const oz = (rand() - 0.5) * 0.44;
  return {
    id, kind, team, role: 'builder',
    x: cellX(cell) + 0.5 + ox, y: cellY(cell), z: cellZ(cell) + 0.5 + oz, vx: 0, vz: 0,
    cell, ox, oz, yaw: rand() * Math.PI * 2,
    hp: def.hp, maxHp: def.hp, alive: true, deadT: 0, speed: def.speed,
    path: null, pi: 0, seg: null, task: null, lost: 0, carry: null, carryN: 0, spoil: false, issued: false, armed: false, kit: BT.None,
    cd: rand() * 0.5, think: rand() * 0.4, stun: 0, spawnT: 0, target: 0, forced: false, breakId: 0, station: -1, posted: false, postT: 0,
    rag: false, ragT: 0, ragFromY: 0, qx: 0, qy: 0, qz: 0, qw: 1,
    work: 0, swing: 0, hurt: 0, navV: 0, idle: false, lastNode: 0, burn: false, seed: rand(), repath: 0, slow: 0, gloom: 0, spare: 0, wait: 0, careful: false, kitHp: 0,
    job: 0, jobT: 0, garb: 0, guise: 'builder', seat: -1, sat: false, inside: false, name: '', cube: false, src: -1, stuck: '', stuckFor: null, stuckT: -100,
  };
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
  // (A slope in untouched ground is walked: the feet go up or down with it.)
  if (kind === SEG_WALK && !onStairs && !nav.rampMove(from, to)) {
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
  else if (kind === SEG_LADDER) dur += Math.abs(rise) * LADDER.pace * (u.carryN > 0 || u.kit ? 1.3 : 1) + 0.25;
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
  if (s.kind === SEG_CLIMB || s.kind === SEG_LADDER) {
    // scale a rock face, or a ladder: up to the wall, straight up, then over the edge (and the same the other way round, coming down)
    const edge = s.ty >= s.fy ? 0.3 : 0.7;
    hx = k < 0.15 ? (k / 0.15) * edge : k < 0.85 ? edge : edge + ((k - 0.85) / 0.15) * (1 - edge);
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

/**
 * How far the ground under a unit's feet lies above (or below) the level the simulation counts it at.
 * The simulation walks whole levels; ground nobody has touched lies in slopes, and whoever is drawn on
 * it is drawn that much higher or lower. Nothing in the simulation goes by this.
 */
export function groundLift(t: Terrain, u: Unit): number {
  if (u.rag) return 0;
  const at = (cx: number, cy: number, cz: number, x: number, z: number): number => {
    const c = cz * MAP + cx;
    return cy === t.h[c] && !t.cut[c] ? t.surfY(x, z) - cy : 0;
  };
  const s = u.seg;
  if (!s) return at(cellX(u.cell), cellY(u.cell), cellZ(u.cell), u.x, u.z);
  const ca = s.az * MAP + s.ax, cb = s.bz * MAP + s.bx;
  // Walking over untouched ground: the feet follow it, every step of the way.
  if (s.kind === SEG_WALK && s.as < 0 && s.bs < 0 && s.ay === t.h[ca] && s.by === t.h[cb] && !t.cut[ca] && !t.cut[cb]) return t.surfY(u.x, u.z) - u.y;
  const k = s.t >= s.dur ? 1 : s.t / s.dur;
  const a = at(s.ax, s.ay, s.az, s.fx, s.fz), b = at(s.bx, s.by, s.bz, s.tx, s.tz);
  return a + (b - a) * k;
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
 * `lane` chooses where in the next cell it will walk (it sets the unit's offset), or says to wait a moment.
 */
export function walk(nav: Nav, u: Unit, dt: number, lane?: (u: Unit, to: number, last: boolean, dt: number) => boolean): number {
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
  if (lane && !lane(u, next, u.pi === u.path.length - 1, dt)) {
    // Someone is in the way: stand a moment.
    u.vx = 0;
    u.vz = 0;
    return WALKING;
  }
  // Whoever carries something walks slower, and slower still under a heavy load.
  const pace = loadPace(u.carry, u.carryN, u.kit !== BT.None);
  if (nav.ladderMove(u.cell, next)) stepInto(nav, u, next, SEG_LADDER, pace);
  else stepInto(nav, u, next, SEG_WALK, lane && u.careful ? Math.min(pace, BUMP.pace / u.speed) : pace);
  u.pi++;
  return WALKING;
}
