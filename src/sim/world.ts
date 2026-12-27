import {
  MAP, MAXY, SEA, GRID_N, BT, BLOCKS, RECIPES, F_SUPPORT, F_STRUCT, F_DEVICE, F_THIN, F_STAIR, F_SOLID_P, F_SOLID_E, STAIR_SHIFT, winderCode, stairStoneCells, FILL_RISE, M_GRASS, M_ROCK, M_SAND,
  BEACON_HP, LIGHT, KINDLE, ALL_RES, TREE, NODE_LOADS, GATE_FLING, sizeOf, extent, isStore, isFlight, isRoof, isGate, idx, colOf, cellX, cellY, cellZ, type NodeKind, type ResKind, BEACON, DIR4X, DIR4Z, ROPE, MINE,
} from './config';
import { Terrain, NEIGH4 } from './terrain';
import { RNG, fbm, smoothstep } from './rng';

export interface Block {
  id: number;
  type: BT;
  x: number;
  y: number;
  z: number;
  hp: number;
  maxHp: number;
  /** false while it is still a blueprint. */
  built: boolean;
  /** Distance (in sideways cells) from something that reaches the ground; 127 = unsupported. */
  stress: number;
  /** Unit id of the builder that has taken this blueprint, or 0. */
  claimed: number;
  /** Game time until which builders should not try this blueprint again (they could not reach it). */
  badUntil: number;
  /** How many times running it was found out of reach with nothing changed in between, and the world's `navVersion` then. */
  tries: number;
  badNav: number;
  /** Game time until which builders leave this blueprint be: it can only be reached from blocks still to be set (a bridge). */
  waitUntil: number;
  demolish: boolean;
  /** Wear counter (spikes). */
  uses: number;
  /** Small stable random number for visual variation. */
  seed: number;
  /** Which way a flight of stairs climbs (index into DIR4X / DIR4Z). */
  dir: number;
  /** Workshops: how far the charge being worked has come, 0..1. */
  work: number;
  /** Game time at which a workshop was last worked or a ward last seared something. */
  lit: number;
  /** Lamps of the ward family: does the beacon's light reach it? (A kindling ward needs none.) */
  on: boolean;
  /** A stockpile: which material lies on it (null = empty), and how much. A furnace: the bars of iron on its plate. */
  store: ResKind | null;
  stock: number;
  /** A stockpile: the one material it is set aside for (null = whatever is set down on it first). */
  want: ResKind | null;
  /** A stockpile that was filled by hand (tests): it holds any amount, and nothing is carried to it. */
  deep: boolean;
  /**
   * What has been carried here and lies waiting: on a blueprint, the materials brought for it so far;
   * at a workshop, what is to be worked next. Null when there is nothing.
   */
  got: Partial<Record<ResKind, number>> | null;
  /** A spark ward: sparks thrown since it last cooled, and the game time until which it is cooling. */
  heat: number;
  coolUntil: number;
  /**
   * A blueprint that is the new place of a lamp the crew is to move: the id of the lamp as it stands now
   * (0 = an ordinary blueprint, built from materials). On a built lamp: the id of the blueprint it is to go to.
   */
  from: number;
  to: number;
  /** A load of earth to be tipped: the work area (a fill, or ground to level) it belongs to. 0 for everything else. */
  area: number;
  /** A bench: what the keeper has asked it to make, in the order it was asked (ORDERS_MOST at most). Null when nothing is. */
  orders: ResKind[] | null;
}

/** A source of the light wards work in. `kind`: 0 the beacon, 1 a lit cairn, 2 a lit relay lamp (`id` is the cairn's or the block's). */
export interface Light {
  x: number;
  y: number;
  z: number;
  r: number;
  kind: number;
  id: number;
}
/** One lamp taking its light from one source: an index into the list of lights, and the lamp's block id. */
export interface LightLink {
  from: number;
  to: number;
}

/** The lamps of the ward family. */
export const LAMPS: readonly BT[] = [BT.Relay, BT.Ward, BT.Spark, BT.Mend, BT.Kindler];
export const isLamp = (t: BT): boolean => t === BT.Relay || t === BT.Ward || t === BT.Spark || t === BT.Mend || t === BT.Kindler;

/** Goods lying loose on the ground, where they were set down or spilled. They are carried in when a store has room. */
export interface Loose {
  id: number;
  x: number;
  y: number;
  z: number;
  kind: ResKind;
  n: number;
  /** The unit on its way to fetch it (0 = nobody). */
  claim: number;
  badUntil: number;
  seed: number;
}

/**
 * An old lamp on a cairn, one on each skerry. A cold one is nobody's until a kindling ward wakes it.
 * A drowned one (`foe`) burns with the sea's own light and sends raiders ashore until it is kindled clean.
 */
export interface Cairn {
  id: number;
  /** The island it stands on. */
  isle: number;
  x: number;
  z: number;
  y: number;
  lit: boolean;
  /** How far it has been woken, 0..1. */
  progress: number;
  /** Game time at which a kindling ward last worked on it. */
  kindled: number;
  seed: number;
  /** A drowned light: the sea's, and it sends raiders. */
  foe: boolean;
  /** It was a drowned light when the island was new (it keeps its place in the raid plan). */
  foe0: boolean;
  /** Game time at which it next calls wardens out of the water (while it is being kindled). */
  nextCall: number;
  /** The keeper has been told what it does when it is disturbed. */
  told: boolean;
}

export type { NodeKind };
export interface ResNode {
  id: number;
  kind: NodeKind;
  x: number;
  z: number;
  y: number;
  amount: number;
  max: number;
  users: number;
  alive: boolean;
  seed: number;
  badUntil: number;
  /**
   * The keeper asked for it: the game time of the order (0 = no order). It is worked before anything the
   * crew would choose by themselves, and whatever the stores hold.
   */
  wanted: number;
}

/** A loosely typed event for everything outside the simulation (view, sound, HUD). */
export interface Ev {
  t: string;
  id?: number;
  x?: number;
  y?: number;
  z?: number;
  n?: number;
  a?: number;
  b?: number;
  kind?: string;
  s?: string;
  block?: Block;
  node?: ResNode;
}

export interface PhysHooks {
  addBlock(b: Block): void;
  removeBlock(b: Block): void;
  setColumn(x: number, z: number): void;
  spawnDebris(type: BT, x: number, y: number, z: number, ix: number, iy: number, iz: number): void;
  /** A tree has come up, or gone: its trunk is something a rolling log runs into. */
  addTree(n: ResNode): void;
  removeTree(n: ResNode): void;
}

const LAYER = MAP * MAP;
const UNSUPPORTED = 127;
/** The longest reach any block has (a bridge span). */
const MAX_SPAN = 6;

export interface PlanCell {
  x: number;
  y: number;
  z: number;
  type: BT;
  /** Stairs: which way they climb. Rounded stone: which corner is rounded. Corner stairs: the way in, +4 if they turn right. */
  dir?: number;
  /** A stockpile: the material it is set aside for. */
  want?: ResKind;
}

export class World {
  /** Block id + 1 for every occupied cell (built or blueprint), else 0. */
  readonly cellBlock = new Int32Array(GRID_N);
  /** Navigation / structure flags of built blocks only. */
  readonly flags = new Uint16Array(GRID_N);
  /** 1 = a resource node stands on this column, 2 = the beacon, 3 = a cairn light. */
  readonly colBlocked = new Uint8Array(MAP * MAP);
  readonly colNode = new Int32Array(MAP * MAP);
  /** Highest occupied built cell + 1 per column (0 = nothing built). */
  readonly colTop = new Uint8Array(MAP * MAP);
  /** Levels the player has asked to be dug away, per column. */
  readonly digMark = new Uint8Array(MAP * MAP);
  readonly digClaim = new Int32Array(MAP * MAP);
  /** Columns that currently carry a dig mark. */
  readonly digSet = new Set<number>();
  /** The work area each marked column belongs to. */
  readonly digArea = new Uint16Array(MAP * MAP);
  /**
   * Pit ladders: for every column, 0 or 1 + the side (0-3, as DIR4X/DIR4Z) of the neighbouring column
   * the ladder in it leans against. A ladder stands on the ground of its column and reaches the top of
   * that neighbour - once the column has been dug two cells or more below it.
   */
  readonly ladder = new Uint8Array(MAP * MAP);
  readonly ladderSet = new Set<number>();
  /** Game time until which the crew leaves a marked column alone (digging it would leave no way out). */
  readonly digBad = new Float32Array(MAP * MAP);
  /** Marked columns the diggers have left standing as steps: digging one would shut somebody in the pit. (Tried again now and then.) */
  readonly digStep = new Uint8Array(MAP * MAP);

