import {
  MAP, MAXY, SEA, DIR4X, DIR4Z, DAY_LEN, NIGHT_LEN, DUSK_WARN, FINAL_NIGHT, MEDALS, RAID_CAP, RAID_HP, CREW_MEND, WATER_HIGH, WATER_LOW, BT, BLOCKS, RECIPES, SPEND,
  UNITS, FIGHT, FURNACE, ORDERS_MOST, MAX_WORKERS, SOULS, START_WORKERS, BALLISTA, CATAPULT, KEG, WARD, WEAPONS, WEAPON_OF, LAMP_ITEMS, RES_ONE, BEACON_MEND,
  DIG_DEPTH, LADDER, RES_NAME, GRAVITY, F_STRUCT, M_ROCK, PILE_CAPS, GRAVEL, looseCap, LOAD, SPARK, MEND, KINDLE, MINE, isStore, sizeOf, resText, recipeFor,
  DROWNED, ALL_RES, LOG, TREE, TREE_BODY, BUMP, FALL, MAX_KEPT, SITE, F_SUPPORT, isGate, MOVABLE, LIMITED, LIMIT_MAX, START_LIMITS, extent, idx, colOf, cellX, cellY, cellZ, costText,
  loadPace, carryCap, STORE_ORDER, SAWHORSE, DIG_SPREAD, CREW_NAMES, REGROW, ROCKFALL, NODE_RES, NODE_YIELD, LEVEL_MAX, CAIRN_GUARD, GATHERED, GATHER_NODE, GATHER_ALL, WORK, JOB_IDLE, JOB_BUILD, JOB_CRAFT, AREA0, isFighter, isBench, FIGHTERS, type AreaKind, type Cost, type Fighter, type NodeKind, type Recipe, type ResKind, type Role, type SpendKind, type UnitKind, BEACON, type Goal, SIEGE,
} from './config';
import { RNG, clamp, smoothstep, hash2 } from './rng';
import { Terrain } from './terrain';
import { World, type Block, type Cairn, type ResNode, type PlanCell } from './world';
import { Nav } from './nav';
import { Physics, DK_BOULDER, DK_CHUNK, DK_LOG, DK_BLOCK, DK_ROCK, type Debris, type RagState } from './physics';
import { makeUnit, fights, SEG_WALK, SEG_LADDER, type Unit } from './units';
import { tickCrew, releaseTask } from './crew';
import { tickRaider } from './raiders';

export const PK_ARROW = 0;
export const PK_BOLT = 1;
export const PK_TAR = 2;
/** A spark from a spark ward: it has no weight and follows its mark. */
export const PK_SPARK = 3;
/** An arbalist's quarrel: short, heavy and flat in its flight. */
export const PK_QUARREL = 4;

export interface Proj {
  kind: number;
  team: number;
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  dmg: number;
  knock: number;
  splash: number;
  life: number;
  /** -1 while flying; seconds since it stuck in something otherwise. */
  stuck: number;
  pierce: number;
  seed: number;
  /** Sparks: the unit it is following (0 = none). */
  target: number;
}

export interface Turret {
  cd: number;
  yaw: number;
  pitch: number;
  recoil: number;
}

interface SpawnItem {
  at: number;
  kind: UnitKind;
  site: number;
}

const HASH = 4;
const HW = MAP / HASH;
const COMPASS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];

/** A loose heap is set down level with the feet, or a step below or above. */
const LOOSE_DY: readonly number[] = [0, -1, 1];
const CK_F = new Float64Array(1);
const CK_U = new Uint32Array(CK_F.buffer);
const w_add = (w: World, cell: number, kind: ResKind): void => {
  w.addLoose(cellX(cell), cellY(cell), cellZ(cell), kind, 1);
};

/** The eight cells round a cell. */
const ROUND_X = [1, -1, 0, 0, 1, 1, -1, -1];
const ROUND_Z = [0, 0, 1, -1, 1, -1, 1, -1];

/** How near two straight ways on the ground come to each other, from (ax, az) to (bx, bz) and from (cx, cz) to (dx, dz). */
function waysApart(ax: number, az: number, bx: number, bz: number, cx: number, cz: number, dx: number, dz: number): number {
  const ux = bx - ax, uz = bz - az, vx = dx - cx, vz = dz - cz, wx = ax - cx, wz = az - cz;
  const a = ux * ux + uz * uz, b = ux * vx + uz * vz, c = vx * vx + vz * vz, d = ux * wx + uz * wz, e = vx * wx + vz * wz;
  const den = a * c - b * b;
  let s = den > 1e-9 ? clamp((b * e - c * d) / den, 0, 1) : 0;
  let t = c > 1e-9 ? clamp((b * s + e) / c, 0, 1) : 0;
  // With the second way's nearest point fixed, the first way's own nearest point to it.
  s = a > 1e-9 ? clamp((b * t - d) / a, 0, 1) : 0;
  t = c > 1e-9 ? clamp((b * s + e) / c, 0, 1) : 0;
  return Math.hypot(wx + ux * s - vx * t, wz + uz * s - vz * t);
}

/** The levels someone asked out of a cell tries to step to, in this order. */
const NUDGE_DY = [0, 1, -1];

/** Scratch values: the room a loose piece takes up, and the solid shape of a built block. */
const ROOM = { x: 0, y: 0, z: 0, hx: 0, hy: 0, hz: 0 };
const SOLID = { x: 0, y: 0, z: 0, hx: 0, hy: 0, hz: 0 };
/** What a piece costs in a sandbox. */
const FREE: Cost = {};

/** How a game is set up (the same for everyone in a shared hold). */
export interface GameOpts {
  /** Build only: no raids, no drowned lights, no seventh night. */
  peaceful?: boolean;
  /** Sandbox: build only, and every piece is set without materials - nothing has to be gathered for it. */
  sandbox?: boolean;
  /** What the game is played for (when there are raids): the nights, with a medal every seventh, or every light on the water. */
  goal?: Goal;
  /** The keeper chooses where the beacon stands: the game waits, with nobody on the island, until it is set down. */
  choose?: boolean;
}

/** A place where the keeper has said there is work: somewhere to gather, ground to dig, a mine, a fill, ground to level. */
/** A sign over a place where work stands still: no way there, nothing to work with, or nowhere to put it. */
export interface PlaceSign { x: number; y: number; z: number; why: 'path' | 'need' | 'full'; kind: ResKind | null }

export interface WorkArea {
  id: number;
  kind: AreaKind;
  /** The columns it covers: a gather area is this box; for the others it is the box round what was marked. */
  x0: number; z0: number; x1: number; z1: number;
  /** A gather area: what is gathered there, as bits over GATHERED. */
  res: number;
  /** The most hands that may work there. */
  max: number;
  /** How many do, now. */
  crew: number;
  /** How much is left that can be got on with: columns, cells and loads; in a gather area, things to gather. */
  left: number;
  /** A gather area: how much there is of each kind that is asked for (over GATHERED), room for it or not. */
  there: number[];
  /** A gather area: how many of those are trees still to be felled (a tree needs no room: its logs lie where they fall). */
  trees: number;
  /** The number it goes by among its kind ("Dig 3"). */
  no: number;
}

export class Game {
  readonly rng: RNG;
  readonly terrain: Terrain;
  readonly world: World;
  readonly nav: Nav;
  readonly phys: Physics;
  readonly units: Unit[] = [];
  readonly byId = new Map<number, Unit>();
  /** What all the stores hold together: the stockpiles and the weapon racks. Read it freely; change it only through the store methods below. */
  readonly res: Record<ResKind, number> = Object.fromEntries(ALL_RES.map((k) => [k, 0])) as Record<ResKind, number>;
  /** The most of each thing the player wants gathered or made (set in the stores panel); absent = no limit. */
  readonly limits: Partial<Record<ResKind, number>> = { ...START_LIMITS };
  readonly projs: Proj[] = [];
  readonly turrets = new Map<number, Turret>();
  readonly stats = { kills: 0, lost: 0, built: 0, collapsed: 0, nights: 0, dug: 0, crafted: 0, cairns: 0, spilled: 0, smelted: 0, set: 0, bumps: 0, shoves: 0, felled: 0, falls: 0, salvaged: 0, revived: 0, moved: 0, caved: 0, jostles: 0 };

  time = 0;
  day = 1;
  /** Seconds into the current day-night cycle. */
  clock = 0;
  night = false;
  warned = false;
  state: 'playing' | 'won' | 'lost' = 'playing';
  /** The beacon has not been set down yet: the keeper is choosing where, and nothing moves until it stands. */
  placing: boolean;
  endless = false;
  /** What the game is played for: 'tide' - hold out, a medal every seventh night; 'lights' - light every light on the water. */
  readonly goal: Goal;
  /** Survive the tide: the medals won so far (0 none, 1 bronze, 2 silver, 3 gold). */
  medal = 0;
  /** The player rang the bell: everyone who is not a fighter takes shelter. */
  bell = false;
  autoShelter = true;
  autoRebuild = true;
  sheltering = false;
  /** Shore columns where tonight's raid comes ashore. */
  landing: number[] = [];
  enemies = 0;
  /** How many of the enemies are wardens of a drowned light - its standing guard, and those it calls (they are no part of the night's raid). */
  wardens = 0;
  /** Build only: nothing comes out of the sea, no light is drowned, and there is no seventh night to hold out for. */
  readonly peaceful: boolean;
  /** Sandbox: build only, and a piece costs nothing - a hand still has to go and set each one. */
  readonly sandbox: boolean;
  /** Souls the lamp has finished: they dance round it until a click on the beacon calls them out to work. */
  souls = 0;
  /**
   * Souls in the making: the fallen, each made again by itself. `born` and `due` are game seconds (for
   * showing how far it has come); `day` is the day whose dawn it is ready at.
   */
  readonly making: { born: number; due: number; day: number; name: string }[] = [];
  /** The souls that wait by the lamp, in the order they came: whose they are ('' for one the lamp made new). */
  readonly soulNames: string[] = [];
  /** How many names have been given out. */
  private named = 0;
  crew = 0;
  idleCrew = 0;
  /** How many of the crew are sheltering inside the beacon tower. */
  housed = 0;
  /** Where the work is: every area the keeper has marked out, by id. */
  readonly areas = new Map<number, WorkArea>();
  /** The most hands at building and carrying, and at the workshops. */
  readonly jobMax = { build: MAX_WORKERS, craft: 3 };
  /** How many hands each has now, and how many have no work at all. */
  readonly jobCrew = { build: 0, craft: 0, idle: 0 };
  private nextArea = AREA0;
  private readonly areaNo: Record<AreaKind, number> = { gather: 0, dig: 0, mine: 0, fill: 0, level: 0 };
  private workT = 0;
  /** Blueprints the crew recently could not get to. */
  unreachable = 0;
  private spawnQueue: SpawnItem[] = [];
  private quietT = 0;
  private lastField = -10;
  private lastPitNote = -1000;
  private wardT = 0;
  private lampT = 0;
  private hintT = 0;
  private readonly hinted = new Set<string>();
  private readonly blasts: { x: number; y: number; z: number }[] = [];
  private readonly rebuilds: { type: BT; x: number; y: number; z: number; dir: number; at: number }[] = [];
  private readonly hashP: Unit[][] = [];
  private readonly hashE: Unit[][] = [];
  private readonly hashUsedP: number[] = [];
  private readonly hashUsedE: number[] = [];
  private readonly rs: RagState = { x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1, speed: 0 };
  private readonly tp = { x: 0, y: 0, z: 0 };
  private readonly tq = { x: 0, y: 0, z: 0, w: 1 };
  private readonly ends = { ax: 0, ay: 0, az: 0, bx: 0, by: 0, bz: 0 };
  private sweepT = 0;
  private nextUnitId = 1;
  private looseNavV = -1;
  /** The world's `navVersion` when the plans that are out of reach were last looked over. */
  private putOffV = -1;

  constructor(readonly seed: number, opts: GameOpts = {}) {
    this.sandbox = !!opts.sandbox;
    this.peaceful = !!opts.peaceful || this.sandbox;
    this.goal = opts.goal === 'lights' ? 'lights' : 'tide';
    this.rng = new RNG(seed);
    this.terrain = new Terrain(seed);
    this.placing = !!opts.choose;
    this.world = new World(this.terrain, this.rng, !this.placing);
    this.nav = new Nav(this.world);
    this.phys = new Physics(this.world, new RNG((seed ^ 0x5bd1e995) >>> 0));
    this.world.phys = this.phys;
    this.bind();
    for (let i = 0; i < HW * HW; i++) {
      this.hashP.push([]);
      this.hashE.push([]);
    }
    // The hold begins with the beacon and nothing else: no store, no workshop, nothing in hand.
    if (!this.placing) for (let i = 0; i < START_WORKERS; i++) this.spawnWorker();
    if (this.peaceful) {
      // No sea-things at all: the lights the sea had taken are only cold.
      for (const c of this.world.cairns) c.foe = c.foe0 = false;
    } else for (const c of this.world.cairns) if (c.foe) this.postGuard(c, false);
    this.world.events.length = 0; // nothing is listening yet; the view builds from the lists
  }

  /**
   * Bring a drowned light's guard up to strength: on the ground beside it when the island is new, and out
   * of the water round its skerry after that (at dusk).
   */
  private postGuard(c: Cairn, fromSea: boolean): void {
    let alive = 0;
    for (const u of this.units) if (u.alive && u.gloom === c.id) alive++;
    const spots: [number, number][] = [[2, 1], [-2, 0], [0, -2], [1, 2], [-1, -2], [2, -1]];
    for (let i = alive; i < CAIRN_GUARD.length; i++) {
      const [dx, dz] = spots[i % spots.length];
      const cell = fromSea ? this.shoreBy(c) : this.nav.nearestStandable(c.x + dx, c.y, c.z + dz, 4, true);
      if (cell < 0) continue;
      this.spawnEnemy(CAIRN_GUARD[i], cell).gloom = c.id;
      this.wardens++;
    }
  }

  /**
   * Set the beacon down where the keeper chose - the corner of its foot at (x, z) - and bring the first
   * hands out of it. False if it cannot stand there (it asks for level ground, and not a mountain's).
   */
  found(x: number, z: number): boolean {
    if (!this.placing || !this.world.canFound(x, z)) return false;
    this.world.found(x, z);
    this.placing = false;
    for (let i = 0; i < START_WORKERS; i++) this.spawnWorker();
    return true;
  }

  rand = (): number => this.rng.next();

  /**
   * The functions that are tied to this game: made when it is, and made again when it is taken up from
   * a save (a save holds what the game is, not what it can do).
   */
  bind(): void {
    this.rand = (): number => this.rng.next();
    this.laneFn = (u, to, last, dt) => this.lane(u, to, last, dt);
    this.world.onPileGone = (b, how) => this.pileGone(b, how);
    this.world.onGoodsGone = (b) => this.goodsGone(b);
    this.world.onBuilt = (b) => this.clearSite(b);
  }

  // ---- clock ----------------------------------------------------------------------------------

  get dayLen(): number {
    return DAY_LEN;
  }

  /** 0..1 through the daylight, 1..2 through the night. */
  get phase(): number {
    const d = this.dayLen;
    return this.clock < d ? this.clock / d : 1 + (this.clock - d) / NIGHT_LEN;
  }

  get untilNight(): number {
    return Math.max(0, this.dayLen - this.clock);
  }

  get untilDawn(): number {
    return Math.max(0, this.dayLen + NIGHT_LEN - this.clock);
  }

  /** 0 by day, 1 deep in the night, easing over the dusk and the dawn. */
  get darkness(): number {
    const d = this.dayLen;
    const c = this.clock;
    const fall = smoothstep(d - 22, d + 10, c);
    const rise = smoothstep(d + NIGHT_LEN - 14, d + NIGHT_LEN, c);
    return clamp(fall - rise, 0, 1);
  }

  get waterLevel(): number {
    return WATER_HIGH + (WATER_LOW - WATER_HIGH) * this.darkness;
  }

  note(s: string, kind: 'info' | 'warn' | 'good' | 'bad' = 'info'): void {
    this.world.ev({ t: 'note', s, kind });
  }

  // ---- spatial hash ---------------------------------------------------------------------------

  private rebuildHash(): void {
    // (Only the cells that held somebody are emptied: the island is large and mostly empty.)
    const usedP = this.hashUsedP, usedE = this.hashUsedE;
    for (let i = 0; i < usedP.length; i++) this.hashP[usedP[i]].length = 0;
    for (let i = 0; i < usedE.length; i++) this.hashE[usedE[i]].length = 0;
    usedP.length = 0;
    usedE.length = 0;
    let enemies = 0;
    let crew = 0;
    let idle = 0;
    let housed = 0;
    for (const u of this.units) {
      if (!u.alive) continue;
      const bx = clamp((u.x / HASH) | 0, 0, HW - 1);
      const bz = clamp((u.z / HASH) | 0, 0, HW - 1);
      const cell = bz * HW + bx;
      if (u.team === 0) {
        crew++;
        // (Whoever is inside the tower is counted, but is nowhere to be found: not by a raider, not by a shot, not by a shove.)
        if (u.inside) {
          housed++;
          continue;
        }
        if (this.hashP[cell].length === 0) usedP.push(cell);
        this.hashP[cell].push(u);
        if (u.idle) idle++;
      } else {
        if (this.hashE[cell].length === 0) usedE.push(cell);
        this.hashE[cell].push(u);
        enemies++;
      }
    }
    this.enemies = enemies;
    this.crew = crew;
    this.idleCrew = idle;
    this.housed = housed;
  }

  /** Call fn for every living unit of a team whose position is within r (in plan) of (x, z). */
  forNear(team: number, x: number, z: number, r: number, fn: (u: Unit, d2: number) => void): void {
    const hash = team === 0 ? this.hashP : this.hashE;
    const x0 = clamp(((x - r) / HASH) | 0, 0, HW - 1);
    const x1 = clamp(((x + r) / HASH) | 0, 0, HW - 1);
    const z0 = clamp(((z - r) / HASH) | 0, 0, HW - 1);
    const z1 = clamp(((z + r) / HASH) | 0, 0, HW - 1);
    const r2 = r * r;
    for (let bz = z0; bz <= z1; bz++) {
      for (let bx = x0; bx <= x1; bx++) {
        const list = hash[bz * HW + bx];
        for (let i = 0; i < list.length; i++) {
          const u = list[i];
          if (!u.alive) continue;
          const dx = u.x - x;
          const dz = u.z - z;
          const d2 = dx * dx + dz * dz;
          if (d2 <= r2) fn(u, d2);
        }
      }
    }
  }

  nearest(team: number, x: number, y: number, z: number, r: number, maxDy = 99): Unit | null {
    let best: Unit | null = null;
    let bd = 1e9;
    this.forNear(team, x, z, r, (u, d2) => {
      if (u.spawnT > 0.6) return;
      const dy = Math.abs(u.y - y);
      if (dy > maxDy) return;
      const d = d2 + dy * dy;
      if (d < bd) {
        bd = d;
        best = u;
      }
    });
    return best;
  }

  /** Is any unit standing in (or stepping into) this cell? */
  cellBusy(cell: number): boolean {
    const x = cellX(cell) + 0.5;
    const z = cellZ(cell) + 0.5;
    let busy = false;
    const check = (u: Unit): void => {
      if (u.cell === cell && !u.rag) busy = true;
    };
    this.forNear(0, x, z, 1.6, check);
    if (!busy) this.forNear(1, x, z, 1.6, check);
    return busy;
  }

  /** Ask idle crew standing in a cell to step aside (something is about to be built there, or earth tipped in). */
  nudgeFrom(cell: number): void {
    const x = cellX(cell), y = cellY(cell), z = cellZ(cell);
    this.forNear(0, x + 0.5, z + 0.5, 1.6, (u) => {
      if (u.cell !== cell || u.rag || u.seg) return;
      if (u.task && u.task.t !== 'goto') return;
      for (let k = 0; k < 8; k++) {
        const dx = [1, -1, 0, 0, 1, 1, -1, -1][k];
        const dz = [0, 0, 1, -1, 1, -1, 1, -1][k];
        // (Level first, then up - out of the hole that is being filled - and then down.)
        for (const dy of NUDGE_DY) {
          const c = idx(x + dx, y + dy, z + dz);
          if (this.nav.standable(x + dx, y + dy, z + dz) && this.nav.canStep(cell, c)) {
            u.path = [c];
            u.pi = 0;
            if (u.task && u.task.t === 'goto') u.task.cell = c;
            else u.task = { t: 'goto', cell: c, hold: 1.5, shelter: false };
            if (u.station === cell) u.station = c;
            return;
          }
        }
      }
    });
  }

  // ---- resources ------------------------------------------------------------------------------

  /** Do the stores hold all of this? */
  canAfford(c: Cost): boolean {
    for (const k of SPEND) if ((c[k] ?? 0) > this.res[k]) return false;
    return true;
  }

  /** What a blueprint still wants brought to it: what it is built from, less what lies there already. */
  lackOf(b: Block): Cost {
    const cost = this.costFor(b.type);
    if (!b.got) return cost;
    const out: Cost = {};
    for (const k of SPEND) {
      const n = (cost[k] ?? 0) - (b.got[k] ?? 0);
      if (n > 0) out[k] = n;
    }
    return out;
  }

  /** What a piece costs in this game: what its kind costs - and nothing at all in a sandbox. */
  costFor(type: BT): Cost {
    return this.sandbox ? FREE : BLOCKS[type].cost;
  }

  /** The first stockpile has stood: the hold is begun, and the crew has no more to say about how to begin one. */
  begun = false;

  /**
   * What the crew has to say about beginning a hold, while it has not got as far as its first stockpile:
   * 'sawhorse' (none is laid out yet), 'trees' (nowhere is marked to fell trees, and no log lies about),
   * 'felling' (a log is on its way to the sawhorse), 'stockpile' (the sawhorse stands; no stockpile is
   * laid out), 'planks' (planks are being sawn for it). '' once a stockpile stands, and in a sandbox.
   */
  openingHint(): '' | 'sawhorse' | 'trees' | 'felling' | 'stockpile' | 'planks' {
    if (this.begun || this.sandbox || this.state !== 'playing') return '';
    const w = this.world;
    let saw = 0, sawPlan = 0, pilePlan = 0;
    for (const id of w.depots) {
      const b = w.blocks[id]!;
      if (b.type === BT.Depot && b.built) {
        this.begun = true;
        return '';
      }
    }
    for (const id of w.workshops) if (w.blocks[id]!.type === BT.Sawhorse && w.blocks[id]!.built) saw++;
    for (const id of w.blueprints) {
      const b = w.blocks[id]!;
      if (b.type === BT.Sawhorse) sawPlan++;
      else if (b.type === BT.Depot) pilePlan++;
    }
    if (!saw && !sawPlan) return 'sawhorse';
    // Is there timber to be had: an area marked for felling, a tree pointed at, or a log lying about?
    let timber = this.lying('logs') > 0 || this.res.logs > 0;
    if (!timber) for (const a of this.areas.values()) if (a.kind === 'gather' && a.max > 0 && a.res & 1) timber = true;
    if (!timber) for (const id of w.wantedNodes) if (w.nodes[id]?.kind === 'tree') timber = true;
    if (!timber && !(saw && this.lying('wood') >= 2)) return 'trees';
    if (!saw) return 'felling';
    return pilePlan ? 'planks' : 'stockpile';
  }

  /**
   * The two things a hold is begun with are made straight from what lies on the ground: a sawhorse from
   * a felled log, and a stockpile from planks lying by the sawhorse. Everything else is built from stockpiles.
   */
  groundBuilt(type: BT): boolean {
    return type === BT.Sawhorse || type === BT.Depot;
  }

  /** How much of a kind lies on the ground where it can be taken up: in heaps, and as fallen pieces that have come to rest. */
  lying(kind: ResKind): number {
    let n = 0;
    for (const p of this.world.loose.values()) if (p.kind === kind && p.badUntil <= this.time) n += p.n;
    // (One that turned out not to be reachable is left out until it is tried again.)
    if (this.phys.kept > 0) for (const d of this.phys.debris) if (d.keep && d.res === kind && !d.wet && d.rest >= 0.5 && d.badUntil <= this.time) n += d.worth;
    return n;
  }

  /** Lay materials down at a blueprint, or at a workshop that is to work them. */
  bring(b: Block, kind: ResKind, n: number): void {
    if (n <= 0) return;
    if (!b.got) b.got = {};
    b.got[kind] = (b.got[kind] ?? 0) + n;
    this.world.costVersion++;
    this.world.ev({ t: 'brought', block: b, kind, n });
  }

  /** Set a mixed lot of goods down loose at a place. */
  spill(c: Partial<Record<ResKind, number>>, x: number, y: number, z: number): void {
    for (const k of ALL_RES) if (c[k]) this.dropLoose(x, y, z, k, c[k]!);
  }

  // ---- stores ---------------------------------------------------------------------------------
  // Everything the crew builds with lies in a real place: on a stockpile, which holds one kind of thing
  // and only as much as fits in its two-by-two-by-two stack, or - the weapons - on a weapon rack. Nothing
  // is built from what lies loose on the ground: that is carried to a stockpile first. The crew carries
  // to the nearest store with room and fetches from the nearest that has what is wanted. Gravel is the
  // one thing that changes where it lies: ten of it on one stockpile are set into four blocks of stone.

  /** Is this material one a stockpile set aside for `want` takes? A stack for stone is where the gravel goes. */
  pileWants(want: ResKind | null, kind: ResKind): boolean {
    return !want || want === kind || (want === 'stone' && kind === 'gravel');
  }

  /**
   * Does something lie on this store that it is not set aside for, and so has to be carried off? (Gravel
   * on a stack kept for stone is where it should be: that is where it is set into stone.)
   */
  misplaced(b: Block): boolean {
    return !!b.want && !!b.store && b.stock > 0 && !this.pileWants(b.want, b.store);
  }

  /**
   * May this store take (more of) this? A weapon rack takes weapons, a stockpile everything else - and
   * neither if it is set aside for another kind, holds another, or is full.
   */
  pileTakes(b: Block, kind: ResKind): boolean {
    if (!b.built || b.demolish || b.deep) return false;
    if ((b.type === BT.Rack) !== WEAPONS.includes(kind)) return false;
    if (!this.pileWants(b.want, kind)) return false;
    if (b.stock > 0) return b.store === kind && b.stock < PILE_CAPS[kind];
    return !!b.want || this.mayOpen(kind);
  }

  /** What is wanted in the stores just now: what the gather areas bring in, what was sent for, what the standing workshops make. */
  private wantedKinds: ResKind[] = [];
  /** The stores as they were last sorted (see sortStores): told by the stores' version. */
  private sortedAt = -1;
  /** Empty stores nobody has set aside: stockpiles, weapon racks. */
  private readonly freeStores = [0, 0];
  /** The wanted kinds that have nowhere to go, those that hold the fewest stores first: for stockpiles, for weapon racks. */
  private readonly homeless: ResKind[][] = [[], []];

  /**
   * Sort out which wanted kinds have a store to go to (one that holds them and has room, or an empty one
   * set aside for them) and which have none, and how many empty stores stand free.
   */
  private sortStores(): void {
    const w = this.world;
    if (this.sortedAt === w.storeVersion) return;
    this.sortedAt = w.storeVersion;
    const free = this.freeStores, homeless = this.homeless;
    free[0] = free[1] = 0;
    homeless[0].length = homeless[1].length = 0;
    const home = new Set<ResKind>();
    const held = new Map<ResKind, number>();
    for (const id of w.depots) {
      const b = w.blocks[id]!;
      if (!b.built || b.demolish || b.deep) continue;
      if (b.stock === 0) {
        if (!b.want) free[b.type === BT.Rack ? 1 : 0]++;
        else {
          home.add(b.want);
          if (b.want === 'stone') home.add('gravel');
        }
        continue;
      }
      const k = b.store!;
      // (Gravel is on its way to being stone: the two are counted as one when it comes to who holds most.)
      const fam = k === 'gravel' ? 'stone' : k;
      held.set(fam, (held.get(fam) ?? 0) + 1);
      if (b.stock < PILE_CAPS[k]) home.add(k);
    }
    for (const k of this.wantedKinds) if (!home.has(k)) homeless[WEAPONS.includes(k) ? 1 : 0].push(k);
    const n = (k: ResKind): number => held.get(k === 'gravel' ? 'stone' : k) ?? 0;
    for (const list of homeless) list.sort((a, b) => n(a) - n(b) || STORE_ORDER.indexOf(a) - STORE_ORDER.indexOf(b));
  }

