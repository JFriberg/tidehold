import {
  BT, BLOCKS, RECIPES, SPEND, ALL_RES, GATHER_TIME, DIG_TIME, DUG_RES, NODE_RES, NODE_YIELD, FIGHT, GARB_OF, FURNACE, UNITS, MAP, F_SOLID_P, M_ORE, M_BRIM,
  LAMP_ITEM, WEAPON_OF, DIR4X, DIR4Z, GATHERED, GATHER_NODE, JOB_IDLE, JOB_BUILD, JOB_CRAFT, AREA0, WORK, SAWHORSE, WEAPONS, carryCap, dugYield, extent, isStore, isFighter, isBench, idx, colOf, cellX, cellY, cellZ,
  BEACON, loadPace, isRoof, ROOF_REACH,
  type Cost, type NodeKind, type Recipe, type ResKind, type Role, type SpendKind,
} from './config';
import type { Game, WorkArea } from './game';
import { PK_ARROW, PK_QUARREL } from './game';
import type { Block, Loose, ResNode } from './world';
import type { Debris } from './physics';
import { walk, faceTo, fights, stepInto, ARRIVED, BLOCKED, SEG_CLIMB, SEG_WALK, type Unit } from './units';
import { hash2 } from './rng';

const TP = { x: 0, y: 0, z: 0 };
const TQ = { x: 0, y: 0, z: 0, w: 1 };

/** Does it cost nothing at all? (Filling a hole does: the earth for it lies everywhere.) */
function isFree(c: Cost): boolean {
  for (const k of SPEND) if (c[k]) return false;
  return true;
}

/** How much one cell of ground gives: a load, whatever it is and however deep it lay. */
function yieldOf(): number {
  return dugYield();
}

/** Put what was just got into the basket; what will not fit is left lying at the unit's feet. */
function load(g: Game, u: Unit, kind: ResKind, n: number, spoil: boolean): void {
  const take = Math.min(n, Math.max(0, carryCap(kind) - u.carryN));
  if (take > 0) {
    u.carry = kind;
    u.carryN += take;
    u.spoil = spoil;
    u.issued = false;
  }
  if (n > take) g.dropLoose(cellX(u.cell), cellY(u.cell), cellZ(u.cell), kind, n - take);
}

/** The trade a hand is seen in while it works at each kind of thing (it shows in the tool it carries). */
const TRADE_OF: Record<NodeKind, Role> = { tree: 'woodcutter', flax: 'forager', rock: 'quarrier', ore: 'miner', brim: 'miner' };
/** Everything that lies about and is worth carrying in: those who build and carry fetch all of it. */
const ANYTHING: readonly ResKind[] = ['stone', 'wood', 'logs', 'gravel', 'ore', 'brim', 'flax'];

function trade(g: Game, u: Unit, role: Role): void {
  if (isFighter(u.role)) {
    // One of the watch, at work while the arms are not there: the trade shows in the tool, the calling stays.
    if (u.guise !== role) {
      u.guise = role;
      g.world.ev({ t: 'role', id: u.id });
    }
    return;
  }
  if (u.role === role) return;
  u.role = role;
  g.world.ev({ t: 'role', id: u.id });
}

function claimAlive(g: Game, b: Block): boolean {
  if (!b.claimed) return false;
  const u = g.byId.get(b.claimed);
  if (!u || !u.alive || !u.task) return false;
  if (u.task.t === 'build') return u.task.bp === b.id;
  if (u.task.t === 'demolish' || u.task.t === 'craft') return u.task.block === b.id;
  return false;
}

/** Give up whatever the unit was doing, releasing anything it had reserved. */
export function releaseTask(g: Game, u: Unit): void {
  const t = u.task;
  u.task = null;
  u.path = null;
  u.work = 0;
  if (!t) return;
  const w = g.world;
  if (t.t === 'build' || t.t === 'craft') {
    // (What they were on the way to on the ground - a fallen log, a heap of planks - is free again.)
    const p = t.loose ? w.loose.get(t.loose) : undefined;
    if (p && p.claim === u.id) p.claim = 0;
    const d = t.piece ? g.phys.piece(t.piece) : undefined;
    if (d && d.claim === u.id) d.claim = 0;
  }
  if (t.t === 'build') {
    const b = w.blocks[t.bp];
    if (b && b.claimed === u.id) b.claimed = 0;
  } else if (t.t === 'demolish' || t.t === 'craft') {
    const b = w.blocks[t.block];
    if (b && b.claimed === u.id) {
      b.claimed = 0;
      if (t.t === 'craft') b.work = 0;
    }
  } else if (t.t === 'gather') {
    const n = w.nodes[t.node];
    if (n && t.phase === 1 && n.users > 0) n.users--;
  } else if (t.t === 'dig') {
    if (w.digClaim[t.col] === u.id) w.digClaim[t.col] = 0;
  } else if (t.t === 'bore') {
    if (w.boreClaim.get(t.cell) === u.id) w.boreClaim.delete(t.cell);
  } else if (t.t === 'haul') {
    const p = w.loose.get(t.loose);
    if (p && p.claim === u.id) p.claim = 0;
  } else if (t.t === 'collect') {
    const d = g.phys.piece(t.piece);
    if (d && d.claim === u.id) d.claim = 0;
  }
}

function goTo(g: Game, u: Unit, goals: readonly number[]): boolean {
  const path = g.nav.findPath(u.cell, goals);
  if (!path) {
    u.path = null;
    u.lost++;
    return false;
  }
  u.path = path;
  u.pi = 0;
  u.lost = 0;
  return true;
}

/** After this many walks in a row that found no way, the game looks whether this one can still walk home. */
const LOST_TRIES = 3;
/** How far such a search may look (the island is large, and home may be a long way round). */
const HOME_SEARCH = 30000;

/**
 * Someone who cannot walk home from where they stand - up on a wall whose way down has been built
 * up, shut in a yard that has no gate yet, left on a ledge when the stairs were taken away - gets
 * out the only way there is: over the edge and down the face, or up the wall that shuts them in.
 * Returns whether they have set out. (Whoever can walk home is left alone: nobody climbs for choice.)
 */
function climbOut(g: Game, u: Unit): boolean {
  const b = g.world.beacon;
  const home = g.nav.beaconCells(2, false);
  if (home.length === 0 || b.hp <= 0) return false;
  const ax = b.x + (BEACON.size >> 1), az = b.z + (BEACON.size >> 1);
  if (g.nav.findPath(u.cell, home, HOME_SEARCH, ax, az)) return false;
  const way = g.nav.findPath(u.cell, home, HOME_SEARCH, ax, az, -1, true);
  if (!way) return false;
  // As far as the last climb: from there on it is an ordinary walk, and whatever they do next finds its own way.
  let last = -1;
  let at = u.cell;
  for (let i = 0; i < way.length; i++) {
    if (!g.nav.canStep(at, way[i])) last = i;
    at = way[i];
  }
  if (last < 0) return false;
  releaseTask(g, u);
  u.task = { t: 'escape', way: way.slice(0, last + 1), i: 0, wait: 0 };
  u.sat = false;
  u.seat = -1;
  u.idle = false;
  g.climbsOut(u);
  return true;
}

function tickEscape(g: Game, u: Unit, t: Extract<NonNullable<Unit['task']>, { t: 'escape' }>, dt: number): void {
  if (u.seg) {
    u.path = null;
    walk(g.nav, u, dt);
    if (u.seg) return;
  }
  if (t.i >= t.way.length) {
    u.task = null;
    u.think = 0;
    u.vx = 0;
    u.vz = 0;
    return;
  }
  const next = t.way[t.i];
  const climb = !g.nav.canStep(u.cell, next);
  if (climb && !g.nav.canClimb(u.cell, next)) {
    // The way has changed under them: look again.
    u.task = null;
    u.think = 0.3;
    u.lost = LOST_TRIES;
    return;
  }
  // Nobody is climbed onto: whoever stands at the foot (or the head) of it is asked to step aside first,
  // and given a moment to do it.
  if (climb && t.wait < 3 && g.cellBusy(next)) {
    t.wait += dt;
    g.nudgeFrom(next);
    u.vx = 0;
    u.vz = 0;
    return;
  }
  t.wait = 0;
  u.ox = 0;
  u.oz = 0;
  stepInto(g.nav, u, next, climb ? SEG_CLIMB : SEG_WALK, climb ? 0.8 : loadPace(u.carry, u.carryN, u.kit !== BT.None));
  t.i++;
}

/** Set down what is being carried in the store the unit stands beside. Returns false if some of it would not fit. */
function unload(g: Game, u: Unit): boolean {
  if (u.carry && u.carryN > 0) {
    const s = g.storeBeside(u, u.carry, true);
    let put = s === undefined ? 0 : g.putIn(s, u.carry, u.carryN);
    if (put === 0 && u.carry === 'logs') {
      // No stockpile for it here: a sawhorse takes a log as it comes, laid ready beside the saw.
      const saw = g.sawBeside(u);
      if (saw) {
        put = Math.min(u.carryN, SAWHORSE.ready - (saw.got?.logs ?? 0));
        g.bring(saw, 'logs', put);
      }
    }
    if (put === 0 && g.atCamp(u) && !g.takes(u.carry)) {
      // No store has room for it. A load already in hand is set down on the ground by the beacon, so
      // that nobody stands about holding it; it is carried in when there is room. What stops is the gathering of more.
      g.dropLoose(cellX(u.cell), cellY(u.cell), cellZ(u.cell), u.carry, u.carryN);
      u.carryN = 0;
    }
    if (put > 0) g.world.ev({ t: 'deposit', id: u.id, x: u.x, y: u.y + 1.2, z: u.z, n: put, kind: u.carry });
    u.carryN -= put;
  }
  if (u.carryN <= 0) {
    u.carry = null;
    u.carryN = 0;
    u.spoil = false;
    u.issued = false;
  }
  return u.carryN === 0;
}

/**
 * Carry the load to the nearest store with room and set it down. Returns true while the unit is
 * still on its way (or has more to put down), false when the task is over one way or the other.
 */
function haulHome(g: Game, u: Unit, dt: number): boolean {
  if (u.carryN <= 0 || !u.carry) return false;
  if (!u.path && !u.seg) {
    let goals = g.dropGoals(u.carry);
    if (goals.length === 0) {
      if (u.spoil) {
        // What comes out of a digging and has nowhere to go is tipped out where the digger stands, and
        // the digging goes on: gravel, ore and brimglass lie there until a store has room.
        g.spilled(u, u.carry, u.carryN);
        g.dropLoose(cellX(u.cell), cellY(u.cell), cellZ(u.cell), u.carry, u.carryN);
        g.world.ev({ t: 'spill', x: u.x, y: u.y + 0.6, z: u.z });
        u.carry = null;
        u.carryN = 0;
        u.spoil = false;
        u.issued = false;
        return false;
      }
      g.noRoom(u.carry, u);
      goals = g.nav.beaconCells(2, false);
    }
    if (!goTo(g, u, goals)) {
      u.think = 2;
      return false;
    }
  }
  if (walk(g.nav, u, dt, g.laneFn) !== ARRIVED) return true;
  if (unload(g, u)) {
    u.think = 0;
    return false;
  }
  u.path = null; // that store filled up meanwhile: on to the next
  return true;
}

function inReach(u: Unit, b: Block): boolean {
  const [n, , nz] = extent(b.type, b.dir);
  const ux = cellX(u.cell), uy = cellY(u.cell), uz = cellZ(u.cell);
  // How far outside the cells it stands on.
  const dx = Math.max(b.x - ux, 0, ux - (b.x + n - 1));
  const dz = Math.max(b.z - uz, 0, uz - (b.z + nz - 1));
  if (dx > 1 || dz > 1) return false;
  const dy = b.y - uy;
  // A roof is set from the floor below it: from beside it, or from right under it.
  const down = isRoof(b.type) ? ROOF_REACH : 2;
  if (dx === 0 && dz === 0) return down > 2 && dy >= 2 && dy <= down;
  return dy >= -1 && dy <= down;
}

/** Is the unit standing next to this piece, about level with its foot? */
function besideBlock(u: Unit, b: Block): boolean {
  const [n, , nz] = extent(b.type, b.dir);
  const ux = cellX(u.cell), uy = cellY(u.cell), uz = cellZ(u.cell);
  return ux >= b.x - 1 && ux <= b.x + n && uz >= b.z - 1 && uz <= b.z + nz && Math.abs(uy - b.y) <= 1;
}

/** The middle of a piece's foot, where the crew look when they work on it. */
function midX(b: Block): number {
  return b.x + extent(b.type, b.dir)[0] * 0.5;
}
function midZ(b: Block): number {
  return b.z + extent(b.type, b.dir)[2] * 0.5;
}

