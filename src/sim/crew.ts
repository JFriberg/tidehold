import {
  BT, BLOCKS, RECIPES, SPEND, GATHER_TIME, DIG_TIME, DUG_RES, NODE_RES, NODE_YIELD, GUARD, ARCHER, UNITS, MAP, F_SOLID_P, M_ORE, M_BRIM,
  carryCap, dugYield, sizeOf, idx, colOf, cellX, cellY, cellZ, type Cost, type NodeKind, type ResKind, type Role, type SpendKind,
} from './config';
import type { Game } from './game';
import { PK_ARROW } from './game';
import type { Block, Loose, ResNode } from './world';
import type { Debris } from './physics';
import { walk, faceTo, ARRIVED, BLOCKED, type Unit } from './units';
import { hash2 } from './rng';

const TP = { x: 0, y: 0, z: 0 };
const TQ = { x: 0, y: 0, z: 0, w: 1 };

/** If a block costs exactly one unit of one material, the crew carries that material loose (several at a time). */
export function singleRes(c: Cost): SpendKind | null {
  let kind: SpendKind | null = null;
  let n = 0;
  for (const k of SPEND) {
    const v = c[k] ?? 0;
    if (v) {
      n += v;
      kind = k;
    }
  }
  return n === 1 ? kind : null;
}

/** Does it cost nothing at all? (Filling a hole does: the earth for it lies everywhere.) */
function isFree(c: Cost): boolean {
  for (const k of SPEND) if (c[k]) return false;
  return true;
}

/** How much one cell of ground gives: more the deeper it lay, and always the same for the same cell. */
function yieldOf(g: Game, x: number, y: number, z: number, depth: number): number {
  return dugYield(depth, hash2(idx(x, y, z), 7919, g.seed));
}

/** Put what was just got into the basket; what will not fit is left lying at the unit's feet. */
function load(g: Game, u: Unit, kind: ResKind, n: number, spoil: boolean): void {
  const take = Math.min(n, Math.max(0, carryCap(kind) - u.carryN));
  if (take > 0) {
    u.carry = kind;
    u.carryN += take;
    u.spoil = spoil;
  }
  if (n > take) g.dropLoose(cellX(u.cell), cellY(u.cell), cellZ(u.cell), kind, n - take);
}

/** What each trade works on by itself. Builders and crafters lend a hand where it is needed. */
const NODES_OF: Record<Role, NodeKind[]> = {
  builder: [], crafter: [], woodcutter: ['tree'], forager: ['flax'], quarrier: ['rock'], miner: ['ore', 'brim'], guard: [], archer: [],
};
/** What each trade picks up off the ground by itself when it lies loose and a store has room (builders and crafters fetch anything). */
const HAULS: Record<Role, ResKind[]> = {
  builder: [], crafter: [], woodcutter: ['logs'], forager: ['flax'], quarrier: ['gravel', 'stone'], miner: ['ore', 'brim'], guard: [], archer: [],
};
/** What lies where it fell that each trade goes and fetches by itself: logs, and blocks that came off a wall. */
const COLLECTS: Record<Role, ResKind[]> = {
  builder: ['stone', 'wood', 'logs'], crafter: ['logs', 'stone', 'wood'], woodcutter: ['logs'], forager: [], quarrier: ['stone'], miner: [], guard: [], archer: [],
};
/** Trades that take up the spade when ground is marked for digging. */
const DIGS: Record<Role, boolean> = {
  builder: true, crafter: true, woodcutter: false, forager: false, quarrier: true, miner: true, guard: false, archer: false,
};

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
    return false;
  }
  u.path = path;
  u.pi = 0;
  return true;
}