  /**
   * May this kind take an empty store that nobody has set aside? Only if that leaves one free for every
   * other kind that is wanted and has nowhere to go - and where there are too few for all of those, they
   * go to the kinds that hold the fewest. So the first thing to come in does not take every stockpile
   * there is, and what a workshop makes has somewhere to lie as soon as a stockpile is laid out for it.
   */
  private mayOpen(kind: ResKind): boolean {
    this.sortStores();
    const rack = WEAPONS.includes(kind) ? 1 : 0;
    const free = this.freeStores[rack];
    if (free <= 0) return false;
    const list = this.homeless[rack];
    const at = list.indexOf(kind);
    return at >= 0 ? at < free : free > list.length;
  }

  /** Work out afresh what is wanted in the stores (when the work is divided). */
  private noteWanted(): void {
    const w = this.world;
    const want = new Set<ResKind>();
    for (const a of this.areas.values()) {
      if (a.kind !== 'gather' || a.max <= 0) continue;
      for (let i = 0; i < GATHERED.length; i++) if ((a.there[i] ?? 0) > 0) want.add(GATHERED[i]);
    }
    for (const id of w.wantedNodes) {
      const n = w.nodes[id];
      if (n && n.alive) want.add(NODE_RES[n.kind]);
    }
    for (const id of w.workshops) {
      const b = w.blocks[id]!;
      if (!b.built || b.demolish) continue;
      // What a bench has been asked for wants somewhere to go; so does a staple there is not enough of.
      if (isBench(b.type)) {
        if (b.orders) for (const out of b.orders) want.add(out);
        continue;
      }
      const out = RECIPES[b.type]![0].out;
      if (!this.enough(out)) want.add(out);
    }
    const now = ALL_RES.filter((k) => want.has(k));
    if (now.length === this.wantedKinds.length && now.every((k, i) => k === this.wantedKinds[i])) return;
    this.wantedKinds = now;
    this.sortedAt = -1;
  }

  /**
   * A sawhorse that takes a felled log straight from whoever carries it: one that has planks to saw for
   * (not enough of them yet, and a store or a blueprint to take them) and fewer logs lying ready than it
   * may have. The nearest to `near`, if there are several.
   */
  sawTakes(near?: Unit): Block | null {
    const w = this.world;
    if (w.workshops.size === 0) return null;
    let best: Block | null = null;
    let bd = 1e9;
    for (const id of w.workshops) {
      const b = w.blocks[id]!;
      if (b.type !== BT.Sawhorse || !b.built || b.demolish || (b.got?.logs ?? 0) >= SAWHORSE.ready) continue;
      const d = near ? Math.abs(b.x + 0.5 - near.x) + Math.abs(b.z + 0.5 - near.z) : 0;
      if (d < bd) {
        bd = d;
        best = b;
      }
    }
    if (!best || this.enough('wood')) return null;
    return this.roomFor('wood') >= 2 || this.wanted('wood') > 0 ? best : null;
  }

  /** Is there anywhere for more of this to go: a store with room - or, for a log, a sawhorse that will take it as it comes? */
  takes(kind: ResKind): boolean {
    return this.roomFor(kind) > 0 || (kind === 'logs' && this.sawTakes() !== null);
  }

