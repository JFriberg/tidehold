// Everything a player can tell the simulation to do, as plain data.
//
// The interface never changes the simulation directly: it issues one of these, and `applyCommand`
// carries it out. In a game of one that happens at once. When several players share a hold, every
// command goes round by the relay and is carried out by all of them at the same tick, which is what
// keeps their games the same game. A command may come from another machine, so it is checked before
// it is trusted: anything malformed is dropped, by everyone alike.

import { ALL_RES, AREA0, BLOCKS, BT, DIG_DEPTH, GATHER_ALL, GRID_N, LIMITED, LIMIT_MAX, MAP, MAXY, MAX_WORKERS, MINE, WORK, isFighter, type Fighter, type ResKind, type Role } from './config';
import type { Game } from './game';
import type { PlanCell } from './world';

export type Command =
  /** Set the beacon down, the corner of its foot at (x, z): the first order of a game where the keeper chooses the place. */
  | { k: 'found'; x: number; z: number }
  /** Lay blueprints. (Earth to fill with is a place of work of its own: `max` is the most hands it may have.) */
  | { k: 'plan'; cells: PlanCell[]; max?: number }
  /** Mark columns to be dug `depth` levels down: a place of work, with `max` hands at most. */
  | { k: 'dig'; cols: { x: number; z: number }[]; depth: number; max?: number }
  /** Mark a mine: cells in a row (a drift), or row after row (a gallery), each with the level of its floor. */
  | { k: 'mine'; path: { x: number; z: number; f: number }[]; max?: number; pillars?: boolean }
  /** Mark out an area to gather in: its box of columns, what is gathered there (bits over GATHERED), and the most hands it may have. */
  | { k: 'area'; x0: number; z0: number; x1: number; z1: number; res: number; max: number }
  /** Change what is gathered in an area, or the most hands a place of work may have. */
  | { k: 'areaSet'; id: number; res?: number; max?: number }
  /** Close a place of work (what was marked there is unmarked). */
  | { k: 'areaDel'; id: number }
  /** The most hands for building and carrying, or for the workshops. */
  | { k: 'job'; job: 'build' | 'craft'; max: number }
  /** Have the crew take a lamp up and set it down in another place. */
  | { k: 'moveLamp'; block: number; x: number; y: number; z: number }
  /** Withdraw a blueprint, or mark a finished block to be taken down (and again to keep it). */
  | { k: 'erase'; block: number }
  /** Call out of the lamp the souls that are ready: the new ones, the fallen made again, or (with no `which`) all of them. */
  | { k: 'revive'; which?: 'new' | 'fallen' }
  /** Ask for a tree, boulder, outcrop or stand of flax to be worked before anything else (or withdraw that). */
  | { k: 'want'; node: number; on: boolean }
  /** Ask for a fallen block, log or rock to be fetched before anything else (or withdraw that). */
  | { k: 'fetch'; piece: number; on: boolean }
  /** Clear everything marked or built in these columns. */
  | { k: 'eraseCols'; cols: { x: number; z: number }[] }
  | { k: 'move'; ids: number[]; cell: number }
  | { k: 'attack'; ids: number[]; target: number }
  | { k: 'gather'; ids: number[]; node: number }
  /** Put `delta` more of the crew under arms in one of the four fighting trades (or fewer). All other work is divided by the game. */
  | { k: 'role'; role: Fighter; delta: number }
  /** Ask a bench for one more of something it makes (`delta` +1), or take back the last asking for it (-1). */
  | { k: 'order'; block: number; out: ResKind; delta: number }
  | { k: 'opt'; shelter?: boolean; rebuild?: boolean }
  | { k: 'bell' }
  /** Level these columns to the height `y`: dug down where they are higher, filled up where they are lower. */
  | { k: 'level'; cols: { x: number; z: number }[]; y: number; max?: number }
  /** How much of a kind is enough: no more is gathered or made beyond it. Null lifts the cap. */
  | { k: 'limit'; kind: ResKind; n: number | null }
  /** After the seventh dawn: stay on the rock. */
  | { k: 'endless' }
  /** Set stockpiles aside for one material (null = whatever comes first). */
  | { k: 'pile'; ids: number[]; kind: ResKind | null }
  /** Shared play only: how fast the game runs, and whether it is paused. The sharing layer carries these out, not the simulation. */
  | { k: 'speed'; s: number }
  | { k: 'pause'; on: boolean };

/** What came of a command: how many things it did, and how many it had to refuse. */
export interface CmdResult {
  n: number;
  refused: number;
}

const NONE: CmdResult = { n: 0, refused: 0 };
const MAX_CELLS = 8000;
const MAX_IDS = 64;