  readonly blocks: (Block | undefined)[] = [undefined];
  readonly blueprints = new Set<number>();
  readonly demolish = new Set<number>();
  readonly devices = new Set<number>();
  readonly depots = new Set<number>();
  /** Sawhorses, looms and furnaces. */
  readonly workshops = new Set<number>();
  /** The furnaces: they smelt by themselves, and are kept fed by the crew. */
  readonly furnaces = new Set<number>();
  /** Sear wards. */
  readonly wards = new Set<number>();
  /** Every lamp of the ward family: relays, sear, spark and mend wards, kindling wards. */
  readonly lamps = new Set<number>();
  readonly cairns: Cairn[] = [];
  /** Set when a lamp or a cairn changes: the reach of the beacon's light has to be worked out again. */
  lightDirty = true;
  /** Bumped whenever the reach of the light has changed (for the view). */
  lightVersion = 0;
  /** Bumped whenever what a stockpile holds changes kind, fills up or empties (for the crew's choice of where to go). */
  storeVersion = 1;
  /** Bumped when what the blueprints need has changed without one coming or going (a lamp's move was ordered, or fell through). */
  costVersion = 0;
  /** Called when a stockpile with something on it leaves the world. */
  onPileGone: ((b: Block, how: 'debris' | 'vanish' | 'cancel') => void) | null = null;
  /** Called when a block goes that had materials lying at it (`got`): a blueprint with part of what it needs, a workshop with a charge waiting. */
  onGoodsGone: ((b: Block, how: 'debris' | 'vanish' | 'cancel') => void) | null = null;
  /** A piece has just been built: the game sets aside whatever lay loose where it now stands. */
  onBuilt: ((b: Block) => void) | null = null;
  /** Cells inside the ground the player has asked to be dug out (tunnels). */
  readonly boreSet = new Set<number>();
  /** Who is at work on a marked cell (unit id), and until when the crew leaves it alone because nobody could get to it. */
  readonly boreClaim = new Map<number, number>();
  /** The work area each marked cell of a mine belongs to. */
  readonly boreArea = new Map<number, number>();
  readonly boreBad = new Map<number, number>();
  readonly structs = new Set<number>();
  readonly nodes: (ResNode | undefined)[] = [undefined];
  readonly regrow: { x: number; z: number; at: number; kind: NodeKind }[] = [];
  readonly beacon: { x: number; z: number; y: number; hp: number; maxHp: number };
  /** Has the beacon been set down? */
  founded = false;

  /** Bumped whenever walkability may have changed. */
  navVersion = 1;
  structDirty = false;
  readonly events: Ev[] = [];
  phys: PhysHooks | null = null;
  digCount = 0;

  private readonly nodeAt = new Int32Array(GRID_N).fill(-1);
  /**
   * The ropes that hold bridge deck: for every deck cell that hangs, the best post in each quarter
   * round it, each as a column (-1: none) and the level of the post's head. (What only hangs through
   * a deck it stands on has an empty list.) Worked out anew with the structure.
   */
  readonly ropes = new Map<number, number[]>();
  ropeVersion = 0;

  /**
   * `found`: the beacon stands from the start, on the shelf the island was made with. Without it the
   * keeper chooses the place, and until then the beacon stands nowhere: nothing is blocked, nothing lit.
   */
  constructor(readonly terrain: Terrain, private readonly rng: RNG, found = true) {
    const t = terrain;
    this.beacon = { x: t.startX - BEACON.half, z: t.startZ - BEACON.half, y: t.startY, hp: BEACON_HP, maxHp: BEACON_HP };
    if (found) this.found(this.beacon.x, this.beacon.z, t.startY);
    // A cairn light on every other island: cold, or - on the two big islands across the widest water - drowned.
    for (const isle of t.isles) {
      if (isle.cairnX < 0) continue;
      const c = colOf(isle.cairnX, isle.cairnZ);
      this.colBlocked[c] = 3;
      t.cut[c] = 1;
      const foe = isle.drowned;
      this.cairns.push({
        id: this.cairns.length + 1, isle: isle.id, x: isle.cairnX, z: isle.cairnZ, y: t.h[c], lit: false, progress: 0, kindled: -100,
        seed: rng.next(), foe, foe0: foe, nextCall: 0, told: false,
      });
    }
    this.placeNodes();
  }

  ev(e: Ev): void {
    this.events.push(e);
  }

  // ---- grid queries -------------------------------------------------------------------------

  inGrid(x: number, y: number, z: number): boolean {
    return x >= 0 && z >= 0 && y >= 0 && x < MAP && z < MAP && y < MAXY;
  }

  blockAt(x: number, y: number, z: number): Block | undefined {
    if (!this.inGrid(x, y, z)) return undefined;
    const id = this.cellBlock[idx(x, y, z)];
    return id ? this.blocks[id] : undefined;
  }

  /** Terrain or a structural block: stops arrows and sight. */
  opaque(x: number, y: number, z: number): boolean {
    if (x < 0 || z < 0 || x >= MAP || z >= MAP || y < 0) return true;
    if (y >= MAXY) return false;
    const i = idx(x, y, z);
    if (y < this.terrain.h[z * MAP + x] && !this.terrain.cave[i]) return true;
    return (this.flags[i] & (F_STRUCT | F_THIN)) === F_STRUCT;
  }

  /** A cell with nothing in it: no ground, nothing built. */
  openCell(x: number, y: number, z: number): boolean {
    return this.inGrid(x, y, z) && this.flags[idx(x, y, z)] === 0 && !this.terrain.ground(x, y, z);
  }

  /** Terrain or any built block with one of the given flags. */
  solid(x: number, y: number, z: number, mask: number): boolean {
    if (x < 0 || z < 0 || x >= MAP || z >= MAP || y < 0) return true;
    if (y >= MAXY) return false;
    const i = idx(x, y, z);
    if (y < this.terrain.h[z * MAP + x] && !this.terrain.cave[i]) return true;
    return (this.flags[i] & mask) !== 0;
  }

  /** Solid ground (not a block), for cells inside the map. */
  ground(x: number, y: number, z: number): boolean {
    if (x < 0 || z < 0 || x >= MAP || z >= MAP) return false;
    return this.terrain.ground(x, y, z);
  }

  // ---- blocks -------------------------------------------------------------------------------

  /** Every cell a piece of this type fills when its lowest corner is at (x, y, z) and it is laid with this `dir`. */
  cellsOf(type: BT, x: number, y: number, z: number, dir = 0): number[] {
    const [ex, ey, ez] = extent(type, dir);
    if (ex === 1 && ey === 1 && ez === 1) return [idx(x, y, z)];
    const out: number[] = [];
    for (let dy = 0; dy < ey; dy++) for (let dz = 0; dz < ez; dz++) for (let dx = 0; dx < ex; dx++) out.push(idx(x + dx, y + dy, z + dz));
    return out;
  }

  /** A stair stone's two cells: [where its steps are, where its block is]. */
  stairStoneCells(b: { x: number; y: number; z: number; dir: number }): [number, number] {
    const [f, k] = stairStoneCells(b.dir);
    const ax = b.dir & 1 ? 0 : 1, az = b.dir & 1 ? 1 : 0;
    return [idx(b.x + ax * f, b.y, b.z + az * f), idx(b.x + ax * k, b.y, b.z + az * k)];
  }

  /** Could a blueprint go into this one cell at all? */
  private freeCell(type: BT, x: number, y: number, z: number): boolean {
    if (!this.inGrid(x, y, z) || y > MAXY - 4) return false;
    if (x < 1 || z < 1 || x >= MAP - 1 || z >= MAP - 1) return false;
    const c = colOf(x, z);
    const H = this.terrain.h[c];
    if (y < H && !this.terrain.cave[idx(x, y, z)]) return false; // inside the ground (a tunnel is not)
    if (this.terrain.sea[c] && H < SEA - 1 && y < SEA - 1) return false; // nothing is built under deep water: over it, yes
    // Nothing is built where a tree or a boulder stands - but flax is no hindrance: it is built over.
    if (this.colBlocked[c] && y >= H && !(this.colBlocked[c] === 1 && this.nodes[this.colNode[c]]?.kind === 'flax')) return false;
    if (this.cellBlock[idx(x, y, z)]) return false;
    if (this.boreSet.has(idx(x, y, z))) return false;
    // Earth only goes on the ground (or on earth still to be tipped), and only so high.
    if (type === BT.Earth && y >= this.terrain.h0[c] + FILL_RISE) return false;
    return true;
  }

  /** Could a blueprint of this type go here at all? (x, y, z) is its lowest corner; every cell it fills must be free. */
  canPlace(type: BT, x: number, y: number, z: number, dir = 0): boolean {
    if (type === BT.None) return false;
    const [ex, ey, ez] = extent(type, dir);
    for (let dy = 0; dy < ey; dy++) {
      for (let dz = 0; dz < ez; dz++) {
        for (let dx = 0; dx < ex; dx++) if (!this.freeCell(type, x + dx, y + dy, z + dz)) return false;
      }
    }
    return true;
  }

  addBlueprint(type: BT, x: number, y: number, z: number, dir = 0): Block | null {
    if (!this.canPlace(type, x, y, z, dir)) return null;
    const def = BLOCKS[type];
    const b: Block = {
      id: this.blocks.length, type, x, y, z, hp: def.hp, maxHp: def.hp, built: false, stress: UNSUPPORTED,
      claimed: 0, badUntil: 0, tries: 0, badNav: 0, waitUntil: 0, demolish: false, uses: 0, seed: this.rng.next(), dir: type === BT.Winder || type === BT.SideStairs ? dir & 7 : dir & 3, work: 0, lit: -100,
      on: false, store: null, stock: 0, want: null, deep: false, got: null, heat: 0, coolUntil: 0, from: 0, to: 0, area: 0, orders: null,
    };
    this.blocks.push(b);
    for (const i of this.cellsOf(type, x, y, z, b.dir)) this.cellBlock[i] = b.id;
    this.blueprints.add(b.id);
    const [ex, , ez] = extent(type, b.dir);
    for (let dz = 0; dz < ez; dz++) for (let dx = 0; dx < ex; dx++) if (this.digMark[colOf(x + dx, z + dz)]) this.setDig(x + dx, z + dz, 0);
    this.ev({ t: 'blockAdd', block: b });
    return b;
  }