  /** The sawhorse right beside a unit that will take the log it carries, if there is one. */
  sawBeside(u: Unit): Block | null {
    const w = this.world;
    const ux = cellX(u.cell), uy = cellY(u.cell), uz = cellZ(u.cell);
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          const b = w.blockAt(ux + dx, uy + dy, uz + dz);
          if (b && b.built && b.type === BT.Sawhorse && !b.demolish && (b.got?.logs ?? 0) < SAWHORSE.ready) return b;
        }
      }
    }
    return null;
  }

  /** Free room for a kind of thing in all the stores together. */
  roomFor(kind: ResKind): number {
    const w = this.world;
    let room = 0;
    for (const id of w.depots) {
      const b = w.blocks[id]!;
      if (this.pileTakes(b, kind)) room += PILE_CAPS[kind] - b.stock;
    }
    return room;
  }

  /**
   * Is there room for this that does not use up the last free stockpiles? Idle hands gather only as long
   * as there is: a stack that already holds it or is set aside for it, or more than two standing empty.
   */
  spareRoom(kind: ResKind): boolean {
    const w = this.world;
    let free = 0;
    for (const id of w.depots) {
      const b = w.blocks[id]!;
      if (!this.pileTakes(b, kind)) continue;
      if (b.stock > 0 || b.want) return true;
      free++;
    }
    return free > 2;
  }

  /** How much of a kind the stores could hold as they stand (empty ones not set aside for another count for every kind). */
  capacityFor(kind: ResKind): number {
    const w = this.world;
    let cap = 0;
    for (const id of w.depots) {
      const b = w.blocks[id]!;
      if (b.demolish || b.deep || (b.type === BT.Rack) !== WEAPONS.includes(kind)) continue;
      if (this.pileWants(b.want, kind) && (b.stock === 0 || b.store === kind)) cap += PILE_CAPS[kind];
    }
    return cap;
  }

  /** Gravel is set into stone where enough of it lies together: GRAVEL.per of it on one stockpile become GRAVEL.makes blocks. */
  private setStone(store: Block): void {
    if (store.deep || store.store !== 'gravel' || store.stock < GRAVEL.per) return;
    store.store = 'stone';
    store.stock = GRAVEL.makes;
    this.res.gravel -= GRAVEL.per;
    this.res.stone += GRAVEL.makes;
    this.stats.set += GRAVEL.makes;
    this.world.ev({ t: 'stoneSet', x: store.x + 1, y: store.y + 1, z: store.z + 1, n: GRAVEL.makes });
  }

  /** Set stores aside for one kind of thing (null = whatever is set down first). What lies on them of another kind is carried off. */
  setPileKind(ids: readonly number[], kind: ResKind | null): number {
    const w = this.world;
    let n = 0;
    if (kind === 'gravel') kind = 'stone'; // gravel is only on its way to being stone
    for (const id of ids) {
      const b = w.blocks[id];
      if (!b || !isStore(b.type) || b.deep || b.want === kind) continue;
      if (kind && (b.type === BT.Rack) !== WEAPONS.includes(kind)) continue;
      b.want = kind;
      n++;
      w.ev({ t: 'pile', block: b });
    }
    if (n) w.storeVersion++;
    return n;
  }

  /** Put some of a thing into one store. Returns how much went in. */
  putIn(store: Block, kind: ResKind, n: number): number {
    if (!this.pileTakes(store, kind)) return 0;
    const k = Math.min(n, PILE_CAPS[kind] - store.stock);
    if (k <= 0) return 0;
    store.store = kind;
    store.stock += k;
    this.res[kind] += k;
    if (kind === 'gravel') this.setStone(store);
    this.world.storeVersion++;
    this.world.ev({ t: 'pile', block: store });
    return k;
  }

  /** Take some of a thing out of one store. Returns how much came out. */
  takeOut(store: Block, kind: ResKind, n: number): number {
    if (store.store !== kind) return 0;
    const k = Math.min(n, store.stock);
    if (k <= 0) return 0;
    store.stock -= k;
    if (store.stock === 0) {
      store.store = null;
      if (store.deep) store.want = null;
    }
    this.res[kind] -= k;
    this.world.storeVersion++;
    this.world.ev({ t: 'pile', block: store });
    return k;
  }

  /**
   * Put a thing into the stores, the nearest with room first, without anyone carrying it (the start
   * of a game, tests). What fits nowhere is set down loose on the ground there.
   */
  add(kind: ResKind, n: number, x?: number, z?: number): void {
    if (n <= 0) return;
    const w = this.world;
    const bc = w.beacon;
    const px = x ?? bc.x + BEACON.half, pz = z ?? bc.z + BEACON.half;
    const cands: { s: Block; d: number }[] = [];
    for (const id of w.depots) {
      const b = w.blocks[id]!;
      if (!this.pileTakes(b, kind)) continue;
      cands.push({ s: b, d: Math.abs(b.x - px) + Math.abs(b.z - pz) + (b.stock === 0 && !b.want ? 3 : 0) });
    }
    cands.sort((a, b) => a.d - b.d || a.s.id - b.s.id);
    let left = n;
    for (const c of cands) {
      if (left <= 0) break;
      left -= this.putIn(c.s, kind, left);
    }
    if (left > 0) this.dropLoose(Math.floor(px), this.terrain.h[colOf(Math.floor(px), Math.floor(pz))], Math.floor(pz), kind, left);
  }

  /** Take a thing out of the stores, the nearest that have it first, without anyone carrying it (tests). Returns how much there was to take. */
  take(kind: ResKind, n: number, x?: number, z?: number): number {
    if (n <= 0) return 0;
    const w = this.world;
    const bc = w.beacon;
    const px = x ?? bc.x + BEACON.half, pz = z ?? bc.z + BEACON.half;
    const cands: { s: Block; d: number }[] = [];
    for (const id of w.depots) {
      const b = w.blocks[id]!;
      if (b.store === kind && b.stock > 0) cands.push({ s: b, d: Math.abs(b.x - px) + Math.abs(b.z - pz) });
    }
    if (kind === 'iron') {
      for (const id of w.furnaces) {
        const b = w.blocks[id]!;
        if (b.store === kind && b.stock > 0) cands.push({ s: b, d: Math.abs(b.x - px) + Math.abs(b.z - pz) });
      }
    }
    cands.sort((a, b) => a.d - b.d || a.s.id - b.s.id);
    let left = n;
    for (const c of cands) {
      if (left <= 0) break;
      left -= this.takeOut(c.s, kind, left);
    }
    return n - left;
  }

  /**
   * Places for stockpiles by the beacon, in the order they are taken: two columns of three either
   * side of it (east first), then the rows before and behind it, then further out. Each is the corner
   * cell of two cells by two, with an aisle to the next.
   */
  private yardPlaces(): [number, number][] {
    const out: [number, number][] = [];
    const first: [number, number][] = [
      [2, -1], [2, 0], [2, 1], [-2, -1], [-2, 0], [-2, 1], [3, -1], [3, 0], [3, 1], [-3, -1], [-3, 0], [-3, 1],
      // Behind the beacon, and on round its back corners. The ground in front of its door is left
      // open: that is the way in, and where a gate will most likely stand.
      [-1, -2], [0, -2], [1, -2], [2, -2], [-2, -2], [3, -2], [-3, -2], [-1, -3], [0, -3], [1, -3], [2, -3], [-2, -3],
      [2, 2], [-2, 2], [3, 2], [-3, 2],
    ];
    const seen = new Set<number>();
    const push = (i: number, j: number): void => {
      const key = (i + 64) * 128 + j + 64;
      if (seen.has(key) || (Math.abs(i) <= 1 && Math.abs(j) <= 1)) return;
      seen.add(key);
      out.push([i, j]);
    };
    for (const [i, j] of first) push(i, j);
    for (let r = 3; r <= 9; r++) for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) if (Math.max(Math.abs(i), Math.abs(j)) === r) push(i, j);
    return out;
  }

  /** The next free place in the yard for a store with a foot of `n` cells by `n`: level ground at the beacon's foot, with nothing on it. */
  private yardPlace(type: BT): { x: number; y: number; z: number } | null {
    const w = this.world;
    const bc = w.beacon;
    const n = sizeOf(type);
    for (const [i, j] of this.yardPlaces()) {
      const x = bc.x + i * 3, z = bc.z + j * 3;
      if (x < 2 || z < 2 || x + n >= MAP - 2 || z + n >= MAP - 2) continue;
      let ok = true;
      for (let dz = 0; dz < n && ok; dz++) for (let dx = 0; dx < n && ok; dx++) {
        const c = colOf(x + dx, z + dz);
        if (this.terrain.h[c] !== bc.y || w.colBlocked[c] || w.digMark[c] || this.terrain.reach[c] !== this.terrain.home) ok = false;
      }
      if (ok && w.canPlace(type, x, bc.y, z)) return { x, y: bc.y, z };
    }
    return null;
  }

  /** Set up an empty stockpile (or weapon rack) at the next free place in the yard by the beacon, as a player would lay one out (tests). */
  addPile(type: BT = BT.Depot): Block | null {
    const at = this.yardPlace(type);
    return at ? this.world.addBuilt(type, at.x, at.y, at.z) : null;
  }

  /**
   * Put goods straight into the stores, cap or no cap (tests): on the stores that have room for them,
   * and what is left over on a stack of its own by the beacon, which holds any amount.
   */
  grant(kind: ResKind, n: number): void {
    if (n <= 0) return;
    const w = this.world;
    let left = n;
    for (const id of [...w.depots].sort((a, b) => a - b)) {
      if (left <= 0) break;
      const b = w.blocks[id]!;
      if (this.pileTakes(b, kind)) left -= this.putIn(b, kind, left);
    }
    if (left <= 0) return;
    let deep: Block | null = null;
    for (const id of w.depots) {
      const b = w.blocks[id]!;
      if (b.deep && (b.store === kind || b.stock === 0)) deep = b;
    }
    if (!deep) {
      const type = WEAPONS.includes(kind) ? BT.Rack : BT.Depot;
      const at = this.yardPlace(type);
      deep = at ? w.addBuilt(type, at.x, at.y, at.z) : null;
      if (deep) deep.deep = true;
    }
    if (!deep) {
      this.dropLoose(w.beacon.x + BEACON.size + 1, w.beacon.y, w.beacon.z + BEACON.size + 1, kind, left);
      return;
    }
    deep.store = kind;
    deep.want = kind;
    deep.stock += left;
    this.res[kind] += left;
    w.storeVersion++;
    w.ev({ t: 'pile', block: deep });
  }

  /** A store with something in it has left the world: what was in it lies on the ground, until it is carried to another. */
  private pileGone(b: Block, how: 'debris' | 'vanish' | 'cancel'): void {
    const kind = b.store;
    const n = b.stock;
    if (!kind || n <= 0) return;
    b.stock = 0;
    b.store = null;
    this.res[kind] -= n;
    this.dropLoose(b.x, b.y, b.z, kind, n);
    if (how === 'debris') this.note(`${b.type === BT.Rack ? 'Weapon rack' : b.type === BT.Furnace ? 'Furnace' : 'Stockpile'} smashed.`, 'bad');
  }

  /** A blueprint or a workshop has gone that had materials lying at it: they lie on the ground there now. */
  private goodsGone(b: Block): void {
    if (!b.got) return;
    this.spill(b.got, b.x, b.y, b.z);
    b.got = null;
    this.world.costVersion++;
  }

  /** Cells beside every store that has room for this. */
  dropGoals(kind: ResKind): number[] {
    const w = this.world;
    const out: number[] = [];
    // A yard fills one stack at a time: an empty one is only taken when no part-filled one of this kind lies near it.
    // And stacks set aside for this kind come before any old empty one.
    const part: Block[] = [];
    let aside = false;
    for (const id of w.depots) {
      const b = w.blocks[id]!;
      if (!this.pileTakes(b, kind)) continue;
      if (b.stock > 0) part.push(b);
      if (b.want === kind) aside = true;
    }
    for (const id of w.depots) {
      const b = w.blocks[id]!;
      if (!this.pileTakes(b, kind)) continue;
      if (b.stock === 0) {
        if (aside && !b.want) continue;
        let near = false;
        for (const p of part) if (Math.abs(p.x - b.x) + Math.abs(p.z - b.z) <= 8) near = true;
        if (near) continue;
      }
      for (const c of this.nav.besideBlock(b)) out.push(c);
    }
    // No store for a log: straight to a sawhorse that has planks to saw for.
    if (out.length === 0 && kind === 'logs') {
      const saw = this.sawTakes();
      if (saw) for (const c of this.nav.besideBlock(saw)) out.push(c);
    }
    return out;
  }

  /** Cells beside every store that holds any of these. */
  fetchGoals(kinds: readonly ResKind[]): number[] {
    const w = this.world;
    const out: number[] = [];
    for (const id of w.depots) {
      const b = w.blocks[id]!;
      if (b.stock <= 0 || !b.store || !kinds.includes(b.store)) continue;
      for (const c of this.nav.besideBlock(b)) out.push(c);
    }
    // Iron is taken from the plate of the furnace that smelted it, too.
    if (w.furnaces.size && kinds.includes('iron')) {
      for (const id of w.furnaces) {
        const b = w.blocks[id]!;
        if (b.stock > 0 && b.store === 'iron') for (const c of this.nav.besideBlock(b)) out.push(c);
      }
    }
    return out;
  }

  /** The store right beside a unit that it can put this into (`put`) or take it from, if there is one. */
  storeBeside(u: Unit, kind: ResKind, put: boolean): Block | undefined {
    const w = this.world;
    const ux = cellX(u.cell), uy = cellY(u.cell), uz = cellZ(u.cell);
    let best: Block | undefined;
    let bestScore = 0;
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          const b = w.blockAt(ux + dx, uy + dy, uz + dz);
          // (A furnace's plate is somewhere to take iron from, never somewhere to put anything.)
          if (!b || !b.built || !(isStore(b.type) || (!put && kind === 'iron' && b.type === BT.Furnace))) continue;
          let score = 0;
          if (put) {
            if (!this.pileTakes(b, kind)) continue;
            score = b.stock > 0 ? 2 : b.want === kind ? 1.5 : 1;
          } else if (b.store === kind && b.stock > 0) score = 2 - Math.min(b.stock, 99) / 100; // empty the smallest heap first
          if (score > bestScore) {
            bestScore = score;
            best = b;
          }
        }
      }
    }
    return best;
  }

  /** Is this unit standing by the beacon? (Where a load is set down that no store has room for.) */
  atCamp(u: Unit): boolean {
    const bc = this.world.beacon;
    const ux = cellX(u.cell), uy = cellY(u.cell), uz = cellZ(u.cell);
    return ux >= bc.x - 2 && ux <= bc.x + BEACON.size + 1 && uz >= bc.z - 2 && uz <= bc.z + BEACON.size + 1 && Math.abs(uy - bc.y) <= 2;
  }

  /**
   * One of the crew cannot get on with what it set out to do, and says so with a sign over its head
   * for a little while: no way there ('path'), nothing of what it needs in the stores ('need'), or
   * nowhere to put what it carries or would fetch ('full'). `kind` is the thing needed or not stored.
   */
  stuckOn(u: Unit, why: 'path' | 'need' | 'full', kind: ResKind | null = null): void {
    u.stuck = why;
    u.stuckFor = kind;
    u.stuckT = this.time;
  }

  /**
   * Where work stands still for want of something, for the view to put a sign on: plans nobody can get
   * on with (one sign to a stretch of wall), gather areas whose stores are full, workshops and furnaces
   * that lack what they would work with or have nowhere to put it. It only reads the game.
   */
  placeSigns(out: PlaceSign[] = []): PlaceSign[] {
    out.length = 0;
    const w = this.world;
    // (`at` holds each plan of the group: the middle of its footprint and its top.)
    const groups = new Map<number, { x: number; z: number; n: number; at: number[]; why: PlaceSign['why']; kind: ResKind | null }>();
    for (const id of w.blueprints) {
      const b = w.blocks[id]!;
      if (b.area) continue;
      let why: PlaceSign['why'] | '' = '';
      let kind: ResKind | null = null;
      if (b.badUntil > this.time) why = 'path';
      else if (!b.from) {
        const lack = this.lackOf(b);
        const ground = this.groundBuilt(b.type);
        let wants = false, there = false;
        for (const k of SPEND) {
          if (!lack[k]) continue;
          wants = true;
          if (this.res[k] > 0 || (ground && this.lying(k) > 0)) there = true;
          else if (!kind) kind = k;
        }
        if (wants && !there) why = 'need';
      }
      if (!why) continue;
      const [bw, bh, bd] = extent(b.type, b.dir);
      const key = ((b.x >> 3) * 64 + (b.z >> 3)) * 64 + (why === 'path' ? 31 : kind ? ALL_RES.indexOf(kind) : 30);
      const mx = b.x + bw / 2, mz = b.z + bd / 2;
      const g = groups.get(key);
      if (g) {
        g.x += mx;
        g.z += mz;
        g.n++;
        g.at.push(mx, b.y + bh, mz);
      } else groups.set(key, { x: mx, z: mz, n: 1, at: [mx, b.y + bh, mz], why, kind });
    }
    for (const g of groups.values()) {
      if (out.length >= 24) break;
      // The sign stands on a plan, not in the air between two: on the one nearest the middle of the
      // group, at the top of what is planned in that place.
      const cx = g.x / g.n, cz = g.z / g.n;
      let best = 0, bestD = Infinity;
      for (let i = 0; i < g.at.length; i += 3) {
        const d = (g.at[i] - cx) ** 2 + (g.at[i + 2] - cz) ** 2;
        if (d < bestD - 1e-6 || (d < bestD + 1e-6 && g.at[i + 1] > g.at[best + 1])) {
          best = i;
          bestD = d;
        }
      }
      out.push({ x: g.at[best], y: g.at[best + 1] + 0.35, z: g.at[best + 2], why: g.why, kind: g.kind });
    }
    // A gather area with things in it that no store has room for.
    for (const a of this.areas.values()) {
      if (a.kind !== 'gather' || a.max <= 0 || out.length >= 30) continue;
      for (let i = 0; i < GATHERED.length; i++) {
        const k = GATHERED[i];
        if (k === 'logs' || !(a.res & (1 << i)) || (a.there[i] ?? 0) <= 0 || this.enough(k) || this.takes(k)) continue;
        const cx = (a.x0 + a.x1 + 1) / 2, cz = (a.z0 + a.z1 + 1) / 2;
        out.push({ x: cx, y: this.terrain.h[colOf(Math.floor(cx), Math.floor(cz))] + 1.6, z: cz, why: 'full', kind: k });
        break;
      }
    }
    // A workshop that has been asked for something, or has work lying by, and cannot get on.
    for (const id of w.workshops) {
      if (out.length >= 36) break;
      const b = w.blocks[id]!;
      if (!b.built || b.demolish) continue;
      const list = RECIPES[b.type];
      if (!list) continue;
      const bench = isBench(b.type);
      if (bench && !b.orders?.length) continue;
      const r = bench ? list.find((q) => q.out === b.orders![0]) : list[0];
      if (!r || (!bench && this.enough(r.out))) continue;
      let lackK: ResKind | null = null;
      let some = false;
      for (const k of ALL_RES) {
        const need = r.in[k] ?? 0;
        if (need <= 0) continue;
        let m = this.res[k] + (b.got?.[k] ?? 0);
        if (b.type === BT.Sawhorse) m += this.lying(k);
        if (m < need) lackK ??= k;
        if (m > 0) some = true;
      }
      let why: PlaceSign['why'] | '' = '';
      let kind: ResKind | null = null;
      // A bench was asked, so what it lacks is worth a sign; a saw or a loom with nothing lying by is simply idle.
      if (lackK) {
        if (bench) { why = 'need'; kind = lackK; }
      } else if (some && this.roomFor(r.out) < r.n && !(b.type === BT.Sawhorse && this.wanted(r.out) > 0)) { why = 'full'; kind = r.out; }
      if (!why) continue;
      const [bw, bh, bd] = extent(b.type, b.dir);
      out.push({ x: b.x + bw / 2, y: b.y + bh + 0.3, z: b.z + bd / 2, why, kind });
    }
    for (const id of w.furnaces) {
      if (out.length >= 40) break;
      const b = w.blocks[id]!;
      if (!b.built || b.demolish) continue;
      const ore = b.got?.ore ?? 0, brim = b.got?.brim ?? 0;
      let why: PlaceSign['why'] | '' = '';
      let kind: ResKind | null = null;
      if (b.stock >= FURNACE.plate) { why = 'full'; kind = 'iron'; }
      else if (ore >= FURNACE.ore && brim < FURNACE.brim && this.res.brim <= 0) { why = 'need'; kind = 'brim'; }
      else if (brim >= FURNACE.brim && ore < FURNACE.ore && this.res.ore <= 0) { why = 'need'; kind = 'ore'; }
      if (!why) continue;
      const [bw, bh, bd] = extent(b.type, b.dir);
      out.push({ x: b.x + bw / 2, y: b.y + bh + 0.3, z: b.z + bd / 2, why, kind });
    }
    return out;
  }

  /** Nowhere to put more of this: the hand that found it so says it. */
  noRoom(kind: ResKind, by: Unit | null = null): void {
    if (by) this.stuckOn(by, 'full', kind);
  }

  /** One of a fighting trade has no arms, and no rack has them. */
  noWeapon(u: Unit): void {
    if (isFighter(u.role)) this.stuckOn(u, 'need', WEAPON_OF[u.role]);
  }

  /** Material from a digging was tipped out because no store had room for it. */
  spilled(u: Unit, kind: ResKind, n: number): void {
    this.stats.spilled += n;
    this.stuckOn(u, 'full', kind);
  }

  /** A builder is waiting for something that no stockpile has. */
  shortage(c: Cost | undefined, u: Unit | null = null): void {
    if (!u) return;
    let kind: ResKind | null = null;
    if (c) for (const k of SPEND) if ((c[k] ?? 0) > this.res[k]) { kind = k; break; }
    this.stuckOn(u, 'need', kind);
  }

  /** One of the crew has no way to walk home from where they stand, and climbs out. */
  climbsOut(u: Unit): void {
    this.world.ev({ t: 'climbOut', id: u.id, x: u.x, y: u.y, z: u.z });
    this.stuckOn(u, 'path');
  }

  /** A builder could not get to a blueprint. */
  cannotReach(u: Unit | null = null): void {
    this.unreachable++;
    if (u) this.stuckOn(u, 'path');
  }

  /** The crew will not dig a hole it cannot get out of. */
  private readonly digTops = new Map<number, number>();
  private digTopT = -1;

  /**
   * The highest ground still to be dug in an area: the layer a dig is working on. (A column that is put
   * off - it is somebody's only way out of the pit, or cannot be reached - does not count: it is a step
   * that has been left, and the dig goes on down past it.)
   */
  digTop(area: number): number {
    if (this.digTopT !== this.time) {
      this.digTops.clear();
      this.digTopT = this.time;
    }
    let top = this.digTops.get(area);
    if (top === undefined) {
      const w = this.world;
      const h = w.terrain.h;
      top = 0;
      for (const c of w.digSet) if (w.digArea[c] === area && !w.digStep[c] && w.digBad[c] <= this.time && h[c] > top) top = h[c];
      this.digTops.set(area, top);
    }
    return top;
  }

  /** May the top cube of this marked column be dug now? Only if that leaves it no more than DIG_SPREAD below the layer its area is on. */
  digOpen(col: number): boolean {
    const w = this.world;
    return w.terrain.h[col] - 1 >= this.digTop(w.digArea[col]) - DIG_SPREAD;
  }

  /** Put a marked column off for a while: it cannot be dug now. `step`: because it is somebody's only way out of the pit. */
  digPutOff(col: number, secs: number, step = false): void {
    this.world.digBad[col] = this.time + secs;
    if (step) this.world.digStep[col] = 1;
    this.digTops.clear();
  }

  pitNote(): void {
    if (this.time - this.lastPitNote < 240) return;
    this.lastPitNote = this.time;
    this.note('Pit: steps left to climb out. Build stairs to dig the rest.', 'info');
  }

  // ---- goods lying loose ----------------------------------------------------------------------

  /**
   * Set goods down on the ground at or near a cell, a heap of so much to a cell (see looseCap). Nothing is lost:
   * what will not fit in the cells around goes on the first heap all the same. Logs are not heaped:
   * each one is a body of its own, and lies where it is dropped.
   */
  dropLoose(x: number, y: number, z: number, kind: ResKind, n: number): void {
    if (n <= 0) return;
    if (kind === 'logs' && this.phys.kept + n <= MAX_KEPT) {
      for (let i = 0; i < n; i++) {
        const a = this.rand() * Math.PI * 2;
        this.phys.spawnLog(x + 0.5 + Math.cos(a) * 0.1, y + LOG.r + 0.1 + i * (LOG.r * 2 + 0.05), z + 0.5 + Math.sin(a) * 0.1, Math.cos(a) * 0.6, 0, Math.sin(a) * 0.6, false, this.rand());
      }
      return;
    }
    const w = this.world;
    const nav = this.nav;
    let cx = x, cy = y, cz = z;
    if (!nav.standable(cx, cy, cz)) {
      const c = nav.nearestStandable(x, y, z, 5);
      if (c >= 0) {
        cx = cellX(c);
        cy = cellY(c);
        cz = cellZ(c);
      }
    }
    let left = n;
    for (let r = 0; r <= 2 && left > 0; r++) {
      for (let dz = -r; dz <= r && left > 0; dz++) {
        for (let dx = -r; dx <= r && left > 0; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
          const px = cx + dx, pz = cz + dz;
          let py = -1;
          for (const dy of LOOSE_DY) {
            if (nav.standable(px, cy + dy, pz) && nav.stairAt(idx(px, cy + dy, pz)) < 0) {
              py = cy + dy;
              break;
            }
          }
          if (py < 0) continue;
          const k = Math.min(left, looseCap(kind) - (w.looseAt(px, py, pz, kind)?.n ?? 0));
          if (k <= 0) continue;
          w.addLoose(px, py, pz, kind, k);
          left -= k;
        }
      }
    }
    if (left > 0) w.addLoose(cx, cy, cz, kind, left);
  }

  /** Heaps whose ground was dug away, filled or built on come to rest on what is there now, or beside it. */
  private settleLoose(): void {
    const w = this.world;
    const nav = this.nav;
    for (const p of [...w.loose.values()]) {
      if (nav.standable(p.x, p.y, p.z)) continue;
      const H = this.terrain.h[colOf(p.x, p.z)];
      const c = nav.standable(p.x, H, p.z) ? idx(p.x, H, p.z) : nav.nearestStandable(p.x, H, p.z, 4);
      if (c < 0) continue;
      const n = p.n;
      w.removeLoose(p);
      w.addLoose(cellX(c), cellY(c), cellZ(c), p.kind, n);
    }
  }

  /** How much of a material lies loose on the ground. */
  looseTotal(kind: ResKind): number {
    let n = 0;
    for (const p of this.world.loose.values()) if (p.kind === kind) n += p.n;
    return n;
  }

  // ---- made to order --------------------------------------------------------------------------

  /** How much of a thing is on its way: in the crew's hands, or lying loose until it is carried in. */
  afoot(kind: ResKind): number {
    let n = this.looseTotal(kind);
    for (const u of this.units) if (u.alive && u.team === 0 && u.carry === kind) n += u.carryN;
    // A felled tree's logs and the blocks of a fallen wall lie as bodies of their own until they are fetched.
    if (this.phys.kept > 0) for (const d of this.phys.debris) if (d.keep && d.res === kind && !d.wet) n += d.worth;
    return n;
  }

  /**
   * How many more of something the blueprints are waiting for than there are, are on their way, or are
   * being made (by someone other than `but`). Arms and lamps are never wanted of themselves: a bench
   * makes them when the keeper asks.
   */
  wanted(kind: ResKind, but?: Unit): number {
    let want = 0;
    if ((SPEND as readonly ResKind[]).includes(kind)) want = this.blueprintNeed()[kind as SpendKind] ?? 0;
    want -= this.res[kind] + this.afoot(kind);
    for (const u of this.units) if (u !== but && u.alive && u.team === 0 && u.task && u.task.t === 'craft' && u.task.out === kind) want--;
    return want;
  }

  /**
   * Has the player said there is enough of this (the limit set in the stores panel)? What the hands
   * that have already set out for it will bring counts too: six do not go for what two baskets will fill.
   */
  enough(kind: ResKind): boolean {
    const k = kind === 'gravel' ? 'stone' : kind;
    const most = this.limits[k];
    return most !== undefined && this.held(k, true) >= most;
  }

  /** Is there, here and now, as much of this as the player said is enough? (What the stores panel shows as reached.) */
  atCap(kind: ResKind): boolean {
    const k = kind === 'gravel' ? 'stone' : kind;
    const most = this.limits[k];
    return most !== undefined && this.held(k) >= most;
  }

  /** What the hands that have set out to gather a kind will still bring: the room left in each one's basket. */
  private coming(kind: ResKind): number {
    const w = this.world;
    const full = carryCap(kind);
    let n = 0;
    for (const u of this.units) {
      if (!u.alive || u.team !== 0 || !u.task || u.task.t !== 'gather') continue;
      const node = w.nodes[u.task.node];
      if (!node || !node.alive || NODE_RES[node.kind] !== kind || NODE_YIELD[node.kind] <= 0) continue;
      n += Math.max(0, full - (u.carry === kind ? u.carryN : 0));
    }
    return n;
  }

  /**
   * How much of a kind there is, for the cap on it: in the stores, lying loose and in hands. Stone
   * counts the gravel that will be set into it. With `soon`, what is on its way counts as well: the
   * baskets that hands have set out to fill.
   */
  held(kind: ResKind, soon = false): number {
    let n = this.res[kind] + this.afoot(kind) + (soon ? this.coming(kind) : 0);
    if (kind === 'stone') n += Math.floor(((this.res.gravel + this.afoot('gravel') + (soon ? this.coming('gravel') : 0)) * GRAVEL.makes) / GRAVEL.per);
    else if (kind === 'logs') {
      // A tree somebody is at, or on the way to, is as good as felled: it counts as the logs it will give,
      // so that five hands sent for four logs do not fell five trees.
      const w = this.world;
      let last = 0;
      for (const u of this.units) {
        if (!u.alive || u.team !== 0 || !u.task || u.task.t !== 'gather' || u.task.node === last) continue;
        const node = w.nodes[u.task.node];
        if (!node || !node.alive || node.kind !== 'tree') continue;
        let first = true;
        for (const o of this.units) {
          if (o === u) break;
          if (o.alive && o.team === 0 && o.task && o.task.t === 'gather' && o.task.node === u.task.node) first = false;
        }
        if (first) n += TREE.logs;
        last = u.task.node;
      }
    }
    // Arms in a fighter's hand are still some of the arms there are.
    else if (WEAPONS.includes(kind)) for (const u of this.units) if (u.alive && u.team === 0 && u.armed && isFighter(u.role) && WEAPON_OF[u.role] === kind) n++;
    return n;
  }

  /** Say how much of a kind is enough (or, with null, that there is no saying). Returns whether anything changed. */
  setLimit(kind: ResKind, n: number | null): boolean {
    if (!LIMITED.includes(kind)) return false;
    const now = this.limits[kind];
    if (n === null) {
      if (now === undefined) return false;
      delete this.limits[kind];
    } else {
      const v = Math.max(0, Math.min(LIMIT_MAX, Math.floor(n)));
      if (now === v) return false;
      this.limits[kind] = v;
    }
    this.world.storeVersion++;
    return true;
  }

  /**
   * What a workshop should work on now, for this crafter. A bench: the first thing it has been asked
   * for that the stores (with what already lies at the bench) have the makings of, and that there is
   * room to keep. A sawhorse or a loom: its staple, for as long as there is not enough of it, there is
   * something to make it from and somewhere to keep it. Null when there is nothing to do.
   */
  craftable(b: Block, by?: Unit, say = false): Recipe | null {
    const list = RECIPES[b.type];
    if (!list) return null;
    const bench = isBench(b.type);
    if (bench && !b.orders?.length) return null;
    const tried = new Set<ResKind>();
    const n = bench ? b.orders!.length : 1;
    for (let i = 0; i < n; i++) {
      const r = bench ? list.find((q) => q.out === b.orders![i]) : list[0];
      if (!r || tried.has(r.out)) continue;
      tried.add(r.out);
      if (!bench && this.enough(r.out)) continue;
      // A sawhorse saws logs from where they fell as well as from a stockpile.
      const fromGround = b.type === BT.Sawhorse;
      let have = true;
      for (const k of ALL_RES) {
        const need = r.in[k] ?? 0;
        if (need <= 0) continue;
        let m = this.res[k] + (b.got?.[k] ?? 0) + (by && by.carry === k ? by.carryN : 0);
        if (m < need && fromGround) m += this.lying(k);
        if (m < need) have = false;
      }
      if (!have) continue;
      if (this.roomFor(r.out) < r.n) {
        // With no store for planks yet, they are laid by the sawhorse - as many as the blueprints wait for
        // (the first stockpiles are made of them), and no more.
        if (fromGround && this.wanted(r.out, by) > 0) return r;
        // What has been begun is finished. A free stockpile may be taken by something else while the
        // makings are on their way: with them already at the workshop the thing is made all the same,
        // and waits by the work until a store has room for it. (Otherwise the crafter would carry the
        // makings there, tip them out again, and start over for as long as the yard stays that tight.)
        let begun = false;
        for (const k of ALL_RES) if ((r.in[k] ?? 0) > 0 && (b.got?.[k] ?? 0) > 0) begun = true;
        if (begun) return r;
        // It is wanted and could be made, but there is nowhere to put it: that is worth saying.
        continue;
      }
      return r;
    }
    return null;
  }

  /**
   * Ask a bench for one more of something it makes (+1), or take back the last asking for it (-1).
   * Returns whether anything changed.
   */
  order(b: Block, out: ResKind, delta: number): boolean {
    if (!b.built || !isBench(b.type) || !RECIPES[b.type]!.some((r) => r.out === out)) return false;
    if (delta > 0) {
      if ((b.orders?.length ?? 0) >= ORDERS_MOST) return false;
      (b.orders ??= []).push(out);
    } else {
      const at = b.orders ? b.orders.lastIndexOf(out) : -1;
      if (at < 0) return false;
      b.orders!.splice(at, 1);
      if (b.orders!.length === 0) b.orders = null;
      // Makings that were brought for it, and that nothing still asked for is made of, are put out to be carried back.
      if (b.got) {
        const used = new Set<ResKind>();
        for (const o of b.orders ?? []) {
          const r = RECIPES[b.type]!.find((q) => q.out === o);
          if (r) for (const k of ALL_RES) if (r.in[k]) used.add(k);
        }
        let any = false;
        for (const k of ALL_RES) {
          const n = b.got[k] ?? 0;
          if (n <= 0 || used.has(k)) continue;
          this.dropLoose(b.x, b.y, b.z, k, n);
          delete b.got[k];
          any = true;
        }
        if (any) {
          if (Object.keys(b.got).length === 0) b.got = null;
          this.world.costVersion++;
          this.world.ev({ t: 'brought', block: b, kind: out, n: 0 });
        }
      }
    }
    this.sortedAt = -1;
    this.workT = WORK.every;
    this.world.ev({ t: 'orders', block: b });
    return true;
  }

  /** A bench has made one of what it was asked for: that asking is done with. */
  orderDone(b: Block, out: ResKind): void {
    const at = b.orders ? b.orders.indexOf(out) : -1;
    if (at < 0) return;
    b.orders!.splice(at, 1);
    if (b.orders!.length === 0) b.orders = null;
    this.sortedAt = -1;
    this.world.ev({ t: 'orders', block: b });
  }

  // ---- the furnace ------------------------------------------------------------------------------
  // A furnace works by itself. What it smelts lies in its hopper (`got`: ore and brimglass, FURNACE.holds
  // of each at most) and the bars it has made on the plate in front of it (`stock`, FURNACE.plate at
  // most), where they count as stored: whoever needs iron takes it from there. The crew's part is to
  // keep the hopper fed from the stockpiles, a load at a time.

  private tickFurnaces(dt: number): void {
    const w = this.world;
    for (const id of w.furnaces) {
      const b = w.blocks[id]!;
      const ore = b.got?.ore ?? 0, brim = b.got?.brim ?? 0;
      if (b.demolish || ore < FURNACE.ore || brim < FURNACE.brim || b.stock >= FURNACE.plate) {
        // Cold, or waiting: for ore, for brimglass, or for somebody to take iron off a full plate.
        if (b.on) {
          b.on = false;
          w.ev({ t: 'pile', block: b });
        }
        continue;
      }
      if (!b.on) {
        b.on = true;
        w.ev({ t: 'pile', block: b });
      }
      const before = b.work;
      b.work += dt / FURNACE.time;
      b.lit = this.time;
      // A beat for the sound and the sparks, every couple of seconds.
      if (Math.floor(b.work * 12) !== Math.floor(before * 12)) w.ev({ t: 'work', x: b.x + 1, y: b.y + 0.9, z: b.z + 1, n: b.type });
      if (b.work < 1) continue;
      b.work = 0;
      const got = b.got!;
      if (ore > FURNACE.ore) got.ore = ore - FURNACE.ore;
      else delete got.ore;
      if (brim > FURNACE.brim) got.brim = brim - FURNACE.brim;
      else delete got.brim;
      if (Object.keys(got).length === 0) b.got = null;
      b.store = 'iron';
      b.stock++;
      this.res.iron++;
      this.stats.crafted++;
      this.stats.smelted++;
      w.costVersion++;
      w.storeVersion++;
      w.ev({ t: 'crafted', x: b.x + 1, y: b.y + 1.4, z: b.z + 1, n: 1, kind: 'iron', a: b.type });
      w.ev({ t: 'pile', block: b });
    }
  }

  /** Is a stockpile set aside for iron, with room? Then - and only then - iron is carried there from the furnaces' plates. */
  ironAside(): boolean {
    for (const id of this.world.depots) {
      const b = this.world.blocks[id]!;
      if (b.want === 'iron' && this.pileTakes(b, 'iron')) return true;
    }
    return false;
  }

  /** How much of a kind is on its way to a furnace in the hands of those who feed it. */
  private stoking(b: Block, kind: ResKind, but?: Unit): number {
    let n = 0;
    for (const u of this.units) {
      if (u === but || !u.alive || u.team !== 0 || !u.task || u.task.t !== 'stoke' || u.task.block !== b.id || u.task.kind !== kind) continue;
      n += u.task.phase === 0 ? LOAD : u.carryN;
    }
    return n;
  }

  /**
   * What a furnace should be brought next, if anything: a load of ore while it has room for one and
   * the stockpiles have ore, or a load of brimglass - but no more of that than it has ore to burn it
   * with, so that a furnace with nothing to smelt does not sit on the brimglass the lamps are made of.
   */
  stokeWant(b: Block, by?: Unit): ResKind | null {
    if (!b.built || b.demolish || b.type !== BT.Furnace) return null;
    const ore = (b.got?.ore ?? 0) + this.stoking(b, 'ore', by);
    const brim = (b.got?.brim ?? 0) + this.stoking(b, 'brim', by);
    const oreRoom = ore + LOAD <= FURNACE.holds && this.res.ore > 0;
    const brimRoom = brim + LOAD <= FURNACE.holds && brim < ore && this.res.brim > 0;
    // Whichever it has less of comes first: it smelts with both or not at all.
    if (oreRoom && brimRoom) return brim < ore ? 'brim' : 'ore';
    return oreRoom ? 'ore' : brimRoom ? 'brim' : null;
  }

  /** How many furnaces are waiting to be fed, right now. */
  private stokeWork(): number {
    let n = 0;
    const at = new Map<number, Unit>();
    for (const u of this.units) if (u.alive && u.team === 0 && u.task && u.task.t === 'stoke') at.set(u.task.block, u);
    for (const id of this.world.furnaces) {
      const b = this.world.blocks[id]!;
      if (at.has(id) || this.stokeWant(b)) n++;
    }
    return n;
  }

  /** Is there something for a crafter to do at a workshop of this kind right now? (For hints and for tests.) */
  canCraft(type: BT): boolean {
    for (const id of this.world.workshops) {
      const b = this.world.blocks[id]!;
      if (b.type === type && !b.demolish && this.craftable(b)) return true;
    }
    return false;
  }

  // ---- units ----------------------------------------------------------------------------------

  private addUnit(u: Unit): Unit {
    this.units.push(u);
    this.byId.set(u.id, u);
    u.navV = this.world.navVersion;
    return u;
  }

  spawnWorker(): Unit | null {
    const cells = this.nav.beaconCells(3, false);
    if (cells.length === 0) return null;
    const cell = cells[this.rng.int(0, cells.length - 1)];
    const u = this.addUnit(makeUnit(this.nextUnitId++, 'worker', 0, cell, this.rand));
    u.name = this.newName();
    this.crew++;
    return u;
  }

  /**
   * A name nobody on this island has had: the list is gone through in an order of the island's own.
   * (Worked out from the island's number alone, so that everyone in a shared hold sees the same names.)
   */
  private newName(): string {
    const L = CREW_NAMES.length;
    const n = this.named++;
    const start = Math.floor(hash2(this.seed | 0, 11, 4099) * L) % L;
    const stride = 1 + (Math.floor(hash2(this.seed | 0, 23, 4111) * (L - 1)) % (L - 1));
    const name = CREW_NAMES[(start + (n % L) * stride) % L];
    const round = Math.floor(n / L);
    return round === 0 ? name : `${name} ${round + 1}`;
  }

  spawnEnemy(kind: UnitKind, cell: number): Unit {
    const u = makeUnit(this.nextUnitId++, kind, 1, cell, this.rand);
    // Tougher night by night: quickly up to the bronze night, slowly from there on (a long game is not to be an arms race).
    const scale = 1 + RAID_HP.early * (Math.min(this.day, MEDALS[0]) - 1) + RAID_HP.late * Math.max(0, this.day - MEDALS[0]);
    u.maxHp = Math.round(u.maxHp * scale);
    u.hp = u.maxHp;
    u.spawnT = 1.1;
    this.addUnit(u);
    this.enemies++;
    this.world.ev({ t: 'spawn', id: u.id, x: u.x, y: u.y, z: u.z });
    return u;
  }

  /** How many of the crew have a weapon in hand. */
  armedCount(): number {
    let n = 0;
    for (const u of this.units) if (u.alive && u.team === 0 && fights(u)) n++;
    return n;
  }

  /** How many of a fighting trade are still without their arms. */
  unarmed(role: Fighter): number {
    let n = 0;
    for (const u of this.units) if (u.alive && u.team === 0 && u.role === role && !u.armed) n++;
    return n;
  }

  countRole(role: Role): number {
    let n = 0;
    for (const u of this.units) if (u.alive && u.team === 0 && u.role === role) n++;
    return n;
  }

  setRole(u: Unit, role: Role): void {
    if (u.role === role) return;
    releaseTask(this, u);
    if (u.armed && isFighter(u.role)) {
      // The arms in hand are carried back to a weapon rack - or laid down, if their hands are full.
      const weapon = WEAPON_OF[u.role];
      if (u.carryN > 0 || u.kit) this.dropLoose(cellX(u.cell), cellY(u.cell), cellZ(u.cell), weapon, 1);
      else {
        u.carry = weapon;
        u.carryN = 1;
        u.spoil = false;
        u.issued = false;
      }
    }
    u.armed = false;
    const was = u.maxHp;
    // Whoever is set down for the watch goes on being seen in the trade they were at, until the arms are there.
    if (isFighter(role) && !isFighter(u.role)) u.guise = u.role;
    u.role = role;
    u.maxHp = isFighter(role) ? FIGHT[role].hp : UNITS.worker.hp;
    u.hp = Math.max(1, Math.round((u.hp / was) * u.maxHp));
    u.station = -1;
    u.posted = false;
    u.postT = 0;
    u.target = 0;
    u.forced = false;
    u.think = 0;
    u.path = null;
    this.world.ev({ t: 'role', id: u.id });
  }

  /**
   * Put one more of the crew under arms (+1), or one fewer (-1). Only the four fighting trades are set
   * by hand: all other work is divided by the game. A new fighter is taken from those with nothing to
   * do first, and then from whoever has least in hand - and stays at their work until there are arms
   * for them. One fewer: whoever still waits for arms leaves the trade first, and stays at their work.
   */
  adjustRole(role: Role, delta: number): boolean {
    if (!isFighter(role)) return false;
    if (delta > 0) {
      let pick: Unit | null = null;
      let score = 1e9;
      for (const u of this.units) {
        if (!u.alive || u.team !== 0 || isFighter(u.role)) continue;
        const v = (u.job === JOB_IDLE ? 0 : 4) + (u.task ? 2 : 0) + (u.carryN > 0 || u.kit ? 1 : 0);
        if (v < score) {
          score = v;
          pick = u;
        }
      }
      if (!pick) {
        this.note('Nobody left to arm.', 'warn');
        return false;
      }
      this.setRole(pick, role);
      this.workT = WORK.every;
      return true;
    }
    let pick: Unit | null = null;
    let most = -1;
    for (const u of this.units) {
      if (!u.alive || u.team !== 0 || u.role !== role) continue;
      const v = (u.armed ? 0 : 2) + (u.idle ? 1 : 0);
      if (v > most) {
        most = v;
        pick = u;
      }
    }
    if (!pick) return false;
    if (!pick.armed && pick.job !== JOB_IDLE) this.setRole(pick, this.tradeOf(pick.job));
    else {
      this.setRole(pick, 'builder');
      pick.job = JOB_IDLE;
      pick.jobT = this.time;
    }
    this.workT = WORK.every;
    return true;
  }

  // ---- work: where it is, and who does it -------------------------------------------------------

  private seatV = -1;
  private seatList: { cell: number; cx: number; cz: number }[] = [];
  /**
   * Where those with nothing to do sit: small circles of four round the beacon, each seat a cell beside
   * the circle's middle and facing it, on level open ground. Found again whenever the ground or what
   * stands on it has changed.
   */
  seats(): readonly { cell: number; cx: number; cz: number }[] {
    const w = this.world;
    if (this.seatV === w.navVersion) return this.seatList;
    this.seatV = w.navVersion;
    const out: { cell: number; cx: number; cz: number }[] = [];
    const bc = w.beacon;
    const taken = new Set<number>();
    // The circles lie on two rounds about the beacon: eight close in, eight further out and between them.
    for (let k = 0; k < 16 && out.length < MAX_WORKERS + 2; k++) {
      const a = (k % 8) * (Math.PI / 4) + (k >= 8 ? Math.PI / 8 : 0) + 0.3;
      const r = k >= 8 ? 12.5 : 8;
      const cx = Math.round(bc.x + BEACON.half + Math.cos(a) * r - 0.5), cz = Math.round(bc.z + BEACON.half + Math.sin(a) * r - 0.5);
      if (cx < 3 || cz < 3 || cx >= MAP - 3 || cz >= MAP - 3) continue;
      const y = this.terrain.h[colOf(cx, cz)];
      // The middle must be open ground that can be stood on (the circle is round something, if only a patch of turf)
      // - and about level with the beacon's foot: nobody goes and sits at the bottom of a digging.
      if (y < bc.y - 1 || y > bc.y + 2 || !this.nav.standable(cx, y, cz) || taken.has(colOf(cx, cz))) continue;
      const ring: number[] = [];
      for (let d = 0; d < 4; d++) {
        const x = cx + DIR4X[d], z = cz + DIR4Z[d];
        if (this.terrain.h[colOf(x, z)] !== y || !this.nav.standable(x, y, z) || taken.has(colOf(x, z))) continue;
        ring.push(idx(x, y, z));
      }
      if (ring.length < 3) continue;
      taken.add(colOf(cx, cz));
      for (const cell of ring) {
        taken.add(colOf(cellX(cell), cellZ(cell)));
        out.push({ cell, cx, cz });
      }
    }
    this.seatList = out;
    return out;
  }

  /**
   * A free seat for one of the crew with nothing to do, or -1: a near one, and rather one in a circle
   * where somebody sits already than a nearer one alone - they keep each other company.
   */
  freeSeat(u: Unit): number {
    const seats = this.seats();
    if (seats.length === 0) return -1;
    const used = new Set<number>();
    for (const o of this.units) if (o !== u && o.alive && o.team === 0 && o.seat >= 0) used.add(o.seat);
    // How many sit (or are on their way to sit) in each circle, by its middle.
    const company = new Map<number, number>();
    for (const st of seats) if (used.has(st.cell)) company.set(colOf(st.cx, st.cz), (company.get(colOf(st.cx, st.cz)) ?? 0) + 1);
    let best = -1;
    let bd = 1e9;
    for (const st of seats) {
      if (used.has(st.cell)) continue;
      const d = Math.abs(cellX(st.cell) + 0.5 - u.x) + Math.abs(cellZ(st.cell) + 0.5 - u.z) - 16 * Math.min(1, company.get(colOf(st.cx, st.cz)) ?? 0) - 2 * (company.get(colOf(st.cx, st.cz)) ?? 0);
      if (d < bd) {
        bd = d;
        best = st.cell;
      }
    }
    return best;
  }

  /** The middle of the circle a seat belongs to (what whoever sits there faces), or null if it is a seat no longer. */
  seatFaces(cell: number): { cx: number; cz: number } | null {
    for (const st of this.seats()) if (st.cell === cell) return st;
    return null;
  }

  /** What an area is called: "Gather 2", "Dig 5". */
  areaName(a: WorkArea): string {
    return `${a.kind === 'gather' ? 'Gather' : a.kind === 'dig' ? 'Dig' : a.kind === 'mine' ? 'Mine' : a.kind === 'fill' ? 'Fill' : 'Level'} ${a.no}`;
  }

  /** Mark out a place of work. Null when there are too many already. */
  addArea(kind: AreaKind, x0: number, z0: number, x1: number, z1: number, res = 0, max: number = WORK.hands): WorkArea | null {
    if (this.areas.size >= WORK.most) {
      this.note(`At most ${WORK.most} work areas.`, 'warn');
      return null;
    }
    const a: WorkArea = {
      id: this.nextArea++, kind,
      x0: clamp(Math.min(x0, x1), 1, MAP - 2), z0: clamp(Math.min(z0, z1), 1, MAP - 2),
      x1: clamp(Math.max(x0, x1), 1, MAP - 2), z1: clamp(Math.max(z0, z1), 1, MAP - 2),
      res: res & GATHER_ALL, max: clamp(Math.floor(max), 0, MAX_WORKERS), crew: 0, left: 0, there: [], trees: 0, no: ++this.areaNo[kind],
    };
    this.areas.set(a.id, a);
    this.world.ev({ t: 'area', id: a.id });
    this.workT = WORK.every; // the crew is divided again at once
    return a;
  }

  /** Change what is gathered in an area, or how many hands it may have. */
  setArea(id: number, res?: number, max?: number): boolean {
    const a = this.areas.get(id);
    if (!a) return false;
    if (res !== undefined && a.kind === 'gather') a.res = res & GATHER_ALL;
    if (max !== undefined) a.max = clamp(Math.floor(max), 0, MAX_WORKERS);
    this.world.ev({ t: 'area', id });
    this.workT = WORK.every;
    return true;
  }

  /** Close a place of work. What was marked there to be dug, mined or filled is unmarked with it. */
  removeArea(id: number): boolean {
    const a = this.areas.get(id);
    if (!a) return false;
    const w = this.world;
    if (a.kind !== 'gather') {
      for (const c of [...w.digSet]) if (w.digArea[c] === id) w.setDig(c % MAP, (c / MAP) | 0, 0);
      for (const [cell, of] of [...w.boreArea]) if (of === id) w.setBore(cell, false);
      for (const bid of [...w.blueprints]) {
        const b = w.blocks[bid];
        if (b && !b.built && b.area === id) w.removeBlock(b, 'cancel');
      }
    }
    this.areas.delete(id);
    w.ev({ t: 'area', id });
    this.workT = WORK.every;
    return true;
  }

  /** Set the most hands for building and carrying, or for the workshops. */
  setJobMax(job: 'build' | 'craft', max: number): void {
    this.jobMax[job] = clamp(Math.floor(max), 0, MAX_WORKERS);
    this.workT = WORK.every;
  }

  /** The area a new stroke of marks belongs to: made when the first mark is, and grown to hold every one after it. */
  private strokeArea(a: WorkArea | null, kind: AreaKind, x: number, z: number, max?: number): WorkArea | null {
    if (!a) return this.addArea(kind, x, z, x, z, 0, max ?? WORK.hands);
    if (x < a.x0) a.x0 = x;
    if (x > a.x1) a.x1 = x;
    if (z < a.z0) a.z0 = z;
    if (z > a.z1) a.z1 = z;
    return a;
  }

  /** Is this column inside a gather area's box (or within `pad` cells of it)? */
  inArea(a: WorkArea, x: number, z: number, pad = 0): boolean {
    return x >= a.x0 - pad && x <= a.x1 + pad && z >= a.z0 - pad && z <= a.z1 + pad;
  }

  /** What is left to gather in a gather area that can be got on with now: things of its kinds, with room in the stores for what they give. */
  /** The trees, boulders and the like that some hand is at or on the way to (worked out when the work is divided). */
  private readonly nodesInHand = new Set<number>();

  /**
   * Count what there is to gather in an area, kind by kind, of what is asked for - room for it or not.
   * What stands (a tree, a boulder) counts only until there is enough of its kind; what already lies
   * about - a felled tree's logs, a heap - is carried in all the same.
   */
  private gatherThere(a: WorkArea): void {
    const w = this.world;
    const there = a.there;
    const asked: boolean[] = [];
    const more: boolean[] = [];
    let any = false;
    a.trees = 0;
    for (let i = 0; i < GATHERED.length; i++) {
      there[i] = 0;
      asked.push((a.res & (1 << i)) !== 0);
      more.push(asked[i] && !this.enough(GATHERED[i]));
      if (asked[i]) any = true;
    }
    if (!any) return;
    const inHand = this.nodesInHand;
    if (more.includes(true) || inHand.size > 0) {
      for (const node of w.nodes) {
        if (!node || !node.alive || node.amount <= 0 || !this.inArea(a, node.x, node.z)) continue;
        const i = GATHER_NODE.indexOf(node.kind);
        // (One that somebody is at, or on the way to, is still this area's work when there is enough: it is finished.)
        if (more[i] || (asked[i] && inHand.has(node.id))) {
          there[i]++;
          if (node.kind === 'tree') a.trees++;
        }
      }
    }
    for (const p of w.loose.values()) {
      const i = GATHERED.indexOf(p.kind);
      if (i >= 0 && asked[i] && this.inArea(a, p.x, p.z, 2)) there[i]++;
    }
    if (this.phys.kept > 0) {
      for (const d of this.phys.debris) {
        if (!d.keep || !d.res || d.wet) continue;
        const i = GATHERED.indexOf(d.res === 'stone' ? 'gravel' : d.res);
        if (i < 0 || !asked[i]) continue;
        this.phys.read(d, this.tp, this.tq);
        if (this.inArea(a, Math.floor(this.tp.x), Math.floor(this.tp.z), 8)) there[i]++;
      }
    }
  }

  /**
   * How much of that can be got on with: the work an area has for hands now. What is carried in needs
   * room in a store; a tree does not - it is felled all the same, and its logs lie where they fall.
   */
  private gatherLeft(a: WorkArea): number {
    let n = a.trees;
    for (let i = 0; i < GATHERED.length; i++) {
      const rest = (a.there[i] ?? 0) - (GATHERED[i] === 'logs' ? a.trees : 0);
      if (rest > 0 && this.takes(GATHERED[i])) n += rest;
    }
    return n;
  }

  /** How many pieces of work there are for those who build and carry, right now. */
  private buildWork(): number {
    const w = this.world;
    let n = w.demolish.size + w.wantedNodes.size + this.wantedPieces.size;
    for (const id of w.blueprints) {
      const b = w.blocks[id]!;
      if (b.area || b.badUntil > this.time) continue;
      if (b.from) {
        n++;
        continue;
      }
      // Something it still lacks must be in the stores (or nothing lacking, and it only has to be set).
      // A sawhorse and a stockpile are made from what lies on the ground as well.
      const lack = this.lackOf(b);
      const ground = this.groundBuilt(b.type);
      let wants = false, there = false;
      for (const k of SPEND) {
        if (!lack[k]) continue;
        wants = true;
        if (this.res[k] > 0 || (ground && this.lying(k) > 0)) there = true;
      }
      if (!wants || there) n++;
    }
    const room = new Map<ResKind, boolean>();
    const has = (kind: ResKind): boolean => {
      let ok = room.get(kind);
      if (ok === undefined) room.set(kind, (ok = this.takes(kind)));
      return ok;
    };
    for (const p of w.loose.values()) if (has(p.kind)) n++;
    for (const id of w.depots) {
      const b = w.blocks[id]!;
      if (this.misplaced(b) && b.store && has(b.store)) n++;
    }
    // Iron on a furnace's plate is to be carried only where a stockpile is kept for it.
    if (w.furnaces.size && this.ironAside()) for (const id of w.furnaces) if (w.blocks[id]!.stock > 0) n++;
    if (this.phys.kept > 0) for (const d of this.phys.debris) if (d.keep && d.res && !d.wet && has(d.res)) n++;
    // Whoever has a load of the hold's in hand still has to set it down.
    for (const u of this.units) if (u.alive && u.team === 0 && u.job === JOB_BUILD && (u.carryN > 0 || u.kit)) n++;
    return n;
  }

  /** How many workshops have something to make, right now. */
  private craftWork(): number {
    // Whoever is already at a workshop is asked for: what is made to order (a lamp, brimglass, a weapon)
    // counts as seen to the moment someone has taken it up, and a workshop whose only work is that order
    // would look idle - and lose its hand again at the next division.
    const at = new Map<number, Unit>();
    for (const u of this.units) if (u.alive && u.team === 0 && u.task && u.task.t === 'craft') at.set(u.task.block, u);
    let n = 0;
    for (const id of this.world.workshops) {
      const b = this.world.blocks[id]!;
      if (!b.demolish && this.craftable(b, at.get(id))) n++;
    }
    // ...and a furnace that wants feeding is work for one more.
    if (this.world.furnaces.size) n += this.stokeWork();
    return n;
  }

  /** The trade a hand is seen in while it does a job (it shows in the tool it carries). */
  private tradeOf(job: number): Role {
    if (job === JOB_CRAFT) return 'crafter';
    const a = this.areas.get(job);
    if (!a) return 'builder';
    if (a.kind === 'mine') return 'miner';
    if (a.kind === 'dig' || a.kind === 'level') return 'quarrier';
    if (a.kind === 'gather') return a.res & 1 ? 'woodcutter' : a.res & 2 ? 'forager' : a.res & 4 ? 'quarrier' : a.res ? 'miner' : 'builder';
    return 'builder';
  }

  /** Put a hand to a job. What it was about is let go; what it carries is taken to a store first. */
  setJob(u: Unit, job: number): void {
    if (u.job === job || fights(u)) return;
    // Whoever the keeper has sent somewhere goes there first, whatever work they are given meanwhile -
    // and so does one of the watch who is on the way to a rack for their arms.
    const sent = u.task && ((u.task.t === 'goto' && u.task.order) || u.task.t === 'arm') ? u.task : null;
    const way = sent ? u.path : null;
    releaseTask(this, u);
    u.job = job;
    u.jobT = this.time;
    u.seat = -1;
    u.sat = false;
    u.path = way;
    if (sent) u.task = sent;
    u.think = Math.min(u.think, 0.1);
    u.lastNode = 0;
    const role = this.tradeOf(job);
    if (isFighter(u.role)) {
      // Set down for the watch and still without arms: the calling stays, the work shows in the tool.
      if (u.guise !== role) {
        u.guise = role;
        this.world.ev({ t: 'role', id: u.id });
      }
    } else if (u.role !== role) {
      u.role = role;
      this.world.ev({ t: 'role', id: u.id });
    }
  }

  /**
   * Divide the crew over the work, as evenly as can be: one hand to every job that has work and room
   * for another, round and round, until the hands or the work run out. Those already at a job stay at
   * it where they can; whoever is left over has nothing to do, and idles by the beacon.
   */
  private divideWork(): void {
    const w = this.world;
    // What is left in every area. One that was marked to be dug, mined, filled or levelled is done when nothing is.
    const left = new Map<number, number>();
    const add = (id: number): void => {
      if (id) left.set(id, (left.get(id) ?? 0) + 1);
    };
    for (const c of w.digSet) add(w.digArea[c]);
    for (const of of w.boreArea.values()) add(of);
    for (const id of w.blueprints) add(w.blocks[id]!.area);
    this.nodesInHand.clear();
    for (const u of this.units) if (u.alive && u.team === 0 && u.task && u.task.t === 'gather') this.nodesInHand.add(u.task.node);
    for (const a of this.areas.values()) if (a.kind === 'gather') this.gatherThere(a);
    this.noteWanted();
    for (const a of [...this.areas.values()]) {
      if (a.kind === 'gather') a.left = this.gatherLeft(a);
      else {
        a.left = left.get(a.id) ?? 0;
        if (a.left === 0) {
          this.areas.delete(a.id);
          w.ev({ t: 'area', id: a.id });
        }
      }
    }
    // The jobs, each with the most hands it can use now.
    const jobs: { id: number; cap: number; n: number; x: number; z: number }[] = [
      { id: JOB_BUILD, cap: Math.min(this.jobMax.build, this.buildWork()), n: 0, x: w.beacon.x + BEACON.half, z: w.beacon.z + BEACON.half },
      { id: JOB_CRAFT, cap: Math.min(this.jobMax.craft, this.craftWork()), n: 0, x: w.beacon.x + BEACON.half, z: w.beacon.z + BEACON.half },
    ];
    for (const a of this.areas.values()) jobs.push({ id: a.id, cap: Math.min(a.max, a.left), n: 0, x: (a.x0 + a.x1 + 1) / 2, z: (a.z0 + a.z1 + 1) / 2 });
    const pool: Unit[] = [];
    // (Everyone but those under arms: whoever was set down for the watch works until the arms are there.)
    for (const u of this.units) if (u.alive && u.team === 0 && !fights(u)) pool.push(u);
    // Round and round: one hand to each job that can use another.
    let hands = pool.length;
    for (let any = true; any && hands > 0;) {
      any = false;
      for (const j of jobs) {
        if (j.n >= j.cap || hands <= 0) continue;
        j.n++;
        hands--;
        any = true;
      }
    }
    const want = new Map<number, number>();
    for (const j of jobs) want.set(j.id, j.n);
    // Who is where. Anyone whose job is gone, or has more hands than it should, is let go: first those with
    // nothing in hand, and nobody who has only just come (unless the work there is finished).
    const at = new Map<number, Unit[]>();
    for (const u of pool) {
      if (u.job !== JOB_IDLE && !want.has(u.job)) this.setJob(u, JOB_IDLE);
      if (u.job === JOB_IDLE) continue;
      let list = at.get(u.job);
      if (!list) at.set(u.job, (list = []));
      list.push(u);
    }
    for (const j of jobs) {
      const list = at.get(j.id);
      if (!list || list.length <= j.n) continue;
      list.sort((a, b) => (a.task ? 1 : 0) - (b.task ? 1 : 0) || (a.carryN > 0 ? 1 : 0) - (b.carryN > 0 ? 1 : 0) || b.id - a.id);
      let over = list.length - j.n;
      for (let i = 0; i < list.length && over > 0; i++) {
        const u = list[i];
        if (j.n > 0 && u.task && this.time - u.jobT < WORK.stick) continue;
        this.setJob(u, JOB_IDLE);
        list.splice(i--, 1);
        over--;
      }
    }
    // And whoever has nothing to do goes where a hand is short: to each such job, the nearest.
    const free: Unit[] = [];
    for (const u of pool) if (u.job === JOB_IDLE) free.push(u);
    for (const j of jobs) {
      let have = at.get(j.id)?.length ?? 0;
      while (have < j.n && free.length > 0) {
        let best = 0;
        let bd = 1e9;
        for (let i = 0; i < free.length; i++) {
          const d = Math.abs(free[i].x - j.x) + Math.abs(free[i].z - j.z);
          if (d < bd) {
            bd = d;
            best = i;
          }
        }
        this.setJob(free[best], j.id);
        free[best] = free[free.length - 1];
        free.pop();
        have++;
      }
    }
    // The counts the Work panel shows.
    this.jobCrew.build = this.jobCrew.craft = this.jobCrew.idle = 0;
    for (const a of this.areas.values()) a.crew = 0;
    for (const u of pool) {
      if (u.job === JOB_BUILD) this.jobCrew.build++;
      else if (u.job === JOB_CRAFT) this.jobCrew.craft++;
      else if (u.job === JOB_IDLE) this.jobCrew.idle++;
      else {
        const a = this.areas.get(u.job);
        if (a) a.crew++;
      }
    }
  }

  hurt(u: Unit, dmg: number, kx = 0, ky = 0, kz = 0, tumble = false, bare = false): void {
    if (!u.alive || u.inside) return;
    // Shield and plate turn a share of every blow that lands on one who bears them - not of a fall (`bare`),
    // nor of what throws them off their feet.
    if (u.team === 0 && u.armed && !tumble && !bare && isFighter(u.role) && FIGHT[u.role].ward > 0) dmg *= 1 - FIGHT[u.role].ward;
    u.hp -= dmg;
    u.hurt = 0.3;
    this.world.ev({ t: 'hurt', id: u.id, x: u.x, y: u.y + UNITS[u.kind].height * 0.6, z: u.z, n: dmg, a: u.team });
    const k = Math.hypot(kx, ky, kz);
    const mass = UNITS[u.kind].mass;
    if (u.hp <= 0) {
      this.kill(u, kx, ky, kz);
      return;
    }
    if (!u.rag && u.kind !== 'maw' && (tumble || k > 4.5 * Math.sqrt(mass))) {
      const m = 1 / Math.max(1, Math.sqrt(mass));
      this.ragdoll(u, kx * m, Math.max(ky, 2.5) * m, kz * m);
    }
  }

  ragdoll(u: Unit, vx: number, vy: number, vz: number): void {
    if (u.rag) return;
    const def = UNITS[u.kind];
    // Whoever was sent somewhere still means to go there after getting back up.
    const order = u.alive && u.task && u.task.t === 'goto' ? u.task : null;
    if (u.alive) releaseTask(this, u);
    if (order) u.task = order;
    // Nobody keeps hold of a log while going head over heels: it goes its own way.
    if (u.alive && u.team === 0 && u.carry === 'logs' && u.carryN > 0 && this.phys.kept < MAX_KEPT) {
      for (let i = 0; i < u.carryN; i++) this.phys.spawnLog(u.x, u.y + 1.2 + i * 0.9, u.z, vx * 0.6, 1.5, vz * 0.6, false, this.rand());
      u.carry = null;
      u.carryN = 0;
      u.spoil = false;
    }
    u.seg = null;
    u.path = null;
    u.rag = true;
    u.ragT = 0;
    u.ragFromY = u.y;
    u.breakId = 0;
    this.phys.startRagdoll(u.id, u.x, u.y, u.z, vx, vy, vz, def.radius, Math.max(def.height, def.radius * 2 + 0.05));
  }

  /** `lane`, as a function to hand to `walk`. */
  laneFn = (u: Unit, to: number, last: boolean, dt: number): boolean => this.lane(u, to, last, dt);

  /** What a fall of so many cells does to a unit that lands on its feet or its head. The maw is too heavy to care. */
  fallHurt(u: Unit, fell: number): void {
    if (fell < 2 || u.kind === 'maw' || !u.alive) return;
    this.stats.falls++;
    this.world.ev({ t: 'fall', id: u.id, x: u.x, y: u.y, z: u.z, n: fell, a: u.team });
    this.hurt(u, (fell - FALL.free) * FALL.dmg, 0, 0, 0, false, true);
  }

  /**
   * The crew get in each other's way. Two of them that come together fast enough both go down, and roll
   * where the ground takes them - off a wall top or over a cliff edge, if that is where they were.
   */
  private bumps(): void {
    const units = this.units;
    for (let i = 0; i < units.length; i++) {
      const u = units[i];
      if (!u.alive || u.team !== 0 || u.rag || u.spare > 0 || u.spawnT > 0 || u.stun > 0) continue;
      if (u.seg && u.seg.kind === SEG_LADDER) continue; // on a ladder they pass each other with care
      const uvx = u.seg ? u.vx : 0, uvz = u.seg ? u.vz : 0;
      let hit: Unit | null = null;
      this.forNear(0, u.x, u.z, BUMP.dist, (o, d2) => {
        if (hit || o.id <= u.id || o.rag || o.spare > 0 || o.spawnT > 0 || o.stun > 0) return;
        if (Math.abs(o.y - u.y) > 0.7 || (o.seg && o.seg.kind === SEG_LADDER)) return;
        const ovx = o.seg ? o.vx : 0, ovz = o.seg ? o.vz : 0;
        const d = Math.sqrt(d2);
        // How fast the two are closing along the line between them.
        const sx = d > 1e-3 ? (o.x - u.x) / d : 1, sz = d > 1e-3 ? (o.z - u.z) / d : 0;
        const closing = (uvx - ovx) * sx + (uvz - ovz) * sz;
        if (closing > BUMP.speed) hit = o;
      });
      if (!hit) continue;
      const o = hit as Unit;
      if (this.nav.nearBrink(u.cell) || this.nav.nearBrink(o.cell)) {
        // On a brink, or a step from one, nobody runs anybody down: the two pull up, and let each other by.
        this.stats.jostles++;
        u.spare = o.spare = BUMP.spare;
        u.wait = o.wait = 0;
        continue;
      }
      const d = Math.hypot(o.x - u.x, o.z - u.z);
      const sx = d > 1e-3 ? (o.x - u.x) / d : 1, sz = d > 1e-3 ? (o.z - u.z) / d : 0;
      const ovx = o.seg ? o.vx : 0, ovz = o.seg ? o.vz : 0;
      this.stats.bumps++;
      this.world.ev({ t: 'bump', x: (u.x + o.x) * 0.5, y: u.y + 0.6, z: (u.z + o.z) * 0.5 });
      // Each keeps some of its own way and some of the other's, and is thrown a little apart.
      this.ragdoll(u, uvx * 0.45 + ovx * 0.35 - sx * 0.9, 1.9, uvz * 0.45 + ovz * 0.35 - sz * 0.9);
      this.ragdoll(o, ovx * 0.45 + uvx * 0.35 + sx * 0.9, 1.9, ovz * 0.45 + uvz * 0.35 + sz * 0.9);
    }
  }

  /**
   * Where in the next cell one of the crew will walk. Everyone keeps to the right of their way, so that
   * two can pass each other in one cell, and everyone looks where they are going: a place is only taken
   * if the way to it runs into nobody - neither someone standing there, nor someone coming the other
   * way. With the right-hand side taken it is the middle or the left, and whoever is about to stop takes
   * any free corner of the cell. With no way free they wait (false) - but not for long: then they go
   * all the same, and whoever is in the way finds out.
   */
  lane(u: Unit, to: number, last: boolean, dt: number): boolean {
    const ax = cellX(u.cell), az = cellZ(u.cell);
    const bx = cellX(to), by = cellY(to), bz = cellZ(to);
    let hx = bx - ax, hz = bz - az;
    const len = Math.hypot(hx, hz) || 1;
    hx /= len;
    hz /= len;
    const L = BUMP.lane;
    // To the right of the way, seen from above with x to the right and z towards the viewer: (-hz, hx).
    const rx = -hz * L, rz = hx * L;
    const near = this.laneNear;
    near.length = 0;
    const low = Math.min(u.y, by) - 1.2, high = Math.max(u.y, by) + 1.2;
    this.forNear(0, (u.x + bx + 0.5) * 0.5, (u.z + bz + 0.5) * 0.5, 2.4, (o) => {
      if (o !== u && !o.rag && o.spawnT <= 0 && o.y > low && o.y < high) near.push(o);
    });
    const speed = Math.max(0.2, u.speed * loadPace(u.carry, u.carryN, u.kit !== BT.None));
    const R = BUMP.dist + 0.05;
    // A step up or down with no stairs is a jump, a hop or a drop: its pace is not a walk's.
    const leap = by !== cellY(u.cell) && !this.nav.flightMove(u.cell, to) && !this.nav.rampMove(u.cell, to);
    // Whoever was found in the way last.
    let inWay: Unit | null = null;
    // `soft`: at a careful pace, which takes one close past whoever is standing in this same cell.
    const clear = (ox: number, oz: number, soft = false): boolean => {
      const tx = bx + 0.5 + ox, tz = bz + 0.5 + oz;
      const dx = tx - u.x, dz = tz - u.z;
      const d = Math.hypot(dx, dz);
      if (d < 1e-4) return true;
      const T = d / (soft ? Math.min(speed, BUMP.pace) : speed);
      const vx = dx / T, vz = dz / T;
      for (let i = 0; i < near.length; i++) {
        const o = near[i];
        const s = o.seg;
        if (soft && !s && o.cell === u.cell) {
          // Room enough to get by, and no more is asked.
          const px = o.x - u.x, pz = o.z - u.z;
          const t = clamp((px * dx + pz * dz) / (d * d), 0, 1);
          const cx = px - dx * t, cz = pz - dz * t;
          if (cx * cx + cz * cz < BUMP.edge * BUMP.edge) {
            inWay = o;
            return false;
          }
          continue;
        }
        if (s && (leap || s.kind !== SEG_WALK)) {
          // One of the two is in the air, or about to be, and there is no telling when it is where:
          // the two ways must keep apart from end to end.
          if (waysApart(u.x, u.z, tx, tz, o.x, o.z, s.tx, s.tz) < R) {
            inWay = o;
            return false;
          }
          continue;
        }
        // The other, as seen from here, and how it moves as seen from here - for as long as its step lasts.
        const px = o.x - u.x, pz = o.z - u.z;
        const left = s ? Math.max(0, s.dur - s.t) : T;
        const wx = (s ? o.vx : 0) - vx, wz = (s ? o.vz : 0) - vz;
        const ww = wx * wx + wz * wz;
        if (ww > 1e-6) {
          // When the two are nearest each other. Never, if they are moving apart: no harm in standing close.
          let t = -(px * wx + pz * wz) / ww;
          if (t > 0) {
            if (t > T) t = T;
            if (t > left) t = left;
            const cx = px + wx * t, cz = pz + wz * t;
            if (cx * cx + cz * cz < R * R) {
              inWay = o;
              return false;
            }
          }
        }
        if (!s || left >= T) continue;
        // Its step ends before this one does, and for all anyone can tell it stops there: the one walking
        // behind somebody must not walk into their back when they stop.
        const ex = s.tx - (u.x + vx * left), ez = s.tz - (u.z + vz * left);
        let t = (ex * vx + ez * vz) / (vx * vx + vz * vz);
        if (t <= 0) continue;
        if (t > T - left) t = T - left;
        const cx = ex - vx * t, cz = ez - vz * t;
        if (cx * cx + cz * cz < R * R) {
          inWay = o;
          return false;
        }
      }
      return true;
    };
    const take = (ox: number, oz: number, soft = false): boolean => {
      u.ox = ox;
      u.oz = oz;
      u.wait = 0;
      u.careful = soft;
      return true;
    };
    const jig = (u.seed - 0.5) * 0.06;
    // On a stair that turns a corner the middle is the even way up: the inside of the turn is steep.
    const sc = this.nav.stairAt(to);
    const turning = sc >= 0 && (sc & 3) !== ((sc >> 2) & 3);
    if (turning && clear(0, 0)) return take(0, 0);
    if (clear(rx + hx * jig, rz + hz * jig)) return take(rx + hx * jig, rz + hz * jig);
    if (!turning && !last && clear(0, 0)) return take(0, 0);
    if (clear(-rx, -rz)) return take(-rx, -rz);
    if (last) {
      // Stopping here: any corner of the cell will do - and the middle last, where one stands in everybody's way.
      for (let k = 0; k < 4; k++) {
        const ox = k & 1 ? L : -L, oz = k & 2 ? L : -L;
        if (clear(ox, oz)) return take(ox, oz);
      }
      if (clear(0, 0)) return take(0, 0);
    }
    // Nobody runs into the one they have been standing beside: the way out past whoever shares this cell
    // is taken at a careful pace, where there is room to get by at all.
    let beside = false;
    for (let i = 0; i < near.length && !beside; i++) beside = !near[i].seg && near[i].cell === u.cell;
    if (beside) {
      const blocked = inWay;
      if (turning && clear(0, 0, true)) return take(0, 0, true);
      if (clear(rx, rz, true)) return take(rx, rz, true);
      if (!turning && !last && clear(0, 0, true)) return take(0, 0, true);
      if (clear(-rx, -rz, true)) return take(-rx, -rz, true);
      if (last) {
        for (let k = 0; k < 4; k++) {
          const ox = k & 1 ? L : -L, oz = k & 2 ? L : -L;
          if (clear(ox, oz, true)) return take(ox, oz, true);
        }
        if (clear(0, 0, true)) return take(0, 0, true);
      }
      // Still nothing: whoever is in the way of a careful step is the one to wait for.
      if (!inWay) inWay = blocked;
    }
    const o = inWay as Unit | null;
    // Somebody on the move will be out of the way in a moment: that is not waiting yet.
    if (o && o.seg) return false;
    const waited = u.wait;
    u.wait += dt;
    // Somebody is standing there, and stays. An idle hand steps aside when asked. Failing that: is there
    // a way round? On open ground there is. On a wall top, a stair, a bridge or in a drift there is not.
    if (waited < BUMP.look && u.wait >= BUMP.look) {
      if (o && this.makeWay(o, u, to)) return false;
      if (this.goRound(u, to, last)) return false;
    }
    // On a brink - a pit's rim, a ledge, a wall top - they wait longer, and then squeeze past with care:
    // nobody is run down where the fall would kill.
    const narrow = this.nav.brink(u.cell) || this.nav.brink(to);
    if (u.wait < (narrow ? BUMP.hold : BUMP.wait)) return false;
    if (narrow) {
      u.spare = BUMP.spare;
      if (o) o.spare = Math.max(o.spare, BUMP.spare);
      return take(rx * 0.5, rz * 0.5, true);
    }
    // Waited long enough: go, and never mind who is standing there - straight at them, across the cell
    // where they stand in it, so that it is a collision and not a lucky squeeze past.
    this.stats.shoves++;
    if (!o) return take(rx, rz);
    const side = Math.max(-L, Math.min(L, (o.x - (bx + 0.5)) * -hz + (o.z - (bz + 0.5)) * hx));
    return take(-hz * side, hx * side);
  }
  private readonly laneNear: Unit[] = [];

  /**
   * One of the crew with nothing to do, standing in the way of `u` who is bound for the cell `to`, steps
   * into a free cell beside its own - the one farthest from whoever is coming. Fighters keep their posts.
   */
  private makeWay(o: Unit, u: Unit, to: number): boolean {
    if (o.task || o.seg || o.path || o.rag || o.stun > 0 || fights(o)) return false;
    const x = cellX(o.cell), y = cellY(o.cell), z = cellZ(o.cell);
    let best = -1, bestD = -1;
    for (let k = 0; k < 8; k++) {
      const nx = x + ROUND_X[k], nz = z + ROUND_Z[k];
      const n = idx(nx, y, nz);
      if (n === to || n === u.cell || !this.nav.standable(nx, y, nz) || !this.nav.canStep(o.cell, n)) continue;
      let free = true;
      this.forNear(0, nx + 0.5, nz + 0.5, 0.75, (q) => {
        if (q.cell === n) free = false;
      });
      if (!free) continue;
      const ddx = nx + 0.5 - u.x, ddz = nz + 0.5 - u.z;
      const d = ddx * ddx + ddz * ddz;
      if (d > bestD) {
        bestD = d;
        best = n;
      }
    }
    if (best < 0) return false;
    o.task = { t: 'goto', cell: best, hold: 1, shelter: false };
    o.repath = 0;
    return true;
  }

  /**
   * Another way to where one of the crew is going, that does not lead through the cell `not`: taken if
   * it is not much longer than what is left of the way they had. The time spent waiting is not forgotten:
   * if the new way is no better, the wait runs out all the same.
   */
  private goRound(u: Unit, not: number, last: boolean): boolean {
    const path = u.path;
    if (!path || last || u.pi >= path.length - 1) return false;
    const way = this.nav.findPath(u.cell, [path[path.length - 1]], 400, -1, -1, not);
    if (!way || way.length === 0 || way.length > path.length - u.pi + BUMP.round) return false;
    u.path = way;
    u.pi = 0;
    return true;
  }

  kill(u: Unit, kx = 0, ky = 0, kz = 0): void {
    if (!u.alive) return;
    u.alive = false;
    u.deadT = 0;
    u.hp = 0;
    releaseTask(this, u);
    if (u.team === 0) {
      this.stats.lost++;
      this.crew--;
      // The lamp makes them again: over two full days, ready on the morning after.
      this.making.push({ born: this.time, due: this.time + this.untilDawn + SOULS.days * (DAY_LEN + NIGHT_LEN), day: this.day + SOULS.days + 1, name: u.name });
      this.note(`${u.name || 'One of the crew'} has fallen. Back on day ${this.day + SOULS.days + 1}.`, 'bad');
      this.world.ev({ t: 'spirit', x: u.x, y: u.y + 0.8, z: u.z, n: this.making.length });
      // What was being carried lies where it fell.
      const cx = Math.floor(u.x), cz = Math.floor(u.z), cy = cellY(u.cell);
      if (u.carry && u.carryN > 0) this.dropLoose(cx, cy, cz, u.carry, u.carryN);
      if (u.kit) this.spill(this.costFor(u.kit), cx, cy, cz); // a lamp that was being moved lies there whole
      if (u.armed && isFighter(u.role)) this.dropLoose(cx, cy, cz, WEAPON_OF[u.role], 1);
      u.armed = false;
      u.issued = false;
      u.carry = null;
      u.carryN = 0;
      if (u.kit) this.world.costVersion++;
      u.kit = BT.None;
      u.kitHp = 0;
    } else {
      this.stats.kills++;
      this.enemies--;
      if (u.gloom) this.wardens--;
    }
    this.world.ev({ t: 'death', id: u.id, x: u.x, y: u.y, z: u.z, a: u.team, kind: u.kind });
    if (!u.rag) {
      const m = 1 / Math.max(1, Math.sqrt(UNITS[u.kind].mass));
      this.ragdoll(u, kx * m * 0.7 + (this.rand() - 0.5), Math.max(2.5, ky * m), kz * m * 0.7 + (this.rand() - 0.5));
    }
  }

  /** A unit whose footing may have gone: step down, or fall. Returns false if it is now tumbling. */
  private checkFooting(u: Unit): boolean {
    const enemy = u.team === 1;
    const x = cellX(u.cell), y = cellY(u.cell), z = cellZ(u.cell);
    if (this.nav.standable(x, y, z, enemy)) return true;
    const w = this.world;
    const mask = enemy ? 2 : 1;
    const inside = w.solid(x, y, z, mask) || w.solid(x, y + 1, z, mask);
    if (!inside) {
      // The floor went. One cell down is a step; more is a fall.
      if (this.nav.standable(x, y - 1, z, enemy)) {
        u.cell = idx(x, y - 1, z);
        u.y = this.nav.footY(u.cell, u.x, u.z);
        u.path = null;
        return true;
      }
      const H = w.terrain.h[colOf(x, z)];
      if (y >= H && y - H <= 1 && !w.colBlocked[colOf(x, z)] && !(w.terrain.sea[colOf(x, z)] && H < SEA - (enemy ? 1 : 0))) {
        u.cell = idx(x, H, z);
        u.y = H;
        u.path = null;
        return true;
      }
      this.ragdoll(u, (this.rand() - 0.5) * 1.5, 0.5, (this.rand() - 0.5) * 1.5);
      return false;
    }
    // Something was built where the unit stands: shift it to the nearest free cell.
    const c = this.nav.nearestStandable(x, y, z, 4, enemy);
    if (c < 0) {
      this.ragdoll(u, 0, 3, 0);
      return false;
    }
    u.cell = c;
    u.x = cellX(c) + 0.5 + u.ox;
    u.z = cellZ(c) + 0.5 + u.oz;
    u.y = this.nav.footY(c, u.x, u.z);
    u.path = null;
    return true;
  }

  private syncRagdolls(dt: number): void {
    const rs = this.rs;
    for (const u of this.units) {
      if (!u.rag) continue;
      if (!this.phys.ragState(u.id, rs)) {
        u.rag = false;
        continue;
      }
      const hh = UNITS[u.kind].height * 0.5;
      u.x = rs.x;
      u.y = rs.y - hh;
      u.z = rs.z;
      u.qx = rs.qx; u.qy = rs.qy; u.qz = rs.qz; u.qw = rs.qw;
      u.ragT += dt;
      if (!u.alive) continue;
      const settled = (u.ragT > 1.0 && rs.speed < 0.9) || u.ragT > 4.5;
      if (!settled) continue;
      this.phys.endRagdoll(u.id);
      u.rag = false;
      const enemy = u.team === 1;
      const cx = clamp(Math.floor(rs.x), 1, MAP - 2);
      const cz = clamp(Math.floor(rs.z), 1, MAP - 2);
      const cell = this.nav.nearestStandable(cx, Math.max(1, Math.round(rs.y - hh)), cz, 7, enemy);
      if (cell < 0) {
        this.kill(u);
        continue;
      }
      const fell = u.ragFromY - cellY(cell);
      u.cell = cell;
      // It gets up where it came to lie, as near as the cell allows.
      u.ox = clamp(rs.x - cellX(cell) - 0.5, -0.3, 0.3);
      u.oz = clamp(rs.z - cellZ(cell) - 0.5, -0.3, 0.3);
      u.x = cellX(cell) + 0.5 + u.ox;
      u.z = cellZ(cell) + 0.5 + u.oz;
      u.y = this.nav.footY(cell, u.x, u.z);
      u.stun = 0.7;
      u.spare = BUMP.spare;
      u.wait = 0;
      u.vx = 0;
      u.vz = 0;
      u.qx = 0; u.qy = 0; u.qz = 0; u.qw = 1;
      u.navV = this.world.navVersion;
      this.fallHurt(u, fell);
    }
  }

  // ---- damage to the built world --------------------------------------------------------------

  damageBlock(b: Block, dmg: number, vx = 0, vy = 0, vz = 0, byEnemy = false): void {
    if (!b.built || this.world.blocks[b.id] !== b) return;
    b.hp -= dmg;
    this.world.ev({ t: 'blockHit', block: b, x: b.x + 0.5, y: b.y + 0.5, z: b.z + 0.5 });
    if (b.hp > 0) return;
    const { type, x, y, z } = b;
    if (type === BT.Keg) {
      this.world.removeBlock(b, 'vanish');
      this.blasts.push({ x: x + 0.5, y: y + 0.5, z: z + 0.5 });
      return;
    }
    this.world.removeBlock(b, 'debris', vx, vy + 1.5, vz);
    this.world.ev({ t: 'blockBreak', x: x + 0.5, y: y + 0.5, z: z + 0.5, n: type });
    if (this.autoRebuild && byEnemy && type !== BT.Spikes) {
      this.rebuilds.push({ type, x, y, z, dir: b.dir, at: this.time + 5 });
    }
  }

  damageBeacon(dmg: number): void {
    const b = this.world.beacon;
    if (b.hp <= 0) return;
    b.hp = Math.max(0, b.hp - dmg);
    this.world.ev({ t: 'beaconHit', x: b.x + 1, y: b.y + 1.5, z: b.z + 1, n: dmg });
    if (b.hp <= 0 && this.state === 'playing') {
      this.state = 'lost';
      this.world.ev({ t: 'lost' });
    }
  }

  explode(x: number, y: number, z: number, radius: number, dmg: number, blockDmg: number): void {
    const w = this.world;
    w.ev({ t: 'explosion', x, y, z, n: radius });
    for (let team = 0; team < 2; team++) {
      this.forNear(team, x, z, radius, (u, d2) => {
        const dy = u.y + 0.5 - y;
        const d = Math.sqrt(d2 + dy * dy);
        if (d > radius) return;
        const f = 1 - d / radius;
        const inv = 1 / Math.max(d, 0.4);
        const k = 5 + 9 * f;
        this.hurt(u, dmg * f * (team === 0 ? 0.5 : 1), (u.x - x) * inv * k, 4 + 5 * f, (u.z - z) * inv * k, true);
      });
    }
    const r = Math.ceil(radius);
    const cx = Math.floor(x), cy = Math.floor(y), cz = Math.floor(z);
    const done = new Set<number>();
    for (let dy = -r; dy <= r; dy++) {
      for (let dz = -r; dz <= r; dz++) {
        for (let dx = -r; dx <= r; dx++) {
          const b = w.blockAt(cx + dx, cy + dy, cz + dz);
          if (!b || !b.built || done.has(b.id)) continue;
          done.add(b.id);
          // The nearest point of the piece: a stack two cells wide is as near as its nearest cell.
          const [ex, ey, ez] = extent(b.type, b.dir);
          const ox = clamp(x, b.x + 0.5, b.x + ex - 0.5) - x, oy = clamp(y, b.y + 0.5, b.y + ey - 0.5) - y, oz = clamp(z, b.z + 0.5, b.z + ez - 0.5) - z;
          const d = Math.hypot(ox, oy, oz);
          if (d > radius) continue;
          const f = 1 - d / radius;
          const inv = 1 / Math.max(d, 0.4);
          this.damageBlock(b, blockDmg * f, ox * inv * 7 * f, 3 + 5 * f, oz * inv * 7 * f, false);
        }
      }
    }
    const bc = w.beacon;
    // (How far the blast is from the lighthouse's wall, not from its middle.)
    const bd = Math.max(0, Math.hypot(bc.x + BEACON.half - x, bc.z + BEACON.half - z) - (BEACON.half - 1));
    if (bd < radius + 1 && y > bc.y - radius - 1 && y < bc.y + BEACON.tall + radius) this.damageBeacon(blockDmg * 0.1 * (1 - bd / (radius + 1)));
    // A crater, if the blast was near the ground.
    let dug = 0;
    for (let dz = -2; dz <= 2; dz++) {
      for (let dx = -2; dx <= 2; dx++) {
        const gx = cx + dx, gz = cz + dz;
        if (Math.hypot(gx + 0.5 - x, gz + 0.5 - z) > Math.min(1.7, radius * 0.55)) continue;
        if (!w.terrain.inBounds(gx, gz)) continue;
        const H = w.terrain.h[colOf(gx, gz)];
        if (Math.abs(H - y) > 1.6) continue;
        if (Math.max(Math.abs(gx + 0.5 - bc.x - BEACON.half), Math.abs(gz + 0.5 - bc.z - BEACON.half)) < BEACON.half + 2) continue;
        if (w.dig(gx, gz) >= 0) dug++;
      }
    }
    this.phys.spawnChunks(x, y + 0.2, z, 6 + dug * 2, 7, dug ? 4 : 0, 0.15);
    this.phys.impulseAround(x, y, z, radius * 1.4, 10);
  }

  // ---- shooting -------------------------------------------------------------------------------

  /** Launch a projectile that lands on (tx, ty, tz) after `flight` seconds. */
  shoot(kind: number, team: number, x: number, y: number, z: number, tx: number, ty: number, tz: number, flight: number, dmg: number, knock: number, splash: number): void {
    const T = Math.max(0.12, flight);
    this.projs.push({
      kind, team, x, y, z,
      vx: (tx - x) / T, vy: (ty - y) / T + 0.5 * GRAVITY * T, vz: (tz - z) / T,
      dmg, knock, splash, life: T + 2.5, stuck: -1, pierce: kind === PK_BOLT ? 2 : 1, seed: this.rand(), target: 0,
    });
  }

  private tickProjectiles(dt: number): void {
    const w = this.world;
    const list = this.projs;
    for (let i = list.length - 1; i >= 0; i--) {
      const p = list[i];
      if (p.stuck >= 0) {
        p.stuck += dt;
        if (p.stuck > 2.2) {
          list[i] = list[list.length - 1];
          list.pop();
        }
        continue;
      }
      p.life -= dt;
      const ox = p.x, oy = p.y, oz = p.z;
      if (p.kind === PK_SPARK) {
        // A spark turns towards its mark; with its mark gone it flies on straight and dies out.
        const tu = p.target ? this.byId.get(p.target) : undefined;
        if (tu && tu.alive && !tu.rag) {
          const ax = tu.x - p.x, ay = tu.y + UNITS[tu.kind].height * 0.55 - p.y, az = tu.z - p.z;
          const inv = SPARK.speed / Math.max(0.05, Math.hypot(ax, ay, az));
          p.vx = ax * inv;
          p.vy = ay * inv;
          p.vz = az * inv;
        }
      } else p.vy -= GRAVITY * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      let gone = p.life <= 0 || p.y < -2;
      // Units in the way (segment against a sphere around each unit's middle).
      if (!gone && p.kind !== PK_TAR) {
        const sx = p.x - ox, sy = p.y - oy, sz = p.z - oz;
        const len2 = sx * sx + sy * sy + sz * sz;
        const target = p.team === 0 ? 1 : 0;
        let hit: Unit | null = null;
        let hitT = 2;
        this.forNear(target, (ox + p.x) * 0.5, (oz + p.z) * 0.5, Math.sqrt(len2) * 0.5 + 1.2, (u) => {
          if (u.spawnT > 0.7) return;
          const def = UNITS[u.kind];
          const ux = u.x - ox, uy = u.y + def.height * 0.5 - oy, uz = u.z - oz;
          const t = len2 > 0 ? clamp((ux * sx + uy * sy + uz * sz) / len2, 0, 1) : 0;
          const dx = ux - sx * t, dy = uy - sy * t, dz = uz - sz * t;
          const rr = Math.max(def.radius, def.height * 0.42) + 0.12;
          if (dx * dx + dy * dy * 0.6 + dz * dz <= rr * rr && t < hitT) {
            hit = u;
            hitT = t;
          }
        });
        if (hit) {
          const u = hit as Unit;
          const sp = Math.hypot(p.vx, p.vz) || 1;
          this.hurt(u, p.dmg, (p.vx / sp) * p.knock, p.knock * 0.35, (p.vz / sp) * p.knock, false);
          this.world.ev({ t: 'projHit', x: u.x, y: u.y + 0.6, z: u.z, n: p.kind });
          if (--p.pierce <= 0) gone = true;
        }
      }
      if (!gone && w.opaque(Math.floor(p.x), Math.floor(p.y), Math.floor(p.z))) {
        if (p.kind === PK_TAR) {
          this.tarBurst(p, ox, oy, oz);
          gone = true;
        } else if (p.kind === PK_SPARK) {
          this.world.ev({ t: 'projHit', x: ox, y: oy, z: oz, n: p.kind });
          gone = true;
        } else {
          p.x = ox;
          p.y = oy;
          p.z = oz;
          p.stuck = 0;
          this.world.ev({ t: 'projStick', x: ox, y: oy, z: oz, n: p.kind });
        }
      }
      if (!gone && p.kind === PK_TAR) {
        // The beacon is not part of the block grid.
        const bc = w.beacon;
        if (p.x > bc.x - 0.2 && p.x < bc.x + BEACON.size + 0.2 && p.z > bc.z - 0.2 && p.z < bc.z + BEACON.size + 0.2 && p.y < bc.y + BEACON.tall - 1) {
          this.tarBurst(p, p.x, p.y, p.z);
          gone = true;
        }
      }
      if (gone) {
        list[i] = list[list.length - 1];
        list.pop();
      }
    }
  }

  /** A raider's tar ball bursts: it eats at masonry and burns the crew. */
  private tarBurst(p: Proj, x: number, y: number, z: number): void {
    const w = this.world;
    w.ev({ t: 'tar', x, y, z });
    this.forNear(0, x, z, p.splash, (u, d2) => {
      const dy = u.y + 0.5 - y;
      if (Math.abs(dy) > 2) return;
      const f = 1 - Math.sqrt(d2) / p.splash;
      this.hurt(u, p.dmg * (0.4 + 0.6 * f), (u.x - x) * 2, 2, (u.z - z) * 2);
    });
    const cx = Math.floor(x + p.vx * 0.02), cy = Math.floor(y), cz = Math.floor(z + p.vz * 0.02);
    const sp = Math.hypot(p.vx, p.vz) || 1;
    const done = new Set<number>();
    for (let dy = -1; dy <= 1; dy++) {
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          const b = w.blockAt(cx + dx, cy + dy, cz + dz);
          if (!b || !b.built || done.has(b.id)) continue;
          done.add(b.id);
          const [ex, ey, ez] = extent(b.type, b.dir);
          const d = Math.hypot(clamp(x, b.x + 0.5, b.x + ex - 0.5) - x, clamp(y, b.y + 0.5, b.y + ey - 0.5) - y, clamp(z, b.z + 0.5, b.z + ez - 0.5) - z);
          if (d > 1.5) continue;
          this.damageBlock(b, UNITS.lobber.blockDmg * (1.15 - d * 0.55), (p.vx / sp) * 3, 1, (p.vz / sp) * 3, true);
        }
      }
    }
    const bc = w.beacon;
    if (Math.hypot(bc.x + BEACON.half - x, bc.z + BEACON.half - z) < BEACON.half + 1.4 && y < bc.y + BEACON.tall) this.damageBeacon(UNITS.lobber.blockDmg * 0.5);
  }

  private tickTurrets(dt: number): void {
    const w = this.world;
    for (const id of w.devices) {
      const b = w.blocks[id]!;
      if (b.type !== BT.Ballista && b.type !== BT.Catapult) continue;
      let t = this.turrets.get(id);
      if (!t) {
        t = { cd: 1, yaw: this.rand() * 6.28, pitch: 0, recoil: 0 };
        this.turrets.set(id, t);
      }
      t.cd -= dt;
      if (t.recoil > 0) t.recoil -= dt * 2.5;
      if (this.enemies === 0) continue;
      // The engine stands on two cells by two: it shoots from the middle of them, from as high as its arms.
      const half = sizeOf(b.type) / 2;
      const mx = b.x + half, my = b.y + 0.95 * sizeOf(b.type), mz = b.z + half;
      if (b.type === BT.Ballista) {
        let best: Unit | null = null;
        let bd = 1e9;
        this.forNear(1, mx, mz, BALLISTA.range, (u, d2) => {
          if (u.spawnT > 0.3 || u.rag) return;
          const d = Math.sqrt(d2);
          if (d < BALLISTA.minRange || d >= bd) return;
          if (!this.nav.los(mx, my, mz, u.x, u.y + UNITS[u.kind].height * 0.6, u.z)) return;
          bd = d;
          best = u;
        });
        if (!best) continue;
        const u = best as Unit;
        t.yaw = Math.atan2(u.x - mx, u.z - mz);
        t.pitch = Math.atan2(u.y + 0.5 - my, bd);
        if (t.cd > 0) continue;
        t.cd = BALLISTA.cd;
        t.recoil = 1;
        const T = bd / BALLISTA.speed;
        this.shoot(PK_BOLT, 0, mx, my, mz, u.x + u.vx * T, u.y + UNITS[u.kind].height * 0.55, u.z + u.vz * T, T, BALLISTA.dmg, BALLISTA.knock, 0);
        w.ev({ t: 'fire', x: mx, y: my, z: mz, kind: 'ballista' });
      } else {
        if (t.cd > 0) continue;
        // Aim at the raider with the most company around it.
        let best: Unit | null = null;
        let score = -1;
        this.forNear(1, mx, mz, CATAPULT.range, (u, d2) => {
          if (u.spawnT > 0.3 || d2 < CATAPULT.minRange * CATAPULT.minRange) return;
          let n = 0;
          this.forNear(1, u.x, u.z, 2.6, () => { n++; });
          const s = n + (u.kind === 'breaker' ? 1.5 : u.kind === 'maw' ? 4 : 0) + this.rand() * 0.5;
          if (s > score) {
            score = s;
            best = u;
          }
        });
        if (!best) continue;
        const u = best as Unit;
        t.cd = CATAPULT.cd;
        t.recoil = 1;
        t.yaw = Math.atan2(u.x - mx, u.z - mz);
        const T = CATAPULT.flight;
        const tx = u.x + u.vx * T * 0.8 + (this.rand() - 0.5) * 1.2;
        const tz = u.z + u.vz * T * 0.8 + (this.rand() - 0.5) * 1.2;
        const sy = my + 0.9;
        this.phys.spawnBoulder(mx, sy, mz, (tx - mx) / T, (u.y + 0.4 - sy) / T + 0.5 * GRAVITY * T, (tz - mz) / T);
        w.ev({ t: 'fire', x: mx, y: my, z: mz, kind: 'catapult' });
      }
    }
    if (this.turrets.size > w.devices.size + 8) {
      for (const id of this.turrets.keys()) if (!w.blocks[id]) this.turrets.delete(id);
    }
  }

  /**
   * Wards: a brimglass lamp whose light the sea-things cannot stand. Every raider it falls on is
   * seared a little, a few times a second, and all but the largest are slowed. Anything that
   * blocks sight shades them from it.
   */
  private tickWards(dt: number): void {
    const w = this.world;
    if (w.wards.size === 0 || this.enemies === 0) return;
    this.wardT += dt;
    if (this.wardT < WARD.tick) return;
    this.wardT = 0;
    for (const id of w.wards) {
      const b = w.blocks[id]!;
      if (!b.on) continue; // outside the beacon's light it is only a lamp
      const mx = b.x + 0.5, my = b.y + 1.2, mz = b.z + 0.5;
      let lit = false;
      this.forNear(1, mx, mz, WARD.range, (u) => {
        if (u.spawnT > 0.3 || Math.abs(u.y - b.y) > 4) return;
        const hy = u.y + UNITS[u.kind].height * 0.6;
        if (!this.nav.los(mx, my, mz, u.x, hy, u.z)) return;
        lit = true;
        if (u.kind !== 'maw') u.slow = WARD.tick + 0.3;
        u.hp -= WARD.dps * WARD.tick;
        u.hurt = 0.2;
        w.ev({ t: 'sear', x: u.x, y: hy, z: u.z, a: mx, b: mz, n: my });
        if (u.hp <= 0) this.kill(u, 0, 2, 0);
      });
      if (lit) b.lit = this.time;
    }
  }

  /**
   * The other lamps of the ward family. A spark ward throws sparks that follow their mark and must
   * cool after a burst; a mend ward heals the crew around it; a kindling ward wakes a cold cairn.
   */
  private tickLamps(dt: number): void {
    const w = this.world;
    if (w.lamps.size === 0) return;
    this.lampT += dt;
    const tick = this.lampT >= MEND.tick;
    if (tick) this.lampT = 0;
    for (const id of w.lamps) {
      const b = w.blocks[id]!;
      if (b.type === BT.Kindler) {
        const c = w.cairnNear(b.x, b.z);
        if (!c || c.kindled === this.time) continue; // one kindling ward at a time does the work
        c.kindled = this.time;
        c.progress = Math.min(1, c.progress + dt / (KINDLE.time * (c.foe ? DROWNED.slow : 1)));
        b.lit = this.time;
        if (c.foe) this.rouse(c);
        if (c.progress >= 1) this.lightCairn(c);
        continue;
      }
      if (!b.on) continue;
      const mx = b.x + 0.5, mz = b.z + 0.5;
      if (b.type === BT.Spark) {
        b.work -= dt; // seconds until it may throw again
        if (this.time < b.coolUntil) continue;
        if (b.heat > 0 && this.time - b.lit > 4) b.heat = 0;
        if (b.work > 0 || this.enemies === 0) continue;
        const my = b.y + 1.25;
        let best: Unit | null = null;
        let bd = 1e9;
        this.forNear(1, mx, mz, SPARK.range, (u, d2) => {
          if (u.spawnT > 0.3 || u.rag || d2 >= bd) return;
          if (!this.nav.los(mx, my, mz, u.x, u.y + UNITS[u.kind].height * 0.6, u.z)) return;
          bd = d2;
          best = u;
        });
        if (!best) continue;
        const u = best as Unit;
        b.work = SPARK.cd;
        b.lit = this.time;
        b.heat++;
        const ax = u.x - mx, ay = u.y + UNITS[u.kind].height * 0.55 - my, az = u.z - mz;
        const inv = SPARK.speed / Math.max(0.05, Math.hypot(ax, ay, az));
        this.projs.push({
          kind: PK_SPARK, team: 0, x: mx, y: my, z: mz, vx: ax * inv, vy: ay * inv, vz: az * inv,
          dmg: SPARK.dmg, knock: 1.5, splash: 0, life: SPARK.life, stuck: -1, pierce: 1, seed: this.rand(), target: u.id,
        });
        w.ev({ t: 'fire', x: mx, y: my, z: mz, kind: 'spark' });
        if (b.heat >= SPARK.burst) {
          b.heat = 0;
          b.coolUntil = this.time + SPARK.cool;
          w.ev({ t: 'vent', x: mx, y: my, z: mz, block: b });
        }
      } else if (b.type === BT.Mend && tick) {
        let any = false;
        this.forNear(0, mx, mz, MEND.range, (u) => {
          if (u.hp >= u.maxHp || u.rag || Math.abs(u.y - b.y) > 4) return;
          u.hp = Math.min(u.maxHp, u.hp + MEND.hps * MEND.tick);
          any = true;
          w.ev({ t: 'mend', x: u.x, y: u.y + 0.9, z: u.z });
        });
        if (any) b.lit = this.time;
      }
    }
  }

  /**
   * A cairn light has been woken: it lights the ground around it for wards, and guides more islanders in.
   * If it was a drowned light, its share of every raid stays in the sea from now on.
   */
  lightCairn(c: Cairn): void {
    if (c.lit) return;
    const was = c.foe;
    c.lit = true;
    c.foe = false;
    c.progress = 1;
    this.stats.cairns++;
    const w = this.world;
    w.lightDirty = true;
    w.ev({ t: 'cairnLit', id: c.id, x: c.x + 0.5, y: c.y + 2, z: c.z + 0.5, n: was ? 1 : 0 });
    if (was) for (const u of this.units) if (u.alive && u.gloom === c.id) u.burn = true;
    if (this.goal === 'lights' && !this.peaceful && !this.endless && this.state === 'playing' && w.cairns.every((o) => o.lit)) {
      this.state = 'won';
      w.ev({ t: 'won' });
    }
    const cold = w.cairns.filter((o) => !o.lit && !o.foe).length;
    const drowned = w.cairns.filter((o) => o.foe).length;
    const rest = [cold ? `${cold} still cold` : '', drowned ? `${drowned} still drowned` : ''].filter((s) => s).join(', ');
    const where = this.compassOf(colOf(c.x, c.z));
    this.note(`${was ? 'Drowned light' : 'Cairn'} on the ${where} island: yours.${rest ? ` ${rest[0].toUpperCase()}${rest.slice(1)}.` : ' Every light is yours.'}`, 'good');
  }

  /** The kindling ward at work on a cairn, if there is one. */
  kindlerOf(c: Cairn): Block | null {
    const w = this.world;
    for (const id of w.lamps) {
      const b = w.blocks[id]!;
      if (b.type === BT.Kindler && Math.max(Math.abs(b.x - c.x), Math.abs(b.z - c.z)) <= KINDLE.range) return b;
    }
    return null;
  }

  /** A drowned light that is being kindled calls wardens out of the water around it. */
  private rouse(c: Cairn): void {
    if (!c.told) {
      c.told = true;
      c.nextCall = this.time + 6;
      this.note('The drowned light fights back: guard the ward.', 'warn');
    }
    if (this.time < c.nextCall) return;
    c.nextCall = this.time + DROWNED.every;
    let alive = 0;
    for (const u of this.units) if (u.alive && u.gloom === c.id) alive++;
    const kinds: UnitKind[] = [];
    for (let i = 0; i < DROWNED.call; i++) kinds.push('scuttler');
    if (this.day >= 3) kinds.push('scuttler');
    if (this.day >= 5 && this.rng.chance(0.5)) kinds.push('breaker');
    for (const kind of kinds) {
      if (alive >= DROWNED.max) break;
      const cell = this.shoreBy(c);
      if (cell < 0) break;
      this.spawnEnemy(kind, cell).gloom = c.id;
      this.wardens++;
      alive++;
    }
  }

  /** A place at the water's edge of a cairn's skerry where something can come out of the sea. */
  private shoreBy(c: Cairn): number {
    const h = this.terrain.h;
    const cells: number[] = [];
    // (The far skerries are large: the water may be a long way from the light.)
    const far = Math.ceil((this.terrain.isles[c.isle - 1]?.r ?? 9) + 8);
    for (let dz = -far; dz <= far; dz++) {
      for (let dx = -far; dx <= far; dx++) {
        const x = c.x + dx, z = c.z + dz;
        if (x < 1 || z < 1 || x >= MAP - 1 || z >= MAP - 1 || Math.max(Math.abs(dx), Math.abs(dz)) < 3) continue;
        const H = h[colOf(x, z)];
        if ((H === SEA - 1 || H === SEA) && this.nav.standable(x, H, z, true)) cells.push(idx(x, H, z));
      }
    }
    return cells.length ? cells[this.rng.int(0, cells.length - 1)] : -1;
  }

  /** The home shore nearest a cairn: where the raiders of a drowned light come ashore. */
  private shoreFacing(c: Cairn): number {
    let best = -1;
    let bd = 1e9;
    for (const s of this.terrain.shore) {
      const d = ((s % MAP) - c.x) ** 2 + (((s / MAP) | 0) - c.z) ** 2;
      if (d < bd) {
        bd = d;
        best = s;
      }
    }
    return best;
  }

  /** Why no soul can be called out just now, or '' if one can. */
  soulBar(): string {
    if (this.souls <= 0) return this.making.length ? 'No soul is ready yet: the lamp finishes them in the morning.' : 'No soul dances by the lamp. It makes a new one every morning.';
    if (this.crew >= MAX_WORKERS) return `The rock feeds no more than ${MAX_WORKERS} hands.`;
    return '';
  }

  /** How many souls wait by the lamp: the new ones it has made, and the fallen it has made again. */
  soulsReady(): { fresh: number; fallen: number } {
    let fresh = 0, fallen = 0;
    for (const s of this.soulNames) if (s) fallen++; else fresh++;
    return { fresh, fallen };
  }

  /** How far the lamp has got with the new soul it will finish at dawn, 0 to 1 (and 0 while the rock has room for no more). */
  nextSoul(): number {
    if (this.crew + this.souls + this.making.length >= MAX_WORKERS) return 0;
    return Math.max(0, Math.min(1, this.clock / (this.dayLen + NIGHT_LEN)));
  }

  /**
   * Call souls out of the lamp (from the panel a click on the beacon opens): the new ones, the fallen
   * made again, or - with no `which` - every one that is ready. Each walks out of the light
   * empty-handed, with no work yet. How many came.
   */
  callSouls(which?: 'new' | 'fallen'): number {
    if (this.state !== 'playing') return 0;
    let n = 0;
    for (let i = 0; i < this.soulNames.length && this.souls > 0 && this.crew < MAX_WORKERS; ) {
      const whose = this.soulNames[i];
      if (which && (which === 'fallen') !== !!whose) {
        i++;
        continue;
      }
      const u = this.spawnWorker();
      if (!u) break;
      // One of the fallen comes back as who they were. (The name just given goes back for the next new soul.)
      this.soulNames.splice(i, 1);
      if (whose) {
        u.name = whose;
        this.named--;
      }
      this.souls--;
      n++;
      this.stats.revived++;
      this.world.ev({ t: 'revived', id: u.id, x: u.x, y: u.y, z: u.z, n: this.souls });
    }
    return n;
  }

  /** How many cairn lights are burning. */
  litCairns(): number {
    let n = 0;
    for (const c of this.world.cairns) if (c.lit) n++;
    return n;
  }

  /** Loose masonry, boulders and falling logs hurt whoever they land on; a log that comes at a standing tree brings it down. */
  private debrisHits(): void {
    const tp = this.tp;
    const tq = this.tq;
    const e = this.ends;
    const w = this.world;
    for (const d of this.phys.landings) {
      this.phys.read(d, tp, tq);
      w.ev({ t: 'boulder', x: tp.x, y: tp.y, z: tp.z });
      this.forNear(1, tp.x, tp.z, CATAPULT.splash, (u, d2) => {
        if (Math.abs(u.y - tp.y) > 2.5) return;
        const dist = Math.sqrt(d2);
        const f = 1 - dist / CATAPULT.splash;
        const inv = 1 / Math.max(dist, 0.3);
        this.hurt(u, CATAPULT.dmg * (0.35 + 0.65 * f), (u.x - tp.x) * inv * 7, 5, (u.z - tp.z) * inv * 7, true);
      });
    }
    let fell: { n: ResNode; vx: number; vz: number }[] | null = null;
    let landed: Debris[] | null = null;
    for (const d of this.phys.debris) {
      if (d.kind === DK_CHUNK || d.age < 0.1 || d.wet) continue;
      if (d.kind === DK_ROCK) {
        // It was falling, and now it is not: it has struck. (Dealt with after the loop: breaking it changes the list.)
        if (!d.landed && d.pvy < -2.2 && this.phys.velOf(d).y > d.pvy * 0.4) (landed ??= []).push(d);
        continue;
      }
      if (d.kind === DK_LOG) {
        // A log is long: what matters is what its length runs into, not where its middle is.
        const over = d.pvx * d.pvx + d.pvz * d.pvz;
        const v = this.phys.velOf(d);
        const sp = Math.hypot(v.x, v.y, v.z);
        const fells = d.power > 0 && over >= LOG.fell * LOG.fell;
        const hurts = sp >= LOG.hurt && d.hitCd <= 0;
        if (!fells && !hurts) continue;
        this.phys.logEnds(d, e);
        const abx = e.bx - e.ax, aby = e.by - e.ay, abz = e.bz - e.az;
        const flat2 = abx * abx + abz * abz;
        // The point of the log nearest to an upright thing standing at (x, z), as a share of its length.
        const along = (x: number, z: number): number => (flat2 > 1e-6 ? clamp(((x - e.ax) * abx + (z - e.az) * abz) / flat2, 0, 1) : 0.5);
        if (fells) {
          const x0 = Math.floor(Math.min(e.ax, e.bx) - 0.9), x1 = Math.floor(Math.max(e.ax, e.bx) + 0.9);
          const z0 = Math.floor(Math.min(e.az, e.bz) - 0.9), z1 = Math.floor(Math.max(e.az, e.bz) + 0.9);
          const reach = LOG.r + TREE_BODY.r + 0.14;
          for (let z = z0; z <= z1; z++) {
            for (let x = x0; x <= x1; x++) {
              const n = w.nodeAtCol(x, z);
              if (!n || !n.alive || n.kind !== 'tree') continue;
              const cx = n.x + 0.5, cz = n.z + 0.5;
              const t = along(cx, cz);
              const px = e.ax + abx * t, py = e.ay + aby * t, pz = e.az + abz * t;
              if (py < n.y - 0.3 || py > n.y + TREE_BODY.h + 0.3) continue;
              if ((cx - px) * (cx - px) + (cz - pz) * (cz - pz) > reach * reach) continue;
              // It has to be coming at the trunk, not rolling away from it.
              if (d.pvx * (cx - px) + d.pvz * (cz - pz) <= 0) continue;
              if (d.power <= 0) continue;
              if (!fell) fell = [];
              if (fell.some((f) => f.n === n)) continue;
              fell.push({ n, vx: d.pvx, vz: d.pvz });
              d.power--; // it has done what it can
            }
          }
        }
        if (hurts) {
          const mx = (e.ax + e.bx) * 0.5, mz = (e.az + e.bz) * 0.5;
          // Everybody it rolls into goes down, not only the first of them.
          for (let team = 0; team < 2; team++) {
            this.forNear(team, mx, mz, LOG.half + LOG.r + 1, (u) => {
              if (u.rag || !u.alive || d.hitCd > 0 || u.spawnT > 0.3) return;
              const def = UNITS[u.kind];
              const t = along(u.x, u.z);
              const px = e.ax + abx * t, py = e.ay + aby * t, pz = e.az + abz * t;
              const r = LOG.r + def.radius;
              if ((u.x - px) * (u.x - px) + (u.z - pz) * (u.z - pz) > r * r) return;
              if (Math.abs(py - (u.y + def.height * 0.5)) > def.height * 0.5 + LOG.r) return;
              this.hurt(u, (sp - 2.4) * 1.6, v.x * 0.6, 2.5, v.z * 0.6, true);
              // What is too heavy to be knocked over is not struck again at once.
              if (u.alive && !u.rag) d.hitCd = 0.5;
            });
          }
        }
        continue;
      }
      if (d.hitCd > 0) continue;
      const v = this.phys.velOf(d);
      const sp = Math.hypot(v.x, v.y, v.z);
      if (sp < 3.4) continue;
      const vx = v.x, vz = v.z;
      this.phys.read(d, tp, tq);
      const px = tp.x, py = tp.y, pz = tp.z;
      const reach = 0.62;
      const weight = d.kind === DK_BOULDER ? 9 : d.type === BT.Stone ? 6 : 2.6;
      for (let team = d.kind === DK_BOULDER ? 1 : 0; team < 2; team++) {
        this.forNear(team, px, pz, reach + 0.6, (u, d2) => {
          if (u.rag || d.hitCd > 0) return;
          const def = UNITS[u.kind];
          if (d2 > (reach + def.radius) * (reach + def.radius)) return;
          const dy = py - (u.y + def.height * 0.5);
          if (Math.abs(dy) > def.height * 0.5 + 0.55) return;
          this.hurt(u, (sp - 2.4) * weight, vx * 0.5, 2.5, vz * 0.5, sp > 5.5);
          d.hitCd = 0.5;
        });
      }
    }
    if (fell) for (const f of fell) if (f.n.alive) this.fellTree(f.n, f.vx, f.vz, false);
    if (landed) for (const d of landed) if (!d.dead) this.rockLanded(d, -d.pvy);
  }

  /**
   * A tree comes down, and falls apart into its logs: bodies of their own, which lie where they come to
   * rest until someone carries them off. Felled with the axe, the trunk stands for a moment as three logs
   * on end and goes over away from the cut - into the next tree, if one is in the way, and that one comes
   * down too: each log of the falling trunk can bring down one tree. A tree brought down like that has
   * less far to fall: its logs drop where it stood, and bring down nothing more.
   */
  fellTree(n: ResNode, dx: number, dz: number, byAxe: boolean): void {
    const w = this.world;
    const len = Math.hypot(dx, dz) || 1;
    const ux = dx / len, uz = dz / len;
    w.removeNode(n, dx, dz);
    this.stats.felled++;
    const cx = n.x + 0.5, cz = n.z + 0.5;
    for (let i = 0; i < TREE.logs; i++) {
      if (this.phys.kept >= MAX_KEPT + 40) break;
      if (byAxe) {
        // On end, one on the other; the higher, the harder it is pushed, so that the whole trunk goes over one way.
        // Each is also set turning the way it falls - the lowest most of all, or it would be left standing like a stump.
        const push = 0.9 + i * 0.75;
        const tip = 1.75 - i * 0.25;
        const log = this.phys.spawnLog(cx, n.y + LOG.half + 0.02 + i * (LOG.half * 2 + 0.02), cz, ux * push, 0, uz * push, true, n.seed + i * 0.31, uz * tip, -ux * tip);
        log.power = 1;
        if (n.wanted) this.wantPiece(log, true); // felled to order: the logs are fetched first, too
      } else {
        // Lying across the way it was pushed, in a low stack that rolls apart.
        const push = Math.min(1.4, len * 0.35);
        const log = this.phys.spawnLog(cx + ux * 0.12 * i, n.y + LOG.r + 0.04 + i * (LOG.r * 2 + 0.04), cz + uz * 0.12 * i, ux * push, 0, uz * push, false, n.seed + i * 0.31);
        if (n.wanted) this.wantPiece(log, true);
      }
    }
    w.ev({ t: 'treeFall', x: cx, y: n.y, z: cz, a: ux, b: uz, n: byAxe ? 1 : 0 });
    // The wood comes back, in time - a long time.
    this.regrowLater(n);
  }

  /** A sapling, or a new stand of flax, comes up where this one stood (or near it) when its time has come. */
  private regrowLater(n: ResNode): void {
    if (n.kind !== 'tree' && n.kind !== 'flax') return;
    const [least, spread] = REGROW[n.kind];
    const w = this.world;
    w.regrow.push({ x: n.x, z: n.z, at: this.time + least + this.rand() * spread, kind: n.kind });
    w.regrow.sort((a, b) => a.at - b.at);
  }

  /**
   * The ground has been dug from under whatever stood on this column: a tree goes over, a boulder or an
   * outcrop falls into the hole (and may break), flax is left lying as cut flax, and a blueprint that
   * stood there is given up. (fromX, fromZ) is where the digger stands; things fall away from there.
   */
  undermined(x: number, z: number, fromX: number, fromZ: number): void {
    const w = this.world;
    const n = w.nodeAtCol(x, z);
    if (n) {
      const dx = n.x + 0.5 - fromX, dz = n.z + 0.5 - fromZ;
      if (n.kind === 'tree') this.fellTree(n, dx, dz, true);
      else if (n.kind === 'flax') this.uproot(n);
      else this.rockFall(n, dx, dz);
    }
    const y = this.terrain.h[colOf(x, z)] + 1;
    const b = w.blockAt(x, y, z);
    if (b && !b.built && b.y === y) {
      w.removeBlock(b, 'cancel');
      this.note('Plan dropped: the ground under it was dug away.', 'info');
    }
  }

  /** A stand of flax comes out of the ground - dug up, or built over: what it bore lies there as cut flax. */
  uproot(n: ResNode): void {
    if (!n.alive || n.kind !== 'flax') return;
    const w = this.world;
    const worth = Math.max(1, Math.round(n.amount * NODE_YIELD.flax));
    w.removeNode(n);
    this.dropLoose(n.x, this.terrain.h[colOf(n.x, n.z)], n.z, 'flax', worth);
    this.regrowLater(n);
  }

  /** A boulder (or an outcrop of ore or brimglass) loses its footing: it drops into the hole as a body of its own. */
  private rockFall(n: ResNode, dx: number, dz: number): void {
    const w = this.world;
    const res = NODE_RES[n.kind];
    const worth = Math.max(1, Math.round(n.amount * NODE_YIELD[n.kind]));
    const len = Math.hypot(dx, dz) || 1;
    w.removeNode(n, dx, dz);
    const tint = n.kind === 'ore' ? 2 : n.kind === 'brim' ? 5 : 0;
    // The less there is left of it, the smaller it is.
    const r = ROCKFALL.r * (0.72 + 0.28 * Math.min(1, n.amount / Math.max(1, n.max)));
    const rock = this.phys.spawnRock(n.x + 0.5, n.y + r + 0.04, n.z + 0.5, (dx / len) * 0.5, 0, (dz / len) * 0.5, r, res, worth, tint, n.seed);
    if (n.wanted) this.wantPiece(rock, true);
    w.ev({ t: 'rockFall', x: n.x + 0.5, y: n.y, z: n.z + 0.5, n: tint });
  }

  /**
   * A falling rock has struck the ground. The harder it lands, the likelier it breaks: into two or three
   * pieces that share what it was worth, and that do not break again.
   */
  private rockLanded(d: Debris, speed: number): void {
    d.landed = true;
    this.phys.read(d, this.tp, this.tq);
    const x = this.tp.x, y = this.tp.y, z = this.tp.z;
    const w = this.world;
    // What it lands on gets the weight of it.
    for (let team = 0; team < 2; team++) {
      this.forNear(team, x, z, d.size + 0.7, (u, d2) => {
        if (u.rag || !u.alive) return;
        const def = UNITS[u.kind];
        if (d2 > (d.size + def.radius) * (d.size + def.radius) || Math.abs(y - (u.y + def.height * 0.5)) > def.height * 0.5 + d.size) return;
        this.hurt(u, speed * 7, 0, 2, 0, true);
      });
    }
    // A drop of one cell is about 4.4 m/s; every cell more adds some two.
    const chance = ROCKFALL.split + Math.max(0, (speed - 4.6) / 2) * ROCKFALL.deeper;
    if (d.worth < ROCKFALL.least * 2 || this.rand() >= chance) {
      w.ev({ t: 'rockLand', x, y, z, n: 0 });
      return;
    }
    const pieces = d.worth >= ROCKFALL.least * 3 && this.rand() < 0.6 ? ROCKFALL.pieces : 2;
    const res = d.res!;
    const r = d.size * (pieces === 2 ? 0.76 : 0.66);
    let left = d.worth;
    const turn = this.rand() * Math.PI * 2;
    for (let i = 0; i < pieces; i++) {
      // (Whole loads: a piece is carried off a load at a time.)
      const share = i === pieces - 1 ? left : Math.min(left - (pieces - 1 - i) * LOAD, Math.max(LOAD, Math.round(((d.worth / pieces) * (0.8 + this.rand() * 0.4)) / LOAD) * LOAD));
      left -= share;
      const a = turn + (i / pieces) * Math.PI * 2;
      const p = this.phys.spawnRock(x + Math.cos(a) * r * 0.55, y + 0.05, z + Math.sin(a) * r * 0.55, Math.cos(a) * 1.5, 1.6 + this.rand() * 0.8, Math.sin(a) * 1.5, r, res, share, d.tint, this.rand());
      p.landed = true;
      if (d.wanted) this.wantPiece(p, true);
    }
    this.phys.spawnChunks(x, y, z, 6, 2.8, d.tint, 0.11);
    this.phys.take(d);
    w.ev({ t: 'rockLand', x, y, z, n: pieces });
  }

  /** With more fallen blocks and logs lying about than the island can keep track of, the oldest are swept into heaps. */
  private sweepKept(): void {
    if (this.phys.kept <= MAX_KEPT) return;
    const list = this.phys.debris.filter((d) => d.keep && d.rest > 3 && !d.claim).sort((a, b) => a.id - b.id);
    for (const d of list) {
      if (this.phys.kept <= MAX_KEPT) break;
      this.phys.read(d, this.tp, this.tq);
      const kind = d.res!;
      this.phys.take(d);
      const x = clamp(Math.floor(this.tp.x), 1, MAP - 2), z = clamp(Math.floor(this.tp.z), 1, MAP - 2);
      const y = Math.max(1, Math.round(this.tp.y - 0.4));
      // (Straight onto a heap: `dropLoose` would only make a body of a log again.)
      const c = this.nav.standable(x, y, z) ? idx(x, y, z) : this.nav.nearestStandable(x, y, z, 5);
      if (c >= 0) w_add(this.world, c, kind);
    }
  }

  // ---- loose pieces where something is built ---------------------------------------------------

  /**
   * A piece has just been built. Whatever lay loose where it now stands - the timbers of the gate
   * that stood there before, a stone knocked out of the wall, a log - is set down on open ground
   * beside it: nothing is built through what lies there.
   */
  private clearSite(b: Block): void {
    const ph = this.phys;
    if (ph.kept === 0) return;
    const [ex, ey, ez] = extent(b.type, b.dir);
    // A gate or a door is cleared with its doorway: the cell before it and the cell behind it.
    const way = isGate(b.type) ? 1 : 0;
    const wx = b.dir & 1 ? way : 0, wz = b.dir & 1 ? 0 : way;
    let inWay: Debris[] | null = null;
    for (const d of ph.debris) {
      if (d.keep && !d.dead && ph.reach(d, b.x - wx, b.y, b.z - wz, b.x + ex + wx, b.y + ey, b.z + ez + wz) > SITE.slack) (inWay ??= []).push(d);
    }
    if (inWay) this.setAside(inWay);
  }

  /**
   * A hold taken up from a save: a loose piece that lies inside something built - as one could, in a
   * hold saved before such pieces were set aside - is set down beside it now. Says how many.
   */
  tidyLoose(): number {
    const ph = this.phys, w = this.world;
    if (ph.kept === 0) return 0;
    const r = ROOM, box = SOLID;
    let inWay: Debris[] | null = null;
    for (const d of ph.debris) {
      if (!d.keep || d.dead) continue;
      ph.bounds(d, r);
      let inside = false;
      for (let y = Math.floor(r.y - r.hy); y <= Math.floor(r.y + r.hy) && !inside; y++) {
        for (let z = Math.floor(r.z - r.hz); z <= Math.floor(r.z + r.hz) && !inside; z++) {
          for (let x = Math.floor(r.x - r.hx); x <= Math.floor(r.x + r.hx) && !inside; x++) {
            const b = w.blockAt(x, y, z);
            if (!b || !b.built || !ph.blockBox(b, box)) continue;
            inside = ph.reach(d, box.x - box.hx, box.y - box.hy, box.z - box.hz, box.x + box.hx, box.y + box.hy, box.z + box.hz) > SITE.deep;
          }
        }
      }
      if (inside) (inWay ??= []).push(d);
    }
    if (inWay) this.setAside(inWay);
    return inWay ? inWay.length : 0;
  }

  /** Is this cell on the way in or out of a gate or a door, built or planned: one of the two cells straight before it or behind it? Nothing is set down there. */
  private inDoorway(x: number, y: number, z: number): boolean {
    for (let s = 0; s < 4; s++) {
      for (let k = 1; k <= SITE.way; k++) {
        const b = this.world.blockAt(x + DIR4X[s] * k, y, z + DIR4Z[s] * k);
        // (A gate that lies along x is gone through along z, and the other way about.)
        if (b && isGate(b.type) && (b.dir & 1) !== (s & 1)) return true;
      }
    }
    return false;
  }

  /**
   * Set loose pieces down on open ground near where they lie, as a builder clearing a site would:
   * each on the nearest free place at its own level or below (one step up if there is no other),
   * out of every doorway, and not on anything else that lies about.
   */
  private setAside(list: Debris[]): void {
    const ph = this.phys, w = this.world, t = this.terrain;
    const r = ROOM;
    const taken = new Set<number>();
    const take = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): void => {
      for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) if (w.inGrid(x, y, z)) taken.add(idx(x, y, z));
    };
    for (const d of ph.debris) {
      if (!d.keep || d.dead || list.includes(d)) continue;
      ph.bounds(d, r);
      take(Math.floor(r.x - r.hx + 0.15), Math.floor(r.y - r.hy + 0.15), Math.floor(r.z - r.hz + 0.15), Math.floor(r.x + r.hx - 0.15), Math.floor(r.y + r.hy - 0.15), Math.floor(r.z + r.hz - 0.15));
    }
    for (const q of w.loose.values()) taken.add(idx(q.x, q.y, q.z));
    const free = (x: number, y: number, z: number): boolean => {
      if (x < 1 || z < 1 || x >= MAP - 1 || z >= MAP - 1 || y < 1 || y >= MAXY - 1) return false;
      const c = colOf(x, z), i = idx(x, y, z);
      if (t.ground(x, y, z) || w.flags[i] !== 0 || w.cellBlock[i] !== 0 || taken.has(i)) return false;
      if (w.colBlocked[c] && y >= t.h[c]) return false; // a tree or a boulder stands there
      if (t.sea[c] && y < SEA) return false; // not into the water
      return !this.inDoorway(x, y, z);
    };
    const held = (x: number, y: number, z: number): boolean => t.ground(x, y - 1, z) || (w.flags[idx(x, y - 1, z)] & F_SUPPORT) !== 0;
    for (const d of list) {
      ph.bounds(d, r);
      const px = r.x, pz = r.z;
      const level = Math.round(r.y - r.hy);
      // What it needs: a block one cell; a rock as many as it is wide; a log two in a row, either way.
      const log = d.kind === DK_LOG;
      const wide = log ? 1 : Math.max(1, Math.ceil(d.size * 2 - 0.2));
      const high = log ? 1 : wide;
      const lays: (readonly [number, number])[] = log ? [[2, 1], [1, 2]] : [[wide, wide]];
      const fits = (x: number, y: number, z: number, nx: number, nz: number): boolean => {
        for (let dy = 0; dy < high; dy++) for (let dz = 0; dz < nz; dz++) for (let dx = 0; dx < nx; dx++) if (!free(x + dx, y + dy, z + dz)) return false;
        return true;
      };
      const rests = (x: number, y: number, z: number, nx: number, nz: number): boolean => {
        for (let dz = 0; dz < nz; dz++) for (let dx = 0; dx < nx; dx++) if (!held(x + dx, y, z + dz)) return false;
        return true;
      };
      let best = Infinity, bx = 0, by = 0, bz = 0, bnx = 1, bnz = 1;
      for (const reach of [SITE.reach, SITE.far]) {
        const cx = Math.floor(px), cz = Math.floor(pz);
        for (let z = cz - reach; z <= cz + reach; z++) {
          for (let x = cx - reach; x <= cx + reach; x++) {
            for (const [nx, nz] of lays) {
              // Down from its own level to the first thing that carries it; failing that, one step up.
              let y = level;
              let ok = false;
              if (fits(x, y, z, nx, nz)) {
                for (let n = 0; n <= SITE.drop; n++, y--) {
                  if (rests(x, y, z, nx, nz)) {
                    ok = true;
                    break;
                  }
                  if (!fits(x, y - 1, z, nx, nz)) break;
                }
              } else if (fits(x, level + 1, z, nx, nz) && rests(x, level + 1, z, nx, nz)) {
                y = level + 1;
                ok = true;
              }
              if (!ok) continue;
              const ddx = x + nx * 0.5 - px, ddz = z + nz * 0.5 - pz;
              const cost = ddx * ddx + ddz * ddz + (y > level ? 2.5 : (level - y) * 0.6);
              if (cost < best) {
                best = cost;
                bx = x; by = y; bz = z; bnx = nx; bnz = nz;
              }
            }
          }
        }
        if (best < Infinity) break;
      }
      // (With nowhere to put it - walled in on every side - it stays where it is.)
      if (best === Infinity) continue;
      const turn = (d.seed * 61.7) % 1 < 0.5 ? -1 : 1;
      if (log) ph.setDown(d, bx + bnx * 0.5, by + LOG.r + 0.02, bz + bnz * 0.5, bnz === 2 ? 1 : 0);
      else ph.setDown(d, bx + bnx * 0.5, by + d.size + 0.02, bz + bnz * 0.5, turn * (SITE.turn + SITE.more * ((d.seed * 17.3) % 1)));
      d.badUntil = 0;
      take(bx, by, bz, bx + bnx - 1, by + high - 1, bz + bnz - 1);
    }
  }

  // ---- collapse -------------------------------------------------------------------------------

  private collapse(): void {
    const gone = this.world.findUnsupported();
    if (gone.length === 0) return;
    let sx = 0, sy = 0, sz = 0;
    for (const b of gone) {
      sx += b.x + 0.5;
      sy += b.y + 0.5;
      sz += b.z + 0.5;
      if (b.type === BT.Keg) {
        this.world.removeBlock(b, 'vanish');
        this.blasts.push({ x: b.x + 0.5, y: b.y + 0.5, z: b.z + 0.5 });
      } else this.world.removeBlock(b, 'debris');
    }
    this.stats.collapsed += gone.length;
    const n = gone.length;
    this.world.ev({ t: 'collapse', x: sx / n, y: sy / n, z: sz / n, n });
  }

  // ---- night raids ----------------------------------------------------------------------------

  private compassOf(col: number): string {
    const dx = (col % MAP) - MAP / 2;
    const dz = ((col / MAP) | 0) - MAP / 2;
    const bearing = Math.atan2(dx, -dz);
    return COMPASS[Math.round((bearing / (Math.PI * 2)) * 8 + 8) % 8];
  }

  private tipWalls = false;
  private tipArm = false;
  private batV = -1;
  private batCells: number[] = [];

  /** Cells on top of the walls around the beacon from which an archer looks out over a drop. */
  battlements(): number[] {
    const w = this.world;
    if (this.batV === w.navVersion) return this.batCells;
    this.batV = w.navVersion;
    const out: number[] = [];
    const bc = w.beacon;
    const h = this.terrain.h;
    const drop = (x: number, y: number, z: number): boolean => !w.opaque(x, y, z) && !w.opaque(x, y - 1, z) && !w.opaque(x, y - 2, z);
    for (const id of w.structs) {
      const b = w.blocks[id]!;
      const dx = b.x + 0.5 - (bc.x + BEACON.half);
      const dz = b.z + 0.5 - (bc.z + BEACON.half);
      const d2 = dx * dx + dz * dz;
      if (d2 > 400 || d2 < 4) continue;
      const y = b.y + 1;
      if (y - h[colOf(b.x, b.z)] < 2) continue;
      if (!this.nav.standable(b.x, y, b.z)) continue;
      // Away from the beacon the ground has to fall off, or there is nothing to see from here.
      const alongX = Math.abs(dx) >= Math.abs(dz);
      let view = alongX ? drop(b.x + Math.sign(dx), y, b.z) : drop(b.x, y, b.z + Math.sign(dz));
      if (!view && Math.abs(Math.abs(dx) - Math.abs(dz)) < 1.5) {
        view = alongX ? drop(b.x, y, b.z + Math.sign(dz)) : drop(b.x + Math.sign(dx), y, b.z);
      }
      if (view) out.push(idx(b.x, y, b.z));
    }
    this.batCells = out;
    return out;
  }

  /** A free place on the walls for an archer, on the side where the raid lands. -1 if there is none to reach. */
  pickBattlement(u: Unit): number {
    const all = this.battlements();
    if (all.length === 0) return -1;
    const taken = new Set<number>();
    for (const o of this.units) {
      if (o !== u && o.alive && o.team === 0 && o.role === 'archer' && o.station >= 0) taken.add(o.station);
    }
    let free = all.filter((c) => !taken.has(c));
    if (free.length === 0) return -1;
    // Keep a cell between archers where there is room: one ball of tar should not catch two.
    const apart = free.filter((c) => {
      const x = cellX(c), z = cellZ(c);
      for (const t of taken) if (Math.abs(cellX(t) - x) <= 1 && Math.abs(cellZ(t) - z) <= 1) return false;
      return true;
    });
    if (apart.length) free = apart;
    const anywhere = free;
    if (this.landing.length) {
      // Each archer takes one of the landing sites, so every threatened side gets its share.
      const s = this.landing[u.id % this.landing.length];
      const sx = s % MAP, sz = (s / MAP) | 0;
      free = free
        .map((c) => [c, Math.hypot(sx - cellX(c), sz - cellZ(c))] as const)
        .sort((p, q) => p[1] - q[1])
        .slice(0, 6)
        .map((e) => e[0]);
    } else if (free.length > 24) {
      const step = free.length / 24;
      free = Array.from({ length: 24 }, (_, i) => free[Math.floor(i * step)]);
    }
    if (free.includes(u.station)) return u.station;
    let path = this.nav.findPath(u.cell, free, 5000);
    // No way up on that side (a wall walk cut by a tower or a machine, a flight of stairs down): any
    // wall top that can be reached is better than the ground.
    if (!path && anywhere.length > free.length) {
      if (anywhere.includes(u.station)) return u.station;
      path = this.nav.findPath(u.cell, anywhere, 8000);
    }
    if (!path) return -1;
    return path.length ? path[path.length - 1] : u.cell;
  }

  /** What will come ashore on night n. */
  // ---- raiders filling their way through ------------------------------------------------------

  private lastFill = -10;

  /**
   * Is the way through known for a raider that the cost field does not reach? 2: yes, as far as there
   * is one; 1: it is being worked out - wait; 0: there is nothing to work out.
   */
  fillReady(e: Unit): number {
    const nav = this.nav;
    const w = this.world;
    // (The way through is worked out from where the tide's own field reaches: that one first.)
    if (nav.eVersion !== w.navVersion) return 1;
    if (nav.fillCovers(e.cell)) return 2;
    if (this.time - this.lastFill < 0.5) return 1;
    this.lastFill = this.time;
    let x0 = MAP, z0 = MAP, x1 = -1, z1 = -1;
    for (const u of this.units) {
      if (!u.alive || u.team !== 1 || u.gloom || u.rag || nav.eDist[u.cell] < Infinity) continue;
      const x = cellX(u.cell), z = cellZ(u.cell);
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (z < z0) z0 = z;
      if (z > z1) z1 = z;
    }
    if (x1 < 0) return 0;
    nav.buildFillField(x0 - SIEGE.pad, z0 - SIEGE.pad, x1 + SIEGE.pad, z1 + SIEGE.pad);
    return nav.fillCovers(e.cell) ? 2 : 0;
  }

  /** The columns of the way through ahead of a cell (as far as it is known): where no cube is taken from. */
  fillAhead(cell: number): Set<number> {
    const nav = this.nav;
    const out = new Set<number>();
    for (let i = 0; i < 48; i++) {
      const f = nav.fillStep(cell);
      if (!f) break;
      cell = f.to;
      out.add(colOf(cellX(cell), cellZ(cell)));
    }
    return out;
  }

  /** Roofs with nothing to hold them: the top cell of the hollow under each, and when it comes down. */
  readonly loose = new Map<number, number>();
  private creakT = 0;
  private readonly roofScratch: number[] = [];

  /**
   * Mined-out roofs: look at those near where something changed; one with nothing to hold it starts
   * to creak, and comes down when its time is up - unless it has been propped by then.
   */
  private tickRoofs(dt: number): void {
    const w = this.world;
    const t = this.terrain;
    const s = MINE.span;
    if (w.roofTouched.length) {
      const seen = new Set<number>();
      const tops = this.roofScratch;
      for (const c of w.roofTouched.splice(0, w.roofTouched.length)) {
        const cx = c % MAP, cz = (c / MAP) | 0;
        for (let dz = -s; dz <= s; dz++) {
          for (let dx = -s; dx <= s; dx++) {
            const x = cx + dx, z = cz + dz;
            if (x < 1 || z < 1 || x >= MAP - 1 || z >= MAP - 1) continue;
            const n = z * MAP + x;
            if (seen.has(n) || !t.caveN[n]) continue;
            seen.add(n);
            tops.length = 0;
            w.roofsOf(n, tops);
            for (const cell of tops) {
              if (w.roofHeld(x, cellY(cell), z)) this.loose.delete(cell);
              else if (!this.loose.has(cell)) {
                this.loose.set(cell, this.time + MINE.creak);
                w.ev({ t: 'roofLoose', x: x + 0.5, y: cellY(cell) + 1, z: z + 0.5 });
              }
            }
          }
        }
      }
    }
    if (!this.loose.size) return;
    this.creakT += dt;
    const creak = this.creakT >= 1.1;
    if (creak) this.creakT = 0;
    let said = 0;
    const due: number[] = [];
    for (const [cell, at] of this.loose) {
      const x = cellX(cell), y = cellY(cell), z = cellZ(cell);
      // Still a roofed hollow, and still nothing holding it?
      if (!t.cave[cell] || t.cave[cell + MAP * MAP] || y >= t.h[colOf(x, z)] - 1 || w.roofHeld(x, y, z)) {
        this.loose.delete(cell);
        continue;
      }
      if (this.time < at) {
        // The nearer its time, the more it sheds.
        if (creak && said < 10 && this.rand() < 0.45 + 0.55 * (1 - (at - this.time) / MINE.creak)) {
          said++;
          w.ev({ t: 'creak', x: x + 0.5, y: y + 1, z: z + 0.5, n: at - this.time < MINE.creak * 0.35 ? 1 : 0 });
        }
        continue;
      }
      due.push(cell);
    }
    if (!due.length) return;
    // One at a time, the middle of the patch first: what has come down holds up what is next to it.
    let worst = due[0], most = -1;
    for (const cell of due) {
      const x = cellX(cell), y = cellY(cell), z = cellZ(cell);
      let near = 0;
      for (let dz = -s; dz <= s; dz++) for (let dx = -s; dx <= s; dx++) if (this.loose.has(idx(x + dx, y, z + dz))) near++;
      if (near > most) {
        most = near;
        worst = cell;
      }
    }
    this.loose.delete(worst);
    this.caveIn(worst);
  }

  /** A roof comes down on whoever is under it. */
  private caveIn(cell: number): void {
    const w = this.world;
    const x = cellX(cell), yT = cellY(cell), z = cellZ(cell);
    const under: Unit[] = [];
    for (const u of this.units) {
      if (!u.alive || u.rag) continue;
      const uy = cellY(u.cell);
      if (cellX(u.cell) === x && cellZ(u.cell) === z && uy <= yT && this.terrain.cave[idx(x, uy, z)]) under.push(u);
    }
    const n = w.caveIn(cell);
    if (!n) return;
    this.stats.caved++;
    for (const u of under) {
      // Thrown clear into what is still open beside it; with nowhere to go, it is buried.
      const out = this.nav.nearestStandable(x, cellY(u.cell), z, 3, u.team === 1);
      if (out < 0) {
        this.hurt(u, 9999, 0, 0, 0, false, true);
        continue;
      }
      u.cell = out;
      u.x = cellX(out) + 0.5;
      u.z = cellZ(out) + 0.5;
      u.y = this.nav.footY(out, u.x, u.z);
      u.path = null;
      u.seg = null;
      this.hurt(u, MINE.hurt, u.x - (x + 0.5), 0, u.z - (z + 0.5), false, true);
      if (u.alive) u.stun = Math.max(u.stun, 1.5);
    }
    // What stood on the ground over it goes down with it.
    this.undermined(x, z, x + 0.5, z + 0.5);
  }

  /** Columns the raiders have raised: their causeways. No cube is taken out of one. (Forgotten at dawn.) */
  readonly causeway = new Set<number>();

  /** May a raider standing at the level `ey` take a cube out of this column? Bare ground, level with it or one above, no causeway, and not where it would leave a step of two for those who come after. */
  cubeOk(c: number, ey: number, not: Set<number>): boolean {
    const w = this.world;
    const t = this.terrain;
    const h = t.h;
    const sx = c % MAP, sz = (c / MAP) | 0;
    if (sx < 2 || sz < 2 || sx >= MAP - 2 || sz >= MAP - 2) return false;
    const H = h[c];
    if (not.has(c) || this.causeway.has(c) || (H !== ey && H !== ey + 1)) return false;
    if (w.colBlocked[c] || w.colTop[c] || w.cellBlock[idx(sx, H, sz)] || t.caveN[c] || !w.canDig(sx, sz) || (t.sea[c] && H <= SEA)) return false;
    for (let d = 0; d < 4; d++) if (h[colOf(sx + DIR4X[d], sz + DIR4Z[d])] === H + 1) return false;
    return true;
  }

  /** The column a raider standing in `cell` could take a cube out of (none of the columns in `not`), or -1. */
  cubeSourceAt(cell: number, not: Set<number>): number {
    const ex = cellX(cell), ey = cellY(cell), ez = cellZ(cell);
    let best = -1, bestScore = -1;
    for (let k = 0; k < 8; k++) {
      const c = colOf(ex + ROUND_X[k], ez + ROUND_Z[k]);
      if (!this.cubeOk(c, ey, not)) continue;
      const score = (this.terrain.h[c] - ey) * 10 + hash2(c % MAP, (c / MAP) | 0, cell);
      if (score > bestScore) {
        bestScore = score;
        best = c;
      }
    }
    return best;
  }

  /**
   * For a raider at the head of the causeway with no cube in hand: the way to where the ground gives
   * one (empty: right where it stands), with the column to take it from in `e.src`. Null: enough of
   * them are carrying already - wait. False: the ground near gives none at all.
   */
  cubeWay(e: Unit): number[] | null | false {
    let busy = 0;
    for (const u of this.units) if (u.alive && u.team === 1 && u !== e && (u.cube || u.path)) busy++;
    if (busy >= SIEGE.hands) return null;
    // Not out of the way ahead, nor from under its own feet.
    const not = this.fillAhead(e.cell);
    not.add(colOf(cellX(e.cell), cellZ(e.cell)));
    const way = this.nav.fetchWay(e.cell, (c) => this.cubeSourceAt(c, not) >= 0, SIEGE.fetch);
    if (!way) return false;
    e.src = this.cubeSourceAt(way.length ? way[way.length - 1] : e.cell, not);
    return way;
  }

  /** A raider takes a cube out of the ground. */
  raiderDig(e: Unit, col: number): boolean {
    const x = col % MAP, z = (col / MAP) | 0;
    if (this.world.dig(x, z) < 0) return false;
    this.stats.moved++;
    this.world.ev({ t: 'raiderDig', id: e.id, x: x + 0.5, y: this.terrain.h[col], z: z + 0.5 });
    return true;
  }

  /** A raider sets its cube down on a column: the ground there comes up by one. */
  raiderFill(e: Unit, x: number, z: number): boolean {
    const w = this.world;
    const c = colOf(x, z);
    if (w.colBlocked[c] || w.colTop[c] || w.cellBlock[idx(x, this.terrain.h[c], z)]) return false;
    w.fillAt(x, z);
    this.causeway.add(c);
    w.ev({ t: 'raiderFill', id: e.id, x: x + 0.5, y: this.terrain.h[c], z: z + 0.5 });
    return true;
  }

  raidPlan(n: number): Record<UnitKind, number> {
    // A maw comes with every medal night and on no other: one for bronze, two for silver, three for gold.
    // (Capture the lights: one, every seventh night - and there the raids stop growing after a while, for
    // that game ends when the lights are lit, not when the nights are counted.)
    const maw = n % MEDALS[0] === 0 ? (this.goal === 'lights' ? 1 : n / MEDALS[0]) : 0;
    if (this.goal === 'lights' && n > RAID_CAP) n = RAID_CAP;
    // The first night is quiet: the hold begins with nothing but the beacon and three hands. What comes
    // after grows slowly - the nights are there to be built for, not to be raced against - and no faster
    // than the crew does, a hand a day. Up to the bronze night it climbs night by night; from there to
    // gold one more scuttler comes each night, and one more breaker and lobber every fourth.
    const early = Math.min(n, MEDALS[0]);
    const late = Math.max(0, n - MEDALS[0]);
    return {
      worker: 0,
      scuttler: n >= 2 ? 2 * (early - 1) + late : 0,
      breaker: n >= 4 ? ((early - 2) >> 1) + (late >> 2) : 0,
      lobber: n >= 5 ? ((early - 3) >> 1) + (late >> 2) : 0,
      maw,
    };
  }

  private planRaid(): void {
    const n = this.day;
    const shore = this.terrain.shore;
    if (shore.length === 0) return;
    const want = clamp(1 + ((n - 1) >> 1), 1, 4);
    const sites: number[] = [];
    const angle = (c: number): number => Math.atan2(((c / MAP) | 0) - MAP / 2, (c % MAP) - MAP / 2);
    for (let tries = 0; sites.length < want && tries < 600; tries++) {
      const c = shore[this.rng.int(0, shore.length - 1)];
      const a = angle(c);
      let ok = true;
      for (const s of sites) {
        let d = Math.abs(angle(s) - a);
        if (d > Math.PI) d = Math.PI * 2 - d;
        if (d < 0.9) ok = false;
      }
      if (ok) sites.push(c);
    }
    const plan = this.raidPlan(n);
    const list: UnitKind[] = [];
    for (let i = 0; i < plan.scuttler; i++) list.push('scuttler');
    for (let i = 0; i < plan.breaker; i++) list.splice(this.rng.int(Math.min(3, list.length), list.length), 0, 'breaker');
    for (let i = 0; i < plan.lobber; i++) list.splice(this.rng.int(Math.min(5, list.length), list.length), 0, 'lobber');
    for (let i = 0; i < plan.maw; i++) list.push('maw');
    // One in every ten comes from each drowned light, ashore where the home island faces it - for as long
    // as it burns. A light that has been kindled clean keeps its share of the raid in the sea.
    const lights = this.world.cairns.filter((c) => c.foe0);
    const sending = new Map<Cairn, number>();
    const window = NIGHT_LEN * 0.5;
    this.spawnQueue = [];
    for (let i = 0; i < list.length; i++) {
      const kind = list[i];
      let site = sites[i % sites.length];
      const slot = kind === 'maw' ? 0 : i % 10;
      const light = slot >= 6 ? lights[slot - 6] : undefined;
      if (light) {
        if (!light.foe) continue;
        let s = sending.get(light);
        if (s === undefined) sending.set(light, (s = this.shoreFacing(light)));
        if (s >= 0) site = s;
      }
      this.spawnQueue.push({ at: this.dayLen + 3 + (i / Math.max(1, list.length)) * window + this.rng.range(0, 2.5), kind, site });
    }
    this.spawnQueue.sort((a, b) => a.at - b.at);
    this.landing = [...sites];
    for (const s of sending.values()) if (s >= 0 && !this.landing.includes(s)) this.landing.push(s);
    const names = [...new Set(sites.map((s) => this.compassOf(s)))];
    const from = [...sending.keys()].map((c) => this.compassOf(colOf(c.x, c.z)));
    this.world.ev({ t: 'dusk', n });
    if (list.length === 0) {
      // The first night: nothing comes yet, and nothing is marked on the shore.
      this.landing = [];
      this.note(`Night ${n}: quiet. They come tomorrow night.`, 'info');
      return;
    }
    this.note(`Night ${n}: raiders from the ${names.join(' and ')}${from.length ? `, and from the drowned light${from.length > 1 ? 's' : ''}` : ''}.`, 'warn');
    // Two things a new keeper tends to miss.
    const archers = this.countRole('archer');
    if (this.armedCount() === 0) {
      this.note('Nobody is armed: open Defence (O).', 'warn');
    } else if (!this.tipWalls && archers > 0 && this.world.structs.size >= 12) {
      const bats = new Set(this.battlements());
      let up = false;
      for (const u of this.units) if (u.alive && u.team === 0 && u.role === 'archer' && bats.has(u.station)) up = true;
      if (!up) {
        this.tipWalls = true;
        this.note('Archers want a wall top: give them steps up.', 'info');
      }
    }
  }

  private tickClock(dt: number): void {
    this.clock += dt;
    const d = this.dayLen;
    // By day the beacon mends itself, once the shore is clear.
    const bc = this.world.beacon;
    if (!this.night && bc.hp > 0 && bc.hp < bc.maxHp && this.enemies - this.wardens <= 0) bc.hp = Math.min(bc.maxHp, bc.hp + BEACON_MEND * dt);
    // And so do the crew's wounds: whoever was hurt in the night is whole again by the afternoon.
    if (!this.night && this.enemies - this.wardens <= 0) {
      for (const u of this.units) {
        if (u.alive && u.team === 0 && u.hp < u.maxHp && !u.rag) u.hp = Math.min(u.maxHp, u.hp + (u.maxHp / CREW_MEND) * dt);
      }
    }
    // On the morning of the second day: the one thing that loses the first raid. (The first night is quiet.)
    if (!this.tipArm && this.day === 2 && this.clock >= 20) {
      this.tipArm = true;
      if (!this.peaceful && FIGHTERS.every((r) => this.countRole(r) === 0)) {
        this.note('Raiders come tonight: arm two or three in Defence (O).', 'info');
      }
    }
    if (!this.warned && this.clock >= d - DUSK_WARN) {
      this.warned = true;
      if (!this.peaceful) this.planRaid();
    }
    if (!this.night && this.clock >= d) {
      this.night = true;
      this.quietT = 0;
      // What a drowned light lost of its guard comes out of the water again.
      if (!this.peaceful) for (const c of this.world.cairns) if (c.foe) this.postGuard(c, true);
      this.world.ev({ t: 'night', n: this.day });
    }
    if (this.night) {
      while (this.spawnQueue.length && this.spawnQueue[0].at <= this.clock) {
        const it = this.spawnQueue.shift()!;
        const cell = this.landingCell(it.site);
        if (cell >= 0) this.spawnEnemy(it.kind, cell);
      }
      if (this.spawnQueue.length === 0 && this.enemies - this.wardens <= 0) {
        this.quietT += dt;
        if (this.quietT > 6) this.clock = Math.max(this.clock, d + NIGHT_LEN - 5);
      } else this.quietT = 0;
      if (this.clock >= d + NIGHT_LEN) this.dawn();
    }
    this.takeShelter();
  }

  /** Whether the crew is called in: by the bell, or by itself while raiders are ashore or on their way at night. */
  takeShelter(): void {
    // (Not over at first light: what is still ashore then burns off in a moment, and the crew waits that moment out.)
    this.sheltering = this.bell || (this.autoShelter && (this.enemies - this.wardens > 0 || (this.night && this.spawnQueue.length > 0)));
  }

  private landingCell(site: number): number {
    const sx = site % MAP;
    const sz = (site / MAP) | 0;
    const h = this.terrain.h;
    for (let tries = 0; tries < 30; tries++) {
      const x = sx + this.rng.int(-4, 4);
      const z = sz + this.rng.int(-4, 4);
      if (x < 1 || z < 1 || x >= MAP - 1 || z >= MAP - 1) continue;
      const H = h[colOf(x, z)];
      if (H !== SEA - 1 && H !== SEA) continue;
      if (this.nav.standable(x, H, z, true)) return idx(x, H, z);
    }
    const H = h[site];
    return this.nav.standable(sx, H, sz, true) ? idx(sx, H, sz) : this.nav.nearestStandable(sx, H, sz, 6, true);
  }

  private dawn(): void {
    const survived = this.day;
    this.night = false;
    this.clock = 0;
    this.day++;
    this.warned = false;
    this.landing = [];
    this.spawnQueue = [];
    this.stats.nights = survived;
    for (const u of this.units) if (u.alive && u.team === 1 && !u.gloom) u.burn = true; // wardens keep to the gloom of their light
    // The morning's souls: the fallen whose two days are up, and the new ones the lamp makes every
    // morning (one, and one more for every cairn light that burns) while the rock has room for them.
    let back = 0;
    for (let i = 0; i < this.making.length; ) {
      if (this.making[i].day > this.day) {
        i++;
        continue;
      }
      this.soulNames.push(this.making[i].name);
      this.making.splice(i, 1);
      back++;
    }
    let fresh = 0;
    const due = SOULS.perDawn + this.litCairns() * SOULS.perCairn;
    for (let i = 0; i < due; i++) if (this.crew + this.souls + this.making.length + back + fresh < MAX_WORKERS) fresh++;
    for (let i = 0; i < fresh; i++) this.soulNames.push('');
    const arrived = back + fresh;
    this.souls += arrived;
    const bc = this.world.beacon;
    if (arrived) this.world.ev({ t: 'charged', x: bc.x + BEACON.half, y: bc.y + BEACON.lamp, z: bc.z + BEACON.half });
    this.causeway.clear();
    this.world.ev({ t: 'dawn', n: this.day, a: arrived });
    // Survive the tide: a medal for every seventh night held, and the third is the last of the tale.
    const medal = this.peaceful || this.goal !== 'tide' ? 0 : MEDALS.indexOf(survived) + 1;
    if (medal > this.medal) {
      this.medal = medal;
      this.world.ev({ t: 'medal', n: medal });
    }
    if (medal > 0 && survived === FINAL_NIGHT && !this.endless) {
      this.state = 'won';
      this.world.ev({ t: 'won' });
    } else {
      if (this.souls > 0) this.note(`${this.souls === 1 ? 'A soul waits' : `${this.souls} souls wait`} at the lamp: click the lighthouse.`, 'good');
    }
  }

  // ---- the main step --------------------------------------------------------------------------

  update(dt: number): void {
    const w = this.world;
    if (this.placing) return;
    if (this.state === 'lost') {
      // Let the rubble settle, nothing else.
      this.phys.step(dt, this.waterLevel);
      this.syncRagdolls(dt);
      return;
    }
    this.time += dt;
    if (this.state === 'playing') {
      this.tickClock(dt);
    }

    if (w.lightDirty) w.refreshLight();
    if (w.roofTouched.length || this.loose.size) this.tickRoofs(dt);
    if (w.structDirty) this.collapse();
    if (this.blasts.length) {
      const list = this.blasts.splice(0, this.blasts.length);
      for (const b of list) this.explode(b.x, b.y, b.z, KEG.radius, KEG.dmg, KEG.blockDmg);
    }
    if (this.rebuilds.length && this.rebuilds[0].at <= this.time) {
      const r = this.rebuilds.shift()!;
      if (w.canPlace(r.type, r.x, r.y, r.z, r.dir)) w.addBlueprint(r.type, r.x, r.y, r.z, r.dir);
    }

    this.workT += dt;
    if (this.workT >= WORK.every && this.state === 'playing') {
      this.workT = 0;
      this.divideWork();
    }

    this.rebuildHash();
    // (The way to the beacon is the raid's business: a drowned light's guard never goes there.)
    if (this.enemies - this.wardens > 0 && this.nav.eVersion !== w.navVersion && this.time - this.lastField > 0.35) {
      this.nav.buildEnemyField();
      this.lastField = this.time;
    }

    const units = this.units;
    for (let i = 0; i < units.length; i++) {
      const u = units[i];
      if (!u.alive) {
        u.deadT += dt;
        continue;
      }
      if (u.hurt > 0) u.hurt -= dt;
      if (u.swing > 0) u.swing -= dt;
      if (u.rag) continue;
      if (u.spawnT > 0) {
        u.spawnT -= dt;
        continue;
      }
      if (u.stun > 0) {
        u.stun -= dt;
        continue;
      }
      if (u.slow > 0) u.slow -= dt;
      if (u.spare > 0) u.spare -= dt;
      if (u.navV !== w.navVersion && !u.seg) {
        u.navV = w.navVersion;
        if (!this.checkFooting(u)) continue;
      }
      if (u.team === 0) tickCrew(this, u, dt);
      else tickRaider(this, u, dt);
    }

    this.bumps();
    if (w.furnaces.size) this.tickFurnaces(dt);
    this.tickTurrets(dt);
    this.tickWards(dt);
    this.tickLamps(dt);
    this.tickProjectiles(dt);
    this.phys.step(dt, this.waterLevel);
    this.syncRagdolls(dt);
    this.debrisHits();
    this.tickRegrowth();

    this.sweepT += dt;
    if (this.sweepT > 0.5) {
      this.sweepT = 0;
      for (let i = units.length - 1; i >= 0; i--) {
        const u = units[i];
        if (u.alive || u.deadT < 2.6) continue;
        this.phys.endRagdoll(u.id);
        this.byId.delete(u.id);
        this.world.ev({ t: 'gone', id: u.id });
        units[i] = units[units.length - 1];
        units.pop();
      }
      // (With nobody left alive the hold is not lost while the beacon stands: its lamp makes souls again.)
      if (w.loose.size && this.looseNavV !== w.navVersion) {
        this.looseNavV = w.navVersion;
        this.settleLoose();
      }
      this.sweepKept();
      // The ways have changed: what was out of reach may not be any more, so nothing waits out a long wait.
      if (this.putOffV !== w.navVersion) {
        this.putOffV = w.navVersion;
        for (const id of w.blueprints) {
          const b = w.blocks[id]!;
          if (b.badUntil > this.time + 2) b.badUntil = this.time + 2;
        }
      }
      this.unreachable = 0;
      for (const id of w.blueprints) if (w.blocks[id]!.badUntil > this.time) this.unreachable++;
      this.hints();
    }
  }

  private hint(key: string, s: string): void {
    if (this.hinted.has(key)) return;
    this.hinted.add(key);
    this.note(s, 'info');
  }

  /** Does any bench stand (a place where things are made to order)? */
  private benchStands(): boolean {
    for (const id of this.world.workshops) if (isBench(this.world.blocks[id]!.type)) return true;
    return false;
  }

  /** Things a new keeper has to be told once: what is piling up unused, and what would use it. */
  private hints(): void {
    if (this.state !== 'playing' || this.time - this.hintT < 9) return;
    const w = this.world;
    const r = this.res;
    const has = (type: BT): boolean => {
      for (const id of w.workshops) if (w.blocks[id]!.type === type) return true;
      return false;
    };
    const before = this.hinted.size;
    let gathers = 0;
    for (const a of this.areas.values()) if (a.kind === 'gather') gathers++;
    const fresh = (kind: NodeKind): boolean => w.nodes.some((n) => !!n && n.alive && n.kind === kind);
    // The beginning of a hold, in the order it has to go: a sawhorse, trees to fell, then stockpiles.
    const opening = this.openingHint();
    if (opening === 'sawhorse' && this.time > 25) {
      this.hint('first', 'Start with a sawhorse: click near the lighthouse.');
    } else if (opening === 'trees' && this.time > 25) {
      this.hint('area', 'The sawhorse wants a log: mark a gather area over trees (J).');
    } else if (opening === 'stockpile' && this.time > 25) {
      this.hint('piles', 'Now stockpiles (6): two planks each, one kind of thing each.');
    } else if (opening !== '') {
      // Under way: the crew is felling or sawing for it. Nothing more to say until the first stockpile stands.
    } else if (gathers === 0 && this.time > 45) {
      this.hint('area', 'Nothing is gathered until you mark a gather area (J).');
    } else if (r.logs >= 1 && !has(BT.Sawhorse) && this.time > 40) {
      this.hint('sawhorse', 'Logs need a sawhorse.');
    } else if (r.logs >= 8 && r.wood < 12 && this.jobMax.craft === 0 && has(BT.Sawhorse)) {
      this.hint('crafter', 'Logs lie unsawn: raise Workshops in Work (K).');
    } else if (r.flax >= LOAD && !has(BT.Loom)) this.hint('loom', 'Flax needs a loom: it makes rope.');
    else if (r.ore >= LOAD && !has(BT.Furnace)) this.hint('furnace', 'Ore needs a furnace: it makes iron.');
    else if (r.ore >= FURNACE.ore && r.brim < FURNACE.brim && has(BT.Furnace)) {
      this.hint('brim', 'The furnace needs brimglass: yellow in the rock, and under the vents.');
    } else if (r.iron >= 2 && has(BT.Furnace) && !this.benchStands() && this.time > 120) {
      this.hint('bench', 'Iron is ready. Build a bench, click it, and order with +.');
    } else if (this.day >= 2 && r.rope < 2 && r.flax === 0 && fresh('flax')) {
      this.hint('forager', 'Low on rope: gather flax, build a loom.');
    } else if (this.day >= 2 && r.iron < 4 && r.ore === 0) {
      this.hint('miner', 'Low on iron: gather ore, or mine the mountain.');
    } else if (this.jobCrew.idle >= 3 && this.time > 90 && gathers > 0) {
      this.hint('idle', 'Idle hands: raise a number in Work (K), or mark more work.');
    }
    if (this.hinted.size === before) {
      let tight: ResKind | null = null;
      for (const k of ['stone', 'wood', 'logs', 'ore', 'gravel', 'brim'] as const) if (this.looseTotal(k) >= 6 && this.roomFor(k) <= 0) tight = k;
      let dark = false;
      for (const id of w.lamps) {
        const b = w.blocks[id]!;
        if (!b.on && b.type !== BT.Kindler && b.type !== BT.Relay) dark = true;
      }
      let spans = false;
      for (const id of w.structs) if (w.blocks[id]!.type === BT.Span) spans = true;
      if (tight) {
        this.hint('stock', `No stockpile has room for ${RES_NAME[tight]}: lay out more.`);
      } else if (dark) {
        this.hint('dark', 'A ward is dark: relay lamps carry the light to it.');
      } else if (this.day >= 2 && !spans && this.clock > 20 && !this.night) {
        this.hint('skerries', 'The other islands hold cairn lights: bridge the narrowest channel.');
      } else if (spans && w.cairns.some((c) => !c.lit) && this.day >= 3 && !w.lamps.size) {
        this.hint('cairn', 'Wake a cairn: set a kindling ward within 3 cells of it.');
      }
    }
    if (this.hinted.size !== before) this.hintT = this.time;
  }

  private tickRegrowth(): void {
    const list = this.world.regrow;
    if (list.length === 0 || list[0].at > this.time) return;
    const r = list.shift()!;
    for (let tries = 0; tries < 12; tries++) {
      const x = r.x + (tries === 0 ? 0 : this.rng.int(-2, 2));
      const z = r.z + (tries === 0 ? 0 : this.rng.int(-2, 2));
      if (x < 2 || z < 2 || x >= MAP - 2 || z >= MAP - 2) continue;
      if (!this.world.canSprout(x, z)) continue;
      let busy = false;
      this.forNear(0, x + 0.5, z + 0.5, 1.2, () => { busy = true; });
      if (busy) continue;
      if (r.kind === 'flax') this.world.addNode('flax', x, z, this.rng.int(4, 6));
      else this.world.addNode('tree', x, z, TREE.chops);
      return;
    }
  }

  /** A tree or outcrop has been worked out. */
  nodeDone(n: ResNode, by: Unit): void {
    const w = this.world;
    const dx = n.x + 0.5 - by.x;
    const dz = n.z + 0.5 - by.z;
    if (n.kind === 'tree') {
      this.fellTree(n, dx, dz, true);
      return;
    }
    w.removeNode(n, dx, dz);
    if (n.kind === 'flax') this.regrowLater(n);
    else {
      this.phys.spawnChunks(n.x + 0.5, n.y + 0.3, n.z + 0.5, 7, 3.2, n.kind === 'ore' ? 2 : n.kind === 'brim' ? 5 : 0, 0.17);
      if (n.kind !== 'rock') {
        this.hint(
          n.kind,
          n.kind === 'ore'
            ? 'That outcrop is worked out, but it only marked the place: the lode lies in the rock below. Mark the ground there to dig, or mine into it.'
            : 'The vent is worked out, but the brimglass itself lies a few cells down in the rock. Mark the ground there to dig, or mine into it.',
        );
      }
    }
  }

  // ---- player commands ------------------------------------------------------------------------

  /** Lay blueprints. Cells that nothing would hold up are refused. Returns how many were placed / refused. */
  placeBlueprints(cells: PlanCell[], max?: number, into: WorkArea | null = null): { placed: number; refused: number } {
    const w = this.world;
    // Earth to be tipped is work for a fill area: one for the whole stroke (or the area that asked for it).
    let fill = into;
    const seen = new Set<number>();
    const ok: PlanCell[] = [];
    for (const c of cells) {
      const key = idx(c.x, c.y, c.z);
      if (seen.has(key) || !w.canPlace(c.type, c.x, c.y, c.z, c.dir ?? 0)) continue;
      if (c.type === BT.Kindler && !w.cairnNear(c.x, c.z)) continue; // it has nothing to wake here
      seen.add(key);
      ok.push(c);
    }
    const sup = w.planSupport(ok);
    let placed = 0;
    for (let i = 0; i < ok.length; i++) {
      if (!sup[i]) continue;
      const b = w.addBlueprint(ok[i].type, ok[i].x, ok[i].y, ok[i].z, ok[i].dir ?? 0);
      if (!b) continue;
      if (b.type === BT.Depot && ok[i].want) b.want = ok[i].want === 'gravel' ? 'stone' : ok[i].want!;
      if (b.type === BT.Earth) {
        fill = this.strokeArea(fill, 'fill', b.x, b.z, max);
        if (fill) b.area = fill.id;
      }
      placed++;
    }
    return { placed, refused: cells.length - placed };
  }

  /**
   * Have the crew take a lamp up and set it down somewhere else. Its new place is marked like a
   * blueprint, but costs nothing: a builder fetches the lamp itself. Until then it goes on working
   * where it stands. Returns false if it cannot stand in the new place.
   */
  moveLamp(id: number, x: number, y: number, z: number): boolean {
    const w = this.world;
    const old = w.blocks[id];
    if (!old || !old.built || !MOVABLE.includes(old.type) || old.demolish) return false;
    if (old.to) {
      // It was already on its way somewhere: the new order replaces the old.
      const prev = w.blocks[old.to];
      if (prev && !prev.built) w.removeBlock(prev, 'cancel');
      old.to = 0;
    }
    if (!w.canPlace(old.type, x, y, z)) return false;
    if (old.type === BT.Kindler && !w.cairnNear(x, z)) return false;
    if (!w.planSupport([{ x, y, z, type: old.type }])[0]) return false;
    const bp = w.addBlueprint(old.type, x, y, z, old.dir);
    if (!bp) return false;
    bp.from = old.id;
    old.to = bp.id;
    w.costVersion++;
    w.ev({ t: 'blockMark', block: old });
    return true;
  }

  /** Withdraw a blueprint, or mark a finished block to be taken down (toggle). */
  eraseBlock(b: Block): void {
    const w = this.world;
    if (!b.built) {
      w.removeBlock(b, 'cancel');
      return;
    }
    b.demolish = !b.demolish;
    if (b.demolish) w.demolish.add(b.id);
    else w.demolish.delete(b.id);
    if (b.demolish && b.to) {
      // Taken down instead of moved.
      const bp = w.blocks[b.to];
      if (bp && !bp.built) w.removeBlock(bp, 'cancel');
      b.to = 0;
    }
    w.ev({ t: 'blockMark', block: b });
  }

  eraseColumns(cols: { x: number; z: number }[]): number {
    const w = this.world;
    let n = 0;
    for (const c of cols) {
      if (!w.terrain.inBounds(c.x, c.z)) continue;
      const col = colOf(c.x, c.z);
      if (w.digMark[col]) {
        w.setDig(c.x, c.z, 0);
        n++;
      }
      for (const cell of [...w.boreSet]) {
        if (cellX(cell) !== c.x || cellZ(cell) !== c.z) continue;
        w.setBore(cell, false);
        n++;
      }
      const H = w.terrain.h[col];
      for (let y = H; y < H + 30 && y < MAXY - 2; y++) {
        const b = w.blockAt(c.x, y, c.z);
        if (!b) continue;
        if (!b.built) w.removeBlock(b, 'cancel');
        else if (!b.demolish) {
          b.demolish = true;
          w.demolish.add(b.id);
          w.ev({ t: 'blockMark', block: b });
        }
        n++;
      }
    }
    return n;
  }

  /**
   * Mark a dig: a floor `depth` levels below the highest ground among the columns marked, and every
   * column dug down to it - those that already lie at it or lower are left as they are, so that the
   * floor comes out even however the ground lay (down to the bedrock inland, only to the tide line
   * near the sea, and at most DIG_DEPTH at a time). A dig nobody could walk out of gets ladders
   * planned at its edge. Returns how many columns took a mark.
   */
  markDig(cols: { x: number; z: number }[], depth = 1, max?: number): number {
    const w = this.world;
    const h = w.terrain.h;
    let n = 0;
    let area: WorkArea | null = null;
    const bc = w.beacon;
    const deep = clamp(Math.floor(depth) || 1, 1, DIG_DEPTH);
    const ok: { x: number; z: number }[] = [];
    let top = 0;
    for (const c of cols) {
      if (!w.canDig(c.x, c.z)) continue;
      if (c.x >= bc.x - 2 && c.x <= bc.x + BEACON.size + 1 && c.z >= bc.z - 2 && c.z <= bc.z + BEACON.size + 1) continue;
      ok.push(c);
      top = Math.max(top, h[colOf(c.x, c.z)]);
    }
    const floor = top - deep;
    for (const c of ok) {
      const col = colOf(c.x, c.z);
      const want = Math.min(DIG_DEPTH, h[col] - w.terrain.low[col], h[col] - floor);
      if (want <= w.digMark[col]) continue;
      area = this.strokeArea(area, 'dig', c.x, c.z, max);
      if (!area) break;
      w.setDig(c.x, c.z, want, area.id);
      n++;
    }
    if (n && area) this.planLadders(area.id);
    return n;
  }

  /** Where the floor of a marked column will be. */
  private digFloor(col: number): number {
    return this.world.terrain.h[col] - this.world.digMark[col];
  }

  /**
   * Plan the ladders of a dig: none if its floor can be walked out of; else one for every LADDER.every
   * cells of its edge (LADDER.max at most), the first where the way home is shortest and the others as
   * far from it and from each other as the edge allows. A ladder stands in a column of the dig and
   * leans against ground that is not to be dug, from whose top there is a way home.
   */
  private planLadders(area: number): void {
    const w = this.world;
    const nav = this.nav;
    const h = w.terrain.h;
    // A ladder that leaned against ground now marked to be dug has lost its wall.
    for (const c of [...w.ladderSet]) {
      const d = w.ladder[c] - 1;
      const x = c % MAP, z = (c / MAP) | 0;
      if (w.digMark[colOf(x + DIR4X[d], z + DIR4Z[d])]) w.setLadder(x, z, -1);
    }
    const home = nav.beaconCells(2, false);
    if (home.length === 0) return;
    const bc = w.beacon;
    const hx = bc.x + BEACON.half, hz = bc.z + BEACON.half;
    const cols: number[] = [];
    for (const c of w.digSet) if (w.digArea[c] === area) cols.push(c);
    if (cols.length === 0) return;
    // The edge: cells of the dig beside ground that stays, with the height the wall will have there.
    const edge: { c: number; d: number; n: number; rise: number; dist: number }[] = [];
    let have = 0;
    for (const c of cols) {
      const x = c % MAP, z = (c / MAP) | 0;
      const f = this.digFloor(c);
      if (w.ladder[c]) have++;
      for (let d = 0; d < 4; d++) {
        const nx = x + DIR4X[d], nz = z + DIR4Z[d];
        if (nx < 1 || nz < 1 || nx >= MAP - 1 || nz >= MAP - 1) continue;
        const n = colOf(nx, nz);
        if (w.digMark[n]) continue;
        const rise = h[n] - f;
        if (!nav.standable(nx, h[n], nz) || !w.terrain.reach[n]) continue;
        if (rise >= 2 && rise <= LADDER.most) edge.push({ c, d, n, rise, dist: Math.abs(nx + 0.5 - hx) + Math.abs(nz + 0.5 - hz) });
      }
    }
    if (edge.length === 0 || this.digWalksOut(cols)) return;
    const want = Math.min(LADDER.max, 1 + Math.floor(edge.length / LADDER.every)) - have;
    if (want <= 0) return;
    edge.sort((a, b) => a.dist - b.dist || a.c - b.c || a.d - b.d);
    const set: { x: number; z: number }[] = [];
    for (const c of cols) if (w.ladder[c]) set.push({ x: c % MAP, z: (c / MAP) | 0 });
    for (let k = 0; k < want; k++) {
      let best = -1;
      let bestScore = -1;
      let tried = 0;
      for (let i = 0; i < edge.length; i++) {
        const e = edge[i];
        if (w.ladder[e.c]) continue;
        const x = e.c % MAP, z = (e.c / MAP) | 0;
        // The first ladder: the nearest way home. The others: as far from the ones there are as the edge allows.
        let score = 1e6 - e.dist;
        if (set.length) {
          score = 1e9;
          for (const s of set) score = Math.min(score, Math.abs(s.x - x) + Math.abs(s.z - z));
          if (score < 4) continue;
        }
        if (score <= bestScore) continue;
        // (Looked into for the few best only: is there really a way home from its head?)
        if (tried >= 6) continue;
        tried++;
        if (nav.findPath(idx(e.n % MAP, h[e.n], (e.n / MAP) | 0), home, 9000, hx, hz) === null) continue;
        bestScore = score;
        best = i;
      }
      if (best < 0) break;
      const e = edge[best];
      w.setLadder(e.c % MAP, (e.c / MAP) | 0, e.d);
      set.push({ x: e.c % MAP, z: (e.c / MAP) | 0 });
    }
  }

  /**
   * Will a dig be walked out of when it is done, with no ladder? The ground is followed outward from
   * its floor as it will lie then - every marked column at its floor, all other ground as it is - over
   * steps of no more than a jump up or a hop down. It is walked out of if that leads to a ladder
   * somebody set earlier, or out into open country; not if it ends in a hollow, however the ground lies
   * now (a part of the dig that already lies at the floor is no way out of it).
   */
  private digWalksOut(cols: number[]): boolean {
    const w = this.world;
    const nav = this.nav;
    const h = w.terrain.h;
    const seen = new Set<number>(cols);
    const queue = [...cols];
    const floorOf = (c: number): number => (w.digMark[c] ? this.digFloor(c) : h[c]);
    // Ground beyond the dig that is reached: this much of it is no hollow any more.
    let beyond = 0;
    for (let qi = 0; qi < queue.length; qi++) {
      const c = queue[qi];
      const x = c % MAP, z = (c / MAP) | 0;
      const f = floorOf(c);
      for (let d = 0; d < 4; d++) {
        const nx = x + DIR4X[d], nz = z + DIR4Z[d];
        if (nx < 1 || nz < 1 || nx >= MAP - 1 || nz >= MAP - 1) continue;
        const n = colOf(nx, nz);
        if (seen.has(n)) continue;
        if (Math.abs(floorOf(n) - f) > 1) continue;
        if (!w.digMark[n]) {
          if (!nav.standable(nx, h[n], nz)) continue;
          if (w.ladder[n]) return true;
          if (++beyond > LADDER.open) return true;
        }
        seen.add(n);
        queue.push(n);
      }
    }
    return false;
  }

  /**
   * Level ground: every column is brought to the height `y` - dug down where it stands higher, filled
   * up with spoil where it lies lower, by LEVEL_MAX at most either way. What cannot be dug (under the
   * beacon, a cairn, a stockpile or a workshop) or filled (where a tree or a boulder stands, or in
   * deep water) is left as it is. Returns how many columns took an order.
   */
  markLevel(cols: { x: number; z: number }[], y: number, max?: number): number {
    const w = this.world;
    const t = this.terrain;
    const bc = w.beacon;
    let n = 0;
    const fill: PlanCell[] = [];
    let area: WorkArea | null = null;
    for (const c of cols) {
      if (!t.inBounds(c.x, c.z)) continue;
      const col = colOf(c.x, c.z);
      const h = t.h[col];
      if (h > y) {
        if (!w.canDig(c.x, c.z)) continue;
        if (c.x >= bc.x - 2 && c.x <= bc.x + BEACON.size + 1 && c.z >= bc.z - 2 && c.z <= bc.z + BEACON.size + 1) continue;
        const want = Math.min(LEVEL_MAX, h - y, h - t.low[col]);
        if (want <= 0 || want === w.digMark[col]) continue;
        // Earth that was still to be tipped here is not wanted any more.
        for (let yy = h; yy < h + LEVEL_MAX; yy++) {
          const b = w.blockAt(c.x, yy, c.z);
          if (b && !b.built && b.type === BT.Earth) w.removeBlock(b, 'cancel');
        }
        area = this.strokeArea(area, 'level', c.x, c.z, max);
        if (!area) break;
        w.setDig(c.x, c.z, want, area.id);
        n++;
      } else if (h < y) {
        if (w.digMark[col]) w.setDig(c.x, c.z, 0);
        const top = Math.min(y, h + LEVEL_MAX);
        let any = false;
        for (let yy = h; yy < top; yy++) {
          const b = w.blockAt(c.x, yy, c.z);
          if (b && !b.built && b.type === BT.Earth) continue; // already to be tipped
          fill.push({ x: c.x, y: yy, z: c.z, type: BT.Earth });
          any = true;
        }
        if (any) {
          area = this.strokeArea(area, 'level', c.x, c.z, max);
          if (!area) break;
          n++;
        }
      } else if (w.digMark[col]) {
        // Level already: an older order to dig here is taken back.
        w.setDig(c.x, c.z, 0);
        n++;
      }
    }
    if (fill.length) {
      // From the bottom up, so that each load of earth has the one before it to lie on.
      fill.sort((a, b) => a.y - b.y);
      this.placeBlueprints(fill, max, area);
    }
    return n;
  }

  /**
   * Mark a mine: cells in a row, each with the level of its floor - a drift, or row after row of a
   * gallery. It is two cells high, three where the floor steps (so that there is room to jump). Where too
   * little ground lies over it for a roof, it becomes an open cutting instead. Returns how many cells were marked.
   */
  markMine(path: { x: number; z: number; f: number }[], max?: number, pillars = false): number {
    const w = this.world;
    const t = w.terrain;
    const bc = w.beacon;
    let n = 0;
    let area: WorkArea | null = null;
    const s = MINE.span;
    const open = (x: number, y: number, z: number): boolean => {
      const i = idx(x, y, z);
      return y >= t.h[colOf(x, z)] || !!t.cave[i] || w.boreSet.has(i);
    };
    /**
     * A gallery leaves pillars: would the roof - here, or over what is open already near - be left with
     * nothing to hold it if the column (x, z) were mined out up to `top`?
     */
    const bares = (x: number, z: number, f: number, top: number): boolean => {
      const col = colOf(x, z);
      if (!w.roofHeld(x, top, z)) return true;
      for (let dz = -s; dz <= s; dz++) {
        for (let dx = -s; dx <= s; dx++) {
          if (!dx && !dz) continue;
          const nx = x + dx, nz = z + dz;
          if (nx < 1 || nz < 1 || nx >= MAP - 1 || nz >= MAP - 1) continue;
          for (let y = f; y <= top; y++) {
            // A hollow next door with its roof at this level: does it hold without this column?
            if (!open(nx, y, nz) || open(nx, y + 1, nz) || y + 1 >= t.h[colOf(nx, nz)]) continue;
            if (!w.roofHeld(nx, y, nz, col)) return true;
          }
        }
      }
      return false;
    };
    for (let i = 0; i < path.length; i++) {
      const p = path[i];
      if (p.x < 2 || p.z < 2 || p.x >= MAP - 2 || p.z >= MAP - 2) continue;
      if (p.x >= bc.x - 3 && p.x <= bc.x + BEACON.size + 2 && p.z >= bc.z - 3 && p.z <= bc.z + BEACON.size + 2) continue;
      const col = colOf(p.x, p.z);
      if (p.f < t.low[col]) continue; // too near the sea to go below the tide, or into the bedrock
      const H = t.h[col];
      if (H <= p.f) continue; // open already at this level
      let top = p.f;
      // Headroom over a step: only between two cells that are next to each other (a gallery's rows are not).
      const next = (q: { x: number; z: number; f: number }): boolean => Math.abs(q.x - p.x) + Math.abs(q.z - p.z) === 1;
      if (i > 0 && next(path[i - 1])) top = Math.max(top, path[i - 1].f);
      if (i + 1 < path.length && next(path[i + 1])) top = Math.max(top, path[i + 1].f);
      top += 1;
      if (top > H - 1 - MINE.roof) {
        if (!w.canDig(p.x, p.z)) continue;
        const depth = Math.min(DIG_DEPTH, H - p.f);
        if (w.digMark[col] < depth) {
          area = this.strokeArea(area, 'mine', p.x, p.z, max);
          if (!area) break;
          w.setDig(p.x, p.z, depth, area.id);
          n++;
        }
        continue;
      }
      if (pillars && bares(p.x, p.z, p.f, top)) continue; // left standing: a pillar of rock
      for (let y = p.f; y <= top; y++) {
        const cell = idx(p.x, y, p.z);
        if (!t.canCarve(p.x, y, p.z) || w.cellBlock[cell] || w.boreSet.has(cell)) continue;
        area = this.strokeArea(area, 'mine', p.x, p.z, max);
        if (!area) return n;
        w.setBore(cell, true, area.id);
        n++;
      }
    }
    return n;
  }

  /** Send units to (or around) a cell. Fighters make it their post. */
  orderMove(ids: number[], cell: number): void {
    const taken = new Set<number>();
    const x0 = cellX(cell), y0 = cellY(cell), z0 = cellZ(cell);
    const spots: number[] = [];
    for (let r = 0; r <= 5 && spots.length < ids.length; r++) {
      for (let dz = -r; dz <= r; dz++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
          for (let dy = 0; dy <= 2; dy++) {
            for (const sy of dy === 0 ? [0] : [dy, -dy]) {
              const c = idx(x0 + dx, y0 + sy, z0 + dz);
              if (y0 + sy < 1 || taken.has(c) || !this.nav.standable(x0 + dx, y0 + sy, z0 + dz)) continue;
              taken.add(c);
              spots.push(c);
            }
          }
        }
      }
    }
    let i = 0;
    for (const id of ids) {
      const u = this.byId.get(id);
      if (!u || !u.alive || u.team !== 0 || u.rag) continue;
      const dest = spots[Math.min(i++, spots.length - 1)];
      if (dest === undefined) continue;
      releaseTask(this, u);
      u.forced = false;
      u.target = 0;
      const fighter = fights(u);
      if (fighter) {
        u.station = dest;
        u.posted = true;
      }
      // (`order`: the keeper's own word. It outlasts the dividing of the work: see setJob.)
      u.task = { t: 'goto', cell: dest, hold: fighter ? 0 : 12, shelter: false, order: true };
      u.path = null;
    }
  }

  orderAttack(ids: number[], targetId: number): void {
    for (const id of ids) {
      const u = this.byId.get(id);
      if (!u || !u.alive || u.team !== 0) continue;
      if (!fights(u)) continue;
      releaseTask(this, u);
      u.target = targetId;
      u.forced = true;
    }
  }

  /** The fallen blocks, logs and rocks the keeper has asked for, by their ids (see Debris.wanted). */
  readonly wantedPieces = new Set<number>();

  /**
   * Ask for a tree, a boulder, an outcrop or a stand of flax to be worked (or withdraw the order): it is
   * taken before anything the crew would choose by themselves, by the trade it belongs to - or, if nobody
   * of that trade comes, by any other hand. A tree's logs and a boulder's pieces are fetched first as well.
   */
  wantNode(n: ResNode, on: boolean): void {
    if (!n.alive || !!n.wanted === on) return;
    n.wanted = on ? Math.max(this.time, 0.001) : 0;
    if (on) this.world.wantedNodes.add(n.id);
    else this.world.wantedNodes.delete(n.id);
    n.badUntil = 0;
    this.world.ev({ t: 'nodeMark', node: n });
  }

  /** Ask for a fallen block, log or rock to be fetched before anything else that lies about (or withdraw that). */
  wantPiece(d: Debris, on: boolean): void {
    if (d.dead || !d.keep || !d.res) return;
    d.wanted = on;
    if (on) {
      this.wantedPieces.add(d.id);
      d.badUntil = 0;
    } else this.wantedPieces.delete(d.id);
  }

  /** Send these of the crew to a tree, a boulder, an outcrop or a stand of flax, there and then. When it is done they go back to the work they were put to. */
  orderGather(ids: number[], node: ResNode): void {
    const trade: Record<NodeKind, Role> = { tree: 'woodcutter', flax: 'forager', rock: 'quarrier', ore: 'miner', brim: 'miner' };
    for (const id of ids) {
      const u = this.byId.get(id);
      if (!u || !u.alive || u.team !== 0 || u.rag) continue;
      // (Those under arms keep their post; one who still waits for arms goes like the rest.)
      if (fights(u) || u.carryN > 0 || u.kit) continue;
      releaseTask(this, u);
      const as = trade[node.kind];
      if (isFighter(u.role)) {
        if (u.guise !== as) {
          u.guise = as;
          this.world.ev({ t: 'role', id: u.id });
        }
      } else if (u.role !== as) {
        u.role = as;
        this.world.ev({ t: 'role', id: u.id });
      }
      u.lastNode = node.id;
      u.seat = -1;
      u.sat = false;
      u.task = { t: 'gather', node: node.id, phase: 0, timer: 0 };
      u.path = null;
      u.think = 0;
    }
  }

  continueEndless(): void {
    if (this.state !== 'won') return;
    this.endless = true;
    this.state = 'playing';
  }

  /** How many of the lights on the water burn for the hold, and how many there are. */
  get lights(): { lit: number; all: number } {
    let lit = 0;
    for (const c of this.world.cairns) if (c.lit) lit++;
    return { lit, all: this.world.cairns.length };
  }

  /** Cost of a set of planned cells, and whether the hold can pay for all of it right now. */
  costOf(cells: PlanCell[]): Cost {
    const total: Cost = {};
    for (const c of cells) {
      const k = this.costFor(c.type);
      for (const r of SPEND) if (k[r]) total[r] = (total[r] ?? 0) + k[r]!;
    }
    return total;
  }

  private needV = -1;
  private needCache: Cost = {};
  /**
   * What all open blueprints still need from the stockpiles (for the stores panel, and for the workshops
   * to know what to make): what they are built from, less what already lies at them or is on its way in
   * a builder's hands. (A lamp counts as the lamp: it is made when the keeper asks a bench for it.)
   */
  blueprintNeed(): Cost {
    const w = this.world;
    // Blueprints come and go with events; the count and the newest id together are a cheap fingerprint.
    // (`costVersion` moves whenever something is laid down at one.)
    const v = w.blueprints.size * 100003 + w.blocks.length + w.costVersion * 7919;
    if (v !== this.needV) {
      this.needV = v;
      const total: Cost = {};
      // A lamp taken up to be set down elsewhere is all that one blueprint of its kind still needs.
      // (`costVersion` moves whenever one is taken up or put down.)
      const held = new Map<BT, number>();
      for (const u of this.units) if (u.alive && u.team === 0 && u.kit) held.set(u.kit, (held.get(u.kit) ?? 0) + 1);
      for (const id of w.blueprints) {
        const b = w.blocks[id]!;
        if (b.from) continue; // the new place of a lamp that is being moved: the lamp itself is all it needs
        const inHand = held.get(b.type) ?? 0;
        if (inHand > 0) {
          held.set(b.type, inHand - 1);
          continue;
        }
        const k = this.lackOf(b);
        for (const r of SPEND) if (k[r]) total[r] = (total[r] ?? 0) + k[r]!;
      }
      this.needCache = total;
    }
    const out: Cost = { ...this.needCache };
    let any = false;
    for (const r of SPEND) if (out[r]) any = true;
    if (!any) return out;
    // What a builder has taken off a stockpile for a blueprint is as good as there.
    for (const u of this.units) {
      if (!u.alive || u.team !== 0 || !u.task) continue;
      if (u.task.t === 'build' && u.issued && u.carry && u.carryN > 0 && out[u.carry as SpendKind]) {
        out[u.carry as SpendKind] = Math.max(0, out[u.carry as SpendKind]! - u.carryN);
      }
    }
    return out;
  }

  /** A fingerprint of the whole state: two players' games that are still the same game give the same number. */
  checksum(): number {
    let h = 0x811c9dc5;
    const mix = (v: number): void => {
      h = Math.imul(h ^ (v | 0), 0x01000193);
    };
    const mixF = (v: number): void => {
      CK_F[0] = v;
      mix(CK_U[0]);
      mix(CK_U[1]);
    };
    const w = this.world;
    mixF(this.time);
    mixF(this.clock);
    mix(this.day * 2 + (this.night ? 1 : 0));
    mix(this.rng.state);
    mix(this.enemies * 64 + this.crew);
    for (const k of ALL_RES) mix(this.res[k]);
    for (const k of LIMITED) mix(this.limits[k] ?? -1);
    for (const u of this.units) {
      mix(u.id);
      mix(u.cell);
      mixF(u.x);
      mixF(u.y);
      mixF(u.z);
      mixF(u.hp);
      mix((u.alive ? 1 : 0) + u.carryN * 4 + (u.armed ? 2 : 0));
    }
    let acc = 0;
    for (const b of w.blocks) {
      if (!b) continue;
      acc = (acc + Math.imul(b.id, 31) + b.type * 7 + (b.built ? 3 : 1) + Math.round(b.hp) + b.stock * 13) | 0;
      // What a bench has been asked for, and what has been brought to it or lies in a furnace's hopper.
      if (b.orders) acc = (acc + b.orders.length * 17 + Math.imul(b.id, 5)) | 0;
      if (b.got) for (const k of ALL_RES) if (b.got[k]) acc = (acc + b.got[k]! * 19) | 0;
    }
    mix(acc);
    // How far each furnace has come with the bar it is smelting.
    for (const id of w.furnaces) mixF(w.blocks[id]!.work);
    mix(w.ladderSet.size);
    mix(w.blocks.length);
    mix(w.blueprints.size * 4096 + w.digSet.size);
    mix(w.digCount);
    mix(w.boreSet.size);
    for (const p of w.loose.values()) mix(p.id * 64 + p.n);
    mixF(w.beacon.hp);
    for (const c of w.cairns) {
      mix((c.lit ? 1 : 0) + (c.foe ? 2 : 0));
      mixF(c.progress);
    }
    mix(this.phys.bodyCount);
    mix(this.phys.kept);
    mix(this.projs.length);
    mix(this.souls);
    for (const m of this.making) mix(m.day);
    return h >>> 0;
  }

  hasBrazierNear(x: number, y: number, z: number): boolean {
    const w = this.world;
    for (const id of w.devices) {
      const b = w.blocks[id]!;
      if (b.type !== BT.Brazier) continue;
      if (Math.abs(b.x + 0.5 - x) < 6.5 && Math.abs(b.z + 0.5 - z) < 6.5 && Math.abs(b.y - y) < 5) return true;
    }
    return false;
  }
}

export { DK_BLOCK, F_STRUCT, M_ROCK, type Debris };