function beside(u: Unit, x: number, z: number, y: number): boolean {
  const ux = cellX(u.cell), uy = cellY(u.cell), uz = cellZ(u.cell);
  return Math.abs(x - ux) <= 1 && Math.abs(z - uz) <= 1 && Math.abs(uy - y) <= 1;
}

/**
 * Can the unit get its spade into the top of this column (whose top is at H) from where it stands? From
 * beside it, a level up or down - or from two below, straight in front of it: the cube is at head height then.
 */
function digReach(u: Unit, x: number, z: number, H: number): boolean {
  if (beside(u, x, z, H)) return true;
  const ux = cellX(u.cell), uy = cellY(u.cell), uz = cellZ(u.cell);
  return uy === H - 2 && Math.abs(x - ux) + Math.abs(z - uz) === 1;
}

/** The cells a digger can work this column from (see digReach). */
function digStands(g: Game, x: number, z: number, H: number): number[] {
  const out = g.nav.besideColumn(x, z, H, true);
  if (H >= 3) for (let d = 0; d < 4; d++) if (g.nav.standable(x + DIR4X[d], H - 2, z + DIR4Z[d])) out.push(idx(x + DIR4X[d], H - 2, z + DIR4Z[d]));
  return out;
}

/**
 * Work nobody could get to is left alone for a while. A plan standing on its own is left for longer
 * each time it is tried again with nothing changed in between (7, 14, 28, 56 s): a hand does not keep
 * fetching a stone for a place there is no way to. Anything built, dug or taken down ends that wait
 * (see `Game.update`). Where building is going on close by - a bridge laid span by span, a wall going
 * up - the wait stays short: what is out of reach there is only waiting its turn, and the hands that
 * come for it early are the ones that are there with a plank when its turn comes.
 */
function putOff(g: Game, b: Block): void {
  const w = g.world;
  let busy = b.built;
  if (!busy) {
    for (const id of w.blueprints) {
      const o = w.blocks[id]!;
      if (o !== b && o.claimed && Math.abs(o.x - b.x) <= 12 && Math.abs(o.z - b.z) <= 12 && Math.abs(o.y - b.y) <= 8) {
        busy = true;
        break;
      }
    }
  }
  if (busy) {
    b.tries = 0;
    b.badNav = 0;
    b.badUntil = g.time + 7;
    return;
  }
  const v = w.navVersion;
  b.tries = b.badNav === v ? Math.min(b.tries + 1, 3) : 0;
  b.badNav = v;
  b.badUntil = g.time + 7 * (1 << b.tries);
}

/** Is there a blueprint close by that the crew can still get on with? Then this one only has to wait its turn. */
function waitsForNeighbour(g: Game, b: Block): boolean {
  const w = g.world;
  for (const id of w.blueprints) {
    const o = w.blocks[id]!;
    if (o === b || o.badUntil > g.time || o.waitUntil > g.time) continue;
    if (Math.abs(o.x - b.x) <= 2 && Math.abs(o.z - b.z) <= 2 && Math.abs(o.y - b.y) <= 2) return true;
  }
  return false;
}

/** Is another of the crew on the way to this heap? */
function heapTaken(g: Game, u: Unit, p: Loose): boolean {
  if (!p.claim || p.claim === u.id) return false;
  const o = g.byId.get(p.claim);
  return !!o && o.alive && !!o.task && (o.task.t === 'haul' || o.task.t === 'build' || o.task.t === 'craft') && o.task.loose === p.id;
}

/** Is another of the crew on the way to take the iron off this furnace's plate? */
function plateTaken(g: Game, u: Unit, b: Block): boolean {
  for (const o of g.units) if (o !== u && o.alive && o.team === 0 && o.task && o.task.t === 'haul' && o.task.block === b.id) return true;
  return false;
}

/** Is another of the crew on the way to this fallen piece? */
function pieceTaken(g: Game, u: Unit, d: Debris): boolean {
  if (!d.claim || d.claim === u.id) return false;
  const o = g.byId.get(d.claim);
  return !!o && o.alive && !!o.task && (o.task.t === 'collect' || o.task.t === 'build' || o.task.t === 'craft') && o.task.piece === d.id;
}

/**
 * Go to something of a kind that lies on the ground - a felled log, a heap of planks - and take it up
 * to use at once: it need not go to a stockpile first. 'got' when it is in hand, 'none' when there is
 * none to be had, 'going' while on the way. (Only a sawhorse and a stockpile are made and fed this way.)
 */
function fetchLying(g: Game, u: Unit, t: { piece?: number; loose?: number; tries?: number; timer: number }, kind: ResKind, want: number, dt: number): 'got' | 'none' | 'going' {
  const w = g.world;
  const ph = g.phys;
  let d = t.piece ? ph.piece(t.piece) : undefined;
  let p = t.loose ? w.loose.get(t.loose) : undefined;
  if (d && (!d.keep || d.res !== kind || d.wet || d.dead)) d = undefined;
  if (p && (p.kind !== kind || p.n <= 0)) p = undefined;
  if (!d && !p) {
    // The nearest one that nobody else is after.
    t.piece = 0;
    t.loose = 0;
    t.timer = 0;
    let bd = 1e9;
    for (const q of w.loose.values()) {
      if (q.kind !== kind || q.n <= 0 || q.badUntil > g.time || heapTaken(g, u, q)) continue;
      const dist = Math.abs(q.x + 0.5 - u.x) + Math.abs(q.z + 0.5 - u.z);
      if (dist < bd) {
        bd = dist;
        p = q;
      }
    }
    if (ph.kept > 0) {
      for (const q of ph.debris) {
        if (!q.keep || q.res !== kind || q.rest < 0.5 || q.wet || q.dead || q.badUntil > g.time || pieceTaken(g, u, q)) continue;
        ph.read(q, TP, TQ);
        const dist = Math.abs(TP.x - u.x) + Math.abs(TP.z - u.z) + Math.abs(TP.y - u.y) * 2;
        if (dist < bd) {
          bd = dist;
          d = q;
          p = undefined;
        }
      }
    }
    if (!d && !p) return 'none';
    if (d) {
      d.claim = u.id;
      t.piece = d.id;
    } else {
      p!.claim = u.id;
      t.loose = p!.id;
    }
    u.path = null;
  }
  const room = Math.min(want, carryCap(kind)) - u.carryN;
  if (room <= 0) return 'got';
  const took = (got: number): 'got' => {
    u.carry = kind;
    u.carryN += got;
    u.spoil = false;
    u.issued = true;
    u.work = 0;
    w.costVersion++;
    w.ev({ t: 'pickup', id: u.id, x: u.x, y: u.y + 1.0, z: u.z, n: got, kind });
    t.piece = 0;
    t.loose = 0;
    t.timer = 0;
    u.path = null;
    return 'got';
  };
  /** This one cannot be got at: leave it be for a while, and look for another (there is 'none' when all are like that). */
  const failed = (): 'going' => {
    if (d) d.badUntil = g.time + 12;
    else if (p) p.badUntil = g.time + 10;
    if (d && d.claim === u.id) d.claim = 0;
    if (p && p.claim === u.id) p.claim = 0;
    t.piece = 0;
    t.loose = 0;
    t.tries = 0;
    t.timer = 0;
    u.path = null;
    return 'going';
  };
  if (u.path || u.seg) {
    walk(g.nav, u, dt, g.laneFn);
    return 'going';
  }
  if (p) {
    if (beside(u, p.x, p.z, p.y)) {
      const got = w.takeLoose(p, room);
      if (p.claim === u.id) p.claim = 0;
      return got > 0 ? took(got) : failed();
    }
    if ((t.tries ?? 0) >= 3 || !goTo(g, u, g.nav.besideColumn(p.x, p.z, p.y, true))) return failed();
    t.tries = (t.tries ?? 0) + 1;
    return 'going';
  }
  ph.read(d!, TP, TQ);
  const dx = TP.x - u.x, dz = TP.z - u.z, dy = TP.y - u.y;
  if (dx * dx + dz * dz <= 1.75 * 1.75 && dy > -1.6 && dy < 2.3) {
    // Within arm's reach: up it comes.
    t.timer += dt;
    u.work += dt;
    faceTo(u, TP.x, TP.z, dt);
    if (t.timer < 0.55) return 'going';
    const got = Math.min(d!.worth, room);
    d!.worth -= got;
    if (d!.worth <= 0) ph.take(d!);
    else d!.claim = 0;
    g.stats.salvaged++;
    return took(got);
  }
  t.timer = 0;
  const px = Math.min(MAP - 1, Math.max(0, Math.floor(TP.x)));
  const pz = Math.min(MAP - 1, Math.max(0, Math.floor(TP.z)));
  const py = Math.max(1, Math.floor(TP.y + 0.1));
  // First to the nearest cell beside it; if that turns out not to be near enough, right up to it; and then it is given up.
  let goals = g.nav.besideColumn(px, pz, py, true);
  if ((t.tries ?? 0) > 0) {
    const own = goals.filter((c) => cellX(c) === px && cellZ(c) === pz);
    if (own.length) goals = own;
  }
  if ((t.tries ?? 0) >= 3 || goals.length === 0 || !goTo(g, u, goals)) return failed();
  t.tries = (t.tries ?? 0) + 1;
  return 'going';
}

// ---- choosing work --------------------------------------------------------------------------------

/**
 * Take up a blueprint: the nearest that can be got on with, one that has been begun before one that
 * has not. Everything it is made of is carried to it from the stockpiles, a load at a time, so there
 * must be something on a stockpile that it still lacks - or nothing lacking, and it only has to be set.
 */
function pickBuild(g: Game, u: Unit, area = 0): boolean {
  const w = g.world;
  if (w.blueprints.size === 0) return false;
  const now = g.time;
  const carrying = u.carryN > 0 ? u.carry : null;
  // What was not taken off a stockpile is not built with: it goes to one first.
  if (carrying && !u.issued) return false;
  let best: Block | null = null;
  let bestScore = 1e9;
  let short: Cost | null = null;
  for (const id of w.blueprints) {
    const b = w.blocks[id]!;
    // Earth to be tipped belongs to the area that asked for it; everything else to those who build.
    if (b.area !== area || b.badUntil > now || b.waitUntil > now) continue;
    if (b.claimed && b.claimed !== u.id && claimAlive(g, b)) continue;
    let ok: boolean;
    if (b.from) ok = !u.kit && !carrying; // the new place of a lamp: someone with free hands goes and fetches the lamp
    else if (u.kit) ok = u.kit === b.type;
    else {
      const lack = g.lackOf(b);
      if (carrying) ok = (lack[carrying as SpendKind] ?? 0) > 0;
      else {
        const ground = g.groundBuilt(b.type);
        let wants = false, there = false;
        for (const k of SPEND) {
          if (!lack[k]) continue;
          wants = true;
          if (g.res[k] > 0 || (ground && g.lying(k) > 0)) there = true;
        }
        ok = !wants || there;
        if (!ok && !short) short = lack;
      }
    }
    if (!ok) continue;
    const score = Math.abs(b.x + 0.5 - u.x) + Math.abs(b.z + 0.5 - u.z) + Math.max(0, b.y - u.y) * 2 + (b.y - u.y) * 0.4 - (b.got ? 6 : 0);
    if (score >= bestScore) continue;
    if (!w.canBuildNow(b)) continue;
    best = b;
    bestScore = score;
  }
  if (!best) {
    if (short) g.shortage(short, u);
    return false;
  }
  best.claimed = u.id;
  // A lamp that is to be moved is fetched from where it stands (phase 3). With something for it in hand, or with
  // nothing lacking, straight to the place (1); else to a stockpile first (0).
  u.task = { t: 'build', bp: best.id, phase: best.from ? 3 : carrying || u.kit || isFree(g.lackOf(best)) ? 1 : 0, timer: 0 };
  u.path = null;
  return true;
}

function pickDemolish(g: Game, u: Unit): boolean {
  const w = g.world;
  if (w.demolish.size === 0) return false;
  let best: Block | null = null;
  let bestScore = 1e9;
  for (const id of w.demolish) {
    const b = w.blocks[id]!;
    if (b.badUntil > g.time) continue;
    if (b.claimed && b.claimed !== u.id && claimAlive(g, b)) continue;
    // Take things down from the top so that nothing is left hanging.
    const score = Math.abs(b.x + 0.5 - u.x) + Math.abs(b.z + 0.5 - u.z) - b.y * 3;
    if (score < bestScore) {
      best = b;
      bestScore = score;
    }
  }
  if (!best) return false;
  best.claimed = u.id;
  u.task = { t: 'demolish', block: best.id, phase: 0, timer: 0 };
  u.path = null;
  return true;
}

/**
 * Take up the nearest marked column that nobody else is on - one hand to a cube - and that is on the
 * layer the dig has got to (see DIG_SPREAD). What comes out of rock goes into the basket, and a basket
 * holds one kind of thing: someone already carrying gravel takes no column of ore. Soil goes in no basket.
 */
