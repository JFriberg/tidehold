import * as THREE from 'three';
import { ALL_ROUND, BT, BLOCKS, isFlight, isStairs, isRoof, BEACON, BUILD_CATS, BUILD_ORDER, QUICK_START, GATHERED, GATHER_ALL, GATHER_NODE, MAX_WORKERS, WORK, DIG_DEPTH, DIR4X, DIR4Z, DROWNED, F_STRUCT, KINDLE, LEVEL_MAX, LIGHT, LIT_BY_LIGHT, M_BRIM, M_ORE, M_ROCK, MAP, MAXY, MINE, MOVABLE, NODE_RES, NODE_YIELD, PILE_CAPS, RECIPES, RES_NAME, SEA, SPEND, TREE, UNITS, LOAD, FACES, FURNACE, ORDERS_MOST, WORK_CAT, WORKS_CAT, TURNS_FLAT, colOf, costText, extent, catOf, idx, isBench, isFighter, isShaped, isStore, isWide, resText, sizeOf, type ResKind, type Role, type WorkTool } from '../sim/config';
import type { CmdResult, Command } from '../sim/commands';
import type { Game } from '../sim/game';
import type { Block, Cairn, PlanCell, ResNode } from '../sim/world';
import { DK_BLOCK, DK_LOG, DK_ROCK, type Debris } from '../sim/physics';
import type { RingItem } from './hud';
import { groundLift, type Unit } from '../sim/units';
import type { Stage } from '../render/stage';
import type { CameraRig } from '../render/camera';
import type { GhostCell, WorldView } from '../render/worldView';
import { setWhole } from '../art/pieces';
import type { Overlay } from '../render/fx';

export type Tool = { kind: 'select' } | { kind: 'build'; type: BT } | { kind: 'dig' } | { kind: 'level' } | { kind: 'mine' } | { kind: 'area' } | { kind: 'erase' } | { kind: 'move'; block: number };
/** The tool that marks out each kind of work (the ninth section of the menu). */
export const toolOfWork = (w: WorkTool): Tool =>
  w === 'area' ? { kind: 'area' } : w === 'dig' ? { kind: 'dig' } : w === 'mine' ? { kind: 'mine' } : w === 'level' ? { kind: 'level' } : { kind: 'build', type: BT.Earth };
/** Which kind of work a tool marks out, if any. */
export const workOf = (t: Tool): WorkTool | null =>
  t.kind === 'area' ? 'area' : t.kind === 'dig' ? 'dig' : t.kind === 'mine' ? 'mine' : t.kind === 'level' ? 'level' : t.kind === 'build' && t.type === BT.Earth ? 'fill' : null;
/** The tallest wall one drag draws. */
export const MAX_HEIGHT = 12;

/** What the cursor ray hit in the voxel world. */
/** A tree's trunk as the cursor finds it: a little stouter than it is drawn, and as tall as its bare part. */
const TRUNK_PICK = { r: 0.46, h: 4.3 };

/** Where a ray first meets an upright cylinder (its axis at (cx, cz), from y0 up to y1): the distance along the ray, or -1. */
function rayTrunk(o: THREE.Vector3, d: THREE.Vector3, cx: number, cz: number, y0: number, y1: number, r: number): number {
  const ox = o.x - cx, oz = o.z - cz;
  const a = d.x * d.x + d.z * d.z;
  const c = ox * ox + oz * oz - r * r;
  if (a < 1e-9) return c <= 0 && d.y < 0 && o.y > y1 ? (y1 - o.y) / d.y : -1;
  const b = ox * d.x + oz * d.z;
  const disc = b * b - a * c;
  if (disc < 0) return -1;
  const root = Math.sqrt(disc);
  const t0 = (-b - root) / a, t1 = (-b + root) / a;
  if (t1 < 0) return -1;
  const y = o.y + d.y * Math.max(t0, 0);
  if (y >= y0 && y <= y1) return Math.max(t0, 0);
  // Over the top of it: down onto the cut end.
  if (y > y1 && d.y < 0) {
    const t = (y1 - o.y) / d.y;
    if (t >= t0 && t <= t1) return t;
  }
  return -1;
}

export interface Pick {
  /** The solid cell that was hit. */
  x: number; y: number; z: number;
  /** Outward normal of the face that was hit. */
  nx: number; ny: number; nz: number;
  /** The point that was hit. */
  px: number; py: number; pz: number;
  t: number;
  block: Block | null;
}

interface Cell {
  x: number;
  y: number;
  z: number;
}

export interface ControlHost {
  toolChanged(): void;
  selectionChanged(): void;
  togglePause(): void;
  stepSpeed(dir: number): void;
  toggleBell(): void;
  /** Open or close the panel of what the hold keeps and how much of each is enough. */
  toggleStores(): void;
  togglePanel(which: 'work' | 'defence'): void;
  toggleMute(): void;
  openMenu(): void;
  toggleFps(): void;
  sfx(name: 'click' | 'error' | 'blueprint' | 'select' | 'order'): void;
  /** Cut the view open at a level (everything from that level up is left out), or make it whole again. */
  setCut(level: number | null): void;
  /** A short marker in the world where an order went. */
  ping(x: number, y: number, z: number, kind: 'move' | 'attack' | 'gather'): void;
  /** Give an order. In a game of one it is carried out at once; in a shared hold a moment later, by everyone. */
  issue(cmd: Command, done?: (r: CmdResult) => void): void;
  /** A line in this player's own feed. */
  note(text: string, kind: 'info' | 'warn' | 'good' | 'bad'): void;
  /** Open the ring of materials for these stockpiles, at a point on screen. */
  pileMenu(ids: number[], x: number, y: number): void;
  /** Open the panel of a bench (the work asked of it) or of the furnace (what is in it) at a point on screen. */
  blockPanel(id: number, x: number, y: number): void;
  /** Open the beacon's panel at a point on screen: the souls by its lamp, and the calling of them. */
  beaconPanel(x: number, y: number): void;
  /** Is the panel of a bench, the furnace or the beacon open? (Then it says what a hover tip would, and more.) */
  thingOpen(): boolean;
  /** Open a ring of choices at a point on screen: what to do with the thing that was clicked (`about`: the block it is about, if any). */
  ringMenu(title: string, items: readonly RingItem[], x: number, y: number, about?: number): void;
  /** Did this very press of the pointer close a ring that was open? (Then it does nothing more.) */
  ringDismissed(stamp: number): boolean;
  /** Point a place out to the other players. */
  mark(x: number, y: number, z: number): void;
  /** Open the line for writing to the other players. */
  openChat(): void;
  /** Close whatever small menu is open. Returns whether there was one. */
  closePopups(): boolean;
  /** Show a section of the building menu over its key: for a moment (`brief`), or until something is chosen. */
  showSection(at: number, brief: boolean): void;
}

type DragKind = 'box' | 'build' | 'dig' | 'level' | 'mine' | 'area' | 'move' | 'erase' | 'orbit' | 'pan';
interface Drag {
  kind: DragKind;
  button: number;
  x0: number;
  y0: number;
  lx: number;
  ly: number;
  moved: boolean;
  start: Cell | null;
  /** Height of the plane the drag slides on. */
  planeY: number;
  /** Where a mine starts, when this drag lays one out. */
  bore?: BoreStart;
  /** The press closed a ring that was open: a click that follows means nothing more than that. */
  quiet?: boolean;
}

/** Where a drift or a gallery starts: its first cell and floor, and the way it must go if it starts at a wall. */
interface BoreStart {
  x: number;
  z: number;
  /** Floor level of the first cell. */
  f: number;
  /** The way in when it starts at a wall (index into DIR4X / DIR4Z), or -1 when it starts from above. */
  dir: number;
}

const MAX_PLAN = 900;
/** The most columns one drag of the dig or take-down tool takes in. */
const MAX_COLS = 6000;
/** What a stockpile can be set aside for, in the order R / F step through (null = whatever is brought first). */
export const PILE_KINDS: readonly (ResKind | null)[] = [null, 'logs', 'wood', 'stone', 'ore', 'brim', 'flax', 'iron', 'rope', 'parts'];
/** The longest staircase one drag lays out. */
const MAX_FLIGHT = 12;
/** The keys of the nine sections of the building menu, in order. Tab opens the palette with all of them. */
export const BUILD_KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'] as const;
/**
 * How well a shaped stone sits when turned one way: for each of its sides in turn - its face, the
 * side to the left of it, its back, the side to the right - how much it wants that side open (above
 * zero) or closed (below). A face piece wants air in front and a wall behind; a corner piece air on
 * its two outer sides; a wall end air on three.
 */
/** Drawn as a ring, these take their corner piece at the ring's corners. */
const CORNER_OF: Partial<Record<BT, BT>> = {
  [BT.Parapet]: BT.ParapetL, [BT.Loop]: BT.LoopL, [BT.Corbel]: BT.CorbelL, [BT.Roof]: BT.RoofL, [BT.Fence]: BT.FenceL, [BT.Channel]: BT.ChannelL,
};
/** Pieces that are laid in one course only: a roof, a beam, a fence, a channel. */
const oneCourse = (t: BT): boolean => isRoof(t) || t === BT.Beam || t === BT.Fence || t === BT.FenceL || (t >= BT.Channel && t <= BT.ChannelEnd);
/**
 * A piece with a face: open air in front counts for it; open air behind counts against it, and so
 * does open air at its two sides. On a wall one cell thick, with a drop on both sides, that makes it
 * look out over one of the drops and not along the wall top - alone, beside one neighbour, or in a
 * row. (Along and across used to score the same there, and the eye decided.)
 */
const FACE_FIT = [1.5, -1, -2, -1];
const THROUGH_FIT = [1, -1, 1, -1];
const CORNER_FIT = [1, -1, -1, 1];
const END_FIT = [1, 1, -3, 1];
/** The block of an inner corner stands between its face and the side a quarter turn on: both of those are built up. */
const INNER_FIT = [-1, -1, 1, 1];
/** Pieces that join their neighbours (a channel, a fence): along the run, round a corner, three ways, stopped. */
const ALONG_FIT = [-1, 1, -1, 1];
const JOIN_L_FIT = [-1, 1, 1, -1];
const JOIN_T_FIT = [-1, -1, 3, -1];
const JOIN_END_FIT = [-3, 1, 1, 1];
const FIT: Partial<Record<BT, readonly number[]>> = {
  [BT.Loop]: THROUGH_FIT, [BT.Coping]: THROUGH_FIT,
  [BT.LoopL]: CORNER_FIT, [BT.CorbelL]: CORNER_FIT, [BT.ParapetL]: CORNER_FIT,
  [BT.LoopT]: END_FIT, [BT.RoundEnd]: END_FIT,
  [BT.ParapetV]: INNER_FIT, [BT.MerlonGable]: THROUGH_FIT, [BT.MerlonSlit]: THROUGH_FIT,
  [BT.Channel]: ALONG_FIT, [BT.ChannelL]: JOIN_L_FIT, [BT.ChannelT]: JOIN_T_FIT, [BT.ChannelEnd]: JOIN_END_FIT,
  [BT.Beam]: THROUGH_FIT, [BT.Brace]: THROUGH_FIT, [BT.Frame]: THROUGH_FIT, [BT.Window]: THROUGH_FIT,
  [BT.Fence]: THROUGH_FIT, [BT.FenceL]: JOIN_L_FIT, [BT.Ridge]: THROUGH_FIT, [BT.RoofL]: CORNER_FIT,
};
/** A long bay stone's `dir` for each side its curve can face (index into DIR4X / DIR4Z). */
const LONG_BAY_DIR = [1, 0, 3, 2];
const KEY_TOOL = new Map<string, number>(BUILD_KEYS.map((k, i) => [`Digit${k}`, i]));
const PITCH_NAME = ['sloping down', 'level', 'sloping up'];

function lineCols(x0: number, z0: number, x1: number, z1: number): [number, number][] {
  // A 4-connected line, so a wall drawn with it has no diagonal gaps.
  const out: [number, number][] = [[x0, z0]];
  const dx = Math.abs(x1 - x0);
  const dz = Math.abs(z1 - z0);
  const sx = x1 > x0 ? 1 : -1;
  const sz = z1 > z0 ? 1 : -1;
  let x = x0, z = z0, ix = 0, iz = 0;
  while (ix < dx || iz < dz) {
    if ((0.5 + ix) * dz < (0.5 + iz) * dx) {
      x += sx;
      ix++;
    } else {
      z += sz;
      iz++;
    }
    out.push([x, z]);
  }
  return out;
}

function rectCols(x0: number, z0: number, x1: number, z1: number, ring: boolean): [number, number][] {
  const out: [number, number][] = [];
  const ax = Math.min(x0, x1), bx = Math.max(x0, x1);
  const az = Math.min(z0, z1), bz = Math.max(z0, z1);
  for (let z = az; z <= bz; z++) {
    for (let x = ax; x <= bx; x++) {
      if (ring && x !== ax && x !== bx && z !== az && z !== bz) continue;
      out.push([x, z]);
    }
  }
  return out;
}

const ROLE_NAME: Record<Role, string> = {
  builder: 'builder', woodcutter: 'woodcutter', forager: 'forager', quarrier: 'quarrier', miner: 'miner', crafter: 'crafter', halberdier: 'halberdier', knight: 'knight', arbalist: 'arbalist', archer: 'archer',
};

/** Mouse and keyboard: the camera, selecting and ordering the crew, and the building tools. */
export class Controls {
  tool: Tool = { kind: 'select' };
  /** Wall height in cells for dragged blocks. */
  height = 3;
  /** Which way a single flight of stairs climbs when the ground does not say (index into DIR4X / DIR4Z). */
  stairDir = 0;
  /** The cell where the player turned the stairs by hand; there their choice stands. */
  private stairHeld = '';
  /** Rounded stone: which corner is rounded off where the walls around do not say, and whether the player has taken it in hand. */
  cornerDir = 2;
  private cornerHeld = false;
  /** Corner stairs: the way in at the foot (index into DIR4X / DIR4Z), +4 when they turn to the right. */
  winderDir = 0;
  /** Which side a walled flight's wall is on: 0, or 4 for the other side. */
  sideHand = 0;
  /** A long stone, a door or a gate: 0 when it lies along x, 1 along z. A workshop: the way it faces, one of four. */
  flatDir = 0;
  /** How many levels one drag of the dig tool marks. */
  digDepth = 1;
  /** The most hands the next place of work gets (a gather area, a dig, a mine, a fill, ground to level). */
  hands: number = WORK.hands;
  /** What the next gather area gathers, as bits over GATHERED. */
  areaRes = GATHER_ALL;
  /** What stockpiles laid out now are set aside for (null = whatever is brought first). */
  pileKind: ResKind | null = null;
  /** A shaped stone: the side its face is turned to once the player has turned it by hand (index into DIR4X / DIR4Z). */
  faceDir = 1;
  private faceHeld = false;
  /** Is the palette with every piece open, and which of its kinds is shown. */
  paletteOpen = false;
  cat = 0;
  /** The piece each of the nine sections has on its key (1-9): the one of that section taken up last. */
  quick: BT[] = [...QUICK_START];
  /** ...and of the ninth, which holds no pieces but the tools that mark out work: the one used last. */
  workTool: WorkTool = 'area';
  /** The game put the sawhorse in the keeper's hand (a new hold): once it is set down, the hand is empty again. */
  private handed = false;
  /** How a tunnel runs once it is under a roof: -1 down a level every cell, 0 level, 1 up. */
  pitch = 0;
  /** The level the view is cut open at (everything from there up is left out), or null when it is whole. */
  cut: number | null = null;
  readonly selected = new Set<number>();
  hoverUnit = 0;
  enabled = false;
  /** Latest hint for the HUD's hint line. */
  hint = '';