  /** Turn a blueprint into a real block. `hp` is what it has left, for a piece that was moved here as it stood. */
  finishBlock(b: Block, hp = 0): void {
    if (b.built) return;
    const def = BLOCKS[b.type];
    b.built = true;
    b.claimed = 0;
    b.hp = hp > 0 ? Math.min(hp, def.hp) : def.hp;
    b.from = 0;
    b.got = null; // what was brought for it is built into it now
    this.blueprints.delete(b.id);
    // Stairs carry the way they are walked: in at the foot, out at the top (a straight flight goes out the way it came in).
    const way = b.dir & 3;
    const walk = isFlight(b.type) || b.type === BT.StairStone ? way | (way << 2) : b.type === BT.Winder ? winderCode(b.dir) : 0;
    if (b.type === BT.StairStone) {
      // Steps in its first cell (walked through, like any flight), a whole block in its second.
      const [flight, block] = this.stairStoneCells(b);
      this.flags[flight] = F_STAIR | (walk << STAIR_SHIFT);
      this.flags[block] = F_SOLID_P | F_SOLID_E | F_SUPPORT | F_STRUCT;
    } else for (const i of this.cellsOf(b.type, b.x, b.y, b.z, b.dir)) this.flags[i] = def.flags | (walk << STAIR_SHIFT);
    const [ex, ey, ez] = extent(b.type, b.dir);
    for (let dz = 0; dz < ez; dz++) {
      for (let dx = 0; dx < ex; dx++) {
        const c = colOf(b.x + dx, b.z + dz);
        if (b.y + ey > this.colTop[c]) this.colTop[c] = b.y + ey;
        // What stands on the ground stands on level ground: the slope under it is trodden flat.
        if (b.y === this.terrain.h[c] && !this.terrain.cut[c]) {
          this.terrain.flatten(b.x + dx, b.z + dz);
          this.phys?.setColumn(b.x + dx, b.z + dz);
        }
      }
    }
    if (def.flags & F_STRUCT) this.structs.add(b.id);
    if (def.flags & F_DEVICE) this.devices.add(b.id);
    if (isStore(b.type)) {
      this.depots.add(b.id);
      this.storeVersion++;
    }
    if (RECIPES[b.type]) this.workshops.add(b.id);
    if (b.type === BT.Furnace) this.furnaces.add(b.id);
    if (b.type === BT.Ward) this.wards.add(b.id);
    if (isLamp(b.type)) {
      this.lamps.add(b.id);
      this.lightDirty = true;
    }
    b.stress = this.localStress(b);
    this.phys?.addBlock(b);
    this.onBuilt?.(b);
    this.navVersion++;
    this.structDirty = true;
    if (b.y < this.terrain.h[colOf(b.x, b.z)]) this.roofTouched.push(colOf(b.x, b.z)); // a prop under a roof
    this.ev({ t: 'blockBuilt', block: b });
  }

  /** Place a finished block directly (start of game, tests, debug). */
  addBuilt(type: BT, x: number, y: number, z: number, dir = 0): Block | null {
    const b = this.addBlueprint(type, x, y, z, dir);
    if (b) this.finishBlock(b);
    return b;
  }

  // ---- roofs --------------------------------------------------------------------------------

  /** Columns where something changed that a mined-out roof near may hang on: the game looks at the roofs around them. */
  readonly roofTouched: number[] = [];

  /**
   * Does anything hold the roof over the mined-out cell (x, yT, z)? Rock left standing at that level
   * within MINE.span cells, or a prop: something solid built there, up under the roof.
   * `notCol`: a column to count as gone (asked before it is mined out).
   */
  roofHeld(x: number, yT: number, z: number, notCol = -1): boolean {
    const t = this.terrain;
    const s = MINE.span;
    if (this.flags[idx(x, yT, z)] & F_SUPPORT) return true; // a prop right under it
    for (let dz = -s; dz <= s; dz++) {
      for (let dx = -s; dx <= s; dx++) {
        if (!dx && !dz) continue;
        const nx = x + dx, nz = z + dz;
        if (nx < 0 || nz < 0 || nx >= MAP || nz >= MAP) return true; // the edge of the world is rock
        const c = nz * MAP + nx;
        if (c === notCol) continue;
        const i = idx(nx, yT, nz);
        if (yT < t.h[c] ? !t.cave[i] && !this.boreSet.has(i) : false) return true;
        if (this.flags[i] & F_SUPPORT) return true;
      }
    }
    return false;
  }

  /** The top cells of the roofed hollows in a column (most columns have none). */
  roofsOf(c: number, out: number[]): void {
    const t = this.terrain;
    if (!t.caveN[c]) return;
    const x = c % MAP, z = (c / MAP) | 0;
    const H = t.h[c];
    for (let y = 1; y < H - 1; y++) {
      const i = idx(x, y, z);
      if (t.cave[i] && !t.cave[i + LAYER]) out.push(i);
    }
  }

  /**
   * A roof comes down. What was built in the hollow is crushed, the ground on top sinks into it.
   * Returns how many cells high the hollow was (0: nothing fell).
   */
  caveIn(cell: number): number {
    const x = cellX(cell), yT = cellY(cell), z = cellZ(cell);
    const c = colOf(x, z);
    const t = this.terrain;
    if (this.colBlocked[c] >= 2 || !t.cave[cell] || t.cave[cell + LAYER]) return 0;
    for (let y = yT; y > 0 && t.cave[idx(x, y, z)]; y--) {
      const i = idx(x, y, z);
      if (this.boreSet.has(i)) this.setBore(i, false);
      const id = this.cellBlock[i];
      const b = id ? this.blocks[id] : undefined;
      if (b) this.removeBlock(b, b.built ? 'debris' : 'cancel');
    }
    const n = t.caveIn(x, yT, z);
    if (!n) return 0;
    this.phys?.setColumn(x, z);
    this.navVersion++;
    this.structDirty = true;
    this.roofTouched.push(c);
    this.ev({ t: 'terrain', x, z });
    this.ev({ t: 'caveIn', x: x + 0.5, y: yT - n + 1, z: z + 0.5, n });
    return n;
  }

  /** Tip a load of earth onto a column: the ground comes up one cell. */
  fillAt(x: number, z: number): void {
    this.terrain.raise(x, z);
    this.phys?.setColumn(x, z);
    this.navVersion++;
    this.structDirty = true;
    this.ev({ t: 'terrain', x, z });
  }