function pickDig(g: Game, u: Unit, area: number): boolean {
  const w = g.world;
  if (w.digSet.size === 0) return false;
  const t = w.terrain;
  const ux = Math.floor(u.x), uz = Math.floor(u.z);
  const carrying = u.carryN > 0 ? u.carry : null;
  for (let attempt = 0; attempt < 3; attempt++) {
    let best = -1;
    let bestD = 1e9;
    for (const c of w.digSet) {
      if (w.digArea[c] !== area || w.digBad[c] > g.time) continue;
      const x = c % MAP;
      const z = (c / MAP) | 0;
      const claim = w.digClaim[c];
      if (claim && claim !== u.id) {
        const o = g.byId.get(claim);
        if (o && o.alive && o.task && o.task.t === 'dig' && o.task.col === c) continue;
      }
      if (!w.canDig(x, z) || !g.digOpen(c)) continue;
      const top = t.topMaterial(x, z);
      const kind = DUG_RES[top];
      if (carrying && kind && (kind !== carrying || u.carryN >= carryCap(kind))) continue;
      const d = Math.abs(x - ux) + Math.abs(z - uz);
      if (d < bestD) {
        bestD = d;
        best = c;
      }
    }
    if (best < 0) return false;
    if (!g.nav.wayOutAfterDig(best % MAP, (best / MAP) | 0)) {
      // Digging this now would leave a hole nobody could climb out of: it is left as a step.
      g.digPutOff(best, 6, true);
      g.pitNote();
      continue;
    }
    w.digClaim[best] = u.id;
    u.task = { t: 'dig', col: best, phase: 0, timer: 0 };
    u.path = null;
    return true;
  }
  return false;
}

/** Is there anywhere to put more of this? Says so, once in a while, when there is not. */
function hasRoom(g: Game, kind: ResKind, by: Unit | null = null): boolean {
  // The player has said how much of it is enough: no more is gathered (what is marked to be dug still is).
  if (g.enough(kind)) return false;
  if (g.roomFor(kind) > 0) return true;
  if (by) g.noRoom(kind, by);
  return false;
}

/**
 * Take up the nearest cell marked for mining that can be got at. A mine is dug from its open end
 * inwards: a marked cell deep in the rock has to wait until the ones before it are out.
 */
function pickBore(g: Game, u: Unit, area: number): boolean {
  const w = g.world;
  if (w.boreSet.size === 0) return false;
  const t = w.terrain;
  const ux = cellX(u.cell), uy = cellY(u.cell), uz = cellZ(u.cell);
  const carrying = u.carryN > 0 ? u.carry : null;
  const cand: { cell: number; d: number }[] = [];
  let stale: number[] | null = null;
  for (const cell of w.boreSet) {
    if (w.boreArea.get(cell) !== area || (w.boreBad.get(cell) ?? 0) > g.time) continue;
    const claim = w.boreClaim.get(cell);
    if (claim && claim !== u.id) {
      const o = g.byId.get(claim);
      if (o && o.alive && o.task && o.task.t === 'bore' && o.task.cell === cell) continue;
    }
    const x = cellX(cell), y = cellY(cell), z = cellZ(cell);
    if (!t.canCarve(x, y, z)) {
      (stale ??= []).push(cell); // the ground over it has gone: nothing left to mine
      continue;
    }
    const mat = t.materialAt(x, z, y);
    const kind = DUG_RES[mat];
    if (carrying && kind && (kind !== carrying || u.carryN >= carryCap(kind))) continue;
    cand.push({ cell, d: Math.abs(x - ux) + Math.abs(z - uz) + Math.abs(y - uy) * 1.5 });
  }
  if (stale) for (const cell of stale) w.setBore(cell, false);
  cand.sort((a, b) => a.d - b.d);
  // The nearest cell as the crow flies is often deep in the rock, with the open end of the mine
  // on the far side of the hill: every marked cell gets its chance, not only the nearest few.
  for (let i = 0; i < cand.length; i++) {
    const cell = cand[i].cell;
    if (g.nav.boreCells(cellX(cell), cellY(cell), cellZ(cell)).length === 0) continue;
    w.boreClaim.set(cell, u.id);
    u.task = { t: 'bore', cell, phase: 0, timer: 0 };
    u.path = null;
    return true;
  }
  return false;
}

/**
 * Go and fetch goods that are not where they should be: a heap lying loose on the ground, or (for
 * those who fetch anything) what lies on a stockpile now set aside for something else. Only when a
 * store has room for it.
 */
function pickHaul(g: Game, u: Unit, kinds: readonly ResKind[] | null, within: WorkArea | null = null): boolean {
  const w = g.world;
  let heap: Loose | null = null;
  let pile: Block | null = null;
  let bd = 1e9;
  if (w.loose.size) {
    const room = new Map<ResKind, boolean>();
    for (const p of w.loose.values()) {
      if (p.badUntil > g.time || (kinds && !kinds.includes(p.kind))) continue;
      if (within && !g.inArea(within, p.x, p.z, 2)) continue;
      if (heapTaken(g, u, p)) continue;
      let ok = room.get(p.kind);
      if (ok === undefined) room.set(p.kind, (ok = g.takes(p.kind)));
      if (!ok) continue;
      const d = Math.abs(p.x + 0.5 - u.x) + Math.abs(p.z + 0.5 - u.z);
      if (d < bd) {
        bd = d;
        heap = p;
      }
    }
  }
  if (!kinds) {
    for (const id of w.depots) {
      const b = w.blocks[id]!;
      if (!g.misplaced(b) || !b.store || b.badUntil > g.time) continue;
      if (g.roomFor(b.store) <= 0) continue;
      const d = Math.abs(b.x + 1 - u.x) + Math.abs(b.z + 1 - u.z) + 4;
      if (d < bd) {
        bd = d;
        pile = b;
        heap = null;
      }
    }
    // Iron stays on the plate of the furnace that made it - unless a stockpile has been set aside for iron.
    if (w.furnaces.size && g.ironAside()) {
      for (const id of w.furnaces) {
        const b = w.blocks[id]!;
        if (b.stock <= 0 || b.badUntil > g.time || plateTaken(g, u, b)) continue;
        const d = Math.abs(b.x + 1 - u.x) + Math.abs(b.z + 1 - u.z) + 4;
        if (d < bd) {
          bd = d;
          pile = b;
          heap = null;
        }
      }
    }
  }
  if (heap) {
    heap.claim = u.id;
    u.task = { t: 'haul', loose: heap.id, block: 0 };
  } else if (pile) u.task = { t: 'haul', loose: 0, block: pile.id };
  else return false;
  u.path = null;
  return true;
}

/**
 * Go and fetch something that lies where it fell - a log, or a block that came off a wall - if a
 * store has room for it: the nearest one that has come to rest and that nobody else is after.
 */
function pickCollect(g: Game, u: Unit, kinds: readonly ResKind[], within: WorkArea | null = null): boolean {
  const ph = g.phys;
  if (ph.kept === 0 || kinds.length === 0) return false;
  const carrying = u.carryN > 0 ? u.carry : null;
  let best: Debris | null = null;
  let bd = 1e9;
  const room = new Map<ResKind, boolean>();
  for (const d of ph.debris) {
    if (!d.keep || !d.res || d.rest < 0.5 || d.wet || d.badUntil > g.time || !kinds.includes(d.res)) continue;
    if (carrying && d.res !== carrying) continue;
    if (pieceTaken(g, u, d)) continue;
    let ok = room.get(d.res);
    if (ok === undefined) room.set(d.res, (ok = g.takes(d.res)));
    if (!ok) continue;
    ph.read(d, TP, TQ);
    // (What was felled or broken in an area rolls a little way out of it.)
    if (within && !g.inArea(within, Math.floor(TP.x), Math.floor(TP.z), 8)) continue;
    const dist = Math.abs(TP.x - u.x) + Math.abs(TP.z - u.z) + Math.abs(TP.y - u.y) * 2;
    if (dist < bd) {
      bd = dist;
      best = d;
    }
  }
  if (!best) return false;
  best.claim = u.id;
  u.task = { t: 'collect', piece: best.id, timer: 0, tries: 0 };
  u.path = null;
  return true;
}

const NONE_OF: readonly NodeKind[] = [];
/** How long (seconds) something the keeper asked for waits for the trade it belongs to, before any hand takes it. */
const WANT_WAIT = 6;

/**
 * A fallen block, log or rock the keeper has asked for: the nearest one, whatever this one's trade, as
 * long as some store has room for it. (The gather limits do not hold an order back.)
 */
function pickFetch(g: Game, u: Unit): boolean {
  if (g.wantedPieces.size === 0) return false;
  const ph = g.phys;
  let best: Debris | null = null;
  let bd = 1e9;
  for (const id of g.wantedPieces) {
    const d = ph.piece(id);
    if (!d || d.dead || !d.res) {
      g.wantedPieces.delete(id);
      continue;
    }
    if (d.rest < 0.5 || d.wet || d.badUntil > g.time) continue;
    if (pieceTaken(g, u, d)) continue;
    if (!g.takes(d.res)) continue;
    ph.read(d, TP, TQ);
    const dist = Math.abs(TP.x - u.x) + Math.abs(TP.z - u.z) + Math.abs(TP.y - u.y) * 2;
    if (dist < bd) {
      bd = dist;
      best = d;
    }
  }
  if (!best) return false;
  best.claim = u.id;
  u.task = { t: 'collect', piece: best.id, timer: 0, tries: 0 };
  u.path = null;
  return true;
}

/**
 * A tree, boulder, outcrop or stand of flax the keeper has asked for. The trade it belongs to (`own`)
 * takes it at once; any other hand, when nobody has come for it after a little while. Full stores and
 * gather limits do not hold an order back.
 */
function pickWanted(g: Game, u: Unit, own: readonly NodeKind[]): boolean {
  const w = g.world;
  if (w.wantedNodes.size === 0) return false;
  let best: ResNode | null = null;
  let bd = 1e9;
  for (const id of w.wantedNodes) {
    const n = w.nodes[id];
    if (!n || !n.alive || n.amount <= 0 || n.users >= 2 || n.badUntil > g.time) continue;
    if (!own.includes(n.kind) && (n.users > 0 || g.time - n.wanted < WANT_WAIT)) continue;
    const d = Math.abs(n.x + 0.5 - u.x) + Math.abs(n.z + 0.5 - u.z) + n.users * 3;
    if (d < bd) {
      bd = d;
      best = n;
    }
  }
  if (!best) return false;
  u.lastNode = best.id;
  u.task = { t: 'gather', node: best.id, phase: 0, timer: 0 };
  u.path = null;
  return true;
}

function pickGather(g: Game, u: Unit, kinds: readonly NodeKind[], within: WorkArea, quiet = false): boolean {
  if (kinds.length === 0) return false;
  // A tree needs no room in a store: it is felled all the same, and its logs lie where they fall until
  // there is somewhere to put them (or a sawhorse takes them as they lie).
  kinds = kinds.filter((k) => (k === 'tree' ? !g.enough('logs') : hasRoom(g, NODE_RES[k], quiet ? null : u)));
  if (kinds.length === 0) return false;
  const w = g.world;
  // Who is at each one, or on the way to it. A tree has one hand: nobody goes for a tree another is felling.
  const bound = new Map<number, number>();
  for (const o of g.units) if (o !== u && o.alive && o.team === 0 && o.task && o.task.t === 'gather') bound.set(o.task.node, (bound.get(o.task.node) ?? 0) + 1);
  const free = (n: ResNode): boolean => (bound.get(n.id) ?? 0) < (n.kind === 'tree' ? 1 : 2);
  let best: ResNode | null = null;
  const last = u.lastNode ? w.nodes[u.lastNode] : undefined;
  if (last && last.alive && kinds.includes(last.kind) && last.amount > 0 && last.users < 2 && free(last) && last.badUntil <= g.time && g.inArea(within, last.x, last.z)) best = last;
  if (!best) {
    // Where more than one material is marked, the area's hands spread over them: a nearer wood does not
    // keep everyone from the boulders. Each hand already at a material makes it count as further off.
    const busy: Partial<Record<NodeKind, number>> = {};
    if (kinds.length > 1) {
      for (const o of g.units) {
        if (o === u || !o.alive || o.team !== 0 || o.job !== within.id) continue;
        let at: NodeKind | undefined;
        if (o.task && o.task.t === 'gather') at = w.nodes[o.task.node]?.kind;
        else if (o.carry && o.carryN > 0) at = kinds.find((k) => NODE_RES[k] === o.carry);
        if (at) busy[at] = (busy[at] ?? 0) + 1;
      }
    }
    let bestD = 1e9;
    for (const n of w.nodes) {
      if (!n || !kinds.includes(n.kind) || n.amount <= 0 || n.users >= 2 || !free(n) || n.badUntil > g.time || !g.inArea(within, n.x, n.z)) continue;
      const d = Math.abs(n.x + 0.5 - u.x) + Math.abs(n.z + 0.5 - u.z) + (bound.get(n.id) ?? 0) * 3 + (busy[n.kind] ?? 0) * WORK.spread;
      if (d < bestD) {
        bestD = d;
        best = n;
      }
    }
  }
  if (!best) return false;
  u.lastNode = best.id;
  trade(g, u, TRADE_OF[best.kind]);
  u.task = { t: 'gather', node: best.id, phase: 0, timer: 0 };
  u.path = null;
  return true;
}