/** Set down what is being carried in the store the unit stands beside. Returns false if some of it would not fit. */
function unload(g: Game, u: Unit): boolean {
  if (u.kit) {
    // (A lamp that was being moved and has nowhere to go is taken apart: its materials go back in the stores.)
    g.refund(BLOCKS[u.kit].cost, u.x, u.z);
    u.kit = BT.None;
    u.kitHp = 0;
    g.world.costVersion++;
  }
  if (u.carry && u.carryN > 0) {
    const s = g.storeBeside(u, u.carry, true);
    let put = s === undefined ? 0 : g.putIn(s, u.carry, u.carryN);
    if (put === 0 && g.atCamp(u) && g.roomFor(u.carry) <= 0) {
      // No store has room for it. A load already in hand is set down on the ground at the camp, so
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
  }
  return u.carryN === 0;
}

/**
 * Carry the load to the nearest store with room and set it down. Returns true while the unit is
 * still on its way (or has more to put down), false when the task is over one way or the other.
 */
function haulHome(g: Game, u: Unit, dt: number): boolean {
  if (u.carryN <= 0 && !u.kit) return false;
  if (!u.path && !u.seg) {
    let goals = u.carry && u.carryN > 0 ? g.dropGoals(u.carry) : g.nav.dropCells();
    if (goals.length === 0 && u.carry) {
      if (u.spoil) {
        // What comes out of a digging and has nowhere to go is tipped out where the digger stands, and
        // the digging goes on: gravel, ore and brimstone lie there until a store has room.
        g.spilled(u.carry, u.carryN);
        g.dropLoose(cellX(u.cell), cellY(u.cell), cellZ(u.cell), u.carry, u.carryN);
        g.world.ev({ t: 'spill', x: u.x, y: u.y + 0.6, z: u.z });
        u.carry = null;
        u.carryN = 0;
        u.spoil = false;
        return false;
      }
      g.noRoom(u.carry);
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
  const n = sizeOf(b.type);
  const ux = cellX(u.cell), uy = cellY(u.cell), uz = cellZ(u.cell);
  // How far outside the square of cells it stands on.
  const dx = Math.max(b.x - ux, 0, ux - (b.x + n - 1));
  const dz = Math.max(b.z - uz, 0, uz - (b.z + n - 1));
  if (dx > 1 || dz > 1 || (dx === 0 && dz === 0)) return false;
  const dy = b.y - uy;
  return dy >= -1 && dy <= 2;
}

/** Is the unit standing next to this piece, about level with its foot? */
function besideBlock(u: Unit, b: Block): boolean {
  const n = sizeOf(b.type);
  const ux = cellX(u.cell), uy = cellY(u.cell), uz = cellZ(u.cell);
  return ux >= b.x - 1 && ux <= b.x + n && uz >= b.z - 1 && uz <= b.z + n && Math.abs(uy - b.y) <= 1;
}

function beside(u: Unit, x: number, z: number, y: number): boolean {
  const ux = cellX(u.cell), uy = cellY(u.cell), uz = cellZ(u.cell);
  return Math.abs(x - ux) <= 1 && Math.abs(z - uz) <= 1 && Math.abs(uy - y) <= 1;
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

// ---- choosing work --------------------------------------------------------------------------------

function pickBuild(g: Game, u: Unit): boolean {
  const w = g.world;
  if (w.blueprints.size === 0) return false;
  const now = g.time;
  const carrying = u.carryN > 0 ? u.carry : null;
  let best: Block | null = null;
  let bestScore = 1e9;
  let short: Cost | null = null;
  for (const id of w.blueprints) {
    const b = w.blocks[id]!;
    if (b.badUntil > now || b.waitUntil > now) continue;
    if (b.claimed && b.claimed !== u.id && claimAlive(g, b)) continue;
    const def = BLOCKS[b.type];
    let ok: boolean;
    if (b.from) ok = !u.kit && !carrying; // the new place of a lamp: someone with free hands goes and fetches the lamp
    else if (u.kit) ok = u.kit === b.type;
    else if (carrying) ok = singleRes(def.cost) === carrying;
    else {
      ok = g.canAfford(def.cost);
      if (!ok && !short) short = def.cost;
    }
    if (!ok) continue;
    const score = Math.abs(b.x + 0.5 - u.x) + Math.abs(b.z + 0.5 - u.z) + Math.max(0, b.y - u.y) * 2 + (b.y - u.y) * 0.4;
    if (score >= bestScore) continue;
    if (!w.canBuildNow(b)) continue;
    best = b;
    bestScore = score;
  }
  if (!best) {
    if (short) g.shortage(short);
    return false;
  }
  best.claimed = u.id;
  // What costs nothing needs no fetching; a lamp that is to be moved is fetched from where it stands (phase 3).
  u.task = { t: 'build', bp: best.id, phase: best.from ? 3 : carrying || u.kit || isFree(BLOCKS[best.type].cost) ? 1 : 0, timer: 0 };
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
 * Take up the nearest marked column. What comes out of rock goes into the basket, and a basket holds
 * one kind of thing: someone already carrying gravel takes no column of ore. Soil goes in no basket.
 */
function pickDig(g: Game, u: Unit, lodeOnly = false): boolean {
  const w = g.world;
  if (w.digSet.size === 0) return false;
  const t = w.terrain;
  const ux = Math.floor(u.x), uz = Math.floor(u.z);
  const carrying = u.carryN > 0 ? u.carry : null;
  for (let attempt = 0; attempt < 3; attempt++) {
    let best = -1;
    let bestD = 1e9;
    for (const c of w.digSet) {
      if (w.digBad[c] > g.time) continue;
      const x = c % MAP;
      const z = (c / MAP) | 0;
      const claim = w.digClaim[c];
      if (claim && claim !== u.id) {
        const o = g.byId.get(claim);
        if (o && o.alive && o.task && o.task.t === 'dig' && o.task.col === c) continue;
      }
      if (!w.canDig(x, z)) continue;
      const top = t.topMaterial(x, z);
      if (lodeOnly && top !== M_ORE && top !== M_BRIM) continue;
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
      // Digging this now would leave a hole nobody could climb out of.
      w.digBad[best] = g.time + 6;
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
function hasRoom(g: Game, kind: ResKind, quiet = false): boolean {
  if (g.roomFor(kind) > 0) return true;
  if (!quiet) g.noRoom(kind);
  return false;
}

/**
 * Take up the nearest cell marked for mining that can be got at. A mine is dug from its open end
 * inwards: a marked cell deep in the rock has to wait until the ones before it are out.
 */
function pickBore(g: Game, u: Unit, lodeOnly = false): boolean {
  const w = g.world;
  if (w.boreSet.size === 0) return false;
  const t = w.terrain;
  const ux = cellX(u.cell), uy = cellY(u.cell), uz = cellZ(u.cell);
  const carrying = u.carryN > 0 ? u.carry : null;
  const cand: { cell: number; d: number }[] = [];
  let stale: number[] | null = null;
  for (const cell of w.boreSet) {
    if ((w.boreBad.get(cell) ?? 0) > g.time) continue;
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
    if (lodeOnly && mat !== M_ORE && mat !== M_BRIM) continue;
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
function pickHaul(g: Game, u: Unit, kinds: readonly ResKind[] | null): boolean {
  const w = g.world;
  let heap: Loose | null = null;
  let pile: Block | null = null;
  let bd = 1e9;
  if (w.loose.size) {
    const room = new Map<ResKind, boolean>();
    for (const p of w.loose.values()) {
      if (p.badUntil > g.time || (kinds && !kinds.includes(p.kind))) continue;
      if (p.claim && p.claim !== u.id) {
        const o = g.byId.get(p.claim);
        if (o && o.alive && o.task && o.task.t === 'haul' && o.task.loose === p.id) continue;
      }
      let ok = room.get(p.kind);
      if (ok === undefined) room.set(p.kind, (ok = g.roomFor(p.kind) > 0));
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
      if (!b.want || !b.store || b.store === b.want || b.stock <= 0 || b.badUntil > g.time) continue;
      if (g.roomFor(b.store) <= 0) continue;
      const d = Math.abs(b.x + 1 - u.x) + Math.abs(b.z + 1 - u.z) + 4;
      if (d < bd) {
        bd = d;
        pile = b;
        heap = null;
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
function pickCollect(g: Game, u: Unit, kinds: readonly ResKind[]): boolean {
  const ph = g.phys;
  if (ph.kept === 0 || kinds.length === 0) return false;
  const carrying = u.carryN > 0 ? u.carry : null;
  let best: Debris | null = null;
  let bd = 1e9;
  const room = new Map<ResKind, boolean>();
  for (const d of ph.debris) {
    if (!d.keep || !d.res || d.rest < 0.5 || d.wet || d.badUntil > g.time || !kinds.includes(d.res)) continue;
    if (carrying && d.res !== carrying) continue;
    if (d.claim && d.claim !== u.id) {
      const o = g.byId.get(d.claim);
      if (o && o.alive && o.task && o.task.t === 'collect' && o.task.piece === d.id) continue;
    }
    let ok = room.get(d.res);
    if (ok === undefined) room.set(d.res, (ok = g.roomFor(d.res) > 0));
    if (!ok) continue;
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

function pickGather(g: Game, u: Unit, kinds: readonly NodeKind[], quiet = false): boolean {
  if (kinds.length === 0) return false;
  kinds = kinds.filter((k) => hasRoom(g, NODE_RES[k], quiet));
  if (kinds.length === 0) return false;
  const w = g.world;
  let best: ResNode | null = null;
  const last = u.lastNode ? w.nodes[u.lastNode] : undefined;
  if (last && last.alive && kinds.includes(last.kind) && last.amount > 0 && last.users < 2 && last.badUntil <= g.time) best = last;
  if (!best) {
    let bestD = 1e9;
    for (const n of w.nodes) {
      if (!n || !kinds.includes(n.kind) || n.amount <= 0 || n.users >= 2 || n.badUntil > g.time) continue;
      const d = Math.abs(n.x + 0.5 - u.x) + Math.abs(n.z + 0.5 - u.z) + n.users * 3;
      if (d < bestD) {
        bestD = d;
        best = n;
      }
    }
  }
  if (!best) return false;
  u.lastNode = best.id;
  u.task = { t: 'gather', node: best.id, phase: 0, timer: 0 };
  u.path = null;
  return true;
}

/** How much of each made thing is a comfortable store; a workshop whose stock is furthest below it comes first. */
const COMFORT: Partial<Record<ResKind, number>> = { wood: 50, rope: 6, iron: 8 };

/** How well stocked the stores are with what this workshop makes, counting what the blueprints still want. */
function stocked(g: Game, type: number): number {
  const r = RECIPES[type];
  if (!r) return 1e9;
  const need = g.blueprintNeed();
  return (g.res[r.out] - (need[r.out as keyof typeof need] ?? 0)) / (COMFORT[r.out] ?? 20);
}

/** Go and work at a workshop that has something to work on and nobody at it: the one whose goods are shortest, then the nearest. */
function pickCraft(g: Game, u: Unit): boolean {
  const w = g.world;
  if (w.workshops.size === 0) return false;
  let best: Block | null = null;
  let bestD = 1e9;
  for (const id of w.workshops) {
    const b = w.blocks[id]!;
    if (b.demolish || b.badUntil > g.time) continue;
    if (b.claimed && b.claimed !== u.id && claimAlive(g, b)) continue;
    if (!g.canCraft(b.type)) continue;
    const d = stocked(g, b.type) * 1000 + Math.abs(b.x + 0.5 - u.x) + Math.abs(b.z + 0.5 - u.z);
    if (d < bestD) {
      bestD = d;
      best = b;
    }
  }
  if (!best) return false;
  best.claimed = u.id;
  u.task = { t: 'craft', block: best.id, phase: 0, timer: 0 };
  u.path = null;
  return true;
}

/** Is there another workshop, free and with work, whose goods are clearly shorter than this one's? */
function neededElsewhere(g: Game, u: Unit, here: Block): boolean {
  const w = g.world;
  const mine = stocked(g, here.type);
  for (const id of w.workshops) {
    const b = w.blocks[id]!;
    if (b === here || b.type === here.type || b.demolish || b.badUntil > g.time) continue;
    if (b.claimed && b.claimed !== u.id && claimAlive(g, b)) continue;
    if (g.canCraft(b.type) && stocked(g, b.type) < mine - 0.25) return true;
  }
  return false;
}

/** With nothing of its own to do, a builder or crafter goes after whichever of timber and stone is shorter. */
function lendHand(g: Game, u: Unit): boolean {
  const wood = g.res.wood + g.res.logs * 3;
  const stone = g.res.stone + g.res.gravel * 0.4;
  if (Math.min(wood, stone) >= 80) return false;
  const first: NodeKind = wood <= stone ? 'tree' : 'rock';
  return pickGather(g, u, [first], true) || pickGather(g, u, [first === 'tree' ? 'rock' : 'tree'], true);
}

function chooseTask(g: Game, u: Unit): void {
  const role = u.role;
  const hands = role === 'builder' || role === 'crafter';
  if (u.kit) {
    if (!pickBuild(g, u)) u.task = { t: 'deposit' };
    return;
  }
  if (u.carryN > 0) {
    // Something in the basket: go on with work that uses it or adds to it, else take it home.
    if (hands && pickBuild(g, u)) return;
    if (u.carryN < carryCap(u.carry)) {
      // Only a basket that was filled by digging goes on digging: nobody digs with an armful of planks.
      if (u.spoil && DIGS[role] && (pickBore(g, u) || pickDig(g, u))) return;
      if (u.carry && COLLECTS[role].includes(u.carry) && pickCollect(g, u, [u.carry])) return;
      const same = NODES_OF[role].filter((k) => NODE_RES[k] === u.carry && NODE_YIELD[k] > 0);
      if (pickGather(g, u, same)) return;
    }
    u.task = { t: 'deposit' };
    return;
  }
  if (role === 'crafter' && pickCraft(g, u)) return;
  if (hands) {
    if (pickBuild(g, u)) return;
    if (pickDemolish(g, u)) return;
    if (pickBore(g, u) || pickDig(g, u)) return;
    if (role === 'builder' && pickCraft(g, u)) return;
    if (pickHaul(g, u, null)) return;
    if (pickCollect(g, u, COLLECTS[role])) return;
    lendHand(g, u);
    return;
  }
  // A miner goes for ore and brimstone first: what already lies cut on the ground, then a lode laid bare, then
  // whatever is marked to be mined or dug - a mine is an order - and only then the outcrops and vents.
  if (role === 'miner') {
    if (
      pickHaul(g, u, HAULS[role]) || pickBore(g, u, true) || pickDig(g, u, true) || pickBore(g, u) || pickDig(g, u) ||
      pickGather(g, u, NODES_OF[role]) || pickHaul(g, u, ['gravel'])
    ) return;
    pickBuild(g, u);
    return;
  }
  // The other trades: ground marked for digging is an order and comes first, then what they gather by themselves.
  // What lies about already - a heap, a felled tree's logs, a fallen block - is carried in before more is got.
  if (DIGS[role] && (pickBore(g, u) || pickDig(g, u))) return;
  if (pickHaul(g, u, HAULS[role])) return;
  if (pickCollect(g, u, COLLECTS[role])) return;
  if (pickGather(g, u, NODES_OF[role])) return;
  pickBuild(g, u);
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
        b.badUntil = g.time + 7;
        g.cannotReach();
        releaseTask(g, u);
        u.think = 0.3;
        return;
      }
    }
    walk(g.nav, u, dt, g.laneFn);
    return;
  }
  if (t.phase === 0) {
    const single = singleRes(def.cost);
    if (!u.path && !u.seg) {
      const kinds: SpendKind[] = single ? [single] : SPEND.filter((k) => def.cost[k]);
      const goals = g.fetchGoals(kinds);
      if (goals.length === 0) {
        releaseTask(g, u);
        g.shortage(def.cost);
        u.think = 1.5;
        return;
      }
      if (!goTo(g, u, goals)) {
        releaseTask(g, u);
        u.think = 1.5;
        return;
      }
    }
    const r = walk(g.nav, u, dt, g.laneFn);
    if (r === BLOCKED) return;
    if (r !== ARRIVED) return;
    if (single) {
      const cap = carryCap(single);
      let want = 1;
      for (const id of w.blueprints) {
        if (want >= cap) break;
        const o = w.blocks[id]!;
        if (o === b || singleRes(BLOCKS[o.type].cost) !== single) continue;
        if (Math.abs(o.x - b.x) + Math.abs(o.y - b.y) + Math.abs(o.z - b.z) > 7) continue;
        if (claimAlive(g, o)) continue;
        want++;
      }
      // It comes from the store they are standing at; if someone emptied that meanwhile, on to another.
      const store = g.storeBeside(u, single, false);
      const n = store === undefined ? 0 : g.takeOut(store, single, Math.min(want, cap));
      if (n <= 0) {
        u.path = null;
        if (g.res[single] <= 0) {
          releaseTask(g, u);
          g.shortage(def.cost);
          u.think = 1.5;
        }
        return;
      }
      u.carry = single;
      u.carryN = n;
    } else {
      if (!g.canAfford(def.cost)) {
        releaseTask(g, u);
        g.shortage(def.cost);
        u.think = 1.5;
        return;
      }
      // Something made of several materials is put together here; what this store lacks is brought from the others.
      g.pay(def.cost, u.x, u.z);
      u.kit = b.type;
      w.costVersion++;
    }
    w.ev({ t: 'pickup', id: u.id, x: u.x, y: u.y, z: u.z });
    t.phase = 1;
    u.path = null;
    return;
  }
  if (t.phase === 1) {
    if (!u.path && !u.seg) {
      if (inReach(u, b)) {
        t.phase = 2;
        t.timer = 0;
        return;
      }
      if (!goTo(g, u, g.nav.reachCells(b.x, b.y, b.z, sizeOf(b.type)))) {
        // A bridge is built from its own deck: a span that cannot be reached yet waits for the one before it.
        if (waitsForNeighbour(g, b)) b.waitUntil = g.time + 2.5;
        else {
          b.badUntil = g.time + 7;
          g.cannotReach();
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
  t.timer += dt;
  u.work += dt;
  faceTo(u, b.x + sizeOf(b.type) * 0.5, b.z + sizeOf(b.type) * 0.5, dt);
  if (t.timer < def.buildTime) return;
  if (!w.canBuildNow(b)) {
    releaseTask(g, u);
    u.think = 0.3;
    return;
  }
  if (def.flags & F_SOLID_P || b.type === BT.Earth) {
    // Nobody is walled in: whoever stands where it goes is asked to move first.
    for (const cell of w.cellsOf(b.type, b.x, b.y, b.z)) {
      if (!g.cellBusy(cell)) continue;
      g.nudgeFrom(cell);
      t.timer = def.buildTime - 0.35;
      return;
    }
  }
  if (b.type === BT.Earth) {
    // Not a block: the ground itself comes up.
    w.removeBlock(b, 'cancel');
    w.fillAt(b.x, b.z);
    w.ev({ t: 'filled', x: b.x + 0.5, y: b.y + 0.5, z: b.z + 0.5 });
  } else {
    // A lamp that was carried here keeps the knocks it had.
    w.finishBlock(b, u.kit ? u.kitHp : 0);
    g.stats.built++;
  }
  if (u.kit) {
    u.kit = BT.None;
    u.kitHp = 0;
    w.costVersion++;
  } else if (!isFree(def.cost)) {
    u.carryN--;
    if (u.carryN <= 0) u.carry = null;
  }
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
      if (beside(u, x, z, H)) {
        t.phase = 1;
        t.timer = 0;
        return;
      }
      if (!goTo(g, u, g.nav.besideColumn(x, z, H, true))) {
        w.digBad[t.col] = g.time + 8;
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
    w.digBad[t.col] = g.time + 6;
    g.pitNote();
    releaseTask(g, u);
    u.think = 0.2;
    return;
  }
  const depth = w.terrain.depthOf(x, H - 1, z);
  const got = w.dig(x, z);
  const left = Math.max(0, w.digMark[t.col] - 1);
  w.setDig(x, z, left);
  if (left > 0) w.digClaim[t.col] = u.id;
  let n = 0;
  if (got >= 0) {
    const res = DUG_RES[got];
    if (res) load(g, u, res, (n = yieldOf(g, x, H - 1, z, depth)), true);
    g.stats.dug++;
  }
  w.ev({ t: 'dug', x: x + 0.5, y: H - 0.5, z: z + 0.5, n: got, a: n });
  if (!w.digMark[t.col]) {
    releaseTask(g, u);
    u.think = 0;
  } else t.phase = 0;
}

/** Walk to goods that lie in the wrong place, take up a load of them, and carry it to a store. */
function tickHaul(g: Game, u: Unit, t: Extract<NonNullable<Unit['task']>, { t: 'haul' }>, dt: number): void {
  const w = g.world;
  const p = t.loose ? w.loose.get(t.loose) : undefined;
  const b = t.block ? w.blocks[t.block] : undefined;
  const kind = p ? p.kind : b && b.built && b.type === BT.Depot && b.want && b.store !== b.want ? b.store : null;
  const there = p ? p.n : b ? b.stock : 0;
  if (!kind || there <= 0 || (u.carryN > 0 && u.carry !== kind) || u.carryN >= carryCap(kind)) {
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
      g.phys.take(d);
      u.carry = kind;
      u.carryN++;
      u.spoil = false;
      g.stats.salvaged++;
      g.world.ev({ t: 'pickup', id: u.id, x: u.x, y: u.y + 1.0, z: u.z, n: 1, kind });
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
      if (!goTo(g, u, g.nav.reachCells(b.x, b.y, b.z, sizeOf(b.type)))) {
        b.badUntil = g.time + 7;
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
  faceTo(u, b.x + sizeOf(b.type) * 0.5, b.z + sizeOf(b.type) * 0.5, dt);
  if (t.timer < 0.55) return;
  g.refund(BLOCKS[b.type].cost, b.x, b.z);
  w.ev({ t: 'salvage', x: b.x + sizeOf(b.type) * 0.5, y: b.y + 0.5, z: b.z + sizeOf(b.type) * 0.5, n: b.type });
  w.removeBlock(b, 'vanish');
  u.task = null;
  u.work = 0;
  u.think = 0;
}

/** Work a workshop: every charge takes its materials out of the stores and puts what it makes back in. */
function tickCraft(g: Game, u: Unit, t: Extract<NonNullable<Unit['task']>, { t: 'craft' }>, dt: number): void {
  const w = g.world;
  const b = w.blocks[t.block];
  const r = b ? RECIPES[b.type] : undefined;
  if (!b || !b.built || !r || b.demolish) {
    releaseTask(g, u);
    u.think = 0;
    return;
  }
  if (t.phase === 0) {
    if (!u.path && !u.seg) {
      if (beside(u, b.x, b.z, b.y)) {
        t.phase = 1;
        t.timer = 0;
        return;
      }
      if (!goTo(g, u, g.nav.besideColumn(b.x, b.z, b.y))) {
        b.badUntil = g.time + 7;
        releaseTask(g, u);
        u.think = 0.3;
        return;
      }
    }
    walk(g.nav, u, dt, g.laneFn);
    return;
  }
  if (!g.canCraft(b.type)) {
    releaseTask(g, u);
    u.think = 0.3;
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
  for (const k of Object.keys(r.in) as (keyof typeof r.in)[]) g.take(k, r.in[k] ?? 0, b.x, b.z);
  g.add(r.out, r.n, b.x, b.z);
  g.stats.crafted += r.n;
  if (r.out === 'glass') g.stats.glass += r.n;
  w.ev({ t: 'crafted', x: b.x + 0.5, y: b.y + 1.1, z: b.z + 0.5, n: r.n, kind: r.out, a: b.type });
  // A builder only fills in here; a crafter stays while there is more to do, unless another bench needs them more.
  if (u.role !== 'crafter' || !g.canCraft(b.type) || neededElsewhere(g, u, b)) {
    releaseTask(g, u);
    u.think = 0;
  }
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
    if (res) load(g, u, res, (n = yieldOf(g, x, y, z, depth)), true);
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
  u.idle = t.shelter;
  if (t.shelter) return; // stays until the all-clear
  t.hold -= dt;
  if (t.hold <= 0) {
    u.task = null;
    u.think = 0;
  }
}

// ---- fighters -------------------------------------------------------------------------------------

function tickFighter(g: Game, u: Unit, dt: number): void {
  u.cd -= dt;
  u.idle = false;
  const archer = u.role === 'archer';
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
  let range = ARCHER.range + Math.min(4, Math.max(0, 0) * 0.8);
  if (archer) {
    if (g.night && g.hasBrazierNear(u.x, u.y, u.z)) range += 2.5;
  }
  if (u.think <= 0) {
    u.think = 0.28 + g.rand() * 0.1;
    if (!u.forced) {
      if (archer) {
        let best: Unit | null = null;
        let bd = 1e9;
        g.forNear(1, u.x, u.z, range + 4, (e, d2) => {
          if (e.spawnT > 0.5) return;
          const up = u.y - e.y;
          const r = range + Math.min(4, Math.max(0, up) * 0.8);
          const d = Math.sqrt(d2 + up * up);
          if (d > r || d >= bd) return;
          const h = UNITS[e.kind].height * 0.6;
          const lean = 0.45 / Math.max(0.5, Math.sqrt(d2));
          if (!g.nav.los(u.x + (e.x - u.x) * lean, eyeY, u.z + (e.z - u.z) * lean, e.x, e.y + h, e.z)) return;
          bd = d;
          best = e;
        });
        tgt = best ?? undefined;
      } else {
        const cx = u.station >= 0 ? cellX(u.station) + 0.5 : u.x;
        const cz = u.station >= 0 ? cellZ(u.station) + 0.5 : u.z;
        const near = g.nearest(1, u.x, u.y, u.z, GUARD.aggro, 3);
        tgt = near && Math.hypot(near.x - cx, near.z - cz) <= GUARD.leash ? near : undefined;
      }
      u.target = tgt ? tgt.id : 0;
    }
  }

  // An explicit move order comes first for guards; archers shoot on the way if they can.
  if (t && t.t === 'goto') {
    if (!archer || !tgt) {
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
    if (archer) {
      if (u.seg) {
        walk(g.nav, u, dt, g.laneFn);
        return;
      }
      faceTo(u, tgt.x, tgt.z, dt);
      if (u.cd <= 0) {
        u.cd = ARCHER.cd * (0.9 + g.rand() * 0.2);
        u.swing = 0.35;
        const dist = Math.hypot(flat, dy);
        const T = dist / 21;
        const h = UNITS[tgt.kind].height * 0.55;
        g.shoot(PK_ARROW, 0, u.x, eyeY, u.z, tgt.x + tgt.vx * T * 0.9, tgt.y + h, tgt.z + tgt.vz * T * 0.9, T, ARCHER.dmg, 2.2, 0);
        g.world.ev({ t: 'fire', x: u.x, y: eyeY, z: u.z, kind: 'arrow' });
      }
      return;
    }
    // guard
    const reach = 1.25 + UNITS[tgt.kind].radius;
    if (flat <= reach && Math.abs(dy) <= 1.4) {
      if (u.seg) {
        walk(g.nav, u, dt, g.laneFn);
        return;
      }
      u.path = null;
      faceTo(u, tgt.x, tgt.z, dt);
      if (u.cd <= 0) {
        u.cd = GUARD.cd;
        u.swing = 0.3;
        const inv = 1 / Math.max(flat, 0.2);
        g.hurt(tgt, GUARD.dmg, dx * inv * 2.5, 1, dz * inv * 2.5);
        g.world.ev({ t: 'melee', x: tgt.x, y: tgt.y + 0.6, z: tgt.z, a: 0 });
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

  // An archer nobody has posted looks for a place on top of the walls.
  if (archer && !u.posted) {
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
  if (u.role === 'guard' || u.role === 'archer') {
    tickFighter(g, u, dt);
    return;
  }
  u.cd -= dt;
  let t = u.task;

  // A raider within arm's reach: stand and hit back with whatever is in hand.
  if (g.enemies > 0 && !u.seg) {
    const foe = g.nearest(1, u.x, u.y, u.z, 1.45, 1.3);
    if (foe && !foe.rag && foe.spawnT <= 0.5) {
      faceTo(u, foe.x, foe.z, dt);
      u.idle = false;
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

  // Shelter: everyone who is not a fighter goes to the beacon and waits.
  if (g.sheltering) {
    if (!t || t.t !== 'goto' || !t.shelter) {
      if (u.seg) {
        walk(g.nav, u, dt, g.laneFn);
        return;
      }
      releaseTask(g, u);
      const spot = homeSpot(g, u, 2);
      if (spot < 0) return;
      u.task = t = { t: 'goto', cell: spot, hold: 0, shelter: true };
      u.repath = 0;
    }
  } else if (t && t.t === 'goto' && t.shelter) {
    u.task = t = null;
    u.think = g.rand() * 0.3;
  }

  if (!t) {
    if (u.seg) {
      walk(g.nav, u, dt, g.laneFn);
      return;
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
      return;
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