  /**
   * Take a block out of the world.
   * 'debris' = it comes loose as a physics body, 'vanish' = taken apart by the crew, 'cancel' = blueprint withdrawn.
   */
  removeBlock(b: Block, how: 'debris' | 'vanish' | 'cancel', ix = 0, iy = 0, iz = 0): void {
    if (this.blocks[b.id] !== b) return;
    // What lay waiting here - brought for a blueprint, or to be worked at a workshop - is not lost with it.
    if (b.got) this.onGoodsGone?.(b, how);
    const cells = this.cellsOf(b.type, b.x, b.y, b.z, b.dir);
    for (const i of cells) this.cellBlock[i] = 0;
    if (b.built && b.y < this.terrain.h[colOf(b.x, b.z)]) this.roofTouched.push(colOf(b.x, b.z)); // a prop gone
    this.blocks[b.id] = undefined;
    this.blueprints.delete(b.id);
    this.demolish.delete(b.id);
    // A lamp that was to be moved here stays where it is; a lamp that goes leaves its new place an ordinary blueprint.
    if (b.from) {
      const old = this.blocks[b.from];
      if (old && old.to === b.id) old.to = 0;
    }
    if (b.to) {
      const bp = this.blocks[b.to];
      if (bp && bp.from === b.id) bp.from = 0;
    }
    if (b.from || b.to) this.costVersion++;
    if (b.built) {
      for (const i of cells) this.flags[i] = 0;
      this.structs.delete(b.id);
      this.devices.delete(b.id);
      this.depots.delete(b.id);
      this.workshops.delete(b.id);
      this.furnaces.delete(b.id);
      this.wards.delete(b.id);
      if (this.lamps.delete(b.id)) this.lightDirty = true;
      if (isStore(b.type)) {
        this.storeVersion++;
        if (b.stock > 0) this.onPileGone?.(b, how);
      } else if (b.type === BT.Furnace) {
        // The bars on its plate lie on the ground now.
        this.storeVersion++;
        if (b.stock > 0) this.onPileGone?.(b, how);
      }
      const [ex, ey, ez] = extent(b.type, b.dir);
      const n = sizeOf(b.type);
      for (let dz = 0; dz < ez; dz++) {
        for (let dx = 0; dx < ex; dx++) {
          const x = b.x + dx, z = b.z + dz;
          const c = colOf(x, z);
          if (this.colTop[c] !== b.y + ey) continue;
          let top = b.y;
          const floor = this.terrain.h[c];
          while (top > floor && this.flags[idx(x, top - 1, z)] === 0) top--;
          this.colTop[c] = top > floor ? top : 0;
        }
      }
      this.phys?.removeBlock(b);
      if (how === 'debris') {
        if (ex * ey * ez === 1) this.phys?.spawnDebris(b.type, b.x + 0.5, b.y + 0.5, b.z + 0.5, ix, iy, iz);
        else if (n > 1) {
          // A stack comes apart into its timbers: two of them are worth picking up again.
          this.phys?.spawnDebris(b.type, b.x + 0.5, b.y + 0.5, b.z + 0.5, ix, iy, iz);
          this.phys?.spawnDebris(b.type, b.x + n - 0.5, b.y + 0.5, b.z + n - 0.5, ix, iy, iz);
        } else {
          // A long stone breaks into its two halves, a gate into its timbers: one piece from every cell.
          // (A gate of iron is bent scrap: nothing of it is worth carrying back.)
          const piece = b.type === BT.IronGate ? BT.None : BLOCKS[b.type].density >= 1.5 ? BT.Stone : BT.Wood;
          // A gate or a door bursts in with the blow that breaks it: its timbers come down beyond the
          // gateway, the upper ones farthest, and do not lie stacked in it like a wall of their own.
          const across = b.dir & 1 ? ix : iz;
          const burst = isGate(b.type) && Math.abs(across) > 0.01 ? Math.sign(across) : 0;
          const nx = b.dir & 1 ? burst : 0, nz = b.dir & 1 ? 0 : burst;
          if (piece !== BT.None) {
            for (let dy = 0; dy < ey; dy++) for (let dz = 0; dz < ez; dz++) for (let dx = 0; dx < ex; dx++) {
              const x = b.x + dx, y = b.y + dy, z = b.z + dz;
              if (!burst) {
                this.phys?.spawnDebris(piece, x + 0.5, y + 0.5, z + 0.5, ix, iy, iz);
                continue;
              }
              // (Only as far as the way is open: with a wall close behind the gate they stay this side of it.)
              let out = 0;
              while (out < GATE_FLING.out + dy && this.openCell(x + nx * (out + 1), y, z + nz * (out + 1))) out++;
              this.phys?.spawnDebris(piece, x + nx * out + 0.5, y + 0.5, z + nz * out + 0.5, nx * GATE_FLING.speed, 0, nz * GATE_FLING.speed);
            }
          }
        }
      }
      this.navVersion++;
      this.structDirty = true;
    }
    this.ev({ t: 'blockRemove', block: b, s: how });
  }

  /** Stress this block would have right now, judging by its built neighbours. */
  localStress(b: { x: number; y: number; z: number; type: BT; dir?: number }): number {
    const def = BLOCKS[b.type];
    const t = this.terrain;
    const [ex, ey, ez] = extent(b.type, b.dir ?? 0);
    if (def.flags & F_DEVICE) {
      // It stands on the ground or on something that carries weight - with every cell of its foot.
      if (this.stands(b)) return 0;
      // A lamp may hang instead: on a bracket let into a stone wall beside it.
      return isLamp(b.type) && this.hangSide(b) >= 0 ? 1 : UNSUPPORTED;
    }
    // A piece of several cells is as well held as the best held of them: it is one stone.
    let best = UNSUPPORTED;
    for (let dy = 0; dy < ey; dy++) {
      for (let dz = 0; dz < ez; dz++) {
        for (let dx = 0; dx < ex; dx++) {
          const x = b.x + dx, y = b.y + dy, z = b.z + dz;
          if (t.ground(x, y - 1, z)) return 0;
          let s = UNSUPPORTED;
          const held = (o: Block | undefined): o is Block => !!o && o.built && (BLOCKS[o.type].flags & F_STRUCT) !== 0 && o.stress !== UNSUPPORTED;
          const below = y > 0 ? this.blockAt(x, y - 1, z) : undefined;
          if (held(below)) s = below.stress;
          for (const [ox, oz] of NEIGH4) {
            if (this.ground(x + ox, y, z + oz)) s = Math.min(s, 1);
            const n = this.blockAt(x + ox, y, z + oz);
            if (held(n)) s = Math.min(s, n.stress + 1);
          }
          const above = this.blockAt(x, y + 1, z);
          if (held(above)) s = Math.min(s, above.stress + 1);
          // A roof rests on the course below it: a step down and to the side.
          if (isRoof(b.type) && y > 0) {
            for (const [ox, oz] of NEIGH4) {
              const n = this.blockAt(x + ox, y - 1, z + oz);
              if (held(n)) s = Math.min(s, n.stress + 1);
            }
          }
          if (s < best) best = s;
        }
      }
    }
    if (best <= def.span) return best;
    // A bridge deck that nothing under or beside it holds may hang from a rope.
    return b.type === BT.Span && this.ropePost(b.x, b.y, b.z) >= 0 ? 1 : UNSUPPORTED;
  }

  /**
   * The post a deck cell here could hang from right now: the one with the most reach to spare, as its
   * column - or -1. A post is a wall or a pillar (built, held up, not deck) whose head stands higher
   * than the deck; what counts is how high its head stands above the deck, with the ground under it.
   */
  ropePost(x: number, y: number, z: number): number {
    const R = ROPE.reach * ROPE.most;
    let best = -1, spare = -1;
    for (let dz = -R; dz <= R; dz++) {
      const pz = z + dz;
      if (pz < 0 || pz >= MAP) continue;
      const w = R - Math.abs(dz);
      for (let dx = -w; dx <= w; dx++) {
        const px = x + dx;
        if (px < 0 || px >= MAP || (dx === 0 && dz === 0)) continue;
        const c = pz * MAP + px;
        // Nothing built in this column stands higher than the deck: no post.
        if (this.colTop[c] <= y + 1) continue;
        const k = this.postHeight(c, px, y, pz);
        const left = ROPE.reach * k - Math.abs(dx) - Math.abs(dz);
        if (k > 0 && left >= 0 && left > spare) {
          spare = left;
          best = c;
        }
      }
    }
    return best;
  }

  /**
   * How high the head of a post in this column stands above a deck at level y: the cells in a row,
   * from just above the deck, that are ground or held-up structure that is not deck - if the last of
   * them is built. (Bare ground is no post.)
   */
  private postHeight(c: number, x: number, y: number, z: number): number {
    const top = this.terrain.h[c];
    let k = 0;
    let built = false;
    for (let yy = y + 1; k < ROPE.most && yy < MAXY; yy++) {
      if (yy < top) {
        if (this.terrain.cave[idx(x, yy, z)]) break;
        built = false;
      } else {
        const o = this.blockAt(x, yy, z);
        if (!o || !o.built || o.type === BT.Span || !(BLOCKS[o.type].flags & F_STRUCT) || o.stress === UNSUPPORTED || this.ropes.has(idx(x, yy, z))) break;
        built = true;
      }
      k++;
    }
    return built ? k : 0;
  }

  /** Does every cell of this piece's foot have the ground, or something that carries weight, right under it? */
  stands(b: { x: number; y: number; z: number; type: BT; dir?: number }): boolean {
    const [ex, , ez] = extent(b.type, b.dir ?? 0);
    for (let dz = 0; dz < ez; dz++) {
      for (let dx = 0; dx < ex; dx++) {
        if (this.terrain.ground(b.x + dx, b.y - 1, b.z + dz)) continue;
        const under = b.y > 0 ? this.blockAt(b.x + dx, b.y - 1, b.z + dz) : undefined;
        if (under && under.built && BLOCKS[under.type].flags & F_SUPPORT && under.stress !== UNSUPPORTED) continue;
        return false;
      }
    }
    return true;
  }

  /** Is this a wall a lamp can hang on: built stone (not timber, not a bridge deck, not a gate) that is itself held up? */
  private holdsLamp(o: Block | undefined): boolean {
    if (!o || !o.built || o.stress === UNSUPPORTED) return false;
    const d = BLOCKS[o.type];
    return (d.flags & F_STRUCT) !== 0 && d.density >= 1.5;
  }

  /**
   * Which wall a lamp in this cell hangs on, as a side (an index into DIR4X / DIR4Z): the side it was
   * set against if there is stone there, else the first side that has some. -1 if no stone wall is beside it.
   */
  hangSide(b: { x: number; y: number; z: number; dir?: number }): number {
    const want = (b.dir ?? 0) & 3;
    for (let k = 0; k < 4; k++) {
      const d = (want + k) & 3;
      if (this.holdsLamp(this.blockAt(b.x + DIR4X[d], b.y, b.z + DIR4Z[d]))) return d;
    }
    return -1;
  }

  /** Is this lamp hanging on a wall (and not standing on anything)? Then: on which side; else -1. */
  hungOn(b: Block): number {
    return isLamp(b.type) && !this.stands(b) ? this.hangSide(b) : -1;
  }