/** How much of each made thing is a comfortable store; a workshop whose stock is furthest below it comes first. */
const COMFORT: Partial<Record<ResKind, number>> = { wood: 50, rope: 6, iron: 8 };

/** How well stocked the stores are with what this workshop makes as its staple, counting what the blueprints still want. */
function stocked(g: Game, type: number): number {
  const r = RECIPES[type]?.[0];
  if (!r) return 1e9;
  const need = g.blueprintNeed();
  return (g.res[r.out] - (need[r.out as SpendKind] ?? 0)) / (COMFORT[r.out] ?? 20);
}

/**
 * Go and work at a workshop that has something to make and nobody at it. Something made to order - a
 * weapon a fighter is waiting for, a lamp a blueprint is - comes before any staple; among the staples,
 * the one the stores are shortest of; then the nearest.
 */
function pickCraft(g: Game, u: Unit): boolean {
  const w = g.world;
  if (w.workshops.size === 0) return false;
  let best: Block | null = null;
  let bestD = 1e9;
  let bestOut: ResKind | null = null;
  for (const id of w.workshops) {
    const b = w.blocks[id]!;
    if (b.demolish || b.badUntil > g.time) continue;
    if (b.claimed && b.claimed !== u.id && claimAlive(g, b)) continue;
    const r = g.craftable(b, u, true);
    if (!r) continue;
    const staple = !isBench(b.type);
    const d = (staple ? stocked(g, b.type) * 1000 : -1e6) + Math.abs(b.x + 0.5 - u.x) + Math.abs(b.z + 0.5 - u.z);
    if (d < bestD) {
      bestD = d;
      best = b;
      bestOut = r.out;
    }
  }
  if (!best) return false;
  best.claimed = u.id;
  u.task = { t: 'craft', block: best.id, phase: 0, timer: 0, out: bestOut };
  u.path = null;
  return true;
}

/** Feed a furnace: the nearest one that wants a load of ore or brimglass the stockpiles have. */
function pickStoke(g: Game, u: Unit): boolean {
  const w = g.world;
  if (w.furnaces.size === 0) return false;
  let best: Block | null = null;
  let bestKind: ResKind | null = null;
  let bd = 1e9;
  for (const id of w.furnaces) {
    const b = w.blocks[id]!;
    if (b.badUntil > g.time) continue;
    const kind = g.stokeWant(b, u);
    if (!kind) continue;
    // The furnace that has least to smelt first; then the nearest.
    const d = Math.min(b.got?.ore ?? 0, b.got?.brim ?? 0) * 10 + Math.abs(b.x + 1 - u.x) + Math.abs(b.z + 1 - u.z);
    if (d < bd) {
      bd = d;
      best = b;
      bestKind = kind;
    }
  }
  if (!best || !bestKind) return false;
  u.task = { t: 'stoke', block: best.id, kind: bestKind, phase: 0 };
  u.path = null;
  return true;
}

/** Carry a load from a stockpile to a furnace's hopper. */
function tickStoke(g: Game, u: Unit, t: Extract<NonNullable<Unit['task']>, { t: 'stoke' }>, dt: number): void {
  const w = g.world;
  const b = w.blocks[t.block];
  const quit = (): void => {
    releaseTask(g, u);
    u.think = 0;
    // What was taken for it goes back where it came from.
    if (u.carryN > 0) {
      u.issued = false;
      u.task = { t: 'deposit' };
    }
  };
  if (!b || !b.built || b.demolish || b.type !== BT.Furnace) return quit();
  if (t.phase === 0) {
    if (u.carryN > 0) return quit();
    if (!u.path && !u.seg) {
      const store = g.storeBeside(u, t.kind, false);
      if (store) {
        const room = FURNACE.holds - (b.got?.[t.kind] ?? 0);
        const got = room > 0 ? g.takeOut(store, t.kind, Math.min(carryCap(t.kind), room)) : 0;
        if (got <= 0) return quit();
        u.carry = t.kind;
        u.carryN = got;
        u.issued = true;
        u.spoil = false;
        w.ev({ t: 'pickup', id: u.id, x: u.x, y: u.y, z: u.z, n: got, kind: t.kind });
        t.phase = 1;
        return;
      }
      if (g.res[t.kind] <= 0 || !goTo(g, u, g.fetchGoals([t.kind]))) {
        releaseTask(g, u);
        u.think = 1.5;
        return;
      }
    }
    walk(g.nav, u, dt, g.laneFn);
    return;
  }
  // phase 1: to the furnace with it
  if (u.carryN <= 0 || u.carry !== t.kind) return quit();
  if (!u.path && !u.seg) {
    if (inReach(u, b)) {
      const put = Math.min(u.carryN, FURNACE.holds - (b.got?.[t.kind] ?? 0));
      if (put > 0) {
        g.bring(b, t.kind, put);
        u.carryN -= put;
        w.ev({ t: 'deposit', id: u.id, x: u.x, y: u.y + 1.2, z: u.z, n: put, kind: t.kind });
      }
      if (u.carryN <= 0) {
        u.carry = null;
        u.carryN = 0;
        u.issued = false;
      }
      return quit();
    }
    if (!goTo(g, u, g.nav.besideBlock(b))) {
      putOff(g, b);
      return quit();
    }
  }
  walk(g.nav, u, dt, g.laneFn);
}

/** Does a rack hold arms for this fighter without any, that nobody else is already on the way to? */
function armsFree(g: Game, u: Unit): boolean {
  if (u.armed || !isFighter(u.role)) return false;
  const have = g.res[WEAPON_OF[u.role]];
  if (have <= 0) return false;
  let coming = 0;
  for (const o of g.units) if (o !== u && o.alive && o.team === 0 && o.role === u.role && o.task && o.task.t === 'arm') coming++;
  return have > coming;
}

/** A fighter without arms goes for them, if a rack has some that nobody else is already on the way to. */
function pickArm(g: Game, u: Unit): boolean {
  if (!armsFree(g, u)) return false;
  u.task = { t: 'arm' };
  u.path = null;
  return true;
}

/** What is gathered in a gather area, as the kinds of thing it is got from and the goods that lie about. */
function gathered(a: WorkArea): { nodes: NodeKind[]; goods: ResKind[] } {
  const nodes: NodeKind[] = [];
  const goods: ResKind[] = [];
  for (let i = 0; i < GATHERED.length; i++) {
    if (!(a.res & (1 << i))) continue;
    nodes.push(GATHER_NODE[i]);
    goods.push(GATHERED[i]);
    if (GATHERED[i] === 'gravel') goods.push('stone'); // a boulder that fell and split lies about as stone
  }
  return { nodes, goods };
}

/** The work of an area, for one of the hands it has: the nearest thing there that can be got on with. */
function pickArea(g: Game, u: Unit, a: WorkArea, more: ResKind | null): boolean {
  switch (a.kind) {
    case 'gather': {
      const { nodes, goods } = gathered(a);
      // With something in the basket, only more of the same.
      const want = more ? goods.filter((k) => k === more) : goods;
      const from = more ? nodes.filter((k) => NODE_RES[k] === more && NODE_YIELD[k] > 0) : nodes;
      // What lies about already - a heap, a felled tree's logs - is carried in before more is got.
      if (!more && pickHaul(g, u, want, a)) return true;
      if (pickCollect(g, u, want, a)) return true;
      return pickGather(g, u, from, a);
    }
    case 'dig':
      trade(g, u, 'quarrier');
      return pickDig(g, u, a.id);
    case 'mine':
      trade(g, u, 'miner');
      return pickBore(g, u, a.id) || pickDig(g, u, a.id);
    case 'fill':
      trade(g, u, 'builder');
      return !more && pickBuild(g, u, a.id);
    case 'level':
      trade(g, u, 'quarrier');
      return pickDig(g, u, a.id) || (!more && pickBuild(g, u, a.id));
  }
}

/**
 * Nobody goes looking for work. Each of the crew does the job the game has put it to - building and
 * carrying, the workshops, or one of the areas the keeper marked out - and with no job, or nothing left
 * to do at it, has nothing to do (and goes and sits by the beacon).
 */
/** For so long a sign about the work itself stays up over one who also waits for arms, before the sign for the arms takes its place. */
const SIGN_KEEP = 4;

function chooseTask(g: Game, u: Unit): void {
  chooseWork(g, u);
  if (!isFighter(u.role) || u.armed) return;
  // One of the watch whose arms are not there yet says what they are waiting for - when there is nothing else
  // for them to do, and the work has not just said what it lacks itself. With work in hand the sign comes down.
  const weapon = WEAPON_OF[u.role];
  const mine = u.stuck === 'need' && u.stuckFor === weapon;
  if (u.task) {
    if (mine) u.stuck = '';
  } else if (mine || !u.stuck || g.time - u.stuckT >= SIGN_KEEP) g.noWeapon(u);
}

function chooseWork(g: Game, u: Unit): void {
  // A fighter who has no arms yet (one with arms in hand is not here at all) works like the rest meanwhile,
  // at whatever the game has put them to - the saw as well as the wall - and goes for the arms once a rack has them.
  // (They used to build and carry and nothing else: a hold whose every hand was set down for the watch sawed no
  // planks, and so never made the bows it was waiting for.)
  const waiting = isFighter(u.role);
  const job = u.job;
  const area = job >= AREA0 ? g.areas.get(job) : undefined;
  if (u.kit) {
    if (job === JOB_BUILD && pickBuild(g, u)) return;
    // A lamp taken up to be moved, with no place to set it up any more: it goes to a stockpile like any other.
    const item = LAMP_ITEM[u.kit];
    u.kit = BT.None;
    u.kitHp = 0;
    g.world.costVersion++;
    if (!item) return;
    u.carry = item;
    u.carryN = 1;
    u.spoil = false;
    u.issued = false;
    u.task = { t: 'deposit' };
    return;
  }
  if (u.carryN > 0) {
    // Something in hand. What was taken off a stockpile to build with goes on to a blueprint that wants it;
    // what was gathered is added to, if there is room in the basket; and else it is carried to a store.
    // (One of the watch whose arms have come takes it to a store at once: the arms come first.)
    if (waiting && armsFree(g, u)) {
      u.task = { t: 'deposit' };
      return;
    }
    if (u.issued) {
      if (job === JOB_BUILD && pickBuild(g, u)) return;
    } else if (area && u.carry && u.carryN < carryCap(u.carry)) {
      // Only a basket that was filled by digging goes on digging: nobody digs with an armful of planks.
      if (area.kind === 'gather' ? pickArea(g, u, area, u.carry) : u.spoil && pickArea(g, u, area, u.carry)) return;
    }
    u.task = { t: 'deposit' };
    return;
  }
  if (waiting && pickArm(g, u)) return;
  if (job === JOB_CRAFT) {
    // A bench that has been asked for something, a saw with logs waiting, a loom with flax - and the furnaces to be fed.
    if (!pickCraft(g, u)) pickStoke(g, u);
    return;
  }
  if (job === JOB_BUILD) {
    // What the keeper pointed at comes first: this tree, that boulder, the block lying there.
    if (pickBuild(g, u) || pickDemolish(g, u) || pickFetch(g, u) || pickWanted(g, u, NONE_OF)) return;
    if (pickHaul(g, u, null)) return;
    pickCollect(g, u, ANYTHING);
    return;
  }
  if (area) pickArea(g, u, area, null);
}

// ---- doing work -----------------------------------------------------------------------------------