const int = (v: unknown, lo: number, hi: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi;
/** The most hands for a place of work: left out, or a whole number up to all of the crew. */
const hands = (v: unknown): boolean => v === undefined || int(v, 0, MAX_WORKERS);
const ids = (v: unknown, max = MAX_IDS): v is number[] => Array.isArray(v) && v.length > 0 && v.length <= max && v.every((n) => int(n, 1, 1e9));
const cols = (v: unknown): v is { x: number; z: number }[] =>
  Array.isArray(v) && v.length > 0 && v.length <= MAX_CELLS && v.every((c) => c !== null && typeof c === 'object' && int((c as { x: unknown }).x, 0, MAP - 1) && int((c as { z: unknown }).z, 0, MAP - 1));

/** Is this a well-formed command? (Its shape only: whether it can be done is for the simulation to say.) */
export function saneCommand(c: unknown): c is Command {
  if (c === null || typeof c !== 'object') return false;
  const o = c as Record<string, unknown>;
  switch (o.k) {
    case 'found':
      return int(o.x, 0, MAP - 1) && int(o.z, 0, MAP - 1);
    case 'plan': {
      const cells = o.cells;
      if (!Array.isArray(cells) || cells.length === 0 || cells.length > MAX_CELLS) return false;
      for (const q of cells) {
        if (q === null || typeof q !== 'object') return false;
        const p = q as Record<string, unknown>;
        if (!int(p.x, 0, MAP - 1) || !int(p.z, 0, MAP - 1) || !int(p.y, 0, MAXY - 1)) return false;
        if (!int(p.type, 1, 99) || !BLOCKS[p.type]) return false;
        if (p.dir !== undefined && !int(p.dir, 0, 7)) return false;
        if (p.want !== undefined && !ALL_RES.includes(p.want as ResKind)) return false;
      }
      return hands(o.max);
    }
    case 'dig':
      return cols(o.cols) && int(o.depth, 1, DIG_DEPTH) && hands(o.max);
    case 'area':
      return int(o.x0, 0, MAP - 1) && int(o.z0, 0, MAP - 1) && int(o.x1, 0, MAP - 1) && int(o.z1, 0, MAP - 1) &&
        Math.abs((o.x1 as number) - (o.x0 as number)) < WORK.edge && Math.abs((o.z1 as number) - (o.z0 as number)) < WORK.edge &&
        int(o.res, 0, GATHER_ALL) && int(o.max, 0, MAX_WORKERS);
    case 'areaSet':
      return int(o.id, AREA0, 65535) && (o.res === undefined || int(o.res, 0, GATHER_ALL)) && hands(o.max) && (o.res !== undefined || o.max !== undefined);
    case 'areaDel':
      return int(o.id, AREA0, 65535);
    case 'job':
      return (o.job === 'build' || o.job === 'craft') && int(o.max, 0, MAX_WORKERS);
    case 'mine': {
      const path = o.path;
      if (!hands(o.max)) return false;
      if (!Array.isArray(path) || path.length === 0 || path.length > MINE.cells) return false;
      if (o.pillars !== undefined && typeof o.pillars !== 'boolean') return false;
      return path.every((p) => p !== null && typeof p === 'object' && int((p as { x: unknown }).x, 0, MAP - 1) && int((p as { z: unknown }).z, 0, MAP - 1) && int((p as { f: unknown }).f, 0, MAXY - 1));
    }
    case 'moveLamp':
      return int(o.block, 1, 1e9) && int(o.x, 0, MAP - 1) && int(o.z, 0, MAP - 1) && int(o.y, 0, MAXY - 1);
    case 'erase':
      return int(o.block, 1, 1e9);
    case 'want':
      return int(o.node, 1, 1e9) && typeof o.on === 'boolean';
    case 'fetch':
      return int(o.piece, 1, 1e9) && typeof o.on === 'boolean';
    case 'eraseCols':
      return cols(o.cols);
    case 'move':
      return ids(o.ids) && int(o.cell, 0, GRID_N - 1);
    case 'attack':
      return ids(o.ids) && int(o.target, 1, 1e9);
    case 'gather':
      return ids(o.ids) && int(o.node, 1, 1e9);
    case 'role':
      return typeof o.role === 'string' && isFighter(o.role as Role) && int(o.delta, -30, 30) && o.delta !== 0;
    case 'order':
      return int(o.block, 1, 1e7) && ALL_RES.includes(o.out as ResKind) && (o.delta === 1 || o.delta === -1);
    case 'opt':
      return (o.shelter === undefined || typeof o.shelter === 'boolean') && (o.rebuild === undefined || typeof o.rebuild === 'boolean');
    case 'revive':
      return o.which === undefined || o.which === 'new' || o.which === 'fallen';
    case 'bell':
    case 'endless':
      return true;
    case 'pile':
      return ids(o.ids, MAX_CELLS) && (o.kind === null || ALL_RES.includes(o.kind as ResKind));
    case 'limit':
      return LIMITED.includes(o.kind as ResKind) && (o.n === null || int(o.n, 0, LIMIT_MAX));
    case 'level':
      return cols(o.cols) && int(o.y, 1, MAXY - 1) && hands(o.max);
    case 'speed':
      return o.s === 1 || o.s === 2 || o.s === 4;
    case 'pause':
      return typeof o.on === 'boolean';
    default:
      return false;
  }
}

/** Carry a command out. Returns what came of it (nothing, for one that is malformed or no longer applies). */
export function applyCommand(g: Game, c: Command): CmdResult {
  if (!saneCommand(c)) return NONE;
  const w = g.world;
  // Until the beacon stands there is one order only: where to set it.
  if (g.placing) return c.k === 'found' && g.found(c.x, c.z) ? { n: 1, refused: 0 } : c.k === 'found' ? { n: 0, refused: 1 } : NONE;
  switch (c.k) {
    case 'found':
      return NONE;
    case 'plan': {
      const r = g.placeBlueprints(c.cells, c.max);
      return { n: r.placed, refused: r.refused };
    }
    case 'dig':
      return { n: g.markDig(c.cols, c.depth, c.max), refused: 0 };
    case 'mine':
      return { n: g.markMine(c.path, c.max, c.pillars === true), refused: 0 };
    case 'level':
      return { n: g.markLevel(c.cols, c.y, c.max), refused: 0 };
    case 'area': {
      const a = g.addArea('gather', c.x0, c.z0, c.x1, c.z1, c.res, c.max);
      return a ? { n: a.id, refused: 0 } : { n: 0, refused: 1 };
    }
    case 'areaSet': {
      const ok = g.setArea(c.id, c.res, c.max);
      return { n: ok ? 1 : 0, refused: ok ? 0 : 1 };
    }
    case 'areaDel': {
      const ok = g.removeArea(c.id);
      return { n: ok ? 1 : 0, refused: ok ? 0 : 1 };
    }
    case 'job':
      g.setJobMax(c.job, c.max);
      return { n: 1, refused: 0 };
    case 'moveLamp': {
      const ok = g.moveLamp(c.block, c.x, c.y, c.z);
      return { n: ok ? 1 : 0, refused: ok ? 0 : 1 };
    }
    case 'erase': {
      const b = w.blocks[c.block];
      if (!b) return NONE;
      g.eraseBlock(b);
      return { n: 1, refused: 0 };
    }
    case 'eraseCols':
      return { n: g.eraseColumns(c.cols), refused: 0 };
    case 'revive': {
      const n = g.callSouls(c.which);
      return { n, refused: n ? 0 : 1 };
    }
    case 'order': {
      const b = w.blocks[c.block];
      if (!b) return NONE;
      const ok = g.order(b, c.out, c.delta);
      return { n: ok ? 1 : 0, refused: ok ? 0 : 1 };
    }
    case 'want': {
      const node = w.nodes[c.node];
      if (!node || !node.alive) return NONE;
      g.wantNode(node, c.on);
      return { n: 1, refused: 0 };
    }
    case 'fetch': {
      const piece = g.phys.piece(c.piece);
      if (!piece || piece.dead || !piece.keep || !piece.res) return NONE;
      g.wantPiece(piece, c.on);
      return { n: 1, refused: 0 };
    }
    case 'move':
      g.orderMove(c.ids, c.cell);
      return { n: c.ids.length, refused: 0 };
    case 'attack': {
      const foe = g.byId.get(c.target);
      if (!foe || !foe.alive || foe.team !== 1) return NONE;
      g.orderAttack(c.ids, c.target);
      return { n: c.ids.length, refused: 0 };
    }
    case 'gather': {
      const node = w.nodes[c.node];
      if (!node || !node.alive) return NONE;
      g.orderGather(c.ids, node);
      return { n: c.ids.length, refused: 0 };
    }
    case 'role': {
      let n = 0;
      const step = c.delta > 0 ? 1 : -1;
      for (let i = 0; i < Math.abs(c.delta); i++) if (g.adjustRole(c.role, step)) n++;
      return { n, refused: Math.abs(c.delta) - n };
    }
    case 'opt':
      if (c.shelter !== undefined) g.autoShelter = c.shelter;
      if (c.rebuild !== undefined) g.autoRebuild = c.rebuild;
      g.takeShelter();
      return { n: 1, refused: 0 };
    case 'bell':
      g.bell = !g.bell;
      // Heard at once, paused or not: the crew turns on the very next tick.
      g.takeShelter();
      w.ev({ t: 'bell', n: g.bell ? 1 : 0 });
      g.note(g.bell ? 'Bell: all hands to the lighthouse.' : 'All clear.', g.bell ? 'warn' : 'info');
      return { n: 1, refused: 0 };
    case 'endless':
      if (g.state !== 'won') return NONE;
      g.continueEndless();
      return { n: 1, refused: 0 };
    case 'pile':
      return { n: g.setPileKind(c.ids, c.kind), refused: 0 };
    case 'limit':
      return { n: g.setLimit(c.kind, c.n) ? 1 : 0, refused: 0 };
    case 'speed':
    case 'pause':
      return NONE;
  }
}

export { BT };