  /** May the crew put this blueprint in place now (is there something to rest it on)? */
  canBuildNow(b: Block): boolean {
    return this.localStress(b) !== UNSUPPORTED;
  }

  /**
   * The structural pass: how far is every block from something that reaches the ground?
   * Going straight up costs nothing; every sideways (or hanging) step costs one, and a block
   * may be at most `span` steps out. Returns 127 for blocks nothing holds up.
   */
  private supportPass(cells: number[], spans: number[], ring: number[], kinds: number[], ropes: Map<number, number[]> | null = null): Int8Array {
    const n = cells.length;
    const stress = new Int8Array(n).fill(UNSUPPORTED);
    const nodeAt = this.nodeAt;
    const h = this.terrain.h;
    for (let i = 0; i < n; i++) nodeAt[cells[i]] = i;
    const buckets: number[][] = [];
    for (let i = 0; i <= MAX_SPAN + 1; i++) buckets.push([]);
    for (let i = 0; i < n; i++) {
      const cell = cells[i];
      const x = cellX(cell);
      const y = cellY(cell);
      const z = cellZ(cell);
      if (y <= h[z * MAP + x] && (y === 0 || !this.terrain.cave[cell - LAYER])) {
        stress[i] = 0;
        buckets[0].push(i);
      } else if (
        spans[i] >= 1 &&
        ((x > 0 && h[z * MAP + x - 1] > y) ||
          (x < MAP - 1 && h[z * MAP + x + 1] > y) ||
          (z > 0 && h[(z - 1) * MAP + x] > y) ||
          (z < MAP - 1 && h[(z + 1) * MAP + x] > y))
      ) {
        stress[i] = 1;
        buckets[1].push(i);
      }
    }
    // Spread outwards from whatever is held: straight up for nothing, a step sideways or down for one.
    const flood = (): void => {
      for (let s = 0; s <= MAX_SPAN; s++) {
        const q = buckets[s];
        for (let qi = 0; qi < q.length; qi++) {
          const i = q[qi];
          if (stress[i] !== s) continue;
          const cell = cells[i];
          const x = cellX(cell);
          const y = cellY(cell);
          const z = cellZ(cell);
          // The other cells of the same piece are as well held as this one: it is one stone.
          for (let j = ring[i]; j !== i; j = ring[j]) {
            if (stress[j] > s) {
              stress[j] = s;
              q.push(j);
            }
          }
          if (y + 1 < MAXY) {
            const j = nodeAt[cell + LAYER];
            if (j >= 0 && stress[j] > s && s <= spans[j]) {
              stress[j] = s;
              q.push(j);
            }
          }
          const s1 = s + 1;
          if (s1 > MAX_SPAN) continue;
          const next = buckets[s1];
          let j: number;
          if (x > 0 && (j = nodeAt[cell - 1]) >= 0 && stress[j] > s1 && s1 <= spans[j]) { stress[j] = s1; next.push(j); }
          if (x < MAP - 1 && (j = nodeAt[cell + 1]) >= 0 && stress[j] > s1 && s1 <= spans[j]) { stress[j] = s1; next.push(j); }
          if (z > 0 && (j = nodeAt[cell - MAP]) >= 0 && stress[j] > s1 && s1 <= spans[j]) { stress[j] = s1; next.push(j); }
          if (z < MAP - 1 && (j = nodeAt[cell + MAP]) >= 0 && stress[j] > s1 && s1 <= spans[j]) { stress[j] = s1; next.push(j); }
          if (y > 0 && (j = nodeAt[cell - LAYER]) >= 0 && stress[j] > s1 && s1 <= spans[j]) { stress[j] = s1; next.push(j); }
          // A roof rests on the course below it: a step up and to the side holds a roof piece (and nothing else).
          if (y + 1 < MAXY) {
            const up = cell + LAYER;
            if (x > 0 && (j = nodeAt[up - 1]) >= 0 && isRoof(kinds[j]) && stress[j] > s1 && s1 <= spans[j]) { stress[j] = s1; next.push(j); }
            if (x < MAP - 1 && (j = nodeAt[up + 1]) >= 0 && isRoof(kinds[j]) && stress[j] > s1 && s1 <= spans[j]) { stress[j] = s1; next.push(j); }
            if (z > 0 && (j = nodeAt[up - MAP]) >= 0 && isRoof(kinds[j]) && stress[j] > s1 && s1 <= spans[j]) { stress[j] = s1; next.push(j); }
            if (z < MAP - 1 && (j = nodeAt[up + MAP]) >= 0 && isRoof(kinds[j]) && stress[j] > s1 && s1 <= spans[j]) { stress[j] = s1; next.push(j); }
          }
        }
      }
    };
    flood();

    // Rope: bridge deck that nothing under or beside it holds may hang from a post - a wall or a pillar
    // (not deck) whose head stands higher than the deck, in a column that is held without ropes.
    let loose = false;
    for (let i = 0; i < n && !loose; i++) loose = stress[i] === UNSUPPORTED && kinds[i] === BT.Span;
    if (loose) {
      const R = ROPE.reach * ROPE.most;
      const tall = new Map<number, number>(); // how high a column's post stands above a deck level: column * 64 + level
      const postHeight = (c: number, px: number, y: number, pz: number): number => {
        const key = c * 64 + y;
        const known = tall.get(key);
        if (known !== undefined) return known;
        let k = 0;
        let built = false;
        for (let yy = y + 1; k < ROPE.most && yy < MAXY; yy++) {
          if (yy < h[c]) {
            if (this.terrain.cave[idx(px, yy, pz)]) break;
            built = false;
          } else {
            const j = nodeAt[idx(px, yy, pz)];
            if (j < 0 || kinds[j] === BT.Span || stress[j] === UNSUPPORTED) break;
            built = true;
          }
          k++;
        }
        if (!built) k = 0;
        tall.set(key, k);
        return k;
      };
      // Which columns hold structure that is held at all (so that most of the search is one lookup).
      const posts = new Set<number>();
      for (let i = 0; i < n; i++) if (stress[i] !== UNSUPPORTED && kinds[i] !== BT.Span) posts.add(cellZ(cells[i]) * MAP + cellX(cells[i]));
      const hung: number[] = [];
      for (let i = 0; i < n; i++) {
        if (stress[i] !== UNSUPPORTED || kinds[i] !== BT.Span) continue;
        const cell = cells[i];
        const x = cellX(cell), y = cellY(cell), z = cellZ(cell);
        // The post with the most reach to spare in each quarter round the cell: [column, level of its head] x 4.
        // (One on each side of the deck and on each bank: the ropes that are seen.)
        const best = [-1, 0, -1, 0, -1, 0, -1, 0];
        const spare = [-1, -1, -1, -1];
        let any = false;
        for (let dz = -R; dz <= R; dz++) {
          const pz = z + dz;
          if (pz < 0 || pz >= MAP) continue;
          const w = R - Math.abs(dz);
          for (let dx = -w; dx <= w; dx++) {
            const px = x + dx;
            if (px < 0 || px >= MAP || (dx === 0 && dz === 0)) continue;
            const c = pz * MAP + px;
            if (!posts.has(c)) continue;
            const k = postHeight(c, px, y, pz);
            const left = ROPE.reach * k - Math.abs(dx) - Math.abs(dz);
            if (k <= 0 || left < 0) continue;
            const quarter = dx > 0 && dz >= 0 ? 0 : dx <= 0 && dz > 0 ? 1 : dx < 0 && dz <= 0 ? 2 : 3;
            if (left > spare[quarter]) {
              spare[quarter] = left;
              best[quarter * 2] = c;
              best[quarter * 2 + 1] = y + k;
              any = true;
            }
          }
        }
        if (!any) continue;
        hung.push(i);
        if (ropes) ropes.set(cell, best);
      }
      if (hung.length) {
        const before = ropes ? stress.slice() : null;
        for (const q of buckets) q.length = 0;
        for (const i of hung) {
          stress[i] = 1;
          buckets[1].push(i);
        }
        // What stands on a hung deck, or is tied to it, is held through it...
        flood();
        // ...and is marked as such (with no post of its own): it hangs itself, so it can be nobody's post.
        if (ropes && before) for (let i = 0; i < n; i++) if (before[i] === UNSUPPORTED && stress[i] !== UNSUPPORTED && kinds[i] !== BT.Span) ropes.set(cells[i], []);
      }
    }
    for (let i = 0; i < n; i++) nodeAt[cells[i]] = -1;
    return stress;
  }

  /**
   * Add a piece to the lists the structural pass works on: one entry for every cell it fills, each
   * pointing to the next of the same piece (and the last back to the first). Returns the index of its first.
   */
  private addCells(cells: number[], spans: number[], ring: number[], kinds: number[], type: BT, x: number, y: number, z: number, dir: number): number {
    const at = cells.length;
    const span = BLOCKS[type].span;
    const mine = this.cellsOf(type, x, y, z, dir);
    for (let k = 0; k < mine.length; k++) {
      cells.push(mine[k]);
      spans.push(span);
      kinds.push(type);
      ring.push(at + ((k + 1) % mine.length));
    }
    return at;
  }