function tickBuild(g: Game, u: Unit, t: Extract<NonNullable<Unit['task']>, { t: 'build' }>, dt: number): void {
  const w = g.world;
  const b = w.blocks[t.bp];
  if (!b || b.built) {
    releaseTask(g, u);
    u.think = 0;
    return;
  }
  const def = BLOCKS[b.type];
  if (t.phase === 3) {
    // A lamp is to be moved here: go to where it stands, and take it up.
    const old = b.from ? w.blocks[b.from] : undefined;
    if (!old || !old.built) {
      // It is gone - broken, or taken down. What is left here is a blueprint like any other.
      if (u.seg) {
        walk(g.nav, u, dt, g.laneFn);
        return;
      }
      releaseTask(g, u);
      u.think = 0;
      return;
    }
    if (!u.path && !u.seg) {
      if (inReach(u, old)) {
        t.timer += dt;
        u.work += dt;
        faceTo(u, old.x + 0.5, old.z + 0.5, dt);
        if (t.timer < 0.8) return;
        u.kit = old.type;
        u.kitHp = old.hp;
        w.ev({ t: 'lampUp', id: u.id, x: old.x + 0.5, y: old.y + 0.5, z: old.z + 0.5, n: old.type });
        w.removeBlock(old, 'vanish'); // (this also makes the new place an ordinary blueprint: the lamp is in hand now)
        t.phase = 1;
        t.timer = 0;
        u.work = 0;
        return;
      }
      t.timer = 0;
      if (!goTo(g, u, g.nav.reachCells(old.x, old.y, old.z))) {
        putOff(g, b);
        g.cannotReach(u);
        releaseTask(g, u);
        u.think = 0.3;
        return;
      }
    }
    walk(g.nav, u, dt, g.laneFn);
    return;
  }
  if (t.phase === 4) {
    // Straight from the ground: a felled log for a sawhorse, planks for a stockpile.
    const lack = g.lackOf(b);
    const kind = u.carryN > 0 && u.carry ? u.carry : SPEND.find((k) => (lack[k] ?? 0) > 0 && g.lying(k) > 0);
    const need = kind ? lack[kind as SpendKind] ?? 0 : 0;
    if (!kind || need <= 0 || (u.carryN > 0 && !u.issued)) {
      releaseTask(g, u);
      if (!kind) g.shortage(lack, u);
      u.think = kind ? 0 : 1.5;
      return;
    }
    const r = fetchLying(g, u, t, kind, need, dt);
    if (r === 'got' || (r === 'none' && u.carryN > 0)) {
      t.phase = 1;
      u.path = null;
    } else if (r === 'none') {
      releaseTask(g, u);
      u.think = 1.5;
    }
    return;
  }
  if (t.phase === 0) {
    // To a stockpile for something it still lacks: one kind of thing at a time, as much as two hands hold.
    const lack = g.lackOf(b);
    if (u.carryN > 0 && u.carry) {
      if (!u.issued || !lack[u.carry as SpendKind]) {
        // Hands full of something this does not want: that goes where it belongs first.
        releaseTask(g, u);
        u.think = 0;
        return;
      }
      t.phase = 1;
      u.path = null;
      return;
    }
    if (isFree(lack)) {
      t.phase = 1;
      u.path = null;
      return;
    }
    const kinds: SpendKind[] = SPEND.filter((k) => (lack[k] ?? 0) > 0 && g.res[k] > 0);
    if (kinds.length === 0) {
      // A sawhorse or a stockpile: what it lacks may lie on the ground - a felled log, planks by the sawhorse.
      if (g.groundBuilt(b.type) && SPEND.some((k) => (lack[k] ?? 0) > 0 && g.lying(k) > 0)) {
        t.phase = 4;
        t.piece = 0;
        t.loose = 0;
        t.tries = 0;
        t.timer = 0;
        u.path = null;
        return;
      }
      // Nothing of what it lacks is on a stockpile. What was brought stays here; the rest when there is some.
      releaseTask(g, u);
      g.shortage(lack, u);
      u.think = 1.5;
      return;
    }
    if (!u.path && !u.seg) {
      if (!goTo(g, u, g.fetchGoals(kinds))) {
        releaseTask(g, u);
        u.think = 1.5;
        return;
      }
    }
    if (walk(g.nav, u, dt, g.laneFn) !== ARRIVED) return;
    // It comes from the store they are standing at; if someone emptied that meanwhile, on to another.
    let got = 0;
    for (const k of kinds) {
      const store = g.storeBeside(u, k, false);
      if (!store) continue;
      const cap = carryCap(k);
      let want = lack[k]!;
      // While they are at it: the same for the blueprints close by that nobody is on.
      for (const id of w.blueprints) {
        if (want >= cap) break;
        const o = w.blocks[id]!;
        if (o === b || o.from) continue;
        if (Math.abs(o.x - b.x) + Math.abs(o.y - b.y) + Math.abs(o.z - b.z) > 7) continue;
        if (claimAlive(g, o)) continue;
        want += g.lackOf(o)[k] ?? 0;
      }
      got = g.takeOut(store, k, Math.min(want, cap));
      if (got > 0) {
        u.carry = k;
        u.carryN = got;
        u.issued = true;
        u.spoil = false;
        w.costVersion++;
        break;
      }
    }
    u.path = null;
    if (got <= 0) return;
    w.ev({ t: 'pickup', id: u.id, x: u.x, y: u.y, z: u.z, n: got, kind: u.carry ?? undefined });
    t.phase = 1;
    return;
  }
  if (t.phase === 1) {
    if (!u.path && !u.seg) {
      if (inReach(u, b)) {
        // What was brought for it is laid down at the place.
        if (u.issued && u.carry && u.carryN > 0) {
          const n = Math.min(u.carryN, g.lackOf(b)[u.carry as SpendKind] ?? 0);
          if (n > 0) {
            g.bring(b, u.carry, n);
            u.carryN -= n;
            if (u.carryN <= 0) {
              u.carry = null;
              u.carryN = 0;
              u.issued = false;
            }
          }
        }
        // All there - or a lamp carried here as it stood? Then it is set. Else back for more.
        if (u.kit === b.type || isFree(g.lackOf(b))) {
          t.phase = 2;
          t.timer = 0;
        } else {
          t.phase = 0;
          u.path = null;
        }
        return;
      }
      if (!goTo(g, u, g.nav.reachCells(b.x, b.y, b.z, extent(b.type, b.dir)[0], extent(b.type, b.dir)[2], isRoof(b.type) ? ROOF_REACH : 2))) {
        // A bridge is built from its own deck: a span that cannot be reached yet waits for the one before it.
        if (waitsForNeighbour(g, b)) b.waitUntil = g.time + 2.5;
        else {
          putOff(g, b);
          g.cannotReach(u);
        }
        releaseTask(g, u);
        u.think = 0.2;
        return;
      }
    }
    walk(g.nav, u, dt, g.laneFn);
    return;
  }
  // phase 2: set it in place
  if (u.kit !== b.type && !isFree(g.lackOf(b))) {
    t.phase = 0;
    u.path = null;
    return;
  }
  t.timer += dt;
  u.work += dt;
  faceTo(u, midX(b), midZ(b), dt);
  if (t.timer < def.buildTime) return;
  if (!w.canBuildNow(b)) {
    releaseTask(g, u);
    u.think = 0.3;
    return;
  }
  if (def.flags & F_SOLID_P || b.type === BT.Earth) {
    // Nobody is walled in: whoever stands where it goes is asked to move first.
    for (const cell of w.cellsOf(b.type, b.x, b.y, b.z, b.dir)) {
      if (!g.cellBusy(cell)) continue;
      g.nudgeFrom(cell);
      t.timer = def.buildTime - 0.35;
      return;
    }
  }
  // Flax that grows where it is to stand is pulled up first, and lies there as cut flax.
  {
    const [ex, , ez] = extent(b.type, b.dir);
    for (let dz = 0; dz < ez; dz++) for (let dx = 0; dx < ex; dx++) {
      const n = w.nodeAtCol(b.x + dx, b.z + dz);
      if (n && n.kind === 'flax' && b.y >= n.y) g.uproot(n);
    }
  }
  if (b.type === BT.Earth) {
    // Not a block: the ground itself comes up.
    w.removeBlock(b, 'cancel');
    w.fillAt(b.x, b.z);
    w.ev({ t: 'filled', x: b.x + 0.5, y: b.y + 0.5, z: b.z + 0.5 });
  } else {
    if (u.kit && b.got) {
      // A lamp was carried here whole: what had been brought for a new one is not needed.
      g.spill(b.got, cellX(u.cell), cellY(u.cell), cellZ(u.cell));
      b.got = null;
    }
    // A lamp that was carried here keeps the knocks it had.
    w.finishBlock(b, u.kit ? u.kitHp : 0);
    g.stats.built++;
  }
  if (u.kit) {
    u.kit = BT.None;
    u.kitHp = 0;
  }
  w.costVersion++;
  u.task = null;
  u.work = 0;
  u.think = 0;
}

function tickGather(g: Game, u: Unit, t: Extract<NonNullable<Unit['task']>, { t: 'gather' }>, dt: number): void {
  const w = g.world;
  const n = w.nodes[t.node];
  if (t.phase === 0) {
    if (!n || n.amount <= 0 || !n.alive) {
      releaseTask(g, u);
      u.think = 0;
      return;
    }
    if (!u.path && !u.seg) {
      if (beside(u, n.x, n.z, n.y)) {
        t.phase = 1;
        t.timer = 0;
        n.users++;
        return;
      }
      if (!goTo(g, u, g.nav.besideColumn(n.x, n.z, n.y))) {
        n.badUntil = g.time + 10;
        releaseTask(g, u);
        u.lastNode = 0;
        u.think = 0.3;
        return;
      }
    }
    walk(g.nav, u, dt, g.laneFn);
    return;
  }
  if (t.phase === 1) {
    if (!n || n.amount <= 0 || !n.alive) {
      // Worked out - or brought down by someone else's tree.
      t.phase = 2;
      u.path = null;
      u.work = 0;
      return;
    }
    t.timer += dt;
    u.work += dt;
    faceTo(u, n.x + 0.5, n.z + 0.5, dt);
    if (t.timer < GATHER_TIME[n.kind]) return;
    t.timer = 0;
    n.amount--;
    // A stroke of the axe brings nothing home: the tree gives its logs when it comes down.
    if (NODE_YIELD[n.kind] > 0) load(g, u, NODE_RES[n.kind], NODE_YIELD[n.kind], false);
    w.ev({ t: 'gather', x: n.x + 0.5, y: n.y + 0.8, z: n.z + 0.5, kind: n.kind, node: n });
    const done = n.amount <= 0;
    if (done) {
      n.users = 0;
      g.nodeDone(n, u);
      if (n.kind === 'tree') {
        // Stand back and watch it go; the logs are fetched once they lie still.
        u.task = null;
        u.path = null;
        u.work = 0;
        u.think = 1.7;
        return;
      }
    }
    if (done || u.carryN >= carryCap(u.carry)) {
      if (!done && n.users > 0) n.users--;
      t.phase = 2;
      u.path = null;
      u.work = 0;
    }
    return;
  }
  // phase 2: carry it home - or, with room left in the basket, on to the next one
  if (u.carryN <= 0 || u.carryN < carryCap(u.carry)) {
    u.task = null;
    u.think = 0;
    return;
  }
  if (!haulHome(g, u, dt)) u.task = null;
}

function tickDig(g: Game, u: Unit, t: Extract<NonNullable<Unit['task']>, { t: 'dig' }>, dt: number): void {
  const w = g.world;
  const x = t.col % MAP;
  const z = (t.col / MAP) | 0;
  if (!w.digMark[t.col] || !w.canDig(x, z)) {
    if (w.digMark[t.col] && !w.canDig(x, z)) w.setDig(x, z, 0);
    releaseTask(g, u);
    u.think = 0;
    return;
  }
  const H = w.terrain.h[t.col];
  const mat = w.terrain.topMaterial(x, z);
  const kind = DUG_RES[mat];
  // The basket holds one kind of thing, and only so much of it. (Soil goes in no basket: it is just thrown aside.)
  if (kind && u.carryN > 0 && (u.carry !== kind || u.carryN >= carryCap(kind))) {
    releaseTask(g, u);
    u.think = 0;
    return;
  }
  if (t.phase === 0) {
    if (!u.path && !u.seg) {
      if (digReach(u, x, z, H)) {
        t.phase = 1;
        t.timer = 0;
        return;
      }
      if (!goTo(g, u, digStands(g, x, z, H))) {
        g.digPutOff(t.col, 8);
        releaseTask(g, u);
        u.think = 0.3;
        return;
      }
    }
    walk(g.nav, u, dt, g.laneFn);
    return;
  }
  t.timer += dt;
  u.work += dt;
  faceTo(u, x + 0.5, z + 0.5, dt);
  if (t.timer < DIG_TIME[mat]) return;
  t.timer = 0;
  // A last look, now that others may have dug around it.
  if (!g.nav.wayOutAfterDig(x, z)) {
    g.digPutOff(t.col, 6, true);
    g.pitNote();
    releaseTask(g, u);
    u.think = 0.2;
    return;
  }
  const depth = w.terrain.depthOf(x, H - 1, z);
  const got = w.dig(x, z);
  // Whatever stood on that ground comes down with it.
  if (got >= 0) g.undermined(x, z, u.x, u.z);
  const left = Math.max(0, w.digMark[t.col] - 1);
  w.setDig(x, z, left);
  if (left > 0) w.digClaim[t.col] = u.id;
  let n = 0;
  if (got >= 0) {
    const res = DUG_RES[got];
    if (res) load(g, u, res, (n = yieldOf()), true);
    g.stats.dug++;
  }
  w.ev({ t: 'dug', x: x + 0.5, y: H - 0.5, z: z + 0.5, n: got, a: n });
  // On down the same column only while that keeps it on the layer the dig has got to; else to another cube.
  if (!w.digMark[t.col] || !g.digOpen(t.col)) {
    releaseTask(g, u);
    u.think = 0;
  } else t.phase = 0;
}