  private game: Game;
  private readonly ray = new THREE.Raycaster();
  private readonly ndc = new THREE.Vector2();
  private readonly held = new Set<string>();
  private mx = 0;
  private my = 0;
  private inside = false;
  private drag: Drag | null = null;
  private shift = false;
  private alt = false;
  private pick: Pick | null = null;
  private hoverNode: ResNode | null = null;
  private ghostKey = '';
  private ghostAge = 0;
  private lastPlan: PlanCell[] = [];
  private lastPlanOk: boolean[] = [];
  private lastClickT = 0;
  private lastClickId = 0;
  private readonly v = new THREE.Vector3();
  private readonly tipEl: HTMLElement;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly stage: Stage,
    private readonly rig: CameraRig,
    private view: WorldView,
    private readonly overlay: Overlay,
    game: Game,
    private readonly host: ControlHost,
  ) {
    this.game = game;
    this.tipEl = document.getElementById('cursor-tip')!;
    canvas.addEventListener('pointerdown', this.onDown);
    canvas.addEventListener('pointermove', this.onMove);
    canvas.addEventListener('pointerup', this.onUp);
    canvas.addEventListener('pointercancel', this.onCancel);
    canvas.addEventListener('pointerleave', () => {
      if (!this.drag) this.inside = false;
    });
    canvas.addEventListener('pointerenter', () => {
      this.inside = true;
    });
    canvas.addEventListener('wheel', this.onWheel, { passive: false });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', () => {
      this.held.clear();
      this.syncKeys();
      this.shift = this.alt = false;
    });
  }

  /** Point the controls at a new game (a fresh island). */
  attach(game: Game, view: WorldView): void {
    this.game = game;
    this.view = view;
    this.selected.clear();
    this.hoverUnit = 0;
    this.drag = null;
    this.overlay.box = null;
    // A new hold begins with its sawhorse in hand: it is the first thing to set down.
    let saw = false;
    for (const b of game.world.blocks) if (b && b.type === BT.Sawhorse) saw = true;
    this.handed = !saw;
    this.tool = saw ? { kind: 'select' } : { kind: 'build', type: BT.Sawhorse };
    this.height = 3;
    this.stairDir = 0;
    this.stairHeld = '';
    this.cornerDir = 2;
    this.cornerHeld = false;
    this.winderDir = 0;
    this.flatDir = 0;
    this.digDepth = 1;
    this.hands = WORK.hands;
    this.areaRes = GATHER_ALL;
    this.pileKind = null;
    this.faceDir = 1;
    this.faceHeld = false;
    this.paletteOpen = false;
    this.cat = saw ? 0 : WORKS_CAT;
    this.quick = [...QUICK_START];
    this.workTool = 'area';
    this.pitch = 0;
    this.cut = null;
    this.host.setCut(null);
    this.ghostKey = '';
    this.lastPlan = [];
    this.host.toolChanged();
    this.host.selectionChanged();
  }

  /** Where the beacon's foot would lie (its corner) with the cursor on this cell: the cursor is over its middle. */
  private siteAt(p: Pick): { x: number; z: number } {
    return { x: p.x - BEACON.half + 1, z: p.z - BEACON.half + 1 };
  }
  private site: { x: number; z: number; ok: boolean } | null = null;

  setTool(tool: Tool): void {
    const same = tool.kind === this.tool.kind && (tool.kind !== 'build' || (this.tool.kind === 'build' && this.tool.type === tool.type));
    this.tool = same && tool.kind !== 'select' ? { kind: 'select' } : tool;
    this.handed = false;
    this.cornerHeld = false;
    this.faceHeld = false;
    const work = workOf(this.tool);
    if (work) {
      // The tool in hand is the one the ninth section keeps on its key from now on.
      this.workTool = work;
      this.cat = WORK_CAT;
    }
    if (this.tool.kind === 'build' && this.tool.type !== BT.Earth) {
      // The piece in hand is the one its section keeps on its key from now on.
      this.cat = catOf(this.tool.type);
      if (BUILD_ORDER.includes(this.tool.type)) this.quick[this.cat] = this.tool.type;
    }
    // The palette is for choosing what to build: any other tool puts it away.
    else if (this.tool.kind !== 'select') this.paletteOpen = false;
    this.cancelDrag();
    this.ghostKey = '';
    this.host.toolChanged();
  }

  /** Take a piece from the palette. Unlike a key, choosing the piece already in hand keeps it. */
  takePiece(type: BT): void {
    if (this.tool.kind === 'build' && this.tool.type === type) return;
    this.setTool({ kind: 'build', type });
  }

  /** Take up one of the tools that mark out work. Choosing the one already in hand keeps it. */
  takeWork(work: WorkTool): void {
    if (workOf(this.tool) === work) return;
    this.setTool(toolOfWork(work));
  }

  /** Open the palette (or shut it), at the kind of the piece in hand. */
  togglePalette(open = !this.paletteOpen): void {
    if (open === this.paletteOpen) return;
    this.paletteOpen = open;
    if (open && this.tool.kind !== 'build' && this.tool.kind !== 'select') this.setTool({ kind: 'select' });
    else this.host.toolChanged();
  }

  /** Show another kind of piece in the palette. */
  setCat(cat: number): void {
    const n = BUILD_CATS.length;
    this.cat = ((cat % n) + n) % n;
    this.paletteOpen = true;
    this.host.toolChanged();
  }

  /**
   * A section's key (1-9): its piece is taken up - and with that piece already in hand, the next piece
   * of the section. The section is shown for a moment, so that it is seen what else is in it.
   */
  sectionKey(at: number): void {
    const cat = BUILD_CATS[at];
    if (!cat) return;
    if (cat.work) {
      // The tools that mark out work: the one used last - and with that in hand already, the next.
      const now = workOf(this.tool);
      this.setTool(toolOfWork(now === this.workTool ? cat.work[(cat.work.indexOf(now) + 1) % cat.work.length] : this.workTool));
      this.host.showSection(at, true);
      return;
    }
    let type = this.quick[at];
    if (this.tool.kind === 'build' && this.tool.type === type && cat.pieces.length > 1) type = cat.pieces[(cat.pieces.indexOf(type) + 1) % cat.pieces.length];
    else if (this.tool.kind === 'build' && this.tool.type === type) return;
    this.setTool({ kind: 'build', type });
    this.host.showSection(at, true);
  }

  /** A piece was built with: it is the one its section keeps on its key. */
  private noteUsed(type: BT): void {
    if (type === BT.Earth || !BUILD_ORDER.includes(type)) return;
    const at = catOf(type);
    if (this.quick[at] === type) return;
    this.quick[at] = type;
    this.host.toolChanged();
  }

  /**
   * Take up the piece under the cursor, turned the way that one stands: point at a stone in a wall
   * and go on building with the same.
   */
  private takeSame(): boolean {
    const b = this.pick?.block;
    if (!b || !BUILD_ORDER.includes(b.type)) return false;
    this.tool = { kind: 'select' };
    this.setTool({ kind: 'build', type: b.type });
    if (isShaped(b.type)) {
      this.faceDir = b.type === BT.LongBay ? LONG_BAY_DIR.indexOf(b.dir & 3) : b.dir & 3;
      this.faceHeld = true;
    } else if (b.type === BT.Corner) {
      this.cornerDir = b.dir & 3;
      this.cornerHeld = true;
    } else if (isFlight(b.type) || b.type === BT.StairStone) {
      this.stairDir = b.dir & 3;
      if (b.type === BT.SideStairs) this.sideHand = b.dir & 4;
    } else if (b.type === BT.Winder) this.winderDir = b.dir & 7;
    else if (FACES.includes(b.type)) this.flatDir = b.dir & 3;
    else if (TURNS_FLAT.includes(b.type) || this.wide(b.type)) this.flatDir = b.dir & 1;
    this.ghostKey = '';
    this.host.toolChanged();
    return true;
  }

  /** Cut the view open, or make it whole. Opened, it starts at the level of the tunnels near the middle of the view. */
  toggleCut(): void {
    if (this.cut !== null) {
      this.cut = null;
    } else {
      const t = this.game.world.terrain;
      const fx = Math.max(2, Math.min(MAP - 3, Math.floor(this.rig.target.x)));
      const fz = Math.max(2, Math.min(MAP - 3, Math.floor(this.rig.target.z)));
      // The level most tunnel roofs near the middle of the view lie at; with no tunnels, one below the surface.
      const votes = new Map<number, number>();
      for (let z = Math.max(2, fz - 9); z <= Math.min(MAP - 3, fz + 9); z++) {
        for (let x = Math.max(2, fx - 9); x <= Math.min(MAP - 3, fx + 9); x++) {
          if (!t.caveN[colOf(x, z)]) continue;
          for (let y = t.h[colOf(x, z)] - 2; y >= 1; y--) {
            if (t.cave[idx(x, y, z)]) {
              votes.set(y + 1, (votes.get(y + 1) ?? 0) + 1);
              break;
            }
          }
        }
      }
      let level = t.h[colOf(fx, fz)] - 1;
      let most = 0;
      for (const [y, n] of votes) {
        if (n > most) {
          most = n;
          level = y;
        }
      }
      this.cut = Math.max(2, Math.min(MAXY - 1, level));
    }
    this.ghostKey = '';
    this.host.setCut(this.cut);
  }

  /** Move the cut one level up or down (opening it if the view is whole). */
  stepCut(d: number): void {
    if (this.cut === null) {
      this.toggleCut();
      return;
    }
    this.cut = Math.max(2, Math.min(MAXY - 1, this.cut + d));
    this.ghostKey = '';
    this.host.setCut(this.cut);
  }

  select(ids: Iterable<number>, add = false): void {
    if (!add) this.selected.clear();
    for (const id of ids) this.selected.add(id);
    this.host.selectionChanged();
  }

  // ---- rays and picking ---------------------------------------------------------------------

  private setRay(px: number, py: number): THREE.Ray {
    const r = this.canvas.getBoundingClientRect();
    this.ndc.set(((px - r.left) / r.width) * 2 - 1, -((py - r.top) / r.height) * 2 + 1);
    this.ray.setFromCamera(this.ndc, this.stage.camera);
    return this.ray.ray;
  }

  /** Walk the ray through the voxel grid until it meets ground or a block. */
  private pickVoxel(ray: THREE.Ray): Pick | null {
    const w = this.game.world;
    const terrain = w.terrain;
    // With the view cut open, nothing from the cut level up is there to be pointed at.
    const lid = this.cut ?? MAXY;
    const o = ray.origin;
    const d = ray.direction;
    // Clip against the grid's box.
    let t0 = 0;
    let t1 = 600;
    let enterAxis = -1;
    const lo = [0, 0, 0];
    const hi = [MAP, MAXY, MAP];
    const oo = [o.x, o.y, o.z];
    const dd = [d.x, d.y, d.z];
    for (let a = 0; a < 3; a++) {
      if (Math.abs(dd[a]) < 1e-9) {
        if (oo[a] < lo[a] || oo[a] > hi[a]) return null;
        continue;
      }
      let ta = (lo[a] - oo[a]) / dd[a];
      let tb = (hi[a] - oo[a]) / dd[a];
      if (ta > tb) [ta, tb] = [tb, ta];
      if (ta > t0) {
        t0 = ta;
        enterAxis = a;
      }
      if (tb < t1) t1 = tb;
      if (t0 > t1) return null;
    }
    const ts = t0 + 1e-4;
    const p = [oo[0] + dd[0] * ts, oo[1] + dd[1] * ts, oo[2] + dd[2] * ts];
    const cell = [Math.floor(p[0]), Math.floor(p[1]), Math.floor(p[2])];
    const step = [0, 0, 0];
    const tMax = [Infinity, Infinity, Infinity];
    const tDelta = [Infinity, Infinity, Infinity];
    for (let a = 0; a < 3; a++) {
      cell[a] = Math.max(lo[a], Math.min(hi[a] - 1, cell[a]));
      if (dd[a] > 1e-9) {
        step[a] = 1;
        tDelta[a] = 1 / dd[a];
        tMax[a] = ts + (cell[a] + 1 - p[a]) / dd[a];
      } else if (dd[a] < -1e-9) {
        step[a] = -1;
        tDelta[a] = -1 / dd[a];
        tMax[a] = ts + (cell[a] - p[a]) / dd[a];
      }
    }
    let axis = enterAxis;
    let t = ts;
    for (let i = 0; i < 400; i++) {
      const cx = cell[0], cy = cell[1], cz = cell[2];
      if (cx < 0 || cy < 0 || cz < 0 || cx >= MAP || cy >= MAXY || cz >= MAP) return null;
      const ground = cy < lid && terrain.ground(cx, cy, cz);
      const id = ground || cy >= lid ? 0 : w.cellBlock[idx(cx, cy, cz)];
      if (ground || id) {
        const n = [0, 0, 0];
        if (axis >= 0) n[axis] = -step[axis];
        else n[1] = 1;
        return {
          x: cx, y: cy, z: cz, nx: n[0], ny: n[1], nz: n[2],
          px: oo[0] + dd[0] * t, py: oo[1] + dd[1] * t, pz: oo[2] + dd[2] * t, t,
          block: id ? (w.blocks[id] ?? null) : null,
        };
      }
      axis = tMax[0] < tMax[1] ? (tMax[0] < tMax[2] ? 0 : 2) : tMax[1] < tMax[2] ? 1 : 2;
      t = tMax[axis];
      if (t > t1 + 1e-3) return null;
      cell[axis] += step[axis];
      tMax[axis] += tDelta[axis];
    }
    return null;
  }

  private pickUnit(ray: THREE.Ray, maxT: number, team: number): Unit | null {
    const o = ray.origin;
    const d = ray.direction;
    let best: Unit | null = null;
    let bestT = maxT + 0.7;
    for (const u of this.game.units) {
      if (!u.alive || u.inside || u.spawnT > 0.5) continue;
      if (team >= 0 && u.team !== team) continue;
      if (this.cut !== null && u.y >= this.cut) continue;
      const def = UNITS[u.kind];
      const cx = u.x - o.x;
      const cy = u.y + groundLift(this.game.terrain, u) + def.height * 0.5 - o.y;
      const cz = u.z - o.z;
      const tc = cx * d.x + cy * d.y + cz * d.z;
      if (tc < 0) continue;
      const r = Math.max(0.42, def.height * 0.55, tc * 0.011);
      const d2 = cx * cx + cy * cy + cz * cz - tc * tc;
      if (d2 > r * r) continue;
      const t = tc - Math.sqrt(r * r - d2);
      if (t < bestT) {
        bestT = t;
        best = u;
      }
    }
    return best;
  }

  private pickNode(ray: THREE.Ray, pick: Pick | null): ResNode | null {
    const w = this.game.world;
    if (pick && !pick.block && pick.ny === 1) {
      const n = w.nodeAtCol(pick.x, pick.z);
      // (Not a tree: the ground a tree stands on is ground like any other, and the tree is its trunk.)
      if (n && n.kind !== 'tree') return n;
    }
    const o = ray.origin;
    const d = ray.direction;
    const maxT = pick ? pick.t + 0.5 : 400;
    let best: ResNode | null = null;
    let bestT = maxT;
    for (const n of w.nodes) {
      if (!n || !n.alive) continue;
      const tree = n.kind === 'tree';
      if (tree) {
        // A tree is clicked on its trunk. Its crown is thinned out round the cursor, and what shows
        // through it - the ground, a block, another tree - is what the click is for.
        const t = rayTrunk(o, d, n.x + 0.5, n.z + 0.5, n.y, n.y + TRUNK_PICK.h, TRUNK_PICK.r);
        if (t >= 0 && t < bestT && (!pick || t < pick.t + 0.02)) {
          bestT = t;
          best = n;
        }
        continue;
      }
      const cx = n.x + 0.5 - o.x;
      const cy = n.y + (tree ? 1.7 : 0.35) - o.y;
      const cz = n.z + 0.5 - o.z;
      const tc = cx * d.x + cy * d.y + cz * d.z;
      if (tc < 0 || tc > bestT + 2) continue;
      const r = tree ? 1.15 : 0.75;
      const d2 = cx * cx + cy * cy + cz * cz - tc * tc;
      if (d2 > r * r) continue;
      const t = tc - Math.sqrt(r * r - d2);
      if (t < bestT) {
        bestT = t;
        best = n;
      }
    }
    return best;
  }

  /** Where the ray crosses the horizontal plane at height y. */
  private planeCell(ray: THREE.Ray, y: number): { x: number; z: number } | null {
    const d = ray.direction;
    if (Math.abs(d.y) < 1e-5) return null;
    const t = (y - ray.origin.y) / d.y;
    if (t < 0 || t > 800) return null;
    return {
      x: Math.max(1, Math.min(MAP - 2, Math.floor(ray.origin.x + d.x * t))),
      z: Math.max(1, Math.min(MAP - 2, Math.floor(ray.origin.z + d.z * t))),
    };
  }

  /** The empty cell in front of the face the cursor is on. */
  private frontCell(p: Pick): Cell {
    return { x: p.x + p.nx, y: p.y + p.ny, z: p.z + p.nz };
  }

  /** First free cell above the ground and anything already standing in a column. */
  private baseOf(x: number, z: number): number {
    const w = this.game.world;
    let y = w.terrain.h[colOf(x, z)];
    while (y < MAXY - 4 && w.cellBlock[idx(x, y, z)]) y++;
    return y;
  }

  // ---- planning what a drag will build ------------------------------------------------------

  /**
   * Which way one flight of stairs set in cell `s` should climb: up onto whatever stands one level
   * higher beside it, best of all with level ground at its foot. Where the ground gives no answer,
   * or the player has turned it here by hand, the way they chose.
   */
  private stairDirAt(s: Cell): number {
    if (this.stairHeld === `${s.x},${s.y},${s.z}`) return this.stairDir;
    let best = -1;
    let bestScore = 0;
    for (let d = 0; d < 4; d++) {
      const ux = s.x + DIR4X[d], uz = s.z + DIR4Z[d];
      const fx = s.x - DIR4X[d], fz = s.z - DIR4Z[d];
      if (ux < 1 || uz < 1 || ux >= MAP - 1 || uz >= MAP - 1 || fx < 1 || fz < 1 || fx >= MAP - 1 || fz >= MAP - 1) continue;
      if (this.baseOf(ux, uz) !== s.y + 1) continue;
      const score = 1 + (this.baseOf(fx, fz) === s.y ? 2 : 0) + (d === this.stairDir ? 0.5 : 0);
      if (score > bestScore) {
        bestScore = score;
        best = d;
      }
    }
    return best >= 0 ? best : this.stairDir;
  }

  /**
   * Stairs: a click sets one flight. A drag runs a staircase from the bottom step in the direction
   * dragged, one level up for every cell, with stone laid under each flight to carry it. It stops
   * where it meets the hill or something built.
   */
  private stairCells(s: Cell, cx: number, cz: number, type: BT = BT.Stairs): PlanCell[] {
    const w = this.game.world;
    const dx = cx - s.x, dz = cz - s.z;
    // A stair stone is a flight with a block behind it: it takes the next cell along its climb as well,
    // and its place is the lower corner of the two. A walled flight carries the side its wall is on.
    const stone = type === BT.StairStone;
    const hand = type === BT.SideStairs ? this.sideHand : 0;
    const piece = (x: number, y: number, z: number, d: number): PlanCell =>
      stone && d >= 2 ? { x: x + DIR4X[d], y, z: z + DIR4Z[d], type, dir: d } : { x, y, z, type, dir: d | hand };
    if (dx === 0 && dz === 0) return [piece(s.x, s.y, s.z, this.stairDirAt(s))];
    const dir = Math.abs(dx) >= Math.abs(dz) ? (dx > 0 ? 0 : 2) : dz > 0 ? 1 : 3;
    const n = Math.min(MAX_FLIGHT, Math.max(Math.abs(dx), Math.abs(dz)) + 1);
    const out: PlanCell[] = [];
    for (let i = 0; i < n; i++) {
      const x = s.x + DIR4X[dir] * i, z = s.z + DIR4Z[dir] * i, y = s.y + i;
      let free = y <= MAXY - 5;
      for (let k = 0; k < (stone ? 2 : 1) && free; k++) {
        const kx = x + DIR4X[dir] * k, kz = z + DIR4Z[dir] * k;
        if (kx < 1 || kz < 1 || kx >= MAP - 1 || kz >= MAP - 1 || w.terrain.h[colOf(kx, kz)] > y || w.cellBlock[idx(kx, y, kz)]) free = false;
      }
      if (!free) break;
      // A flight is filled in underneath, with what it is made of. A stair stone stands on the one before it.
      if (!stone) for (let yy = this.baseOf(x, z); yy < y; yy++) out.push({ x, y: yy, z, type: type === BT.WoodStairs ? BT.Wood : BT.Stone });
      out.push(piece(x, y, z, dir));
    }
    return out;
  }

  /** Earth to tip: one level over the whole dragged area, on the ground or on earth already laid out there. */
  private fillCells(s: Cell, cx: number, cz: number): PlanCell[] {
    const w = this.game.world;
    const out: PlanCell[] = [];
    for (const [x, z] of rectCols(s.x, s.z, cx, cz, false)) {
      if (out.length >= MAX_PLAN) break;
      let y = w.terrain.h[colOf(x, z)];
      for (;;) {
        const b = w.blocks[w.cellBlock[idx(x, y, z)]];
        if (!b || b.type !== BT.Earth || y >= MAXY - 5) break;
        y++;
      }
      out.push({ x, y, z, type: BT.Earth });
    }
    return out;
  }

  /**
   * Stockpiles: each stands on two cells by two. A click sets one; a drag sets a row of them side
   * by side along the way dragged; Shift-drag lays out a yard, with an aisle one cell wide between
   * every two of them so that each can be reached from all sides.
   */
  private pileCells(s: Cell, cx: number, cz: number): PlanCell[] {
    const n = sizeOf(BT.Depot);
    const out: PlanCell[] = [];
    const add = (x: number, z: number): void => {
      if (out.length >= MAX_PLAN || x < 1 || z < 1 || x + n > MAP - 1 || z + n > MAP - 1) return;
      const cell: PlanCell = { x, y: this.baseOf(x, z), z, type: BT.Depot };
      if (this.pileKind) cell.want = this.pileKind;
      out.push(cell);
    };
    const dx = cx - s.x, dz = cz - s.z;
    if (this.shift) {
      const step = n + 1;
      const sx = dx < 0 ? -1 : 1, sz = dz < 0 ? -1 : 1;
      for (let j = 0; j * step <= Math.abs(dz); j++) for (let i = 0; i * step <= Math.abs(dx); i++) add(s.x + sx * i * step, s.z + sz * j * step);
      return out;
    }
    const alongX = Math.abs(dx) >= Math.abs(dz);
    const len = alongX ? dx : dz;
    for (let i = 0; i * n <= Math.abs(len); i++) {
      const k = (len < 0 ? -1 : 1) * i * n;
      add(alongX ? s.x + k : s.x, alongX ? s.z : s.z + k);
    }
    return out;
  }

  /**
   * Long stones over a set of cells: each layer is laid as a course, two cells to a stone along `dir`,
   * every other course shifted by one cell so that the joints do not line up. Where a course comes out
   * one cell short, an ordinary block fills it.
   */
  private bondCells(cells: { x: number; y: number; z: number }[], dir: number, y0: number, long: BT = BT.Long, longDir = dir, fill: BT = BT.Stone, fillDir = 0): PlanCell[] {
    const out: PlanCell[] = [];
    // One course: the cells of one layer in one line, in order along the way the stones lie.
    const courses = new Map<string, number[]>();
    for (const c of cells) {
      const key = `${c.y},${dir ? c.x : c.z}`;
      let list = courses.get(key);
      if (!list) courses.set(key, (list = []));
      list.push(dir ? c.z : c.x);
    }
    for (const [key, list] of courses) {
      const [y, across] = key.split(',').map(Number);
      list.sort((a, b) => a - b);
      const at = (along: number): { x: number; z: number } => (dir ? { x: across, z: along } : { x: along, z: across });
      for (let i = 0; i < list.length; ) {
        let j = i;
        while (j + 1 < list.length && list[j + 1] === list[j] + 1) j++;
        // One unbroken stretch of the course: list[i] .. list[j].
        let a = list[i];
        const end = list[j];
        const short = (along: number): PlanCell => (fill === BT.Stone ? { ...at(along), y, type: fill } : { ...at(along), y, type: fill, dir: fillDir });
        if (end - a + 1 > 2 && ((y - y0) & 1) === 1) out.push(short(a++));
        for (; a + 1 <= end; a += 2) out.push({ ...at(a), y, type: long, dir: longDir });
        if (a === end) out.push(short(a));
        i = j + 1;
      }
    }
    return out;
  }

  private buildCells(type: BT, s: Cell, cx: number, cz: number): PlanCell[] {
    const def = BLOCKS[type];
    const out: PlanCell[] = [];
    if (isFlight(type) || type === BT.StairStone) return this.stairCells(s, cx, cz, type);
    if (type === BT.Earth) return this.fillCells(s, cx, cz);
    if (type === BT.Winder) return [{ x: cx, y: s.y, z: cz, type, dir: this.winderDir }];
    if (!def.drag) {
      if (TURNS_FLAT.includes(type)) return [{ x: cx, y: s.y, z: cz, type, dir: this.flatDir }];
      // A lamp set against the side of a wall hangs on that wall: its `dir` is the way to the wall.
      const p = this.pick;
      const wall = MOVABLE.includes(type) && p && p.ny === 0 && p.x + p.nx === cx && p.z + p.nz === cz ? (p.nx === -1 ? 0 : p.nz === -1 ? 1 : p.nx === 1 ? 2 : 3) : -1;
      for (let k = 0; k < def.stack; k++) out.push(wall >= 0 ? { x: cx, y: s.y + k, z: cz, type, dir: wall } : { x: cx, y: s.y + k, z: cz, type });
      return out;
    }
    if (type === BT.Depot) return this.pileCells(s, cx, cz);
    let cols = this.shift ? rectCols(s.x, s.z, cx, cz, false) : this.alt ? rectCols(s.x, s.z, cx, cz, true) : lineCols(s.x, s.z, cx, cz);
    // A long stone lies the way the wall is dragged; a click sets one, the way it was turned with Z.
    let longDir = this.flatDir;
    // A long bay stone: the side its curve faces, as the player turned it or else towards the eye.
    let bayFace = 0;
    if (type === BT.LongBay) {
      bayFace = this.faceHeld ? this.faceDir : this.faceAt(BT.Bay, s.x, s.y, s.z, null);
      longDir = bayFace & 1 ? 0 : 1; // it lies across the way it faces
    }
    if (type === BT.Long || type === BT.LongBay) {
      if (cols.length === 1) cols = [[s.x, s.z], [s.x + (longDir ? 0 : 1), s.z + (longDir ? 1 : 0)]];
      else if (!this.shift && !this.alt) {
        longDir = Math.abs(cx - s.x) >= Math.abs(cz - s.z) ? 0 : 1;
        // Dragged the other way than it was turned: the curve keeps to the side of the wall nearer the eye.
        if (type === BT.LongBay && (bayFace & 1 ? 0 : 1) !== longDir) {
          const cam = this.stage.camera.position;
          bayFace = longDir ? (cam.x > s.x ? 0 : 2) : cam.z > s.z ? 1 : 3;
        }
      }
    }
    if (type === BT.Span) {
      // A deck, flush with the ground it was started from: one layer, and nothing where the ground is already that high.
      const t = this.game.world.terrain;
      for (const [x, z] of cols) {
        if (out.length >= MAX_PLAN) break;
        if (t.h[colOf(x, z)] >= s.y) continue;
        out.push({ x, y: s.y - 1, z, type });
      }
      return out;
    }
    const struct = (def.flags & F_STRUCT) !== 0;
    // (A roof, a beam, a fence, a channel: always one course, whatever height walls are being drawn at.)
    const high = oneCourse(type) ? 1 : this.height;
    const top = s.y + high - 1;
    for (const [x, z] of cols) {
      if (out.length >= MAX_PLAN) break;
      if (!struct) {
        // A trap lies on whatever is there.
        out.push({ x, y: this.baseOf(x, z), z, type });
      } else if (high === 1) {
        out.push({ x, y: s.y, z, type }); // one level layer: a floor or a walkway
      } else {
        // A level top where the ground allows it, but never lower than the chosen height above
        // the ground it stands on: on a slope the wall steps up with the hill.
        const b = this.baseOf(x, z);
        const colTop = Math.max(top, this.game.world.terrain.h[colOf(x, z)] + high - 1);
        for (let y = Math.max(b, colTop - 11); y <= colTop; y++) out.push({ x, y, z, type });
      }
    }
    if (type === BT.Corner) this.turnCorners(out);
    if (type === BT.Long) return this.bondCells(out, longDir, s.y);
    if (type === BT.LongBay) return this.bondCells(out, longDir, s.y, BT.LongBay, LONG_BAY_DIR[bayFace], BT.Bay, bayFace);
    if (isShaped(type)) this.turnShaped(out, this.alt ? 'ring' : this.shift ? 'each' : 'line');
    return out;
  }

  /**
   * Rounded stone turns its round corner outwards: away from the two walls it joins. Where the
   * walls around give no single answer (or the player has turned it by hand), the corner they chose.
   */
  private turnCorners(cells: PlanCell[]): void {
    const w = this.game.world;
    const mine = new Set<number>();
    for (const c of cells) mine.add(idx(c.x, c.y, c.z));
    const wall = (x: number, y: number, z: number): boolean => {
      if (x < 0 || z < 0 || x >= MAP || z >= MAP) return false;
      const i = idx(x, y, z);
      if (mine.has(i)) return true;
      const b = w.blocks[w.cellBlock[i]];
      return !!b && (BLOCKS[b.type].flags & F_STRUCT) !== 0 && b.type !== BT.Pillar;
    };
    for (const c of cells) {
      let dir = this.cornerDir;
      if (!this.cornerHeld) {
        let pair = -1, n = 0;
        for (let a = 0; a < 4; a++) {
          const b = (a + 1) & 3;
          if (wall(c.x + DIR4X[a], c.y, c.z + DIR4Z[a]) && wall(c.x + DIR4X[b], c.y, c.z + DIR4Z[b])) {
            pair = a;
            n++;
          }
        }
        if (n === 1) dir = (pair + 2) & 3;
      }
      c.dir = dir;
    }
  }

  private refreshGhost(dt: number): void {
    const w = this.game.world;
    const tool = this.tool;
    const p = this.pick;
    const drag = this.drag;
    this.ghostAge += dt;
    let key = '';
    let cells: GhostCell[] = [];
    let tip = '';
    let bad = false;
    this.lastPlan = [];
    if (this.game.placing) {
      // The beacon's place is being chosen: its shape under the cursor, and its foot cell by cell.
      const site = this.enabled && this.inside && p ? this.siteAt(p) : null;
      key = site ? `site:${site.x},${site.z}` : 'none';
      if (key !== this.ghostKey || this.ghostAge > 0.4) {
        this.ghostKey = key;
        this.ghostAge = 0;
        if (!site) {
          this.view.setGhost([]);
          this.view.setSite(null);
          this.site = null;
        } else {
          const y = w.terrain.h[colOf(site.x, site.z)];
          const ok = w.canFound(site.x, site.z);
          const tiles: GhostCell[] = [];
          for (let dz = 0; dz < BEACON.size; dz++) {
            for (let dx = 0; dx < BEACON.size; dx++) {
              const h = w.terrain.h[colOf(site.x + dx, site.z + dz)];
              tiles.push({ x: site.x + dx, y: h, z: site.z + dz, ok: ok || w.siteCol(site.x + dx, site.z + dz, y), box: [1, 0.08, 1] });
            }
          }
          this.view.setGhost(tiles);
          this.view.setSite({ x: site.x, z: site.z, y, ok });
          this.site = { x: site.x, z: site.z, ok };
        }
      }
      return;
    }
    if (this.site) {
      this.site = null;
      this.view.setSite(null);
    }
    if (!this.enabled || !this.inside) {
      key = 'none';
    } else if (tool.kind === 'build') {
      const def = BLOCKS[tool.type];
      let s: Cell | null = null;
      let cx = 0, cz = 0;
      if (drag && drag.kind === 'build' && drag.start) {
        s = drag.start;
        // Until the cursor has really moved it is a click, and a click builds where it pointed.
        const c = drag.moved ? this.dragCell(tool.type, this.ray.ray, drag.planeY) : null;
        cx = c ? c.x : s.x;
        cz = c ? c.z : s.z;
      } else if (p) {
        s = this.startCell(tool.type, p);
        cx = s.x;
        cz = s.z;
      }
      if (s) {
        key = `b${tool.type}:${s.x},${s.y},${s.z}:${cx},${cz}:${this.shift ? 1 : 0}${this.alt ? 1 : 0}:${this.height}:${this.stairDir}${this.sideHand}${this.stairHeld}:${this.cornerDir}${this.cornerHeld ? 'h' : ''}:${this.faceHeld ? this.faceDir : 'a'}:${this.winderDir}:${this.flatDir}:${this.pileKind ?? ''}:${w.blocks.length}:${w.terrain.version}`;
        if (key !== this.ghostKey || this.ghostAge > 0.4) {
          const plan = this.buildCells(tool.type, s, cx, cz);
          const placeable = plan.filter((c) => w.canPlace(c.type, c.x, c.y, c.z, c.dir ?? 0));
          const sup = w.planSupport(placeable);
          const okSet = new Set<number>();
          placeable.forEach((c, i) => {
            if (sup[i]) okSet.add(idx(c.x, c.y, c.z));
          });
          this.lastPlan = plan;
          this.lastPlanOk = plan.map((c) => okSet.has(idx(c.x, c.y, c.z)));
          cells = [];
          plan.forEach((c, i) => {
            const ok = this.lastPlanOk[i];
            if (setWhole(c.type)) {
              // A store, a workshop, an engine, a lamp, a door, a gate: the thing itself as it will stand,
              // on a plate that shows the cells it takes.
              const [ex, , ez] = extent(c.type, c.dir ?? 0);
              cells.push({ x: c.x, y: c.y, z: c.z, ok, whole: c.type, turn: c.dir ?? 0 });
              if (c.type !== BT.Span) cells.push({ x: c.x, y: c.y, z: c.z, ok, box: [ex, 0.05, ez] });
              return;
            }
            if (isShaped(c.type)) {
              cells.push({ x: c.x, y: c.y, z: c.z, ok, shaped: c.type, turn: c.dir ?? 0 });
              return;
            }
            if (isWide(c.type)) {
              // A long stone: one box over the two cells it fills.
              cells.push({ x: c.x, y: c.y, z: c.z, ok, box: extent(c.type, c.dir ?? 0) });
              return;
            }
            cells.push({
              x: c.x, y: c.y, z: c.z, ok,
              stair: c.type === BT.Stairs ? (c.dir ?? 0) : undefined,
              winder: c.type === BT.Winder ? (c.dir ?? 0) : undefined,
              corner: c.type === BT.Corner ? (c.dir ?? 0) : undefined,
              thin: c.type === BT.Pillar ? true : undefined,
            });
          });
          const good = plan.filter((_, i) => this.lastPlanOk[i]);
          const cost = this.game.costOf(good);
          const res = this.game.res;
          const short = SPEND.some((k) => (cost[k] ?? 0) > res[k]);
          tip = costText(cost).replace(/, /g, ' · ');
          if (isFlight(tool.type) || tool.type === BT.StairStone) {
            const flights = good.filter((c) => c.type === tool.type).length;
            if (flights > 1) tip += ` · ${flights} levels up`;
          } else if (tool.type === BT.Winder) tip += `${tip ? ' · ' : ''}turns ${this.winderDir & 4 ? 'right' : 'left'}`;
          else if (tool.type === BT.Depot) tip += `${tip ? ' · ' : ''}${this.pileKind ? `for ${PILE_CAPS[this.pileKind]} ${RES_NAME[this.pileKind]}` : 'for whatever is brought first'}`;
          else if (def.drag && (def.flags & F_STRUCT) && !oneCourse(tool.type)) tip += `${tip ? ' · ' : ''}${this.height} high`;
          const refused = plan.length - good.length;
          if (good.length === 0) {
            tip = !plan.length ? '' : tool.type === BT.Earth ? 'Earth can only be tipped onto open ground, and only so high' : tool.type === BT.Depot ? 'A stockpile needs two cells by two of level, open ground' : tool.type === BT.Span ? 'A deck hangs from posts: raise a wall or a pillar beside the shore first' : MOVABLE.includes(tool.type) ? 'A lamp stands on the ground or on a block, or hangs on the side of a stone wall' : 'Nothing to stand on here';
            bad = true;
          } else if (refused > 0) {
            tip += tool.type === BT.Earth ? ` · ${refused} cannot be filled` : tool.type === BT.Span ? ` · ${refused} out of reach of a post: raise posts higher, or closer` : ` · ${refused} will not hold`;
          }
          // The two things a hold begins with are made from what lies on the ground, not from the stores.
          const fromGround = this.game.groundBuilt(tool.type);
          if (short && good.length) tip += !fromGround ? ' · more than you have' : tool.type === BT.Sawhorse ? ' · from the first log the crew fells' : ' · from planks as the sawhorse saws them';
          if (good.length && tool.type === BT.Span) tip += ` · ${good.length} ${good.length === 1 ? 'span' : 'spans'}`;
          if (good.length && LIT_BY_LIGHT.includes(tool.type) && !w.inLight(good[0].x, good[0].z)) {
            tip += tool.type === BT.Relay ? ' · no light reaches here to pass on' : ' · no light reaches here: it will stand dark';
            bad = true;
          } else if (good.length && tool.type === BT.Kindler) {
            const cairn = w.cairnNear(good[0].x, good[0].z);
            if (!cairn) {
              tip = `Set it within ${KINDLE.range} cells of a cold or a drowned cairn light`;
              bad = true;
            } else if (cairn.foe) tip += ' · a drowned light: it will fight back';
          }
          this.setTip(tip, bad || (short && !fromGround));
          this.view.setGhost(cells);
          this.ghostKey = key;
          this.ghostAge = 0;
        } else {
          this.lastPlan = this.keptPlan;
        }
        this.keptPlan = this.lastPlan;
        return;
      }
      key = 'none';
    } else if (tool.kind === 'mine') {
      const start = drag && drag.kind === 'mine' ? (drag.bore ?? null) : p ? this.boreStart(p) : null;
      if (start) {
        const c = drag && drag.kind === 'mine' && drag.moved ? this.planeCell(this.ray.ray, drag.planeY) : null;
        const gallery = this.shift && start.dir >= 0;
        const path = gallery ? this.galleryPath(start, c ? c.x : start.x, c ? c.z : start.z) : this.borePath(start, c ? c.x : start.x, c ? c.z : start.z);
        key = `t:${start.x},${start.f},${start.z},${start.dir}:${path.length}:${path.length ? `${path[path.length - 1].x},${path[path.length - 1].z}` : ''}:${this.pitch}:${this.shift ? 1 : 0}:${w.terrain.version}`;
        if (key !== this.ghostKey || this.ghostAge > 0.4) {
          const t = w.terrain;
          let open = 0;
          let deepest = 0;
          const next = (a: { x: number; z: number }, b: { x: number; z: number }): boolean => Math.abs(a.x - b.x) + Math.abs(a.z - b.z) === 1;
          for (let i = 0; i < path.length; i++) {
            const c0 = path[i];
            let top = c0.f;
            if (i > 0 && next(path[i - 1], c0)) top = Math.max(top, path[i - 1].f);
            if (i + 1 < path.length && next(path[i + 1], c0)) top = Math.max(top, path[i + 1].f);
            top += 1;
            const H = t.h[colOf(c0.x, c0.z)];
            const cutting = top > H - 1 - MINE.roof;
            if (cutting) open++;
            for (let y = c0.f; y <= (cutting ? H - 1 : top); y++) {
              if (t.ground(c0.x, y, c0.z) && cells.length < MAX_PLAN) cells.push({ x: c0.x, y, z: c0.z, ok: true });
            }
            deepest = Math.max(deepest, t.depthOf(c0.x, c0.f, c0.z));
          }
          if (this.shift && start.dir < 0) this.setTip('A gallery starts at a wall. Cut a way down first', true);
          else if (!path.length) this.setTip('No mining here: the sea or the bedrock is too near', true);
          else if (!cells.length) this.setTip('Nothing to mine here: it is open already', true);
          else {
            const len = path.length;
            // Deep rock gives more: say what this one will give at its deepest.
            const gives = `${deepest} deep`;
            if (gallery) this.setTip(`Gallery of ${len} ${len === 1 ? 'cell' : 'cells'} · ${gives}`, false);
            else this.setTip(`Drift ${len} ${len === 1 ? 'cell' : 'cells'}, ${PITCH_NAME[this.pitch + 1]} (R / F)${open ? ` · ${open} open to the sky` : ''} · ${gives}`, false);
          }
          this.view.setGhost(cells, 0xffb040, 0x8a3a30, true);
          this.ghostKey = key;
          this.ghostAge = 0;
        }
        return;
      }
      key = 'none';
    } else if (tool.kind === 'move') {
      // A lamp to be carried to another place: where it would stand, and whether it can.
      const lamp = w.blocks[tool.block];
      if (!lamp || !lamp.built || lamp.demolish) {
        this.setTool({ kind: 'select' });
        return;
      }
      const cell = p ? this.frontCell(p) : null;
      if (cell) {
        key = `m:${tool.block}:${cell.x},${cell.y},${cell.z}:${w.blocks.length}:${w.lightVersion}`;
        if (key !== this.ghostKey || this.ghostAge > 0.4) {
          const same = cell.x === lamp.x && cell.y === lamp.y && cell.z === lamp.z;
          const ok = !same && w.canPlace(lamp.type, cell.x, cell.y, cell.z) && w.planSupport([{ x: cell.x, y: cell.y, z: cell.z, type: lamp.type }])[0];
          const name = BLOCKS[lamp.type].name.toLowerCase();
          let text = ok ? `Move the ${name} here` : same ? `Click where the ${name} should stand` : 'It cannot stand there';
          let warn = !ok;
          if (ok && lamp.type === BT.Kindler && !w.cairnNear(cell.x, cell.z)) {
            text = `Within ${KINDLE.range} cells of a cairn light`;
            warn = true;
          } else if (ok && LIT_BY_LIGHT.includes(lamp.type) && !this.litWithout(lamp, cell.x, cell.z)) {
            text += lamp.type === BT.Relay ? ' · no light reaches here to pass on' : ' · no light reaches here: it will stand dark';
            warn = true;
          }
          this.setTip(text, warn);
          this.view.setGhost([{ x: cell.x, y: cell.y, z: cell.z, ok: ok && !(lamp.type === BT.Kindler && !w.cairnNear(cell.x, cell.z)) }], 0xffe08a);
          this.ghostKey = key;
          this.ghostAge = 0;
        }
        return;
      }
      key = 'none';
    } else if (tool.kind === 'level') {
      // The height everything is brought to is that of the ground the drag starts on.
      let cols: [number, number][] = [];
      let to = p ? w.terrain.h[colOf(p.x, p.z)] : 0;
      if (drag && drag.kind === 'level' && drag.start) {
        const c = this.planeCell(this.ray.ray, drag.planeY) ?? { x: drag.start.x, z: drag.start.z };
        cols = rectCols(drag.start.x, drag.start.z, c.x, c.z, false);
        to = drag.start.y;
      } else if (p) cols = [[p.x, p.z]];
      key = `level:${cols.length ? cols[0].join(',') : ''}:${cols.length}:${to}:${w.blocks.length}:${w.terrain.version}`;
      if (key !== this.ghostKey || this.ghostAge > 0.4) {
        let down = 0, up = 0;
        for (const [x, z] of cols) {
          const hh = w.terrain.h[colOf(x, z)];
          if (hh > to) {
            if (!w.canDig(x, z)) continue;
            down++;
            // What is dug away, from the top down to the level.
            for (let y = hh - 1; y >= Math.max(to, hh - LEVEL_MAX, w.terrain.low[colOf(x, z)]) && cells.length < MAX_PLAN; y--) cells.push({ x, y, z, ok: true });
          } else if (hh < to) {
            if (!w.canPlace(BT.Earth, x, hh, z)) continue;
            up++;
            // What is tipped in, from the ground up to the level.
            for (let y = hh; y < Math.min(to, hh + LEVEL_MAX) && cells.length < MAX_PLAN; y++) cells.push({ x, y, z, ok: false });
          }
        }
        const drawn = !!drag && drag.kind === 'level';
        this.setTip(
          !drawn ? `Level to this height (${to}): drag`
            : down + up === 0 ? 'Level already, or it cannot be dug or filled'
            : `Level ${cols.length} cells: ${down ? `dig ${down} down` : ''}${down && up ? ', ' : ''}${up ? `fill ${up} up` : ''}`,
          drawn && down + up === 0,
        );
        // Orange for what is dug away, green for what is filled in.
        this.view.setGhost(drawn ? cells : p ? [{ x: p.x, y: to - 1, z: p.z, ok: true }] : [], 0xffb040, 0x6fbf73);
        this.ghostKey = key;
        this.ghostAge = 0;
      }
      return;
    } else if (tool.kind === 'area') {
      // The edge of the area, on the ground, and what there is in it to gather.
      let box: [number, number, number, number] | null = null;
      if (drag && drag.kind === 'area' && drag.start) {
        const c = this.planeCell(this.ray.ray, drag.planeY) ?? { x: drag.start.x, z: drag.start.z };
        box = this.areaBox(drag.start.x, drag.start.z, c.x, c.z);
      } else if (p) box = [p.x, p.z, p.x, p.z];
      key = `area:${box ? box.join(',') : ''}:${this.areaRes}:${w.terrain.version}`;
      if (key !== this.ghostKey || this.ghostAge > 0.4) {
        if (box) {
          for (const [x, z] of rectCols(box[0], box[1], box[2], box[3], true)) {
            if (cells.length >= MAX_PLAN) break;
            cells.push({ x, y: w.terrain.h[colOf(x, z)] - 1, z, ok: true });
          }
          const found = [0, 0, 0, 0, 0];
          for (const n of w.nodes) {
            if (!n || !n.alive || n.amount <= 0 || n.x < box[0] || n.x > box[2] || n.z < box[1] || n.z > box[3]) continue;
            found[GATHER_NODE.indexOf(n.kind)]++;
          }
          const what = ['trees', 'flax', 'boulders', 'ore outcrops', 'brimglass vents'];
          const list = found.map((n, i) => (n && this.areaRes & (1 << i) ? `${n} ${what[i]}` : '')).filter(Boolean).join(', ');
          const drawn = !!drag && drag.kind === 'area';
          this.setTip(!drawn ? 'Gather area: drag over the ground' : `${box[2] - box[0] + 1} by ${box[3] - box[1] + 1} · ${list || 'nothing to gather here'} · ${this.hands} ${this.hands === 1 ? 'hand' : 'hands'}`, false);
        }
        this.view.setGhost(cells, 0x8fd0ff, 0x8a3a30);
        this.ghostKey = key;
        this.ghostAge = 0;
      }
      return;
    } else if (tool.kind === 'dig' || tool.kind === 'erase') {
      let cols: [number, number][] = [];
      if (drag && (drag.kind === 'dig' || drag.kind === 'erase') && drag.start) {
        const c = this.planeCell(this.ray.ray, drag.planeY) ?? { x: drag.start.x, z: drag.start.z };
        cols = rectCols(drag.start.x, drag.start.z, c.x, c.z, false);
      } else if (p) {
        cols = [[p.x, p.z]];
      }
      const single = cols.length === 1 && p;
      key = `${tool.kind}:${cols.length ? cols[0].join(',') : ''}:${cols.length}:${single && p ? p.y : ''}:${this.digDepth}:${w.blocks.length}:${w.terrain.version}`;
      if (key !== this.ghostKey || this.ghostAge > 0.4) {
        if (tool.kind === 'dig') {
          // The whole depth is shown where there is room to show it; over a wide area, the top level only.
          const deep = cols.length * this.digDepth <= MAX_PLAN ? this.digDepth : 1;
          let n = 0;
          for (const [x, z] of cols) {
            if (cells.length > MAX_PLAN) break;
            const hh = w.terrain.h[colOf(x, z)];
            const ok = w.canDig(x, z);
            if (ok) n++;
            for (let k = 1; k <= deep; k++) {
              if (k > 1 && hh - k < w.terrain.low[colOf(x, z)]) break;
              cells.push({ x, y: hh - k, z, ok });
            }
          }
          const lv = this.digDepth === 1 ? 'one level' : `${this.digDepth} levels`;
          this.setTip(n ? `Dig ${n} ${n === 1 ? 'cell' : 'cells'} ${lv} down (R / F)` : 'Cannot dig here', n === 0);
          this.view.setGhost(cells, 0xffb040, 0x8a3a30);
        } else {
          if (single && p && p.block) {
            cells.push({ x: p.block.x, y: p.block.y, z: p.block.z, ok: false });
            this.setTip(p.block.built ? `Take down this ${BLOCKS[p.block.type].name.toLowerCase()}` : 'Withdraw this blueprint', false);
          } else {
            for (const [x, z] of cols) {
              const hh = w.terrain.h[colOf(x, z)];
              for (let y = hh; y < Math.min(MAXY - 2, hh + 30); y++) {
                if (w.cellBlock[idx(x, y, z)] && cells.length < MAX_PLAN) cells.push({ x, y, z, ok: false });
              }
            }
            this.setTip(cells.length ? `Take down ${cells.length} ${cells.length === 1 ? 'block' : 'blocks'}` : '', false);
          }
          this.view.setGhost(cells);
        }
        this.ghostKey = key;
        this.ghostAge = 0;
      }
      return;
    } else {
      key = 'none';
    }
    if (key !== this.ghostKey) {
      this.ghostKey = key;
      this.view.setGhost([]);
      this.setTip('', false);
    }
  }
  private keptPlan: PlanCell[] = [];

  /** The cell a build tool starts from when the cursor is on the face `p`. */
  private startCell(type: BT, p: Pick): Cell {
    // Earth goes on the ground of the column pointed at, whichever face of it the cursor is on.
    if (type === BT.Earth && !p.block) return { x: p.x, y: this.game.world.terrain.h[colOf(p.x, p.z)], z: p.z };
    // A bridge deck lies level with the top of whatever was pointed at: its start is the cell above that.
    if (type === BT.Span) return { x: p.x + p.nx, y: p.y + 1, z: p.z + p.nz };
    // A stockpile stands on two cells by two: the cursor is at the middle of them.
    if (type === BT.Depot && p.ny === 1) return { x: Math.round(p.px - 1), y: p.y + 1, z: Math.round(p.pz - 1) };
    // A roof is carried on up its own slope: pointing at a slope from above, from its eave, or at its
    // back from inside the house, starts the next course - a step up and back. (Its two ends are left
    // alone: pointed at there, the same course runs on.)
    const b = p.block;
    if (isRoof(type) && b && (b.type === BT.Roof || b.type === BT.RoofL)) {
      const d = b.dir & 3, c = (d + 3) & 3;
      const fromEave = (k: number): boolean => p.nx === DIR4X[k] && p.nz === DIR4Z[k];
      const fromBack = p.nx === -DIR4X[d] && p.nz === -DIR4Z[d];
      if (b.type === BT.Roof && (p.ny === 1 || fromEave(d) || fromBack)) return { x: b.x - DIR4X[d], y: b.y + 1, z: b.z - DIR4Z[d] };
      if (b.type === BT.RoofL && (p.ny === 1 || fromEave(d) || fromEave(c))) return { x: b.x - DIR4X[d] - DIR4X[c], y: b.y + 1, z: b.z - DIR4Z[d] - DIR4Z[c] };
    }
    return this.frontCell(p);
  }

  /**
   * Where a build drag has got to: the cell under the cursor on the level the drag began at. A roof
   * carried on up from a slope is dragged along the course below it, and every slope pointed at gives
   * the cell a step up and back from it, as the first one did - not the cell over its own eave.
   */
  private dragCell(type: BT, ray: THREE.Ray, planeY: number): { x: number; z: number } | null {
    if (isRoof(type)) {
      const p = this.pickVoxel(ray);
      const b = p ? p.block : null;
      if (p && b && b.y === planeY - 1 && (b.type === BT.Roof || b.type === BT.RoofL)) {
        const c = this.startCell(type, p);
        if (c.y === planeY) return c;
      }
    }
    return this.planeCell(ray, planeY);
  }

  /** Would light reach a lamp at this column if it no longer stood where it does? (A relay cannot light itself.) */
  private litWithout(lamp: Block, x: number, z: number): boolean {
    const w = this.game.world;
    for (const l of w.lightSources()) {
      if (l.kind === 2 && l.id === lamp.id) continue;
      const dx = x + 0.5 - l.x, dz = z + 0.5 - l.z;
      if (dx * dx + dz * dz <= l.r * l.r) return true;
    }
    return false;
  }

  /** Where a mine pointed at the face `p` would start: into a wall at the level of its foot, or down from the ground. */
  private boreStart(p: Pick): BoreStart | null {
    if (p.block) return null;
    const t = this.game.world.terrain;
    if (p.ny === 0) {
      // Into a wall: the floor is the level one stands on in front of it.
      const fx = p.x + p.nx, fz = p.z + p.nz;
      if (fx < 1 || fz < 1 || fx >= MAP - 1 || fz >= MAP - 1) return null;
      let f = p.y;
      while (f > 0 && !t.ground(fx, f - 1, fz)) f--;
      const dir = p.nx === -1 ? 0 : p.nz === -1 ? 1 : p.nx === 1 ? 2 : 3;
      return { x: p.x, z: p.z, f, dir };
    }
    if (p.ny === 1) return { x: p.x, z: p.z, f: p.y, dir: -1 };
    return null;
  }

  /**
   * The cells of a drift from `s` towards the column (cx, cz): straight along one axis, at most
   * MINE.max long. Started from above it steps down until there is ground enough over it for a
   * roof; from there on, and from the first cell if it starts at a wall, it runs at the chosen pitch.
   * Away from the sea it may go on down below the tide line, as far as the bedrock.
   */
  private borePath(s: BoreStart, cx: number, cz: number): { x: number; z: number; f: number }[] {
    const t = this.game.world.terrain;
    const dx = cx - s.x, dz = cz - s.z;
    let dir = s.dir;
    let n = 1;
    if (dir >= 0) n = Math.max(1, dx * DIR4X[dir] + dz * DIR4Z[dir] + 1);
    else if (dx !== 0 || dz !== 0) {
      dir = Math.abs(dx) >= Math.abs(dz) ? (dx > 0 ? 0 : 2) : dz > 0 ? 1 : 3;
      n = Math.max(Math.abs(dx), Math.abs(dz)) + 1;
    } else dir = 0;
    n = Math.min(MINE.max, n);
    const out: { x: number; z: number; f: number }[] = [];
    let f = s.f;
    let under = s.dir >= 0;
    for (let i = 0; i < n; i++) {
      const x = s.x + DIR4X[dir] * i, z = s.z + DIR4Z[dir] * i;
      if (x < 2 || z < 2 || x >= MAP - 2 || z >= MAP - 2) break;
      if (i > 0) {
        if (!under) f -= 1;
        else f += this.pitch;
      }
      if (f < t.low[colOf(x, z)] || f > MAXY - 6) break;
      out.push({ x, z, f });
      // Two cells of tunnel and one of roof fit under the ground here: from now on it holds its pitch.
      if (!under && f + 1 <= t.h[colOf(x, z)] - 1 - MINE.roof - 1) under = true;
    }
    return out;
  }

  /**
   * The cells of a gallery: a level room cut into the rock from a wall, from the cell pointed at to
   * the column (cx, cz), no more than MINE.room cells on a side. The rows are walked to and fro, so
   * that each cell lies next to the one before it.
   */
  private galleryPath(s: BoreStart, cx: number, cz: number): { x: number; z: number; f: number }[] {
    const t = this.game.world.terrain;
    const clampTo = (v: number, from: number): number => Math.max(from - (MINE.room - 1), Math.min(from + (MINE.room - 1), v));
    const ex = clampTo(cx, s.x), ez = clampTo(cz, s.z);
    const sx = ex < s.x ? -1 : 1, sz = ez < s.z ? -1 : 1;
    const out: { x: number; z: number; f: number }[] = [];
    let flip = false;
    for (let z = s.z; z !== ez + sz; z += sz) {
      const row: { x: number; z: number; f: number }[] = [];
      for (let x = s.x; x !== ex + sx; x += sx) {
        if (x < 2 || z < 2 || x >= MAP - 2 || z >= MAP - 2) continue;
        if (s.f < t.low[colOf(x, z)] || out.length + row.length >= MINE.cells) continue;
        row.push({ x, z, f: s.f });
      }
      if (flip) row.reverse();
      flip = !flip;
      out.push(...row);
    }
    return out;
  }

  /** Where the cursor rests on the world, for showing it to the other players. */
  cursorWorld(): { x: number; y: number; z: number } | null {
    const p = this.inside ? this.pick : null;
    return p ? { x: p.px, y: p.py, z: p.pz } : null;
  }

  /** What the thing under the cursor is and how it stands, when it is a store, a lamp or a cairn light. */
  private hoverText(ray: THREE.Ray): string {
    const g = this.game;
    const w = g.world;
    const p = this.pick;
    const o = ray.origin, d = ray.direction;
    const maxT = p ? p.t + 0.6 : 400;
    for (const c of w.cairns) {
      if (this.cut !== null && c.y >= this.cut) continue;
      const cx = c.x + 0.5 - o.x, cy = c.y + 1 - o.y, cz = c.z + 0.5 - o.z;
      const tc = cx * d.x + cy * d.y + cz * d.z;
      if (tc < 0 || tc > maxT + 1) continue;
      if (cx * cx + cy * cy + cz * cz - tc * tc > 1.1) continue;
      if (c.lit) return `Cairn light · lit. Wards work within ${LIGHT.cairn} cells of it`;
      if (c.foe) {
        if (g.time - c.kindled < 2) return `Drowned light · ${Math.round(c.progress * 100)}% clean. Guard the ward`;
        return `Drowned light · sends raiders. A kindling ward within ${KINDLE.range} cells burns it clean`;
      }
      if (g.time - c.kindled < 2) return `Cairn light · waking, ${Math.round(c.progress * 100)}%`;
      return `Cairn light · cold. Set a kindling ward within ${KINDLE.range} cells to wake it`;
    }
    // The beacon's tower hides what stands behind it (the same box a click is tested against).
    const bc = w.beacon;
    const tb = this.rayBox(ray, bc.x + 0.3, bc.y, bc.z + 0.3, bc.x + BEACON.size - 0.3, bc.y + BEACON.tall, bc.z + BEACON.size - 0.3);
    const onBeacon = tb >= 0 && tb < maxT;
    for (const h of w.loose.values()) {
      if (this.cut !== null && h.y >= this.cut) continue;
      const cx = h.x + 0.5 - o.x, cy = h.y + 0.25 - o.y, cz = h.z + 0.5 - o.z;
      const tc = cx * d.x + cy * d.y + cz * d.z;
      if (tc < 0 || tc > maxT + 0.5 || (onBeacon && tc > tb)) continue;
      if (cx * cx + cy * cy + cz * cz - tc * tc > 0.3) continue;
      return `${h.n} ${RES_NAME[h.kind]} · ${g.roomFor(h.kind) > 0 ? 'to be carried in' : 'no room: lay out a stockpile'}`;
    }
    // (How many souls wait and how far the next has come is told in the beacon's own panel, not here.)
    if (onBeacon) return `The lighthouse · lights ${LIGHT.beacon} cells. Click it for the souls`;
    const b = p?.block;
    if (!b) return '';
    if (b.type === BT.Rack) {
      const aside = b.want ? ` · kept for ${RES_NAME[b.want]}` : '';
      if (!b.built) return `Weapon rack, not yet built${aside}`;
      if (b.stock > 0 && b.store) return `Weapon rack · ${resText(b.store, b.stock)} of ${PILE_CAPS[b.store]}${aside}. Click to choose`;
      return `Weapon rack · empty${aside}. Click to choose`;
    }
    if (b.type === BT.Depot) {
      const aside = b.want ? ` · kept for ${RES_NAME[b.want]}` : '';
      if (!b.built) return `Stockpile, not yet built${aside}. Click to choose what it holds`;
      if (b.stock > 0 && b.store === 'gravel') return `Stockpile · ${b.stock} of ${PILE_CAPS.gravel} gravel: full, it sets into 4 stone${aside}. Click to choose`;
      if (b.stock > 0 && b.store) {
        // Kept for something else now: what is in it is carried off - if anything else has room for it.
        const clearing = b.want && b.want !== b.store ? ` · being cleared for ${RES_NAME[b.want]}` : '';
        const stuck = clearing && g.roomFor(b.store) <= 0 ? ', but nowhere has room for it' : '';
        return `Stockpile · ${b.stock} of ${PILE_CAPS[b.store]} ${RES_NAME[b.store]}${clearing ? clearing + stuck : aside}. Click to choose`;
      }
      return `Stockpile · empty${aside}. Click to choose`;
    }
    if (!b.built) return '';
    if (b.type === BT.Furnace) {
      const ore = b.got?.ore ?? 0, brim = b.got?.brim ?? 0;
      const state = b.stock >= FURNACE.plate ? 'plate full' : ore >= FURNACE.ore && brim >= FURNACE.brim ? 'smelting' : 'cold';
      return `Furnace · ${ore} ore, ${brim} brimglass · ${b.stock} of ${FURNACE.plate} bars · ${state}`;
    }
    if (isBench(b.type)) {
      const q = b.orders?.length ?? 0;
      return `${BLOCKS[b.type].name} · ${q ? `${q} of ${ORDERS_MOST} asked for` : 'nothing asked for'}. Click to add work`;
    }
    // A lamp: where its light comes from, where it sends it on, and that it can be carried elsewhere.
    const moving = b.to ? ' · waiting to be carried to its new place (take the mark down to leave it here)' : MOVABLE.includes(b.type) ? ' · click to have it carried somewhere else' : '';
    if (LIT_BY_LIGHT.includes(b.type)) {
      const lights = w.lightSources();
      const link = w.links.find((l) => l.to === b.id);
      const src = link ? lights[link.from] : undefined;
      const from = !src ? '' : src.kind === 0 ? 'lit by the lighthouse' : src.kind === 1 ? 'lit by a cairn light' : 'lit by a relay lamp';
      const state = !b.on ? 'dark: no light reaches it' : b.type === BT.Spark && b.coolUntil > g.time ? `${from}, cooling down` : from || 'lit';
      let sends = '';
      if (b.type === BT.Relay && b.on) {
        const mine = lights.findIndex((l) => l.kind === 2 && l.id === b.id);
        const fed = w.links.filter((l) => l.from === mine).length;
        sends = fed ? ` · passes it on to ${fed} ${fed === 1 ? 'lamp' : 'lamps'}` : ' · no lamp in its ring yet';
      }
      return `${BLOCKS[b.type].name} · ${state}${sends}${moving}`;
    }
    if (b.type === BT.Kindler) return `${b.on ? 'Kindling ward · waking the cairn' : 'Kindling ward · no cold cairn in reach'}${moving}`;
    return '';
  }
  private hoverTip = '';

  /** The size of the line at the cursor, measured once for each text (reading a size forces a layout). */
  private tipW = 0;
  private tipH = 0;

  private setTip(text: string, bad: boolean): void {
    const el = this.tipEl;
    if (!text) {
      el.classList.add('hidden');
      return;
    }
    if (el.textContent !== text) {
      el.textContent = text;
      this.tipW = 0;
    }
    el.classList.remove('hidden');
    el.classList.toggle('bad', bad);
  }

  // ---- pointer ------------------------------------------------------------------------------

  private onDown = (e: PointerEvent): void => {
    if (!this.enabled) return;
    this.canvas.setPointerCapture(e.pointerId);
    this.mx = e.clientX;
    this.my = e.clientY;
    this.inside = true;
    this.shift = e.shiftKey;
    this.alt = e.altKey;
    if (this.drag) return;
    const ray = this.setRay(e.clientX, e.clientY);
    const pick = this.pickVoxel(ray);
    this.pick = pick;
    const base: Drag = { kind: 'box', button: e.button, x0: e.clientX, y0: e.clientY, lx: e.clientX, ly: e.clientY, moved: false, start: null, planeY: 0, quiet: this.host.ringDismissed(e.timeStamp) };
    if (e.button === 2) {
      this.drag = { ...base, kind: 'orbit' };
      return;
    }
    if (e.button === 1) {
      this.drag = { ...base, kind: 'pan' };
      e.preventDefault();
      return;
    }
    if (e.button !== 0) return;
    const tool = this.tool;
    if (tool.kind === 'select' || this.game.placing) {
      this.drag = e.altKey ? { ...base, kind: 'orbit' } : base;
      return;
    }
    if (!pick) return;
    if (tool.kind === 'build') {
      const s = this.startCell(tool.type, pick);
      this.drag = { ...base, kind: 'build', start: s, planeY: s.y };
    } else if (tool.kind === 'mine') {
      const bore = this.boreStart(pick);
      if (!bore) return;
      // A drift started from above slides on the ground it was started on; a gallery on its own floor.
      this.drag = { ...base, kind: 'mine', start: { x: bore.x, y: bore.f, z: bore.z }, planeY: bore.dir >= 0 ? bore.f + 0.5 : pick.py, bore };
    } else if (tool.kind === 'move') {
      const s = this.frontCell(pick);
      this.drag = { ...base, kind: 'move', start: s, planeY: s.y };
    } else if (tool.kind === 'level') {
      // The drag slides on the level it starts on, and that level is what the ground is brought to.
      const hh = this.game.world.terrain.h[colOf(pick.x, pick.z)];
      this.drag = { ...base, kind: 'level', start: { x: pick.x, y: hh, z: pick.z }, planeY: hh };
    } else {
      this.drag = { ...base, kind: tool.kind, start: { x: pick.x, y: pick.y, z: pick.z }, planeY: pick.y + 1 };
    }
    this.ghostKey = '';
  };

  private onMove = (e: PointerEvent): void => {
    this.mx = e.clientX;
    this.my = e.clientY;
    this.shift = e.shiftKey;
    this.alt = e.altKey;
    const d = this.drag;
    if (!d) return;
    const dx = e.clientX - d.lx;
    const dy = e.clientY - d.ly;
    d.lx = e.clientX;
    d.ly = e.clientY;
    if (!d.moved && Math.hypot(e.clientX - d.x0, e.clientY - d.y0) > 5) d.moved = true;
    if (d.kind === 'orbit') {
      if (d.moved) this.rig.orbit(dx, dy);
    } else if (d.kind === 'pan') {
      this.rig.pan(dx, dy);
    } else if (d.kind === 'box') {
      const r = this.canvas.getBoundingClientRect();
      this.overlay.box = d.moved ? { x0: d.x0 - r.left, y0: d.y0 - r.top, x1: e.clientX - r.left, y1: e.clientY - r.top } : null;
    }
  };

  private onCancel = (): void => {
    this.cancelDrag();
  };

  private cancelDrag(): void {
    this.drag = null;
    this.overlay.box = null;
    this.ghostKey = '';
  }

  private onUp = (e: PointerEvent): void => {
    if (this.canvas.hasPointerCapture(e.pointerId)) this.canvas.releasePointerCapture(e.pointerId);
    const d = this.drag;
    if (!d || e.button !== d.button) return;
    this.drag = null;
    this.overlay.box = null;
    this.ghostKey = '';
    if (!this.enabled) return;
    const game = this.game;
    const ray = this.setRay(e.clientX, e.clientY);
    switch (d.kind) {
      case 'orbit':
        if (!d.moved && d.button === 2) this.rightClick(ray);
        break;
      case 'pan':
        break;
      case 'box':
        if (game.placing) {
          // Choosing the beacon's place: a click sets it down, if it can stand there.
          if (d.moved) break;
          const p = this.pickVoxel(ray);
          const site = p ? this.siteAt(p) : null;
          if (site && game.world.canFound(site.x, site.z)) {
            this.host.issue({ k: 'found', x: site.x, z: site.z });
            this.host.sfx('blueprint');
          } else this.host.sfx('error');
          break;
        }
        if (d.moved) this.boxSelect(d, e);
        else if (!d.quiet) this.clickSelect(ray, e.shiftKey, e.clientX, e.clientY);
        break;
      case 'build': {
        if (this.tool.kind !== 'build' || !d.start) break;
        const type = this.tool.type;
        const c = BLOCKS[type].drag && d.moved ? (this.dragCell(type, ray, d.planeY) ?? d.start) : d.start;
        const plan = this.buildCells(type, d.start, c.x, c.z);
        const host = this.host;
        const nothing = (): void => {
          host.sfx('error');
          host.note(
            type === BT.Earth
              ? 'Fill only on open ground, at most four levels up.'
              : type === BT.Depot
                ? 'A stockpile needs level ground, two by two.'
                : 'Nothing to stand on there.',
            'warn',
          );
        };
        if (!plan.length) {
          nothing();
          break;
        }
        host.issue(type === BT.Earth ? { k: 'plan', cells: plan, max: this.hands } : { k: 'plan', cells: plan }, (res) => {
          if (res.n > 0) {
            this.noteUsed(type);
            host.sfx('blueprint');
            // The sawhorse a new hold begins with: set down, the hand is empty again.
            if (this.handed && this.tool.kind === 'build' && this.tool.type === type) this.setTool({ kind: 'select' });
            if (res.refused > 0 && plan.length > 1) host.note(`${res.refused} left out: ${type === BT.Earth ? 'cannot be filled' : type === BT.Depot ? 'no level ground' : type === BT.Span ? 'too far for the ropes: raise the posts' : 'nothing to stand on'}.`, 'info');
          } else nothing();
        });
        break;
      }
      case 'mine': {
        if (!d.bore) break;
        const c = d.moved ? this.planeCell(ray, d.planeY) : null;
        const gallery = e.shiftKey && d.bore.dir >= 0;
        const path = gallery ? this.galleryPath(d.bore, c ? c.x : d.bore.x, c ? c.z : d.bore.z) : this.borePath(d.bore, c ? c.x : d.bore.x, c ? c.z : d.bore.z);
        const host = this.host;
        const done = (r: CmdResult): void => {
          host.sfx(r.n ? 'blueprint' : 'error');
          if (!r.n) host.note('Nothing to mine there.', 'warn');
        };
        if (e.shiftKey && d.bore.dir < 0) {
          host.sfx('error');
          host.note('A gallery starts at a wall. Cut a way down first.', 'warn');
        } else if (path.length) host.issue(gallery ? { k: 'mine', path, max: this.hands, pillars: true } : { k: 'mine', path, max: this.hands }, done);
        else done({ n: 0, refused: 0 });
        break;
      }
      case 'move': {
        const tool = this.tool;
        if (tool.kind !== 'move' || !d.start) break;
        const host = this.host;
        const lamp = game.world.blocks[tool.block];
        const name = lamp ? BLOCKS[lamp.type].name.toLowerCase() : 'lamp';
        host.issue({ k: 'moveLamp', block: tool.block, x: d.start.x, y: d.start.y, z: d.start.z }, (r) => {
          host.sfx(r.n ? 'blueprint' : 'error');
          if (r.n) host.note(`The ${name} will be carried over.`, 'info');
          else host.note(`The ${name} cannot stand there.`, 'warn');
        });
        this.setTool({ kind: 'select' });
        break;
      }
      case 'dig': {
        if (!d.start) break;
        const c = this.planeCell(ray, d.planeY) ?? d.start;
        const cols = rectCols(d.start.x, d.start.z, d.moved ? c.x : d.start.x, d.moved ? c.z : d.start.z, false).slice(0, MAX_COLS).map(([x, z]) => ({ x, z }));
        const host = this.host;
        host.issue({ k: 'dig', cols, depth: this.digDepth, max: this.hands }, (r) => {
          host.sfx(r.n ? 'blueprint' : 'error');
          if (!r.n) host.note('That ground cannot be dug.', 'warn');
        });
        break;
      }
      case 'level': {
        if (!d.start) break;
        const c = this.planeCell(ray, d.planeY) ?? d.start;
        const cols = rectCols(d.start.x, d.start.z, d.moved ? c.x : d.start.x, d.moved ? c.z : d.start.z, false).slice(0, MAX_COLS).map(([x, z]) => ({ x, z }));
        const host = this.host;
        if (!d.moved) {
          host.note('Level: drag over the ground.', 'info');
          break;
        }
        host.issue({ k: 'level', cols, y: d.start.y, max: this.hands }, (r) => {
          host.sfx(r.n ? 'blueprint' : 'error');
          if (!r.n) host.note('Nothing to level there.', 'warn');
        });
        break;
      }
      case 'area': {
        if (!d.start) break;
        const host = this.host;
        if (!d.moved) {
          host.note('Gather area: drag over the ground.', 'info');
          break;
        }
        if (!this.areaRes) {
          host.sfx('error');
          host.note('Choose what to gather first.', 'warn');
          break;
        }
        const c = this.planeCell(ray, d.planeY) ?? d.start;
        const [x0, z0, x1, z1] = this.areaBox(d.start.x, d.start.z, c.x, c.z);
        host.issue({ k: 'area', x0, z0, x1, z1, res: this.areaRes, max: this.hands }, (r) => host.sfx(r.n ? 'blueprint' : 'error'));
        break;
      }
      case 'erase': {
        if (!d.start) break;
        const host = this.host;
        if (!d.moved) {
          const p = this.pickVoxel(ray);
          if (p && p.block) {
            host.issue({ k: 'erase', block: p.block.id });
            host.sfx('click');
          } else if (p)
            host.issue({ k: 'eraseCols', cols: [{ x: p.x, z: p.z }] }, (r) => {
              if (r.n) host.sfx('click');
            });
          break;
        }
        const c = this.planeCell(ray, d.planeY) ?? d.start;
        const cols = rectCols(d.start.x, d.start.z, c.x, c.z, false).slice(0, MAX_COLS).map(([x, z]) => ({ x, z }));
        host.issue({ k: 'eraseCols', cols }, (r) => host.sfx(r.n ? 'click' : 'error'));
        break;
      }
    }
  };

  /** The box of a gather area dragged from one column to another: no longer or wider than an area may be. */
  private areaBox(ax: number, az: number, bx: number, bz: number): [number, number, number, number] {
    const lim = WORK.edge - 1;
    bx = Math.max(ax - lim, Math.min(ax + lim, bx));
    bz = Math.max(az - lim, Math.min(az + lim, bz));
    return [Math.max(1, Math.min(ax, bx)), Math.max(1, Math.min(az, bz)), Math.min(MAP - 2, Math.max(ax, bx)), Math.min(MAP - 2, Math.max(az, bz))];
  }

  /** Is the tool in hand one that marks out work (so that "hands" means something)? */
  worksTool(): boolean {
    const t = this.tool;
    return t.kind === 'dig' || t.kind === 'level' || t.kind === 'mine' || t.kind === 'area' || (t.kind === 'build' && t.type === BT.Earth);
  }

  /** Can the piece in hand be drawn several high (so that R and F set a height)? */
  stacks(): boolean {
    const t = this.tool;
    if (t.kind !== 'build') return false;
    const def = BLOCKS[t.type];
    return def.drag && (def.flags & F_STRUCT) !== 0 && t.type !== BT.Span && !oneCourse(t.type);
  }

  /** Can the piece in hand be turned (Z)? */
  turns(): boolean {
    const t = this.tool;
    return t.kind === 'build' && (isStairs(t.type) || t.type === BT.Corner || TURNS_FLAT.includes(t.type) || this.wide(t.type) || (isShaped(t.type) && !ALL_ROUND.includes(t.type)));
  }

  /** A piece that is longer one way than the other, and so can be laid two ways. */
  private wide(type: BT): boolean {
    const d = BLOCKS[type].dims;
    return !!d && d[0] !== d[2];
  }

  /** Raise (+1) or lower (-1) what the tool in hand draws: a wall's height, a dig's depth, a mine's pitch, what a stockpile is for. */
  stepHeight(dir: number): void {
    const t = this.tool;
    if (t.kind === 'mine') this.pitch = Math.max(-1, Math.min(1, this.pitch + dir));
    else if (t.kind === 'dig') this.digDepth = Math.max(1, Math.min(DIG_DEPTH, this.digDepth + dir));
    else if (t.kind === 'build' && t.type === BT.Depot) {
      const i = PILE_KINDS.indexOf(this.pileKind);
      this.pileKind = PILE_KINDS[(i + (dir > 0 ? 1 : PILE_KINDS.length - 1)) % PILE_KINDS.length];
    } else if (this.stacks()) this.height = Math.max(1, Math.min(MAX_HEIGHT, this.height + dir));
    else if (this.turns()) {
      this.turn(dir);
      return;
    } else return;
    this.ghostKey = '';
    this.host.toolChanged();
  }

  /** Turn the piece in hand a quarter (dir +1 or -1). With `hand`, corner stairs swap the hand they turn to instead. */
  turn(dir: number, hand = false): void {
    const t = this.tool;
    if (t.kind !== 'build') return;
    const piece = t.type;
    if (hand && piece === BT.SideStairs) this.sideHand ^= 4;
    else if (isFlight(piece) || piece === BT.StairStone) {
      // Starting from the way the flight is shown now; the choice holds for this cell.
      const s = this.pick ? this.frontCell(this.pick) : null;
      const now = s ? this.stairDirAt(s) : this.stairDir;
      this.stairDir = (now + (dir > 0 ? 1 : 3)) & 3;
      this.stairHeld = s ? `${s.x},${s.y},${s.z}` : '';
    } else if (piece === BT.Winder) {
      this.winderDir = hand ? this.winderDir ^ 4 : (this.winderDir & 4) | ((this.winderDir + (dir > 0 ? 1 : 3)) & 3);
    } else if (piece === BT.Corner) {
      // It stays as turned until another tool is taken up.
      this.cornerDir = (this.cornerHeld ? this.cornerDir + (dir > 0 ? 1 : 3) : this.cornerDir) & 3;
      this.cornerHeld = true;
    } else if (isShaped(piece)) {
      if (ALL_ROUND.includes(piece)) return;
      // Starting from the way it is shown now; it stays as turned until another tool is taken up.
      const s = this.pick ? this.startCell(piece, this.pick) : null;
      const now = this.faceHeld || !s ? this.faceDir : this.faceAt(piece, s.x, s.y, s.z, null);
      this.faceDir = (now + (dir > 0 ? 1 : 3)) & 3;
      this.faceHeld = true;
    } else if (FACES.includes(piece)) this.flatDir = (this.flatDir + (dir > 0 ? 1 : 3)) & 3;
    else if (TURNS_FLAT.includes(piece) || this.wide(piece)) this.flatDir ^= 1;
    else return;
    this.ghostKey = '';
    this.host.toolChanged();
  }

  /**
   * How well a shaped stone set in this cell sits with its face to each of the four sides: the way
   * it fits what stands round it - a parapet looks out over the drop, a corner piece turns its
   * corner away from the two walls it joins, a wall end its back to the wall - and, by a hair,
   * towards the eye, which settles it where the surroundings give no single answer. `mine` holds
   * the other cells laid out with it.
   */
  private faceScores(type: BT, x: number, y: number, z: number, mine: Set<number> | null): number[] {
    const w = this.game.world;
    const t = w.terrain;
    const filled = (cx: number, cy: number, cz: number): boolean => {
      if (cx < 0 || cz < 0 || cx >= MAP || cz >= MAP || cy < 0) return true;
      if (cy >= MAXY) return false;
      const i = idx(cx, cy, cz);
      return (mine !== null && mine.has(i)) || w.cellBlock[i] !== 0 || t.ground(cx, cy, cz);
    };
    // Each side: 0 with something beside it at this level, 1 with a floor beside it, 2 with a drop.
    const open: number[] = [];
    for (let d = 0; d < 4; d++) {
      const nx = x + DIR4X[d], nz = z + DIR4Z[d];
      open.push(filled(nx, y, nz) ? 0 : filled(nx, y - 1, nz) ? 1 : 2);
    }
    const fit = FIT[type] ?? FACE_FIT;
    const cam = this.stage.camera.position;
    const ex = cam.x - (x + 0.5), ez = cam.z - (z + 0.5);
    const el = Math.hypot(ex, ez) || 1;
    const out: number[] = [];
    for (let d = 0; d < 4; d++) {
      let score = 0;
      for (let k = 0; k < 4; k++) score += fit[k] * open[(d + k) & 3];
      // A corner piece looks along the diagonal between its two outer sides.
      const c = (d + 3) & 3;
      const fx = fit === CORNER_FIT ? DIR4X[d] + DIR4X[c] : DIR4X[d], fz = fit === CORNER_FIT ? DIR4Z[d] + DIR4Z[c] : DIR4Z[d];
      out.push(score + (0.01 * (fx * ex + fz * ez)) / el);
    }
    if (isRoof(type) && type !== BT.RoofCap) {
      // A roof goes by the roof round it before anything else: a slope carries on the slope a course
      // below, a ridge lies between two slopes, and the lowest course turns its back to the house.
      const at = (cx: number, cy: number, cz: number): Block | undefined =>
        cx < 0 || cz < 0 || cx >= MAP || cz >= MAP || cy < 0 || cy >= MAXY ? undefined : w.blocks[w.cellBlock[idx(cx, cy, cz)]];
      const roofAt = (cx: number, cy: number, cz: number): number => {
        const b = at(cx, cy, cz);
        return b && isRoof(b.type) ? 1 : 0;
      };
      const built = (cx: number, cy: number, cz: number): boolean => {
        const i = cx < 0 || cz < 0 || cx >= MAP || cz >= MAP || cy < 0 || cy >= MAXY ? -1 : idx(cx, cy, cz);
        return i >= 0 && (w.cellBlock[i] !== 0 || (mine !== null && mine.has(i)));
      };
      for (let d = 0; d < 4; d++) {
        const dx = DIR4X[d], dz = DIR4Z[d];
        const down = roofAt(x + dx, y - 1, z + dz);
        if (type === BT.Ridge) out[d] += 1.5 * (down + roofAt(x - dx, y - 1, z - dz));
        else if (type === BT.RoofL) {
          const c = (d + 3) & 3;
          out[d] += 1.5 * (down + roofAt(x + DIR4X[c], y - 1, z + DIR4Z[c]));
        } else {
          out[d] += 3 * down;
          // The house lies behind it: something built at this level or the one below, a little way back, and nothing like it in front.
          let back = 0, front = 0;
          for (let k = 1; k <= 8 && !back; k++) if (built(x - dx * k, y - 1, z - dz * k) || built(x - dx * k, y, z - dz * k)) back = 1;
          for (let k = 1; k <= 8 && !front; k++) if (built(x + dx * k, y - 1, z + dz * k) || built(x + dx * k, y, z + dz * k)) front = 1;
          out[d] += 0.8 * (back - front);
        }
      }
    }
    return out;
  }

  /** The side a shaped stone set in this cell turns its face to, when the player has not turned it by hand. */
  private faceAt(type: BT, x: number, y: number, z: number, mine: Set<number> | null): number {
    if (ALL_ROUND.includes(type)) return 0;
    const sc = this.faceScores(type, x, y, z, mine);
    let best = 0;
    for (let d = 1; d < 4; d++) if (sc[d] > sc[best]) best = d;
    return best;
  }

  /**
   * Turn every shaped stone of a plan the way it fits, or the way the player turned it. A run
   * dragged in a line faces one way from end to end; a ring faces outwards all round; a filled
   * area is turned stone by stone.
   */
  private turnShaped(cells: PlanCell[], how: 'line' | 'ring' | 'each'): void {
    const stones = cells.filter((c) => isShaped(c.type) && c.type !== BT.LongBay);
    if (!stones.length) return;
    if (this.faceHeld || ALL_ROUND.includes(stones[0].type)) {
      for (const c of stones) c.dir = ALL_ROUND.includes(c.type) ? 0 : this.faceDir;
      return;
    }
    const mine = new Set<number>();
    for (const c of cells) mine.add(idx(c.x, c.y, c.z));
    if (how === 'ring') {
      // Where the ring turns a corner it takes the corner piece, if there is one.
      for (const c of stones) {
        const to = CORNER_OF[c.type];
        if (to === undefined) continue;
        const nb: number[] = [];
        for (let d = 0; d < 4; d++) if (mine.has(idx(c.x + DIR4X[d], c.y, c.z + DIR4Z[d]))) nb.push(d);
        if (nb.length === 2 && ((nb[0] ^ nb[1]) & 1)) c.type = to;
      }
    }
    if (how === 'line') {
      const total = [0, 0, 0, 0];
      for (const c of stones) this.faceScores(c.type, c.x, c.y, c.z, mine).forEach((v, d) => (total[d] += v));
      let best = 0;
      for (let d = 1; d < 4; d++) if (total[d] > total[best]) best = d;
      for (const c of stones) c.dir = best;
      return;
    }
    // The middle of what is drawn: a ring turns its faces away from it.
    let mx = 0, mz = 0;
    for (const c of stones) {
      mx += c.x;
      mz += c.z;
    }
    mx /= stones.length;
    mz /= stones.length;
    for (const c of stones) {
      const sc = this.faceScores(c.type, c.x, c.y, c.z, mine);
      if (how === 'ring') {
        const ox = c.x - mx, oz = c.z - mz;
        const ol = Math.hypot(ox, oz) || 1;
        const corner = (FIT[c.type] ?? FACE_FIT) === CORNER_FIT;
        for (let d = 0; d < 4; d++) {
          const k = (d + 3) & 3;
          const fx = corner ? DIR4X[d] + DIR4X[k] : DIR4X[d], fz = corner ? DIR4Z[d] + DIR4Z[k] : DIR4Z[d];
          sc[d] += (0.6 * (fx * ox + fz * oz)) / ol;
        }
      }
      let best = 0;
      for (let d = 1; d < 4; d++) if (sc[d] > sc[best]) best = d;
      c.dir = best;
    }
  }

  /** What stockpiles laid out from now on are kept for (null: whatever is brought first). */
  setPileKind(kind: ResKind | null): void {
    this.pileKind = kind;
    this.ghostKey = '';
    this.host.toolChanged();
  }

  /** One more hand (+1) or one fewer (-1) for the next place of work. */
  stepHands(dir: number): void {
    this.hands = Math.max(0, Math.min(MAX_WORKERS, this.hands + dir));
    this.ghostKey = '';
    this.host.toolChanged();
  }

  /** Gather this in the next gather area, or not (i is an index into GATHERED). */
  toggleAreaRes(i: number): void {
    this.areaRes ^= 1 << i;
    this.ghostKey = '';
    this.host.toolChanged();
  }

  private onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    if (!this.enabled) return;
    // With Shift held, the wheel raises and lowers what is being drawn.
    if (e.shiftKey && this.tool.kind !== 'select') {
      const d = e.deltaY || e.deltaX;
      if (d !== 0) this.stepHeight(d < 0 ? 1 : -1);
      return;
    }
    let dy = e.deltaY;
    if (e.deltaMode === 1) dy *= 32;
    dy = Math.max(-160, Math.min(160, dy));
    const p = this.pick;
    this.rig.zoom(dy * (e.ctrlKey ? 0.008 : 0.0017), p ? this.v.set(p.px, p.py, p.pz) : undefined);
  };

  // ---- selecting and ordering ---------------------------------------------------------------

  /** Every stockpile of the yard this one stands in (pallets no more than an aisle apart). */
  private yardOf(b: Block): number[] {
    const w = this.game.world;
    const all = [...w.depots].map((id) => w.blocks[id]!).filter((o) => o.type === b.type);
    for (const o of w.blocks) if (o && !o.built && o.type === b.type) all.push(o);
    const seen = new Set<number>([b.id]);
    const queue = [b];
    while (queue.length) {
      const c = queue.pop()!;
      for (const o of all) {
        if (seen.has(o.id) || Math.abs(o.y - c.y) > 1 || Math.max(Math.abs(o.x - c.x), Math.abs(o.z - c.z)) > 3) continue;
        seen.add(o.id);
        queue.push(o);
      }
    }
    return [...seen];
  }

  private clickSelect(ray: THREE.Ray, add: boolean, sx = 0, sy = 0): void {
    const pick = this.pickVoxel(ray);
    const u = this.pickUnit(ray, pick ? pick.t : 400, 0);
    const now = performance.now();
    if (u) {
      if (now - this.lastClickT < 320 && this.lastClickId === u.id) {
        // Double click: everyone of the same trade that is in view.
        const ids: number[] = [];
        const o = { x: 0, y: 0 };
        for (const other of this.game.units) {
          if (!other.alive || other.team !== 0 || other.role !== u.role) continue;
          if (!this.overlay.project(this.stage.camera, other.x, other.y + 0.5, other.z, o)) continue;
          if (o.x < 0 || o.y < 0 || o.x > this.stage.width || o.y > this.stage.height) continue;
          ids.push(other.id);
        }
        this.select(ids, add);
      } else if (add && this.selected.has(u.id)) {
        this.selected.delete(u.id);
        this.host.selectionChanged();
      } else {
        this.select([u.id], add);
      }
      this.lastClickT = now;
      this.lastClickId = u.id;
      this.host.sfx('select');
      return;
    }
    this.lastClickId = 0;
    // The beacon or a cairn light, if that is what stands nearest under the pointer (before the stores: one may stand behind the tower).
    if (this.landmarkRing(ray, pick ? pick.t + 0.3 : 400, sx, sy)) {
      this.host.sfx('select');
      return;
    }
    // A stockpile or a weapon rack: choose what it holds (with Shift, the whole yard, or every rack beside it).
    const pile = pick?.block;
    if (pile && isStore(pile.type)) {
      this.host.pileMenu(add ? this.yardOf(pile) : [pile.id], sx, sy);
      this.host.sfx('select');
      return;
    }
    // Anything else that can be given a task: a ring of what fits it. Bare ground only with nobody selected -
    // with a selection, a click on the ground lets it go, as it always did.
    if (this.taskRing(ray, pick, sx, sy, this.selected.size === 0)) {
      this.host.sfx('select');
      return;
    }
    if (!add && this.selected.size) this.select([]);
  }

  // ---- the ring of tasks ----------------------------------------------------------------------

  private readonly pp = { x: 0, y: 0, z: 0 };
  private readonly pq = { x: 0, y: 0, z: 0, w: 1 };

  /** A fallen block, log or rock under the pointer, no farther off than what the ray hits behind it. */
  private pickPiece(ray: THREE.Ray, maxT: number): Debris | null {
    const o = ray.origin;
    const d = ray.direction;
    let best: Debris | null = null;
    let bestT = maxT + 0.4;
    for (const p of this.game.phys.debris) {
      if (!p.keep || !p.res || p.dead) continue;
      this.game.phys.read(p, this.pp, this.pq);
      if (this.cut !== null && this.pp.y >= this.cut) continue;
      const cx = this.pp.x - o.x, cy = this.pp.y - o.y, cz = this.pp.z - o.z;
      const tc = cx * d.x + cy * d.y + cz * d.z;
      if (tc < 0 || tc > bestT + 2) continue;
      const r = Math.max(0.5, p.kind === DK_LOG ? 0.7 : p.size + 0.15, tc * 0.008);
      const d2 = cx * cx + cy * cy + cz * cz - tc * tc;
      if (d2 > r * r) continue;
      const t = tc - Math.sqrt(r * r - d2);
      if (t < bestT) {
        bestT = t;
        best = p;
      }
    }
    return best;
  }

  /** How far along the ray it enters a box, or -1 if it misses. */
  private rayBox(ray: THREE.Ray, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): number {
    const o = ray.origin, d = ray.direction;
    let t0 = 0, t1 = 1e9;
    for (const [a, b, oo, dd] of [[x0, x1, o.x, d.x], [y0, y1, o.y, d.y], [z0, z1, o.z, d.z]] as const) {
      if (Math.abs(dd) < 1e-9) {
        if (oo < a || oo > b) return -1;
        continue;
      }
      const ta = (a - oo) / dd, tb = (b - oo) / dd;
      t0 = Math.max(t0, Math.min(ta, tb));
      t1 = Math.min(t1, Math.max(ta, tb));
      if (t0 > t1) return -1;
    }
    return t0;
  }

  /** Does anything that is built rest on this block? */
  private carriesOthers(b: Block): boolean {
    const w = this.game.world;
    const [ex, ey, ez] = extent(b.type, b.dir);
    for (let dz = 0; dz < ez; dz++) {
      for (let dx = 0; dx < ex; dx++) {
        const o = w.blockAt(b.x + dx, b.y + ey, b.z + dz);
        if (o && o !== b && o.built) return true;
      }
    }
    return false;
  }

  /** The ring of the beacon or of a cairn light, when the ray meets one no farther off than `far`. */
  private landmarkRing(ray: THREE.Ray, far: number, sx: number, sy: number): boolean {
    const g = this.game;
    const w = g.world;
    const host = this.host;
    const done = (r: CmdResult): void => host.sfx(r.n ? 'blueprint' : 'error');

    // The beacon: the souls by its lamp.
    const bc = w.beacon;
    const tb = this.rayBox(ray, bc.x + 0.3, bc.y, bc.z + 0.3, bc.x + BEACON.size - 0.3, bc.y + BEACON.tall, bc.z + BEACON.size - 0.3);
    if (tb >= 0 && tb < far) {
      // Everything about the souls is here and nowhere else: how many wait, how far each in the
      // making has come, and the calling of them out.
      host.beaconPanel(sx, sy);
      return true;
    }
    // A cairn light.
    let cairn: Cairn | null = null;
    let tc = far;
    for (const c of w.cairns) {
      const t = this.rayBox(ray, c.x - 0.15, c.y, c.z - 0.15, c.x + 1.15, c.y + 2.7, c.z + 1.15);
      if (t >= 0 && t < tc) {
        tc = t;
        cairn = c;
      }
    }
    if (cairn) {
      const c = cairn;
      if (c.lit) {
        host.note('This cairn light is yours.', 'info');
        return true;
      }
      let guard = 0;
      for (const u of g.units) if (u.alive && u.gloom === c.id) guard++;
      const title = c.foe
        ? `A drowned light: ${guard === 0 ? 'unguarded till dusk' : `${guard} of the sea's own keep it`}, and it sends raiders every night`
        : 'A cold cairn light: nobody keeps it';
      host.ringMenu(title, [{
        icon: 'i-b-kindler', label: `Set a kindling ward within ${KINDLE.range} cells of it`,
        off: g.res.kindle > 0 ? undefined : 'No kindling ward: order one at a lamp bench',
        act: () => this.setTool({ kind: 'build', type: BT.Kindler }),
      }], sx, sy);
      return true;
    }
    return false;
  }

  /**
   * The ring of tasks that fit what was clicked: something lying on the ground, a tree or a boulder,
   * a block, or (`bare`) the ground itself. Returns whether there was anything to open it for.
   */
  private taskRing(ray: THREE.Ray, pick: Pick | null, sx: number, sy: number, bare: boolean): boolean {
    const g = this.game;
    const w = g.world;
    const host = this.host;
    const far = pick ? pick.t + 0.3 : 400;
    const done = (r: CmdResult): void => host.sfx(r.n ? 'blueprint' : 'error');

    // Something that lies on the ground: a fallen block, a log, a rock.
    const piece = this.pickPiece(ray, far);
    if (piece && piece.res) {
      const res = piece.res;
      const what = piece.kind === DK_LOG ? 'A log' : piece.kind === DK_ROCK ? `A fallen rock: ${piece.worth} ${RES_NAME[res]}` : piece.kind === DK_BLOCK ? `A fallen ${BLOCKS[piece.type].name.toLowerCase()}` : `Loose ${RES_NAME[res]}`;
      const fetch = (on: boolean) => (): void => host.issue({ k: 'fetch', piece: piece.id, on }, done);
      const items: RingItem[] = [piece.wanted
        ? { icon: 'i-cancel', label: 'No hurry after all: it is fetched in its turn', act: fetch(false) }
        : { icon: 'i-fetch', label: g.roomFor(res) > 0 ? 'Fetch it first, to a stockpile' : `Fetch it first - as soon as a stockpile has room for ${RES_NAME[res]}`, act: fetch(true) }];
      host.ringMenu(piece.wanted ? `${what} - to be fetched first` : what, items, sx, sy);
      return true;
    }

    // A tree, a boulder, an outcrop, flax.
    const node = this.pickNode(ray, pick);
    if (node) {
      const NODE: Record<ResNode['kind'], [string, string, string, string]> = {
        tree: ['A tree', 'Fell it and bring the logs in', 'i-woodcutter', 'Dig the ground from under it: it goes over'],
        rock: ['A boulder', 'Break it up and bring the gravel in', 'i-quarrier', 'Dig the ground from under it: it falls in, and may break'],
        ore: ['An outcrop of ore', 'Mine it and bring the ore in', 'i-miner', 'Dig the ground from under it: it falls in, and may break'],
        brim: ['A brimglass vent', 'Mine it and bring the brimglass in', 'i-miner', 'Dig the ground from under it: it falls in, and may break'],
        flax: ['Flax', 'Cut it and bring it in', 'i-forager', 'Dig the ground from under it: it is left lying, cut'],
      };
      const [name, verb, icon, under] = NODE[node.kind];
      const gives = node.kind === 'tree' ? `${TREE.logs} logs` : `${Math.round(node.amount * NODE_YIELD[node.kind])} ${RES_NAME[NODE_RES[node.kind]]}`;
      const want = (on: boolean) => (): void => {
        host.issue({ k: 'want', node: node.id, on }, done);
        if (on) host.ping(node.x + 0.5, node.y + 0.1, node.z + 0.5, 'gather');
      };
      const items: RingItem[] = [node.wanted ? { icon: 'i-cancel', label: 'Withdraw the order: leave it be', act: want(false) } : { icon, label: verb, act: want(true) }];
      // A tree is for felling, and nothing else: the ground it stands on is clicked for itself.
      if (node.kind !== 'tree') {
        items.push({
          icon: 'i-dig', label: under, off: w.canDig(node.x, node.z) ? undefined : 'The ground under it cannot be dug',
          act: () => host.issue({ k: 'dig', cols: [{ x: node.x, z: node.z }], depth: 1 }, done),
        });
      }
      host.ringMenu(`${name}: ${gives}${node.wanted ? ' - asked for' : ''}`, items, sx, sy);
      return true;
    }

    // A block: built, or only planned.
    const b = pick?.block;
    if (b) {
      const name = BLOCKS[b.type].name;
      const erase = (): void => host.issue({ k: 'erase', block: b.id }, done);
      if (!b.built) {
        host.ringMenu(`${name}, planned`, [{ icon: 'i-cancel', label: 'Withdraw this blueprint', act: erase }], sx, sy, b.id);
        return true;
      }
      // A bench has its own panel: the work asked of it. So has the furnace: what is in it.
      if (!b.demolish && (isBench(b.type) || b.type === BT.Furnace)) {
        host.blockPanel(b.id, sx, sy);
        return true;
      }
      const items: RingItem[] = [];
      if (b.demolish) items.push({ icon: 'i-cancel', label: 'Leave it standing after all', act: erase });
      else {
        items.push({
          icon: 'i-pickup',
          label: this.carriesOthers(b) ? 'Pick it up - what rests on it comes down' : 'Pick it up: it is taken apart and carried to a stockpile',
          act: erase,
        });
        if (MOVABLE.includes(b.type)) {
          items.push({
            icon: 'i-move', label: 'Move it: then click where it is to stand',
            act: () => {
              this.tool = { kind: 'move', block: b.id };
              this.cancelDrag();
              host.toolChanged();
            },
          });
        }
      }
      host.ringMenu(b.demolish ? `${name} - to be picked up` : name, items, sx, sy, b.id);
      return true;
    }

    // The ground itself.
    if (!pick || !bare) return false;
    const x = pick.x, z = pick.z;
    const col = colOf(x, z);
    const h = w.terrain.h[col];
    if (h <= SEA - 1 || w.colBlocked[col] >= 2) return false;
    const m = w.terrain.materialAt(x, z, h - 1);
    const what = m === M_ROCK ? `Rock: dug, a cube gives a load of ${LOAD} gravel` : m === M_ORE ? `Rock with ore in it: a load of ${LOAD} to the cube` : m === M_BRIM ? `Rock with brimglass in it: a load of ${LOAD} to the cube` : 'Soil: dug, it gives nothing';
    const items: RingItem[] = [];
    if (w.digMark[col] > 0) items.push({ icon: 'i-cancel', label: 'Withdraw the order to dig here', act: () => host.issue({ k: 'eraseCols', cols: [{ x, z }] }, done) });
    else {
      items.push({
        icon: 'i-dig', label: 'Dig this cell out',
        off: w.canDig(x, z) ? undefined : 'This ground cannot be dug: it is at the tide line, or something stands on it',
        act: () => host.issue({ k: 'dig', cols: [{ x, z }], depth: 1 }, done),
      });
    }
    items.push({
      icon: 'i-fill', label: 'Raise it a level with spoil',
      off: w.canPlace(BT.Earth, x, h, z) ? undefined : 'Earth cannot be tipped here',
      act: () => host.issue({ k: 'plan', cells: [{ x, y: h, z, type: BT.Earth }] }, done),
    });
    items.push({ icon: 'i-level', label: 'Level an area: drag from the height you want', act: () => this.setTool({ kind: 'level' }) });
    items.push({ icon: 'i-tunnel', label: 'Mine: drag into the ground from here', act: () => this.setTool({ kind: 'mine' }) });
    host.ringMenu(what, items, sx, sy);
    return true;
  }

  private boxSelect(d: Drag, e: PointerEvent): void {
    const r = this.canvas.getBoundingClientRect();
    const x0 = Math.min(d.x0, e.clientX) - r.left;
    const x1 = Math.max(d.x0, e.clientX) - r.left;
    const y0 = Math.min(d.y0, e.clientY) - r.top;
    const y1 = Math.max(d.y0, e.clientY) - r.top;
    const o = { x: 0, y: 0 };
    const ids: number[] = [];
    for (const u of this.game.units) {
      if (!u.alive || u.inside || u.team !== 0) continue;
      if (!this.overlay.project(this.stage.camera, u.x, u.y + groundLift(this.game.terrain, u) + UNITS[u.kind].height * 0.5, u.z, o)) continue;
      if (o.x >= x0 && o.x <= x1 && o.y >= y0 && o.y <= y1) ids.push(u.id);
    }
    this.select(ids, e.shiftKey);
    if (ids.length) this.host.sfx('select');
  }

  private rightClick(ray: THREE.Ray): void {
    const game = this.game;
    if (this.tool.kind !== 'select') {
      this.setTool({ kind: 'select' });
      return;
    }
    const ids = [...this.selected].filter((id) => game.byId.get(id)?.alive);
    if (!ids.length) return;
    const pick = this.pickVoxel(ray);
    const foe = this.pickUnit(ray, pick ? pick.t : 400, 1);
    if (foe) {
      const fighters = ids.filter((id) => {
        return isFighter(game.byId.get(id)!.role);
      });
      if (fighters.length) {
        this.host.issue({ k: 'attack', ids: fighters, target: foe.id });
        this.host.ping(foe.x, foe.y + 0.2, foe.z, 'attack');
        this.host.sfx('order');
      } else {
        this.host.sfx('error');
        this.host.note('Only soldiers fight: see Defence (O).', 'warn');
      }
      return;
    }
    const node = this.pickNode(ray, pick);
    if (node) {
      const hands = ids.filter((id) => {
        return !isFighter(game.byId.get(id)!.role);
      });
      if (hands.length) {
        this.host.issue({ k: 'gather', ids: hands, node: node.id });
        this.host.ping(node.x + 0.5, node.y + 0.1, node.z + 0.5, 'gather');
        this.host.sfx('order');
      } else this.host.sfx('error');
      return;
    }
    if (!pick) return;
    const f = pick.ny === 1 ? { x: pick.x, y: pick.y + 1, z: pick.z } : this.frontCell(pick);
    const cell = game.nav.nearestStandable(f.x, f.y, f.z, 3);
    if (cell < 0) {
      this.host.sfx('error');
      return;
    }
    this.host.issue({ k: 'move', ids, cell });
    const cx = cell % MAP;
    const cz = ((cell / MAP) | 0) % MAP;
    const cy = (cell / (MAP * MAP)) | 0;
    this.host.ping(cx + 0.5, cy + 0.08, cz + 0.5, 'move');
    this.host.sfx('order');
  }

  // ---- keyboard -----------------------------------------------------------------------------

  private syncKeys(): void {
    const h = this.held;
    const k = this.rig.keys;
    k.fwd = (h.has('KeyW') || h.has('ArrowUp') ? 1 : 0) - (h.has('KeyS') || h.has('ArrowDown') ? 1 : 0);
    k.right = (h.has('KeyD') || h.has('ArrowRight') ? 1 : 0) - (h.has('KeyA') || h.has('ArrowLeft') ? 1 : 0);
    k.turn = (h.has('KeyE') ? 1 : 0) - (h.has('KeyQ') ? 1 : 0);
  }

  private onKeyDown = (e: KeyboardEvent): void => {
    const el = e.target as HTMLElement | null;
    if (el && (el.tagName === 'INPUT' || el.tagName === 'SELECT' || el.tagName === 'TEXTAREA')) return;
    this.shift = e.shiftKey;
    this.alt = e.altKey;
    if (e.metaKey || e.ctrlKey) return;
    if (e.code === 'Escape') {
      e.preventDefault();
      if (this.host.closePopups()) return;
      if (!this.enabled) {
        this.host.openMenu();
        return;
      }
      if (this.drag && this.drag.kind !== 'orbit' && this.drag.kind !== 'pan') this.cancelDrag();
      else if (this.paletteOpen) this.togglePalette(false);
      else if (this.tool.kind !== 'select') this.setTool({ kind: 'select' });
      else if (this.selected.size) this.select([]);
      else this.host.openMenu();
      return;
    }
    if (!this.enabled) return;
    this.held.add(e.code);
    this.syncKeys();
    if (e.repeat) {
      if (e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault();
      return;
    }
    const slot = KEY_TOOL.get(e.code);
    if (slot !== undefined && slot < this.quick.length) {
      this.sectionKey(slot);
      this.host.sfx('click');
      return;
    }
    if (e.code.startsWith('Digit')) return;
    const piece = this.tool.kind === 'build' ? this.tool.type : BT.None;
    // The two level keys are also read by the character typed, so they sit right on any keyboard layout.
    const code = e.key === ',' ? 'Comma' : e.key === '.' ? 'Period' : e.code;
    switch (code) {
      case 'Tab':
        // Opens the palette; open, it goes on to the next kind of piece (Shift: the one before).
        e.preventDefault();
        if (this.paletteOpen) this.setCat(this.cat + (e.shiftKey ? -1 : 1));
        else this.togglePalette(true);
        this.host.sfx('click');
        break;
      case 'KeyP':
        this.host.sfx(this.takeSame() ? 'click' : 'error');
        break;
      case 'KeyU':
        this.setTool({ kind: 'mine' });
        this.host.sfx('click');
        break;
      case 'KeyC':
        this.toggleCut();
        this.host.sfx('click');
        break;
      case 'Period':
      case 'PageUp':
        e.preventDefault();
        this.stepCut(1);
        break;
      case 'Comma':
      case 'PageDown':
        e.preventDefault();
        this.stepCut(-1);
        break;
      case 'KeyG':
        this.setTool({ kind: 'dig' });
        this.host.sfx('click');
        break;
      case 'KeyT':
        this.setTool({ kind: 'build', type: BT.Earth });
        this.host.sfx('click');
        break;
      case 'KeyL':
        this.setTool({ kind: 'level' });
        this.host.sfx('click');
        break;
      case 'KeyX':
        this.setTool({ kind: 'erase' });
        this.host.sfx('click');
        break;
      case 'KeyJ':
        this.setTool({ kind: 'area' });
        this.host.sfx('click');
        break;
      case 'KeyR':
      case 'KeyF':
        // Up and down: a wall's height, a dig's depth, a mine's pitch. (What cannot be raised is turned instead.)
        this.stepHeight(e.code === 'KeyR' ? 1 : -1);
        break;
      case 'KeyZ':
        // Turn the piece in hand; with Shift the other way (corner stairs swap the hand they turn to).
        if ((piece === BT.Winder || piece === BT.SideStairs) && e.shiftKey) this.turn(1, true);
        else this.turn(e.shiftKey ? -1 : 1);
        break;
      case 'BracketRight':
      case 'BracketLeft':
        if (this.worksTool()) this.stepHands(code === 'BracketRight' ? 1 : -1);
        break;
      case 'KeyV':
        if (this.pick) this.host.mark(this.pick.px, this.pick.py, this.pick.pz);
        break;
      case 'Enter':
        e.preventDefault();
        this.host.openChat();
        break;
      case 'KeyB':
        this.host.toggleBell();
        break;
      case 'KeyN':
        this.host.toggleStores();
        break;
      case 'KeyK':
        this.host.togglePanel('work');
        break;
      case 'KeyO':
        this.host.togglePanel('defence');
        break;
      case 'Space':
        e.preventDefault();
        this.host.togglePause();
        break;
      case 'Equal':
      case 'NumpadAdd':
        this.host.stepSpeed(1);
        break;
      case 'Minus':
      case 'NumpadSubtract':
        this.host.stepSpeed(-1);
        break;
      case 'KeyH':
        this.rig.home();
        break;
      case 'KeyM':
        this.host.toggleMute();
        break;
      case 'F3':
        e.preventDefault();
        this.host.toggleFps();
        break;
      case 'ArrowUp':
      case 'ArrowDown':
      case 'ArrowLeft':
      case 'ArrowRight':
        e.preventDefault();
        break;
    }
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    this.shift = e.shiftKey;
    this.alt = e.altKey;
    this.held.delete(e.code);
    this.syncKeys();
  };

  // ---- per frame ----------------------------------------------------------------------------

  update(dt: number): void {
    if (!this.enabled) {
      if (this.ghostKey !== 'none') this.refreshGhost(dt);
      this.hoverUnit = 0;
      return;
    }
    // Forget the dead.
    if (this.selected.size) {
      let changed = false;
      for (const id of this.selected) {
        const u = this.game.byId.get(id);
        if (!u || !u.alive) {
          this.selected.delete(id);
          changed = true;
        }
      }
      if (changed) this.host.selectionChanged();
    }
    this.hoverUnit = 0;
    this.hoverNode = null;
    if (this.inside) {
      const ray = this.setRay(this.mx, this.my);
      this.pick = this.pickVoxel(ray);
      // Tree crowns between the eye and what is pointed at give way, so that the ground under them shows.
      const cr = this.canvas.getBoundingClientRect();
      this.stage.setPeek(this.mx - cr.left, this.my - cr.top, this.pick ? this.pick.t : 0);
      if (this.tool.kind === 'select' && !this.drag) {
        const u = this.pickUnit(ray, this.pick ? this.pick.t : 400, -1);
        if (u) this.hoverUnit = u.id;
        else if (this.selected.size) this.hoverNode = this.pickNode(ray, this.pick);
      }
    } else {
      this.pick = null;
      this.stage.setPeek(0, 0, 0);
    }
    this.refreshGhost(dt);
    // With nothing in hand, pointing at a store, a lamp or a cairn says how it stands.
    if (this.tool.kind === 'select') {
      const text = this.inside && !this.drag && !this.host.thingOpen() ? this.hoverText(this.ray.ray) : '';
      if (text !== this.hoverTip) {
        this.hoverTip = text;
        this.setTip(text, false);
      }
    } else this.hoverTip = '';
    // While a lamp is being placed, show how far the light reaches.
    const lampTool = this.tool.kind === 'move' || (this.tool.kind === 'build' && (LIT_BY_LIGHT.includes(this.tool.type) || this.tool.type === BT.Kindler));
    this.view.showReach(lampTool);
    // The tip follows the cursor.
    if (!this.tipEl.classList.contains('hidden')) {
      if (!this.tipW) {
        this.tipW = this.tipEl.offsetWidth;
        this.tipH = this.tipEl.offsetHeight;
      }
      // Kept inside the window: by the right edge it moves left, and at the bottom it goes above the cursor.
      const x = Math.max(8, Math.min(this.mx + 18, window.innerWidth - this.tipW - 8));
      const y = this.my + 20 + this.tipH > window.innerHeight - 8 ? this.my - this.tipH - 12 : this.my + 20;
      this.tipEl.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
    }
    this.canvas.style.cursor = this.drag && (this.drag.kind === 'orbit' || this.drag.kind === 'pan') && this.drag.moved ? 'grabbing' : this.tool.kind === 'select' ? (this.hoverUnit ? 'pointer' : 'default') : 'crosshair';
    this.hint = this.makeHint();
  }

  /** "2 hands ([ ])". */
  private handsText(): string {
    return `${this.hands} ${this.hands === 1 ? 'hand' : 'hands'} ([ ])`;
  }

  private makeHint(): string {
    const t = this.tool;
    const game = this.game;
    if (game.placing) return 'Click level ground to place the lighthouse.';
    if (t.kind === 'build') {
      const def = BLOCKS[t.type];
      const high = `${this.height} high (R / F)`;
      if (t.type === BT.Stairs || t.type === BT.StairStone || t.type === BT.WoodStairs) return `${def.name}: click for one, drag for a staircase. Z turns.`;
      if (t.type === BT.SideStairs) return `Walled stairs: wall on the ${this.sideHand ? 'left' : 'right'}. Z turns, Shift+Z swaps the side.`;
      if (t.type === BT.Winder) return `Corner stairs: turn ${this.winderDir & 4 ? 'right' : 'left'}. Z turns, Shift+Z swaps.`;
      if (t.type === BT.Earth) return `Fill: drag to raise the ground a level. ${this.handsText()}.`;
      if (t.type === BT.Span) return 'Bridge: raise a post on each bank first, then drag the deck across.';
      if (t.type === BT.Depot) return 'Stockpile: click, drag a row, or Shift-drag a yard. One kind of thing each.';
      if (t.type === BT.Rack) return 'Weapon rack: four of one kind of arms. Z turns.';
      if (t.type === BT.Furnace) return 'Furnace: smelts by itself when fed. Z turns.';
      if (isBench(t.type)) return `${def.name}: once built, click it and order with +. Z turns.`;
      if (t.type === BT.Long || t.type === BT.LongBay) return `${def.name}: drag a wall, ${high}. Z turns.`;
      if (t.type === BT.Corner) return `Rounded stone: drag like a wall, ${high}. Shift-drag 2 by 2 for a turret.`;
      if (t.type === BT.Pillar) return `Pillar: ${high}. It carries what is built on it, and a bridge's ropes.`;
      if (t.type === BT.Relay) return 'Relay lamp: place it in the light to carry the light on.';
      if (t.type === BT.Kindler) return 'Kindling ward: place it within 3 cells of a cairn light.';
      if (isRoof(t.type)) return `${def.name}: drag along a wall top; click a slope to go on up. Alt-drag rings.`;
      if (isShaped(t.type)) return `${def.name}: click or drag${oneCourse(t.type) ? '' : `, ${high}`}.${ALL_ROUND.includes(t.type) ? '' : ' Z turns.'}`;
      if (LIT_BY_LIGHT.includes(t.type)) return `${def.name}: place it in the light.`;
      if (def.drag && def.flags & F_STRUCT) return `${def.name}: drag a wall, ${high}. Shift fills, Alt rings.`;
      if (def.drag) return `${def.name}: click or drag.`;
      return `${def.name}: click to place${this.turns() ? '. Z turns' : ''}.`;
    }
    if (t.kind === 'dig') return `Dig: drag to lower the ground by ${this.digDepth} (R / F). ${this.handsText()}.`;
    if (t.kind === 'area') return `Gather: drag over what to gather, then choose below. ${this.handsText()}.`;
    if (t.kind === 'mine') return `Mine: drag into a bank, or across ground to cut down (R / F). Shift: a gallery. ${this.handsText()}.`;
    if (t.kind === 'move') {
      const lamp = game.world.blocks[t.block];
      return `Move ${lamp ? `the ${BLOCKS[lamp.type].name.toLowerCase()}` : 'the lamp'}: click where it should stand.`;
    }
    if (t.kind === 'level') return `Level: drag; all of it comes to the height where the drag starts. ${this.handsText()}.`;
    if (t.kind === 'erase') return 'Take down: click a block, or drag over an area.';
    if (this.cut !== null && !this.selected.size) return `Cut open at level ${this.cut}. , and . move it, C closes.`;
    if (this.selected.size) {
      const hov = this.hoverUnit ? game.byId.get(this.hoverUnit) : undefined;
      if (hov && hov.team === 1) return 'Right-click: attack.';
      if (this.hoverNode) {
        const k = this.hoverNode.kind;
        return `Right-click: ${k === 'tree' ? 'fell it' : k === 'rock' ? 'break it up' : k === 'flax' ? 'cut it' : 'work it'}.`;
      }
      return 'Right-click the ground to send them.';
    }
    return '';
  }
}