  /** Recompute support for everything built and return the blocks that nothing holds up any more. */
  findUnsupported(): Block[] {
    this.structDirty = false;
    const list: Block[] = [];
    const first: number[] = [];
    const cells: number[] = [];
    const spans: number[] = [];
    const ring: number[] = [];
    const kinds: number[] = [];
    for (const id of this.structs) {
      const b = this.blocks[id]!;
      list.push(b);
      first.push(this.addCells(cells, spans, ring, kinds, b.type, b.x, b.y, b.z, b.dir));
    }
    this.ropes.clear();
    const stress = this.supportPass(cells, spans, ring, kinds, this.ropes);
    this.ropeVersion++;
    const out: Block[] = [];
    for (let i = 0; i < list.length; i++) {
      list[i].stress = stress[first[i]];
      if (stress[first[i]] === UNSUPPORTED) out.push(list[i]);
    }
    for (const id of this.devices) {
      const b = this.blocks[id]!;
      if (BLOCKS[b.type].flags & F_STRUCT) continue;
      b.stress = this.localStress(b);
      if (b.stress === UNSUPPORTED) out.push(b);
    }
    return out;
  }

  /**
   * For a set of cells the player is about to blueprint: which of them would have something to
   * stand on once everything already planned is built?
   */
  planSupport(cands: PlanCell[]): boolean[] {
    const cells: number[] = [];
    const spans: number[] = [];
    const ring: number[] = [];
    const kinds: number[] = [];
    const add = (x: number, y: number, z: number, type: BT, dir: number): number => {
      if (!(BLOCKS[type].flags & F_STRUCT)) return -1;
      return this.addCells(cells, spans, ring, kinds, type, x, y, z, dir);
    };
    for (const id of this.structs) {
      const b = this.blocks[id]!;
      add(b.x, b.y, b.z, b.type, b.dir);
    }
    for (const id of this.blueprints) {
      const b = this.blocks[id]!;
      add(b.x, b.y, b.z, b.type, b.dir);
    }
    const candNode: number[] = [];
    const seen = new Set<number>();
    for (const c of cands) {
      const mine = this.cellsOf(c.type, c.x, c.y, c.z, c.dir ?? 0);
      if (mine.some((cell) => this.cellBlock[cell] !== 0 || seen.has(cell))) {
        candNode.push(-2);
        continue;
      }
      for (const cell of mine) seen.add(cell);
      candNode.push(add(c.x, c.y, c.z, c.type, c.dir ?? 0));
    }
    const stress = this.supportPass(cells, spans, ring, kinds);
    const lookup = new Map<number, number>();
    for (let i = 0; i < cells.length; i++) lookup.set(cells[i], i);
    // Earth rests on the ground or on earth that is still to be tipped.
    const earth = new Set<number>();
    for (const id of this.blueprints) {
      const b = this.blocks[id]!;
      if (b.type === BT.Earth) earth.add(idx(b.x, b.y, b.z));
    }
    for (const c of cands) if (c.type === BT.Earth) earth.add(idx(c.x, c.y, c.z));
    return cands.map((c, i) => {
      const ni = candNode[i];
      if (ni === -2) return false;
      if (ni >= 0) return stress[ni] !== UNSUPPORTED;
      const H = this.terrain.h[colOf(c.x, c.z)];
      if (c.type === BT.Earth) {
        for (let y = H; y < c.y; y++) if (!earth.has(idx(c.x, y, c.z))) return false;
        return true;
      }
      // A device: needs the ground or a supported block directly below, under every cell of its foot.
      const [ex, , ez] = extent(c.type, c.dir ?? 0);
      let stands = true;
      for (let dz = 0; dz < ez && stands; dz++) {
        for (let dx = 0; dx < ex; dx++) {
          if (this.terrain.ground(c.x + dx, c.y - 1, c.z + dz)) continue;
          const bi = lookup.get(idx(c.x + dx, c.y - 1, c.z + dz));
          if (bi === undefined || stress[bi] === UNSUPPORTED) {
            stands = false;
            break;
          }
        }
      }
      if (stands) return true;
      if (!isLamp(c.type)) return false;
      // A lamp may hang on a stone wall beside it: one that stands, or that is planned and will.
      for (const [ox, oz] of NEIGH4) {
        const cell = idx(c.x + ox, c.y, c.z + oz);
        const o = this.blocks[this.cellBlock[cell]];
        const bi = lookup.get(cell);
        if (!o || bi === undefined || stress[bi] === UNSUPPORTED) continue;
        const d = BLOCKS[o.type];
        if (d.flags & F_STRUCT && d.density >= 1.5) return true;
      }
      return false;
    });
  }

  // ---- digging ------------------------------------------------------------------------------

  /** Set how many levels are still to be dug from a column (0 clears the mark), and which work area the mark belongs to. */
  setDig(x: number, z: number, n: number, area = -1): void {
    const c = colOf(x, z);
    this.digMark[c] = n;
    this.digStep[c] = 0; // marked afresh, or dug a cube lower: it counts as part of the dig again
    if (n > 0) {
      this.digSet.add(c);
      if (area >= 0) this.digArea[c] = area;
    } else {
      this.digSet.delete(c);
      this.digClaim[c] = 0;
      this.digBad[c] = 0;
      this.digArea[c] = 0;
    }
    this.ev({ t: 'digMark', x, z, n });
  }

  /** Lean a ladder in a column against its neighbour on side `dir` (0-3), or with -1 take it away. */
  setLadder(x: number, z: number, dir: number): void {
    const c = colOf(x, z);
    const v = dir < 0 ? 0 : (dir & 3) + 1;
    if (this.ladder[c] === v) return;
    this.ladder[c] = v;
    if (v) this.ladderSet.add(c);
    else this.ladderSet.delete(c);
    this.navVersion++;
    this.ev({ t: 'ladder', x, z, n: dir });
  }

  canDig(x: number, z: number): boolean {
    if (x < 1 || z < 1 || x >= MAP - 1 || z >= MAP - 1) return false;
    const c = colOf(x, z);
    const h = this.terrain.h[c];
    // Down to the bedrock inland; near the sea only down to the tide, or the water would come in.
    // Never under the beacon or a cairn. A tree, a boulder or a stand of flax is no hindrance: the
    // ground can be dug from under it, and it comes down.
    if (h <= this.terrain.low[c] || this.colBlocked[c] >= 2) return false;
    // Nor is masonry: a wall may be undermined, and holds or falls by what is left to carry it. But a
    // stockpile, a workshop, a lamp or a machine is a thing: it is moved or taken down first.
    const id = this.cellBlock[idx(x, h, z)];
    if (id) {
      const b = this.blocks[id];
      if (b && !(BLOCKS[b.type].flags & F_STRUCT)) return false;
    }
    return true;
  }

  /** Remove the top voxel of a column. Returns the removed material, or -1 if it could not be done. */
  dig(x: number, z: number): number {
    if (!this.canDig(x, z)) return -1;
    const removed = this.terrain.lower(x, z);
    this.phys?.setColumn(x, z);
    this.navVersion++;
    this.structDirty = true;
    this.roofTouched.push(colOf(x, z));
    this.digCount++;
    this.ev({ t: 'terrain', x, z });
    return removed;
  }

  // ---- mines --------------------------------------------------------------------------------

  /** Mark (or unmark) one cell inside the ground to be mined out. */
  setBore(cell: number, on: boolean, area = 0): void {
    if (on === this.boreSet.has(cell)) return;
    if (on) {
      this.boreSet.add(cell);
      this.boreArea.set(cell, area);
    } else {
      this.boreSet.delete(cell);
      this.boreClaim.delete(cell);
      this.boreBad.delete(cell);
      this.boreArea.delete(cell);
    }
    this.ev({ t: 'boreMark', x: cellX(cell), y: cellY(cell), z: cellZ(cell), n: on ? 1 : 0 });
  }

  /** Dig one marked cell out of the inside of the ground. Returns the material, or -1 if it could not be done. */
  bore(cell: number): number {
    const x = cellX(cell), y = cellY(cell), z = cellZ(cell);
    this.setBore(cell, false);
    if (!this.terrain.canCarve(x, y, z) || this.colBlocked[colOf(x, z)] === 2) return -1;
    const removed = this.terrain.carve(x, y, z);
    this.phys?.setColumn(x, z);
    this.navVersion++;
    this.roofTouched.push(colOf(x, z));
    this.digCount++;
    this.ev({ t: 'terrain', x, z });
    return removed;
  }

  // ---- the beacon's light ------------------------------------------------------------------------

  /** Everything that gives light for wards to work in: the beacon, lit cairns, lit relays. */
  readonly lights: Light[] = [];
  /** Which source every lit lamp takes its light from (the nearest that reaches it). */
  readonly links: LightLink[] = [];

  /** Does the beacon's light (carried on by relays and lit cairns) reach this column? */
  inLight(x: number, z: number): boolean {
    return this.lightAt(x, z) >= 0;
  }

  /** The nearest source whose light reaches this column (an index into the list of lights), or -1. */
  lightAt(x: number, z: number): number {
    let best = -1;
    let bd = Infinity;
    for (let i = 0; i < this.lights.length; i++) {
      const l = this.lights[i];
      const dx = x + 0.5 - l.x, dz = z + 0.5 - l.z;
      const d = dx * dx + dz * dz;
      if (d <= l.r * l.r && d < bd) {
        bd = d;
        best = i;
      }
    }
    return best;
  }