/** Walk to goods that lie in the wrong place, take up a load of them, and carry it to a store. */
function tickHaul(g: Game, u: Unit, t: Extract<NonNullable<Unit['task']>, { t: 'haul' }>, dt: number): void {
  const w = g.world;
  const p = t.loose ? w.loose.get(t.loose) : undefined;
  const b = t.block ? w.blocks[t.block] : undefined;
  const kind = p ? p.kind : b && b.built && isStore(b.type) && g.misplaced(b) ? b.store : b && b.built && b.type === BT.Furnace && b.stock > 0 && g.ironAside() ? b.store : null;
  const there = p ? p.n : b ? b.stock : 0;
  if (!kind || there <= 0 || (u.carryN > 0 && (u.carry !== kind || u.issued)) || u.carryN >= carryCap(kind)) {
    releaseTask(g, u);
    u.think = 0;
    if (u.carryN > 0) u.task = { t: 'deposit' };
    return;
  }
  const x = p ? p.x : b!.x, y = p ? p.y : b!.y, z = p ? p.z : b!.z;
  if (!u.path && !u.seg) {
    if (p ? beside(u, x, z, y) : besideBlock(u, b!)) {
      const want = carryCap(kind) - u.carryN;
      const got = p ? w.takeLoose(p, want) : g.takeOut(b!, kind, want);
      releaseTask(g, u);
      if (got > 0) {
        u.carry = kind;
        u.carryN += got;
        u.spoil = false;
        u.issued = false;
        w.ev({ t: 'pickup', id: u.id, x: u.x, y: u.y + 1.0, z: u.z, n: got, kind });
        u.task = { t: 'deposit' };
      }
      u.think = 0;
      return;
    }
    const goals = p ? g.nav.besideColumn(x, z, y, true) : g.nav.besideBlock(b!);
    if (!goTo(g, u, goals)) {
      if (p) p.badUntil = g.time + 10;
      else b!.badUntil = g.time + 10;
      releaseTask(g, u);
      u.think = 0.3;
      return;
    }
  }
  walk(g.nav, u, dt, g.laneFn);
}

/** Walk to something that lies where it fell, lift it, and carry it to a store. */
function tickCollect(g: Game, u: Unit, t: Extract<NonNullable<Unit['task']>, { t: 'collect' }>, dt: number): void {
  const d = g.phys.piece(t.piece);
  const kind = d ? d.res : null;
  if (!d || !d.keep || !kind || d.wet || (u.carryN > 0 && (u.carry !== kind || u.carryN >= carryCap(kind)))) {
    releaseTask(g, u);
    u.think = 0;
    if (u.carryN > 0) u.task = { t: 'deposit' };
    return;
  }
  if (!u.path && !u.seg) {
    g.phys.read(d, TP, TQ);
    const dx = TP.x - u.x, dz = TP.z - u.z, dy = TP.y - u.y;
    if (dx * dx + dz * dz <= 1.75 * 1.75 && dy > -1.6 && dy < 2.3) {
      // Within arm's reach: up it comes.
      t.timer += dt;
      u.work += dt;
      faceTo(u, TP.x, TP.z, dt);
      if (t.timer < 0.55) return;
      // A block or a log is one armful. A fallen rock is broken up where it lies, a basketful at a time.
      const got = Math.min(d.worth, carryCap(kind) - u.carryN);
      d.worth -= got;
      if (d.worth <= 0) g.phys.take(d);
      else d.claim = 0;
      u.carry = kind;
      u.carryN += got;
      u.spoil = false;
      u.issued = false;
      g.stats.salvaged++;
      g.world.ev({ t: 'pickup', id: u.id, x: u.x, y: u.y + 1.0, z: u.z, n: got, kind });
      // With a hand still free, on to the next one of the kind; else home with it.
      u.task = null;
      u.work = 0;
      u.think = 0;
      return;
    }
    t.timer = 0;
    const px = Math.min(MAP - 1, Math.max(0, Math.floor(TP.x)));
    const pz = Math.min(MAP - 1, Math.max(0, Math.floor(TP.z)));
    const py = Math.max(1, Math.floor(TP.y + 0.1));
    // First to the nearest cell beside it; if that turns out not to be near enough, right up to it.
    let goals = g.nav.besideColumn(px, pz, py, true);
    if (t.tries > 0) {
      const own = goals.filter((c) => cellX(c) === px && cellZ(c) === pz);
      if (own.length) goals = own;
    }
    if (t.tries >= 3 || goals.length === 0 || !goTo(g, u, goals)) {
      d.badUntil = g.time + 12;
      releaseTask(g, u);
      u.think = 0.3;
      if (u.carryN > 0) u.task = { t: 'deposit' };
      return;
    }
    t.tries++;
  }
  walk(g.nav, u, dt, g.laneFn);
}

function tickDemolish(g: Game, u: Unit, t: Extract<NonNullable<Unit['task']>, { t: 'demolish' }>, dt: number): void {
  const w = g.world;
  const b = w.blocks[t.block];
  if (!b || !b.demolish) {
    releaseTask(g, u);
    u.think = 0;
    return;
  }
  if (t.phase === 0) {
    if (!u.path && !u.seg) {
      if (inReach(u, b)) {
        t.phase = 1;
        t.timer = 0;
        return;
      }
      if (!goTo(g, u, g.nav.reachCells(b.x, b.y, b.z, extent(b.type, b.dir)[0], extent(b.type, b.dir)[2], isRoof(b.type) ? ROOF_REACH : 2))) {
        putOff(g, b);
        releaseTask(g, u);
        u.think = 0.3;
        return;
      }
    }
    walk(g.nav, u, dt, g.laneFn);
    return;
  }
  t.timer += dt;
  u.work += dt;
  faceTo(u, midX(b), midZ(b), dt);
  if (t.timer < 0.55) return;
  // What it was made of comes down with it: what two hands hold they take with them, the rest is laid at
  // their feet and fetched after. (A lamp comes down whole.)
  const cost = g.costFor(b.type);
  const cx = cellX(u.cell), cy = cellY(u.cell), cz = cellZ(u.cell);
  for (const k of SPEND) {
    let n = cost[k] ?? 0;
    if (n <= 0) continue;
    if (u.carryN === 0 || (u.carry === k && !u.issued)) {
      const take = Math.min(n, carryCap(k) - u.carryN);
      if (take > 0) {
        u.carry = k;
        u.carryN += take;
        u.spoil = false;
        u.issued = false;
        n -= take;
      }
    }
    if (n > 0) g.dropLoose(cx, cy, cz, k, n);
  }
  w.ev({ t: 'salvage', x: midX(b), y: b.y + 0.5, z: midZ(b), n: b.type });
  w.removeBlock(b, 'vanish');
  u.task = null;
  u.work = 0;
  u.think = 0;
}

/** Is everything one charge of this is made of lying at the workshop? */
function chargeReady(b: Block, r: Recipe): boolean {
  for (const k of ALL_RES) if ((r.in[k] ?? 0) > (b.got?.[k] ?? 0)) return false;
  return true;
}

/** Is this something one of the workshop's recipes is made of? */
function usedAt(b: Block, kind: ResKind): boolean {
  for (const r of RECIPES[b.type] ?? []) if (r.in[kind]) return true;
  return false;
}

/**
 * Work a workshop. What a charge is made of is carried to it from the stockpiles, a load at a time
 * (phase 0 to a stockpile, phase 1 to the workshop with it); then it is worked (phase 2), and what
 * comes of it is carried to a stockpile - a weapon to a weapon rack - before the next is begun.
 */
function tickCraft(g: Game, u: Unit, t: Extract<NonNullable<Unit['task']>, { t: 'craft' }>, dt: number): void {
  const w = g.world;
  const b = w.blocks[t.block];
  const list = b ? RECIPES[b.type] : undefined;
  if (!b || !b.built || !list || b.demolish) {
    releaseTask(g, u);
    u.think = 0;
    return;
  }
  /** Nothing (more) to make here: what was laid down for it is not left lying in the workshop. */
  const leave = (): void => {
    if (b.got && !g.craftable(b)) {
      g.spill(b.got, cellX(u.cell), cellY(u.cell), cellZ(u.cell));
      b.got = null;
      w.costVersion++;
    }
    b.work = 0;
    releaseTask(g, u);
    u.think = 0.3;
  };
  if (t.phase === 0) {
    if (!u.path && !u.seg) {
      // Settle what is to be made: an order may have come, or gone, since the last load.
      const r = g.craftable(b, u);
      if (!r) {
        leave();
        return;
      }
      t.out = r.out;
      if (u.carryN > 0 && u.carry) {
        if (!u.issued || !usedAt(b, u.carry)) {
          // Hands full of something that is no use here: that goes where it belongs first.
          releaseTask(g, u);
          u.think = 0;
          return;
        }
        t.phase = 1;
        return;
      }
      const kinds: ResKind[] = [];
      for (const k of ALL_RES) if ((r.in[k] ?? 0) > (b.got?.[k] ?? 0) && g.res[k] > 0) kinds.push(k);
      if (kinds.length === 0) {
        // A sawhorse with no log on any stockpile: one that lies where it fell will do.
        if (b.type === BT.Sawhorse && r === list[0] && !chargeReady(b, r) && g.lying('logs') > 0) {
          t.phase = 3;
          t.piece = 0;
          t.loose = 0;
          t.tries = 0;
          t.timer = 0;
          return;
        }
        // All of it is at the workshop (or the rest is nowhere to be had, and `craftable` says so next time).
        t.phase = 1;
        return;
      }
      if (!goTo(g, u, g.fetchGoals(kinds))) {
        releaseTask(g, u);
        u.think = 1.5;
        return;
      }
    }
    if (walk(g.nav, u, dt, g.laneFn) !== ARRIVED) return;
    u.path = null;
    const r = list.find((q) => q.out === t.out) ?? list[0];
    for (const k of ALL_RES) {
      const per = r.in[k] ?? 0;
      const have = b.got?.[k] ?? 0;
      if (per <= have) continue;
      const store = g.storeBeside(u, k, false);
      if (!store) continue;
      // The staple is fetched for up to three charges at a time, as far as two hands hold it; anything else for the one.
      // (A loom takes a whole load of flax; a bench what the one thing asked of it is made of.)
      const charges = isBench(b.type) ? 1 : b.type === BT.Loom ? 4 : 3;
      const got = g.takeOut(store, k, Math.min(carryCap(k), per * charges - have));
      if (got <= 0) continue;
      u.carry = k;
      u.carryN = got;
      u.issued = true;
      u.spoil = false;
      w.ev({ t: 'pickup', id: u.id, x: u.x, y: u.y, z: u.z, n: got, kind: k });
      t.phase = 1;
      break;
    }
    return;
  }
  if (t.phase === 3) {
    // To a log that lies where it fell, and back to the sawhorse with it.
    if (u.carryN > 0 && (u.carry !== 'logs' || !u.issued)) {
      releaseTask(g, u);
      u.think = 0;
      return;
    }
    const got = fetchLying(g, u, t, 'logs', 1, dt);
    if (got !== 'going') {
      t.phase = 1;
      t.timer = 0;
      u.path = null;
    }
    return;
  }
  if (t.phase === 1) {
    if (!u.path && !u.seg) {
      if (beside(u, b.x, b.z, b.y)) {
        if (u.carryN > 0 && u.carry && u.issued) {
          g.bring(b, u.carry, u.carryN);
          u.carry = null;
          u.carryN = 0;
          u.issued = false;
        }
        const r = g.craftable(b, u);
        if (!r) {
          leave();
          return;
        }
        t.out = r.out;
        t.timer = 0;
        t.phase = chargeReady(b, r) ? 2 : 0;
        return;
      }
      if (!goTo(g, u, g.nav.besideColumn(b.x, b.z, b.y))) {
        putOff(g, b);
        releaseTask(g, u);
        u.think = 0.3;
        return;
      }
    }
    walk(g.nav, u, dt, g.laneFn);
    return;
  }
  // phase 2: at work
  const r = list.find((q) => q.out === t.out);
  if (!r || !chargeReady(b, r) || (u.carryN > 0 && (u.carry !== r.out || u.issued))) {
    t.phase = 0;
    b.work = 0;
    return;
  }
  const before = t.timer;
  t.timer += dt;
  u.work += dt;
  faceTo(u, b.x + 0.5, b.z + 0.5, dt);
  b.work = Math.min(1, t.timer / r.time);
  b.lit = g.time;
  // A beat for sound and sawdust, about twice a second.
  if (Math.floor(t.timer / 0.55) !== Math.floor(before / 0.55)) w.ev({ t: 'work', x: b.x + 0.5, y: b.y + 0.6, z: b.z + 0.5, n: b.type });
  if (t.timer < r.time) return;
  t.timer = 0;
  b.work = 0;
  for (const k of ALL_RES) {
    const n = r.in[k] ?? 0;
    if (n <= 0) continue;
    const left = (b.got![k] ?? 0) - n;
    if (left > 0) b.got![k] = left;
    else delete b.got![k];
  }
  if (Object.keys(b.got!).length === 0) b.got = null;
  w.costVersion++;
  // What comes of it goes into their hands; what two hands will not hold is laid at their feet.
  const take = Math.min(r.n, Math.max(0, carryCap(r.out) - u.carryN));
  if (take > 0) {
    u.carry = r.out;
    u.carryN += take;
    u.spoil = false;
    u.issued = false;
  }
  if (r.n > take) g.dropLoose(cellX(u.cell), cellY(u.cell), cellZ(u.cell), r.out, r.n - take);
  g.stats.crafted += r.n;
  if (isBench(b.type)) g.orderDone(b, r.out);
  w.ev({ t: 'crafted', x: b.x + 0.5, y: b.y + 1.1, z: b.z + 0.5, n: r.n, kind: r.out, a: b.type });
  // With no store to take it - the first planks of a new hold - it is laid down by the workshop, for the
  // stockpiles that are to be made of it.
  if (u.carryN > 0 && u.carry === r.out && g.roomFor(r.out) <= 0) {
    g.dropLoose(cellX(u.cell), cellY(u.cell), cellZ(u.cell), r.out, u.carryN);
    u.carry = null;
    u.carryN = 0;
    u.spoil = false;
    u.issued = false;
  }
  // On with the next charge while its makings lie here and there is a hand free for what it gives; else off with the goods.
  if (chargeReady(b, r) && u.carryN + r.n <= carryCap(r.out) && g.craftable(b, u) === r) return;
  releaseTask(g, u);
  u.think = 0;
  if (u.carryN > 0) u.task = { t: 'deposit' };
}

/** A fighter without arms walks to a rack that has them, and takes them. */
function tickArm(g: Game, u: Unit, dt: number): void {
  if (u.armed || !isFighter(u.role)) {
    releaseTask(g, u);
    u.think = 0;
    return;
  }
  const weapon = WEAPON_OF[u.role];
  if (!u.path && !u.seg) {
    const rack = g.storeBeside(u, weapon, false);
    if (rack && g.takeOut(rack, weapon, 1) > 0) {
      u.armed = true;
      // The work they did meanwhile is somebody else's now.
      u.job = JOB_IDLE;
      u.jobT = g.time;
      // The trade's clothes go on with the arms, here at the rack.
      u.garb = GARB_OF[u.role];
      g.world.ev({ t: 'armed', id: u.id, x: u.x, y: u.y + 1.0, z: u.z, kind: weapon });
      releaseTask(g, u);
      u.station = -1;
      u.think = 0;
      return;
    }
    if (g.res[weapon] <= 0 || !goTo(g, u, g.fetchGoals([weapon]))) {
      releaseTask(g, u);
      u.think = 1.5;
      return;
    }
  }
  walk(g.nav, u, dt, g.laneFn);
}

/** Can the unit get at a marked cell from where it stands: beside it, or right under it when it is the roof overhead? */
function inBoreReach(u: Unit, x: number, y: number, z: number): boolean {
  const ux = cellX(u.cell), uy = cellY(u.cell), uz = cellZ(u.cell);
  const d = Math.abs(x - ux) + Math.abs(z - uz);
  if (d === 0) return y - uy === 2;
  if (d !== 1) return false;
  const dy = y - uy;
  return dy >= -1 && dy <= 2;
}

/** Mine one marked cell out of the inside of the ground. What comes out goes into the basket, as with any digging. */
function tickBore(g: Game, u: Unit, t: Extract<NonNullable<Unit['task']>, { t: 'bore' }>, dt: number): void {
  const w = g.world;
  const cell = t.cell;
  const x = cellX(cell), y = cellY(cell), z = cellZ(cell);
  if (!w.boreSet.has(cell) || !w.terrain.canCarve(x, y, z)) {
    if (w.boreSet.has(cell)) w.setBore(cell, false);
    releaseTask(g, u);
    u.think = 0;
    return;
  }
  const mat = w.terrain.materialAt(x, z, y);
  const kind = DUG_RES[mat];
  if (kind && u.carryN > 0 && (u.carry !== kind || u.carryN >= carryCap(kind))) {
    releaseTask(g, u);
    u.think = 0;
    return;
  }
  if (t.phase === 0) {
    if (!u.path && !u.seg) {
      if (inBoreReach(u, x, y, z)) {
        t.phase = 1;
        t.timer = 0;
        return;
      }
      if (!goTo(g, u, g.nav.boreCells(x, y, z))) {
        w.boreBad.set(cell, g.time + 6);
        releaseTask(g, u);
        u.think = 0.3;
        return;
      }
    }
    walk(g.nav, u, dt, g.laneFn);
    return;
  }
  t.timer += dt;
  u.work += dt;
  faceTo(u, x + 0.5, z + 0.5, dt);
  // Working rock out from under a roof is slower than digging it from above.
  if (t.timer < DIG_TIME[mat] * 1.2) return;
  const depth = w.terrain.depthOf(x, y, z);
  const got = w.bore(cell);
  let n = 0;
  if (got >= 0) {
    const res = DUG_RES[got];
    if (res) load(g, u, res, (n = yieldOf()), true);
    g.stats.dug++;
  }
  w.ev({ t: 'dug', x: x + 0.5, y: y + 0.5, z: z + 0.5, n: got, a: n });
  releaseTask(g, u);
  u.think = 0;
}

/** Find a free spot near the beacon to wait out a raid (or to stand guard by default). */
function homeSpot(g: Game, u: Unit, ring: number): number {
  const cells = g.nav.beaconCells(ring, false);
  if (cells.length === 0) return -1;
  // Spread the crew around the ring deterministically.
  return cells[(u.id * 7) % cells.length];
}

/**
 * Where to go to shelter: a cell before the beacon's door, to go in at. If that side is built up, any
 * cell against the tower's foot (they are let in there), and failing that the ground about it.
 */
function shelterSpot(g: Game, u: Unit): number {
  const door = g.nav.doorCells();
  if (door.length > 0) return door[u.id % door.length];
  const foot = homeSpot(g, u, 1);
  return foot >= 0 ? foot : homeSpot(g, u, 2);
}

function tickGoto(g: Game, u: Unit, t: Extract<NonNullable<Unit['task']>, { t: 'goto' }>, dt: number): void {
  if (!u.path && !u.seg && u.cell !== t.cell) {
    u.repath -= dt;
    if (u.repath > 0) return;
    if (!goTo(g, u, [t.cell])) {
      // Can't get there: go as near as the ground allows.
      const near = g.nav.nearestStandable(cellX(t.cell), cellY(t.cell), cellZ(t.cell), 3);
      if (near < 0 || near === t.cell || !goTo(g, u, [near])) {
        u.repath = 2.5;
        if (!t.shelter) {
          u.task = null;
          u.think = 0.5;
        }
        return;
      }
      t.cell = near;
    }
  }
  const r = walk(g.nav, u, dt, g.laneFn);
  if (r !== ARRIVED) return;
  if (u.cell !== t.cell) return; // path was cut short; try again next tick
  if (!t.shelter && u.seat === t.cell) {
    // At the seat: pull up the stool and sit facing the circle - at the outer side of the cell, to leave room for everybody's legs.
    u.sat = true;
    const mid = g.seatFaces(u.seat);
    u.ox = mid ? Math.sign(cellX(u.cell) - mid.cx) * 0.27 : 0;
    u.oz = mid ? Math.sign(cellZ(u.cell) - mid.cz) * 0.27 : 0;
    u.x = cellX(u.cell) + 0.5 + u.ox;
    u.z = cellZ(u.cell) + 0.5 + u.oz;
    u.task = null;
    u.idle = true;
    return;
  }
  u.idle = t.shelter;
  if (t.shelter) {
    // At the tower's foot: in at the door, and out of reach of what comes ashore. Stays until the all-clear.
    if (g.nav.byBeacon(u.cell) && g.world.beacon.hp > 0) {
      u.inside = true;
      g.world.ev({ t: 'sheltered', id: u.id, x: u.x, y: u.y, z: u.z });
    }
    return;
  }
  t.hold -= dt;
  if (t.hold <= 0) {
    u.task = null;
    u.think = 0;
  }
}

// ---- fighters -------------------------------------------------------------------------------------

/** How far an archer leans towards the mark to shoot, and how far out over the edge of what they stand on: past the face of the wall below. */
const LEAN = 0.45;
const LEAN_OUT = 0.14;
/** The eight ways to lean out over an edge: the four sides first, then the corners. */
const LEAN_DIRS: readonly (readonly [number, number])[] = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
const AIM = { x: 0, z: 0 };

/** How one who shoots has a line to a mark: not at all, in plain sight, or only by leaning out over the edge they stand on. */
const SIGHT_NONE = 0, SIGHT_OPEN = 1, SIGHT_OVER = 2;

/**
 * Where one who shoots looses from to hit `e`: at eye height, leaned towards the mark - or, when the
 * wall they stand on is in the way of that (a raider at its foot, or along it), leaned out over the
 * edge on the mark's side, just past the wall's face, with a clear line down. The place is left in
 * `AIM`, and the answer says which of the two it is - or that there is no clear line from where they stand.
 */
function aimFrom(g: Game, u: Unit, e: Unit, eyeY: number): number {
  const ex = e.x - u.x, ez = e.z - u.z;
  const ty = e.y + UNITS[e.kind].height * 0.6;
  const lean = LEAN / Math.max(0.5, Math.hypot(ex, ez));
  AIM.x = u.x + ex * lean;
  AIM.z = u.z + ez * lean;
  if (g.nav.los(AIM.x, eyeY, AIM.z, e.x, ty, e.z)) return SIGHT_OPEN;
  // Leaning out only helps against what is below.
  if (e.y > u.y - 1) return SIGHT_NONE;
  const w = g.world;
  const cx = Math.floor(u.x), cz = Math.floor(u.z), ey = Math.floor(eyeY);
  let done = 0;
  for (let n = 0; n < LEAN_DIRS.length; n++) {
    // The side most towards the mark first.
    let best = -1;
    let most = -1e9;
    for (let i = 0; i < LEAN_DIRS.length; i++) {
      if (done & (1 << i)) continue;
      const d = (LEAN_DIRS[i][0] * ex + LEAN_DIRS[i][1] * ez) / (i < 4 ? 1 : Math.SQRT2);
      if (d > most) {
        most = d;
        best = i;
      }
    }
    done |= 1 << best;
    // (Nobody leans away from the mark to hit it.)
    if (most < 0) break;
    const dx = LEAN_DIRS[best][0], dz = LEAN_DIRS[best][1];
    const ox = dx === 0 ? u.x : dx > 0 ? cx + 1 + LEAN_OUT : cx - LEAN_OUT;
    const oz = dz === 0 ? u.z : dz > 0 ? cz + 1 + LEAN_OUT : cz - LEAN_OUT;
    // Out over open air, not into the stone beside them.
    if (w.opaque(Math.floor(ox), ey, Math.floor(oz))) continue;
    if (!g.nav.los(ox, eyeY, oz, e.x, ty, e.z)) continue;
    AIM.x = ox;
    AIM.z = oz;
    return SIGHT_OVER;
  }
  AIM.x = u.x + ex * lean;
  AIM.z = u.z + ez * lean;
  return SIGHT_NONE;
}