  /** The sources of light, for the view (do not change). */
  lightSources(): readonly Light[] {
    return this.lights;
  }

  /** Work out which lamps the light reaches, and from where. Relays pass it on to each other in a chain. */
  refreshLight(): void {
    this.lightDirty = false;
    const lights = this.lights;
    const links = this.links;
    lights.length = 0;
    links.length = 0;
    lights.push({ x: this.beacon.x + BEACON.half, y: this.beacon.y, z: this.beacon.z + BEACON.half, r: LIGHT.beacon, kind: 0, id: 0 });
    for (const c of this.cairns) if (c.lit) lights.push({ x: c.x + 0.5, y: c.y, z: c.z + 0.5, r: LIGHT.cairn, kind: 1, id: c.id });
    const relays: Block[] = [];
    for (const id of this.lamps) {
      const b = this.blocks[id]!;
      if (b.type === BT.Relay) relays.push(b);
    }
    const lit = new Set<Block>();
    for (let grew = true; grew; ) {
      grew = false;
      // Every relay the light reaches in this round takes it from the nearest source of the rounds before.
      const round: { b: Block; from: number }[] = [];
      for (const b of relays) {
        if (lit.has(b)) continue;
        const from = this.lightAt(b.x, b.z);
        if (from >= 0) round.push({ b, from });
      }
      for (const { b, from } of round) {
        lit.add(b);
        links.push({ from, to: b.id });
        lights.push({ x: b.x + 0.5, y: b.y, z: b.z + 0.5, r: LIGHT.relay, kind: 2, id: b.id });
        grew = true;
      }
    }
    for (const id of this.lamps) {
      const b = this.blocks[id]!;
      let on: boolean;
      if (b.type === BT.Relay) on = lit.has(b);
      else if (b.type === BT.Kindler) on = this.cairnNear(b.x, b.z) !== null;
      else {
        const from = this.lightAt(b.x, b.z);
        on = from >= 0;
        if (on) links.push({ from, to: b.id });
      }
      if (on !== b.on) {
        b.on = on;
        this.ev({ t: 'lamp', block: b });
      }
    }
    this.lightVersion++;
  }

  /** The cold cairn a kindling ward at (x, z) would wake, if there is one in reach. */
  cairnNear(x: number, z: number): Cairn | null {
    for (const c of this.cairns) {
      if (c.lit) continue;
      if (Math.max(Math.abs(c.x - x), Math.abs(c.z - z)) <= KINDLE.range) return c;
    }
    return null;
  }

  // ---- goods lying loose --------------------------------------------------------------------

  readonly loose = new Map<number, Loose>();
  /** Which heap lies in a cell: one of each material at most. */
  private readonly looseByCell = new Map<number, number>();
  private nextLoose = 1;

  private looseKey(x: number, y: number, z: number, kind: ResKind): number {
    return idx(x, y, z) * 32 + ALL_RES.indexOf(kind);
  }

  looseAt(x: number, y: number, z: number, kind: ResKind): Loose | undefined {
    const id = this.looseByCell.get(this.looseKey(x, y, z, kind));
    return id ? this.loose.get(id) : undefined;
  }

  /** Set goods down loose in a cell, on the heap of the same material if one lies there. */
  addLoose(x: number, y: number, z: number, kind: ResKind, n: number): Loose {
    let p = this.looseAt(x, y, z, kind);
    if (p) p.n += n;
    else {
      p = { id: this.nextLoose++, x, y, z, kind, n, claim: 0, badUntil: 0, seed: this.rng.next() };
      this.loose.set(p.id, p);
      this.looseByCell.set(this.looseKey(x, y, z, kind), p.id);
    }
    this.ev({ t: 'loose', id: p.id, x, y, z, n: p.n, kind });
    return p;
  }

  /** Take some of a loose heap up. Returns how much there was to take. */
  takeLoose(p: Loose, n: number): number {
    const k = Math.min(n, p.n);
    p.n -= k;
    if (p.n <= 0) this.removeLoose(p);
    else this.ev({ t: 'loose', id: p.id, x: p.x, y: p.y, z: p.z, n: p.n, kind: p.kind });
    return k;
  }

  removeLoose(p: Loose): void {
    if (!this.loose.delete(p.id)) return;
    this.looseByCell.delete(this.looseKey(p.x, p.y, p.z, p.kind));
    p.n = 0;
    this.ev({ t: 'loose', id: p.id, x: p.x, y: p.y, z: p.z, n: 0, kind: p.kind });
  }

  // ---- resource nodes -----------------------------------------------------------------------

  nodeAtCol(x: number, z: number): ResNode | undefined {
    if (x < 0 || z < 0 || x >= MAP || z >= MAP) return undefined;
    const id = this.colNode[z * MAP + x];
    return id ? this.nodes[id] : undefined;
  }

  /** The trees, boulders, outcrops and flax the keeper has asked for (see ResNode.wanted). */
  readonly wantedNodes = new Set<number>();

  addNode(kind: NodeKind, x: number, z: number, amount: number): ResNode | null {
    const c = colOf(x, z);
    if (this.colBlocked[c]) return null;
    const n: ResNode = {
      id: this.nodes.length, kind, x, z, y: this.terrain.h[c], amount, max: amount, users: 0, alive: true,
      seed: this.rng.next(), badUntil: 0, wanted: 0,
    };
    this.nodes.push(n);
    this.colBlocked[c] = 1;
    this.colNode[c] = n.id;
    this.navVersion++;
    if (kind === 'tree') this.phys?.addTree(n);
    this.ev({ t: 'nodeAdd', node: n });
    return n;
  }

  removeNode(n: ResNode, fx = 0, fz = 0): void {
    if (!n.alive) return;
    n.alive = false;
    const c = colOf(n.x, n.z);
    this.colBlocked[c] = 0;
    this.colNode[c] = 0;
    this.nodes[n.id] = undefined;
    this.wantedNodes.delete(n.id);
    this.navVersion++;
    if (n.kind === 'tree') this.phys?.removeTree(n);
    this.ev({ t: 'nodeRemove', node: n, a: fx, b: fz });
  }

  /** May one column be part of the beacon's foot, on ground of the height `y`? Level, dry, walkable land - no mountain, no cairn. */
  siteCol(x: number, z: number, y: number): boolean {
    if (x < 3 || z < 3 || x >= MAP - 3 || z >= MAP - 3) return false;
    const t = this.terrain;
    const c = colOf(x, z);
    if (t.h[c] !== y || y <= SEA || t.sea[c] || t.massif[c] || !t.reach[c] || t.caveN[c]) return false;
    return this.colBlocked[c] < 2 && this.colTop[c] === 0 && !this.digMark[c];
  }

  /** May the beacon be set down with the corner of its foot at (x, z)? It asks for level ground, and not a mountain's. */
  canFound(x: number, z: number): boolean {
    if (this.founded || x < 3 || z < 3 || x + BEACON.size > MAP - 3 || z + BEACON.size > MAP - 3) return false;
    const t = this.terrain;
    const y = t.h[colOf(x, z)];
    const isle = t.reach[colOf(x, z)];
    for (let dz = 0; dz < BEACON.size; dz++) {
      for (let dx = 0; dx < BEACON.size; dx++) {
        if (!this.siteCol(x + dx, z + dz, y) || t.reach[colOf(x + dx, z + dz)] !== isle) return false;
      }
    }
    return true;
  }

  /**
   * Set the beacon down, the corner of its foot at (x, z), on ground of the height `y`: what stood there
   * makes way, the island under it is home, and the sea knows where to come ashore.
   */
  found(x: number, z: number, y = this.terrain.h[colOf(x, z)]): void {
    const t = this.terrain;
    const b = this.beacon;
    b.x = x;
    b.z = z;
    b.y = y;
    for (let dz = 0; dz < BEACON.size; dz++) {
      for (let dx = 0; dx < BEACON.size; dx++) {
        const c = colOf(x + dx, z + dz);
        const n = this.colNode[c] ? this.nodes[this.colNode[c]] : undefined;
        if (n) this.removeNode(n);
        this.colBlocked[c] = 2;
        // The beacon stands on level ground whatever the noise did.
        const moved = t.h[c] !== y;
        t.h[c] = y;
        t.h0[c] = y;
        t.mat[c] = M_GRASS;
        t.mat0[c] = M_GRASS;
        t.soil[c] = Math.max(1, t.soil[c]);
        t.cut[c] = 1;
        if (this.founded || moved) {
          t.markDirty(x + dx, z + dz);
          this.phys?.setColumn(x + dx, z + dz);
        }
      }
    }
    const first = !this.founded;
    this.founded = true;
    t.setHome(x + BEACON.half, z + BEACON.half);
    this.lightDirty = true;
    this.navVersion++;
    if (first) this.ev({ t: 'founded', x: x + BEACON.half, y, z: z + BEACON.half });
  }