function tickFighter(g: Game, u: Unit, dt: number): void {
  u.cd -= dt;
  u.idle = false;
  if (!isFighter(u.role)) return;
  const F = FIGHT[u.role];
  // Two of the trades shoot (the arbalist seldom and hard, the archer often); two fight hand to hand.
  const shoots = F.range > 0;
  const t = u.task;
  if (t && t.t !== 'goto') releaseTask(g, u);

  // Look for something to fight.
  u.think -= dt;
  let tgt = u.target ? g.byId.get(u.target) : undefined;
  if (tgt && (!tgt.alive || tgt.team !== 1)) {
    tgt = undefined;
    u.target = 0;
    u.forced = false;
  }
  const eyeY = u.y + 0.95;
  let range = F.range;
  if (shoots && g.night && g.hasBrazierNear(u.x, u.y, u.z)) range += 2.5;
  if (u.think <= 0) {
    u.think = 0.28 + g.rand() * 0.1;
    if (!u.forced) {
      if (shoots) {
        // The nearest in plain sight - and with nobody in plain sight, the nearest of those under the wall, who are
        // only to be hit by leaning out over its edge. (So whatever comes on in the open is shot at as it always was,
        // and those at the foot of the wall are shot at as well, not instead.)
        let best: Unit | null = null;
        let bd = 1e9;
        let under: Unit | null = null;
        let ud = 1e9;
        g.forNear(1, u.x, u.z, range + 4, (e, d2) => {
          if (e.spawnT > 0.5) return;
          const up = u.y - e.y;
          const r = range + Math.min(4, Math.max(0, up) * 0.8);
          const d = Math.sqrt(d2 + up * up);
          if (d > r || d >= bd) return;
          const sight = aimFrom(g, u, e, eyeY);
          if (sight === SIGHT_OPEN) {
            bd = d;
            best = e;
          } else if (sight === SIGHT_OVER && d < ud) {
            ud = d;
            under = e;
          }
        });
        tgt = best ?? under ?? undefined;
      } else {
        const cx = u.station >= 0 ? cellX(u.station) + 0.5 : u.x;
        const cz = u.station >= 0 ? cellZ(u.station) + 0.5 : u.z;
        const near = g.nearest(1, u.x, u.y, u.z, F.aggro, 3);
        tgt = near && Math.hypot(near.x - cx, near.z - cz) <= F.leash ? near : undefined;
      }
      u.target = tgt ? tgt.id : 0;
    }
  }

  // An explicit move order comes first for those who fight hand to hand; those who shoot do so on the way if they can.
  if (t && t.t === 'goto') {
    if (!shoots || !tgt) {
      tickGoto(g, u, t, dt);
      if (u.task === null || (u.cell === t.cell && !u.seg)) {
        u.task = null;
        u.station = u.cell;
      }
      if (u.task) return;
    }
  }

  if (tgt) {
    const dx = tgt.x - u.x;
    const dz = tgt.z - u.z;
    const flat = Math.hypot(dx, dz);
    const dy = tgt.y - u.y;
    if (shoots) {
      if (u.seg) {
        walk(g.nav, u, dt, g.laneFn);
        return;
      }
      faceTo(u, tgt.x, tgt.z, dt);
      if (u.cd <= 0) {
        // The arrow leaves from where they sighted: leaned towards the mark, or out over the edge of the wall
        // for one at its foot. (It used to leave from the middle of their cell, and struck the wall top on the way down.)
        if (aimFrom(g, u, tgt, eyeY) === SIGHT_NONE) {
          // No clear line any more: hold the arrow, and look for another mark unless this one was pointed out.
          u.cd = 0.2;
          if (!u.forced) {
            u.target = 0;
            u.think = 0;
          }
          return;
        }
        const ax = AIM.x, az = AIM.z;
        const bolt = u.role === 'arbalist';
        u.cd = F.cd * (0.9 + g.rand() * 0.2);
        u.swing = bolt ? 0.5 : 0.35;
        const dist = Math.hypot(flat, dy);
        const T = dist / F.speed;
        const h = UNITS[tgt.kind].height * 0.55;
        g.shoot(bolt ? PK_QUARREL : PK_ARROW, 0, ax, eyeY, az, tgt.x + tgt.vx * T * 0.9, tgt.y + h, tgt.z + tgt.vz * T * 0.9, T, F.dmg, F.knock, 0);
        g.world.ev({ t: 'fire', x: ax, y: eyeY, z: az, kind: bolt ? 'quarrel' : 'arrow' });
      }
      return;
    }
    // hand to hand: the halberd reaches over a comrade's shoulder, the sword only to arm's length
    const reach = F.reach + UNITS[tgt.kind].radius;
    if (flat <= reach && Math.abs(dy) <= 1.4) {
      if (u.seg) {
        walk(g.nav, u, dt, g.laneFn);
        return;
      }
      u.path = null;
      faceTo(u, tgt.x, tgt.z, dt);
      if (u.cd <= 0) {
        u.cd = F.cd;
        u.swing = u.role === 'halberdier' ? 0.4 : 0.3;
        const inv = 1 / Math.max(flat, 0.2);
        g.hurt(tgt, F.dmg, dx * inv * F.knock, 1, dz * inv * F.knock);
        g.world.ev({ t: 'melee', x: tgt.x, y: tgt.y + 0.6, z: tgt.z, a: u.role === 'halberdier' ? 2 : 0 });
      }
      return;
    }
    u.repath -= dt;
    if (!u.seg && (u.repath <= 0 || !u.path)) {
      u.repath = 0.55;
      const goals = g.nav.besideColumn(Math.floor(tgt.x), Math.floor(tgt.z), cellY(tgt.cell), true);
      if (goals.length === 0 || !goTo(g, u, goals)) {
        if (!u.forced) u.target = 0;
        u.think = 0.8;
      }
    }
    walk(g.nav, u, dt, g.laneFn);
    return;
  }

  // One who shoots, and whom nobody has posted, looks for a place on top of the walls.
  if (shoots && !u.posted) {
    u.postT -= dt;
    if (u.postT <= 0) {
      u.postT = 3 + g.rand() * 2;
      const post = g.pickBattlement(u);
      if (post >= 0 && post !== u.station) {
        u.station = post;
        u.path = null;
      }
    }
  }

  // Nothing to fight: go back to the post.
  if (u.station < 0 || !g.nav.standableCell(u.station)) {
    u.station = homeSpot(g, u, 3);
    if (u.station < 0) return;
  }
  if (u.cell !== u.station || u.seg) {
    if (!u.path && !u.seg) {
      u.repath -= dt;
      if (u.repath <= 0) {
        u.repath = 1.5;
        if (!goTo(g, u, [u.station])) {
          const near = g.nav.nearestStandable(cellX(u.station), cellY(u.station), cellZ(u.station), 2);
          if (near >= 0 && near !== u.station && goTo(g, u, [near])) u.station = near;
          else u.station = u.cell;
        }
      }
    }
    walk(g.nav, u, dt, g.laneFn);
  } else u.idle = true;
}

// ---- entry point ----------------------------------------------------------------------------------

export function tickCrew(g: Game, u: Unit, dt: number): void {
  if (u.inside) {
    // In the tower. Out again at the all-clear - or at once for a weapon that has come free, if this one is of the watch.
    const forArms = isFighter(u.role) && !u.kit && g.res[WEAPON_OF[u.role]] > 0;
    if (g.sheltering && !forArms && g.world.beacon.hp > 0) {
      u.idle = true;
      u.hurt = 0;
      return;
    }
    u.inside = false;
    g.world.ev({ t: 'unsheltered', id: u.id, x: u.x, y: u.y, z: u.z });
  }
  // The watch's clothes come off when the weapon is hung back on a rack (or was let go of): not before.
  if (u.garb !== 0 && !u.armed && !(u.carryN > 0 && u.carry !== null && WEAPONS.includes(u.carry))) u.garb = 0;
  // A fighter fights once the arms are in hand; until then they work, and shelter, like the rest.
  if (fights(u)) {
    tickFighter(g, u, dt);
    return;
  }
  u.cd -= dt;
  let t = u.task;

  // Whoever was sitting and is not on the seat any more (shoved off it, or the ground went) is up again.
  if (u.sat && (u.cell !== u.seat || g.sheltering)) {
    u.sat = false;
    u.seat = -1;
  }

  // A raider within arm's reach: stand and hit back with whatever is in hand.
  if (g.enemies > 0 && !u.seg) {
    const foe = g.nearest(1, u.x, u.y, u.z, 1.45, 1.3);
    if (foe && !foe.rag && foe.spawnT <= 0.5) {
      faceTo(u, foe.x, foe.z, dt);
      u.idle = false;
      u.sat = false;
      u.seat = -1;
      if (u.cd <= 0) {
        u.cd = UNITS.worker.cd;
        u.swing = 0.3;
        const dx = foe.x - u.x;
        const dz = foe.z - u.z;
        const inv = 1 / Math.max(0.2, Math.hypot(dx, dz));
        g.hurt(foe, UNITS.worker.dmg, dx * inv, 0.5, dz * inv);
        g.world.ev({ t: 'melee', x: foe.x, y: foe.y + 0.6, z: foe.z, a: 0 });
      }
      return;
    }
  }

  // Walk after walk has found no way: can this one still get home at all? If not, they climb out.
  if (t && t.t === 'escape') {
    tickEscape(g, u, t, dt);
    return;
  }
  if (u.lost >= LOST_TRIES && !u.seg) {
    // (Looked into once per run of failures, and not again for a good while if walking home is possible.)
    u.lost = -4 * LOST_TRIES;
    if (climbOut(g, u)) return;
  }

  // A guard or an archer whose weapon hangs on a rack goes for it first, bell or no bell: the watch
  // is short without them. Whatever they were carrying is set down where they stand.
  if (g.sheltering && !u.seg && !(t && t.t === 'arm') && isFighter(u.role) && !u.kit && g.res[WEAPON_OF[u.role]] > 0) {
    releaseTask(g, u);
    if (u.carryN > 0 && u.carry) {
      g.dropLoose(cellX(u.cell), cellY(u.cell), cellZ(u.cell), u.carry, u.carryN);
      u.carry = null;
      u.carryN = 0;
      u.spoil = false;
      u.issued = false;
      g.world.costVersion++;
    }
    pickArm(g, u);
    t = u.task;
  }
  // By day too the arms come first, once a rack has some that nobody else is on the way to: what they were about
  // is let go, and what they carry is taken to a store on the way. (An errand the keeper sent them on is finished
  // first.) So the watch is as quick to arm as it was when one who waited only built and carried. As with the
  // bell, the walk they were on ends with the step under way, and the way on is found from where it lands.
  if (!g.sheltering && t && t.t !== 'arm' && t.t !== 'deposit' && t.t !== 'goto' && !u.kit && armsFree(g, u)) {
    releaseTask(g, u);
    if (u.carryN > 0) u.task = { t: 'deposit' };
    else pickArm(g, u);
    t = u.task;
  }

  // Shelter: everyone who is not a fighter goes to the beacon and waits. The bell is obeyed at once: whatever
  // they were about is let go where they stand, and the walk they were on ends with the step under way - the
  // way back is found from the cell that step lands in, not from the far end of the old errand.
  if (g.sheltering && !(t && t.t === 'arm')) {
    if (!t || t.t !== 'goto' || !t.shelter) {
      releaseTask(g, u);
      const spot = shelterSpot(g, u);
      if (spot < 0) {
        if (u.seg) walk(g.nav, u, dt, g.laneFn);
        return;
      }
      u.task = t = { t: 'goto', cell: spot, hold: 0, shelter: true };
      u.repath = 0;
    }
  } else if (t && t.t === 'goto' && t.shelter) {
    // The all-clear is as quick: nobody walks on to the beacon first.
    u.task = t = null;
    u.path = null;
    u.think = g.rand() * 0.3;
  }

  if (!t) {
    if (u.seg) {
      // Nothing to walk to any more: the step under way is the last of it.
      u.path = null;
      walk(g.nav, u, dt, g.laneFn);
      return;
    }
    if (u.sat) {
      // Sitting: turned to the others in the circle, until there is work.
      const f = g.seatFaces(u.seat);
      if (f) faceTo(u, f.cx + 0.5, f.cz + 0.5, dt);
      else {
        u.sat = false;
        u.seat = -1;
      }
    }
    u.think -= dt;
    if (u.think > 0) {
      u.idle = true;
      return;
    }
    u.think = 0.4 + g.rand() * 0.25;
    chooseTask(g, u);
    t = u.task;
    if (!t) {
      u.idle = true;
      // Nothing to do at all: off to a seat by the beacon (with empty hands; a guard without a blade stands by).
      if (!u.sat && u.job === JOB_IDLE && !isFighter(u.role) && u.carryN === 0 && !u.kit) {
        if (u.seat < 0 || !g.seatFaces(u.seat)) u.seat = g.freeSeat(u);
        if (u.seat >= 0) {
          u.task = { t: 'goto', cell: u.seat, hold: 0, shelter: false };
          u.repath = 0;
        }
      }
      return;
    }
    if (u.sat || u.seat >= 0) {
      u.sat = false;
      u.seat = -1;
    }
  }
  u.idle = false;
  switch (t.t) {
    case 'build':
      tickBuild(g, u, t, dt);
      break;
    case 'gather':
      tickGather(g, u, t, dt);
      break;
    case 'dig':
      tickDig(g, u, t, dt);
      break;
    case 'bore':
      tickBore(g, u, t, dt);
      break;
    case 'demolish':
      tickDemolish(g, u, t, dt);
      break;
    case 'craft':
      tickCraft(g, u, t, dt);
      break;
    case 'arm':
      tickArm(g, u, dt);
      break;
    case 'stoke':
      tickStoke(g, u, t, dt);
      break;
    case 'goto':
      tickGoto(g, u, t, dt);
      break;
    case 'haul':
      tickHaul(g, u, t, dt);
      break;
    case 'collect':
      tickCollect(g, u, t, dt);
      break;
    case 'deposit':
      if (!haulHome(g, u, dt)) u.task = null;
      break;
  }
}

export { colOf };