  private nodeFree(x: number, z: number): boolean {
    // The landings of the straits stay clear: that is where bridges start and end.
    for (const isle of this.terrain.isles) {
      const s = isle.strait;
      if (!s) continue;
      if (Math.max(Math.abs(x - s.hx), Math.abs(z - s.hz)) <= 2 || Math.max(Math.abs(x - s.sx), Math.abs(z - s.sz)) <= 2) return false;
    }
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        const x2 = x + dx;
        const z2 = z + dz;
        if (x2 < 0 || z2 < 0 || x2 >= MAP || z2 >= MAP) return false;
        if (this.colBlocked[z2 * MAP + x2]) return false;
      }
    }
    return true;
  }

  /** A spot where a new sapling or a new stand of flax may come up (used for regrowth). */
  canSprout(x: number, z: number): boolean {
    const c = colOf(x, z);
    if (!this.nodeFree(x, z)) return false;
    if (this.terrain.h[c] <= SEA) return false;
    if (this.cellBlock[idx(x, this.terrain.h[c], z)]) return false;
    if (this.digMark[c]) return false;
    return this.terrain.mat[c] === M_GRASS;
  }

  private placeNodes(): void {
    const t = this.terrain;
    const rng = this.rng;
    const sx = t.startX;
    const sz = t.startZ;
    const dist = (x: number, z: number): number => Math.hypot(x + 0.5 - sx, z + 0.5 - sz);
    /** Open ground is kept round the beacon and round every cairn light: room to build. */
    const open = (x: number, z: number): boolean => {
      if (dist(x, z) < 15.5) return true;
      for (const cn of this.cairns) if (Math.hypot(x - cn.x, z - cn.z) < 6.5) return true;
      return false;
    };
    const turf = (x: number, z: number): boolean => {
      if (x < 2 || z < 2 || x >= MAP - 2 || z >= MAP - 2) return false;
      const c = colOf(x, z);
      return t.reach[c] !== 0 && t.mat[c] === M_GRASS && !open(x, z);
    };

    // Trees stand in a few tight woods, and nowhere else: the rest of the land is open. Every tree has
    // room to be walked round, and their crowns close over it.
    const woods: { x: number; z: number; r: number }[] = [];
    const wood = (cx: number, cz: number, r: number): number => {
      let n = 0;
      const R = Math.ceil(r + 1);
      for (let dz = -R; dz <= R; dz++) {
        for (let dx = -R; dx <= R; dx++) {
          const x = cx + dx, z = cz + dz;
          if (!turf(x, z)) continue;
          // A ragged edge, not a ring.
          const d = Math.hypot(dx, dz) + (fbm(x * 0.3, z * 0.3, (t.seed | 0) + 71, 2) - 0.5) * 3;
          if (d > r) continue;
          if (rng.next() < 0.85 && this.nodeFree(x, z) && this.addNode('tree', x, z, TREE.chops)) n++;
        }
      }
      if (n) woods.push({ x: cx, z: cz, r });
      return n;
    };
    for (const isle of t.isles) {
      // (Home is broad now: a few more of them, and still most of the land open.)
      const want = isle.id === 1 ? 7 : isle.ring === 2 ? 3 : 1;
      const rad: [number, number] = isle.ring === 1 ? [3, 4.2] : [5.5, 8];
      let made = 0;
      for (let tries = 0; made < want && tries < 6000; tries++) {
        const a = rng.range(0, Math.PI * 2);
        // On home the first two woods stand near the plain; the rest lie anywhere.
        const d = isle.id === 1 ? (made < 2 ? rng.range(21, 28) : rng.range(21, isle.r * 0.95)) : rng.range(0, isle.r * 0.85);
        const cx = Math.round(isle.x + Math.cos(a) * d), cz = Math.round(isle.z + Math.sin(a) * d);
        if (cx < 10 || cz < 10 || cx >= MAP - 10 || cz >= MAP - 10) continue;
        const r = rng.range(rad[0], rad[1]);
        if (t.reach[colOf(cx, cz)] !== isle.id) continue;
        // Mostly turf under it, and clear of the other woods.
        let good = 0, all = 0;
        for (let dz = -3; dz <= 3; dz += 3) for (let dx = -3; dx <= 3; dx += 3) {
          all++;
          if (turf(cx + dx, cz + dz) && t.reach[colOf(cx + dx, cz + dz)] === isle.id) good++;
        }
        if (good < all - 2) continue;
        if (woods.some((w) => Math.hypot(w.x - cx, w.z - cz) < w.r + r + 7)) continue;
        if (wood(cx, cz, r) >= 6) made++;
      }
    }

    // Boulders: fields of them under the cliffs, more where the rock lies bare, a few on the open land.
    for (let z = 2; z < MAP - 2; z++) {
      for (let x = 2; x < MAP - 2; x++) {
        const c = colOf(x, z);
        if (!t.reach[c] || t.mat[c] === M_SAND || open(x, z)) continue;
        let cliff = false;
        for (const [dx, dz] of NEIGH4) if (t.height(x + dx, z + dz) - t.h[c] >= 2) cliff = true;
        const p = cliff ? 0.2 : t.mat[c] === M_ROCK ? 0.07 : 0.004;
        if (rng.next() < p && this.nodeFree(x, z)) this.addNode('rock', x, z, rng.int(NODE_LOADS.rock[0], NODE_LOADS.rock[1]));
      }
    }
    // (And always some within a short walk of the beacon, whatever the land did.)
    let near = 0;
    for (const n of this.nodes) if (n && n.kind === 'rock' && dist(n.x, n.z) <= 26) near++;
    for (let tries = 0; near < 10 && tries < 4000; tries++) {
      const a = rng.range(0, Math.PI * 2);
      const r = rng.range(16.5, 25);
      const x = Math.round(sx + Math.cos(a) * r), z = Math.round(sz + Math.sin(a) * r);
      if (x < 2 || z < 2 || x >= MAP - 2 || z >= MAP - 2) continue;
      const c = colOf(x, z);
      if (!t.reach[c] || t.mat[c] === M_SAND || open(x, z) || !this.nodeFree(x, z)) continue;
      if (this.addNode('rock', x, z, rng.int(NODE_LOADS.rock[0], NODE_LOADS.rock[1]))) near++;
    }

    // Flax: stands on open turf, in plenty. The first three are near the beacon; the rest lie anywhere,
    // the other islands included.
    let stands = 0;
    for (let tries = 0; stands < 48 && tries < 40000; tries++) {
      const x = rng.int(4, MAP - 5);
      const z = rng.int(4, MAP - 5);
      const d = dist(x, z);
      if (!turf(x, z) || d < 16 || d > (stands < 3 ? 25 : MAP)) continue;
      if (!this.nodeFree(x, z)) continue;
      let close = false;
      for (const n of this.nodes) if (n && n.kind === 'flax' && Math.hypot(n.x - x, n.z - z) < 9) close = true;
      if (close) continue;
      let placed = 0;
      const want = rng.int(4, 7);
      for (let k = 0; k < 40 && placed < want; k++) {
        const x2 = x + (k === 0 ? 0 : rng.int(-3, 3));
        const z2 = z + (k === 0 ? 0 : rng.int(-3, 3));
        if (!turf(x2, z2) || !this.nodeFree(x2, z2)) continue;
        if (this.addNode('flax', x2, z2, rng.int(NODE_LOADS.flax[0], NODE_LOADS.flax[1]))) placed++;
      }
      if (placed) stands++;
    }

    // Ore and brimglass lie in the rock. What shows on top is only a marker: an outcrop of ore, or
    // a vent crusted with yellow. The lode itself has to be dug for. The clusters in the deep rock
    // have no marker at all.
    for (const lode of t.lodes) {
      if (lode.deep) continue;
      const kind: NodeKind = lode.kind === 'ore' ? 'ore' : 'brim';
      let done = false;
      for (let r = 0; r <= 3 && !done; r++) {
        for (let k = 0; k < (r === 0 ? 1 : 14) && !done; k++) {
          const x = lode.x + (r === 0 ? 0 : rng.int(-r, r));
          const z = lode.z + (r === 0 ? 0 : rng.int(-r, r));
          if (x < 2 || z < 2 || x >= MAP - 2 || z >= MAP - 2) continue;
          const c = colOf(x, z);
          if (!t.reach[c] || t.mat[c] === M_SAND || !this.nodeFree(x, z)) continue;
          done = this.addNode(kind, x, z, rng.int(NODE_LOADS[kind][0], NODE_LOADS[kind][1])) !== null;
        }
      }
      // No luck by chance (trees or boulders in the way): take the nearest free ground, ring by ring,
      // so that no lode lies hidden without a sign of it on top.
      for (let r = 1; r <= 7 && !done; r++) {
        for (let dz = -r; dz <= r && !done; dz++) {
          for (let dx = -r; dx <= r && !done; dx++) {
            if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
            const x = lode.x + dx, z = lode.z + dz;
            if (x < 2 || z < 2 || x >= MAP - 2 || z >= MAP - 2) continue;
            const c = colOf(x, z);
            if (!t.reach[c] || t.mat[c] === M_SAND || !this.nodeFree(x, z)) continue;
            done = this.addNode(kind, x, z, rng.int(NODE_LOADS[kind][0], NODE_LOADS[kind][1])) !== null;
          }
        }
      }
    }
    this.events.length = 0; // nothing is listening yet; the view builds nodes from the list
  }
}

export { UNSUPPORTED };
