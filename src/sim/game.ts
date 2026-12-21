import {
  MAP, SEA, DAY_LEN, NIGHT_LEN, DUSK_WARN, FINAL_NIGHT, FIRST_DAY_BONUS, WATER_HIGH, WATER_LOW, BT, BLOCKS, RECIPES, SPEND,
  UNITS, GUARD, ARCHER, MAX_WORKERS, ARRIVALS_PER_DAWN, KIT_COST, START_RES, START_WORKERS, BALLISTA, CATAPULT, KEG, WARD,
  IRON_AHEAD, DIG_DEPTH, RES_NAME, GRAVITY, F_STRUCT, M_ROCK, CAMP_CAP, PILE_CAP, SPARK, MEND, KINDLE, CAIRN_ARRIVALS, TUNNEL,
  idx, colOf, cellX, cellY, cellZ, costText,
  type Cost, type NodeKind, type ResKind, type Role, type UnitKind,
} from './config';
import { RNG, clamp, smoothstep } from './rng';
import { Terrain } from './terrain';
import { World, type Block, type Cairn, type ResNode, type PlanCell } from './world';
import { Nav } from './nav';
import { Physics, DK_BOULDER, DK_CHUNK, DK_TREE, DK_BLOCK, type Debris, type RagState } from './physics';
import { makeUnit, resetUnitIds, type Unit } from './units';
import { tickCrew, releaseTask } from './crew';
import { tickRaider } from './raiders';

export const PK_ARROW = 0;
export const PK_BOLT = 1;
export const PK_TAR = 2;
/** A spark from a spark ward: it has no weight and follows its mark. */
export const PK_SPARK = 3;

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

export class Game {
  readonly rng: RNG;
  readonly terrain: Terrain;
  readonly world: World;
  readonly nav: Nav;
  readonly phys: Physics;
  readonly units: Unit[] = [];
  readonly byId = new Map<number, Unit>();
  /** What all the stores hold together. Read it freely; change it only through the store methods below. */
  readonly res: Record<ResKind, number> = { ...START_RES };
  /** What lies at the camp by the beacon (the rest is on the stockpiles). */
  readonly camp: Record<ResKind, number> = { ...START_RES };
  /** Weapons the hold owns; one is needed per guard / archer. */
  readonly kits = { guard: 0, archer: 0 };
  readonly projs: Proj[] = [];
  readonly turrets = new Map<number, Turret>();
  readonly stats = { kills: 0, lost: 0, built: 0, collapsed: 0, nights: 0, dug: 0, crafted: 0, cairns: 0, spilled: 0, glass: 0 };

  time = 0;
  day = 1;
  /** Seconds into the current day-night cycle. */
  clock = 0;
  night = false;
  warned = false;
  state: 'playing' | 'won' | 'lost' = 'playing';
  endless = false;
  /** The player rang the bell: everyone who is not a fighter takes shelter. */
  bell = false;
  autoShelter = true;
  autoRebuild = true;
  sheltering = false;
  /** Shore columns where tonight's raid comes ashore. */
  landing: number[] = [];
  enemies = 0;
  crew = 0;
  idleCrew = 0;
  /** Blueprints the crew recently could not get to. */
  unreachable = 0;
  private spawnQueue: SpawnItem[] = [];
  private quietT = 0;
  private lastField = -10;
  private lastShortNote = -100;
  private lastReachNote = -100;
  private lastPitNote = -1000;
  private wardT = 0;
  private lampT = 0;
  private lastRoomNote = -100;
  private lastSpillNote = -100;
  private hintT = 0;
  private readonly hinted = new Set<string>();
  private readonly blasts: { x: number; y: number; z: number }[] = [];
  private readonly rebuilds: { type: BT; x: number; y: number; z: number; dir: number; at: number }[] = [];
  private readonly hashP: Unit[][] = [];
  private readonly hashE: Unit[][] = [];
  private readonly rs: RagState = { x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1, speed: 0 };
  private readonly tp = { x: 0, y: 0, z: 0 };
  private readonly tq = { x: 0, y: 0, z: 0, w: 1 };
  private sweepT = 0;

  constructor(readonly seed: number) {
    resetUnitIds();
    this.rng = new RNG(seed);
    this.terrain = new Terrain(seed);
    this.world = new World(this.terrain, this.rng);
    this.nav = new Nav(this.world);
    this.phys = new Physics(this.world, new RNG((seed ^ 0x5bd1e995) >>> 0));
    this.world.phys = this.phys;
    this.world.onPileGone = (b, how) => this.pileGone(b, how);
    for (let i = 0; i < HW * HW; i++) {
      this.hashP.push([]);
      this.hashE.push([]);
    }
    this.placeCamp();
    // Two to build, two to break stone, one to fell and one at the sawhorse.
    const roles: Role[] = ['builder', 'builder', 'quarrier', 'quarrier', 'woodcutter', 'crafter', 'builder', 'miner'];
    for (let i = 0; i < START_WORKERS; i++) {
      const u = this.spawnWorker();
      if (u) u.role = roles[i % roles.length];
    }
    this.world.events.length = 0; // nothing is listening yet; the view builds from the lists
  }

  /** What the islanders brought with them: a sawhorse beside the beacon, so the first logs can be sawn. */
  private placeCamp(): void {
    const w = this.world;
    const bc = w.beacon;
    const spots: [number, number][] = [[4, 0], [4, 1], [-3, 1], [-3, 0], [0, 4], [1, 4], [0, -3], [1, -3], [4, -1], [-3, 2]];
    for (const [dx, dz] of spots) {
      const x = bc.x + dx, z = bc.z + dz;
      const y = this.terrain.h[colOf(x, z)];
      if (y !== bc.y || !w.canPlace(BT.Sawhorse, x, y, z)) continue;
      if (w.addBuilt(BT.Sawhorse, x, y, z)) return;
    }
  }

  rand = (): number => this.rng.next();

  // ---- clock ----------------------------------------------------------------------------------

  get dayLen(): number {
    return DAY_LEN + (this.day === 1 ? FIRST_DAY_BONUS : 0);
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
    for (let i = 0; i < HW * HW; i++) {
      this.hashP[i].length = 0;
      this.hashE[i].length = 0;
    }
    let enemies = 0;
    let crew = 0;
    let idle = 0;
    for (const u of this.units) {
      if (!u.alive) continue;
      const bx = clamp((u.x / HASH) | 0, 0, HW - 1);
      const bz = clamp((u.z / HASH) | 0, 0, HW - 1);
      if (u.team === 0) {
        this.hashP[bz * HW + bx].push(u);
        crew++;
        if (u.idle) idle++;
      } else {
        this.hashE[bz * HW + bx].push(u);
        enemies++;
      }
    }
    this.enemies = enemies;
    this.crew = crew;
    this.idleCrew = idle;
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

  /** Ask idle crew standing in a cell to step aside (something is about to be built there). */
  nudgeFrom(cell: number): void {
    const x = cellX(cell), y = cellY(cell), z = cellZ(cell);
    this.forNear(0, x + 0.5, z + 0.5, 1.6, (u) => {
      if (u.cell !== cell || u.rag || u.seg) return;
      if (u.task && u.task.t !== 'goto') return;
      for (let k = 0; k < 8; k++) {
        const dx = [1, -1, 0, 0, 1, 1, -1, -1][k];
        const dz = [0, 0, 1, -1, 1, -1, 1, -1][k];
        for (let dy = 0; dy >= -1; dy--) {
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

  canAfford(c: Cost): boolean {
    for (const k of SPEND) if ((c[k] ?? 0) > this.res[k]) return false;
    return true;
  }

  /** Take what something costs out of the stores, the ones nearest (x, z) first. */
  pay(c: Cost, x?: number, z?: number): void {
    for (const k of SPEND) if (c[k]) this.take(k, c[k]!, x, z);
  }

  refund(c: Cost, x?: number, z?: number): void {
    for (const k of SPEND) if (c[k]) this.add(k, c[k]!, x, z);
  }

  // ---- stores ---------------------------------------------------------------------------------
  // Materials lie in real places: at the camp by the beacon, which holds a little of everything, and
  // on stockpile pallets, each of which holds one kind. The crew carries to the nearest store with
  // room and fetches from the nearest that has what is wanted; when there is no room, gathering stops.

  /** Free room for a material in all the stores together. */
  roomFor(kind: ResKind): number {
    const w = this.world;
    let room = Math.max(0, CAMP_CAP - this.camp[kind]);
    for (const id of w.depots) {
      const b = w.blocks[id]!;
      if (b.demolish) continue;
      if (b.stock === 0) room += PILE_CAP;
      else if (b.store === kind) room += PILE_CAP - b.stock;
    }
    return room;
  }

  /** How much of a material the stores could hold as they stand (empty pallets count for every kind). */
  capacityFor(kind: ResKind): number {
    const w = this.world;
    let cap = CAMP_CAP;
    for (const id of w.depots) {
      const b = w.blocks[id]!;
      if (!b.demolish && (b.stock === 0 || b.store === kind)) cap += PILE_CAP;
    }
    return cap;
  }

  /** Put some of a material into one store (null = the camp). Returns how much went in. */
  putIn(store: Block | null, kind: ResKind, n: number): number {
    if (!store) {
      const k = Math.min(n, Math.max(0, CAMP_CAP - this.camp[kind]));
      this.camp[kind] += k;
      this.res[kind] += k;
      return k;
    }
    if (store.stock > 0 && store.store !== kind) return 0;
    const k = Math.min(n, PILE_CAP - store.stock);
    if (k <= 0) return 0;
    store.store = kind;
    store.stock += k;
    this.res[kind] += k;
    this.world.storeVersion++;
    this.world.ev({ t: 'pile', block: store });
    return k;
  }

  /** Take some of a material out of one store (null = the camp). Returns how much came out. */
  takeOut(store: Block | null, kind: ResKind, n: number): number {
    if (!store) {
      const k = Math.min(n, this.camp[kind]);
      this.camp[kind] -= k;
      this.res[kind] -= k;
      return k;
    }
    if (store.store !== kind) return 0;
    const k = Math.min(n, store.stock);
    if (k <= 0) return 0;
    store.stock -= k;
    if (store.stock === 0) store.store = null;
    this.res[kind] -= k;
    this.world.storeVersion++;
    this.world.ev({ t: 'pile', block: store });
    return k;
  }

  /** Put a material into the stores, the nearest with room first. What fits nowhere is heaped at the camp all the same. */
  add(kind: ResKind, n: number, x?: number, z?: number): void {
    if (n <= 0) return;
    const w = this.world;
    const bc = w.beacon;
    const px = x ?? bc.x + 1, pz = z ?? bc.z + 1;
    const cands: { s: Block | null; d: number }[] = [];
    if (this.camp[kind] < CAMP_CAP) cands.push({ s: null, d: Math.abs(bc.x + 1 - px) + Math.abs(bc.z + 1 - pz) });
    for (const id of w.depots) {
      const b = w.blocks[id]!;
      if (b.demolish) continue;
      if (b.stock === 0) cands.push({ s: b, d: Math.abs(b.x - px) + Math.abs(b.z - pz) + 3 });
      else if (b.store === kind && b.stock < PILE_CAP) cands.push({ s: b, d: Math.abs(b.x - px) + Math.abs(b.z - pz) });
    }
    cands.sort((a, b) => a.d - b.d);
    let left = n;
    for (const c of cands) {
      if (left <= 0) break;
      left -= this.putIn(c.s, kind, left);
    }
    if (left > 0) {
      this.camp[kind] += left;
      this.res[kind] += left;
    }
  }

  /** Take a material out of the stores, the nearest that have it first. Returns how much there was to take. */
  take(kind: ResKind, n: number, x?: number, z?: number): number {
    if (n <= 0) return 0;
    const w = this.world;
    const bc = w.beacon;
    const px = x ?? bc.x + 1, pz = z ?? bc.z + 1;
    const cands: { s: Block | null; d: number }[] = [];
    if (this.camp[kind] > 0) cands.push({ s: null, d: Math.abs(bc.x + 1 - px) + Math.abs(bc.z + 1 - pz) });
    for (const id of w.depots) {
      const b = w.blocks[id]!;
      if (b.store === kind && b.stock > 0) cands.push({ s: b, d: Math.abs(b.x - px) + Math.abs(b.z - pz) });
    }
    cands.sort((a, b) => a.d - b.d);
    let left = n;
    for (const c of cands) {
      if (left <= 0) break;
      left -= this.takeOut(c.s, kind, left);
    }
    return n - left;
  }

  /** Put a material straight into the camp, cap or no cap (the start of a game, tests). */
  grant(kind: ResKind, n: number): void {
    this.camp[kind] += n;
    this.res[kind] += n;
  }

  /** A stockpile with something on it has left the world. Taken down by the crew, its load goes to the other stores; smashed, it is lost. */
  private pileGone(b: Block, how: 'debris' | 'vanish' | 'cancel'): void {
    const kind = b.store;
    const n = b.stock;
    if (!kind || n <= 0) return;
    b.stock = 0;
    b.store = null;
    this.res[kind] -= n;
    if (how === 'vanish') this.add(kind, n, b.x, b.z);
    else this.note(`A stockpile was smashed: ${n} ${RES_NAME[kind]} lost.`, 'bad');
  }

  /** Cells beside every store that has room for this material. */
  dropGoals(kind: ResKind): number[] {
    const w = this.world;
    const out: number[] = [];
    if (this.camp[kind] < CAMP_CAP) for (const c of this.nav.beaconCells(2, false)) out.push(c);
    // A yard fills one pallet at a time: an empty pallet is only taken when no part-filled one of this kind lies near it.
    const part: Block[] = [];
    for (const id of w.depots) {
      const b = w.blocks[id]!;
      if (!b.demolish && b.store === kind && b.stock > 0 && b.stock < PILE_CAP) part.push(b);
    }
    for (const id of w.depots) {
      const b = w.blocks[id]!;
      if (b.demolish) continue;
      if (b.stock === 0) {
        let near = false;
        for (const p of part) if (Math.abs(p.x - b.x) + Math.abs(p.z - b.z) <= 6) near = true;
        if (near) continue;
      } else if (b.store !== kind || b.stock >= PILE_CAP) continue;
      for (const c of this.nav.besideColumn(b.x, b.z, b.y)) out.push(c);
    }
    return out;
  }

  /** Cells beside every store that holds any of these materials. */
  fetchGoals(kinds: readonly ResKind[]): number[] {
    const w = this.world;
    const out: number[] = [];
    let camp = false;
    for (const k of kinds) if (this.camp[k] > 0) camp = true;
    if (camp) for (const c of this.nav.beaconCells(2, false)) out.push(c);
    for (const id of w.depots) {
      const b = w.blocks[id]!;
      if (b.stock <= 0 || !b.store || !kinds.includes(b.store)) continue;
      for (const c of this.nav.besideColumn(b.x, b.z, b.y)) out.push(c);
    }
    return out;
  }

  /**
   * The store right beside a unit that it can put this material into (`put`) or take it from.
   * A stockpile, null for the camp, or undefined when there is none.
   */
  storeBeside(u: Unit, kind: ResKind, put: boolean): Block | null | undefined {
    const w = this.world;
    const ux = cellX(u.cell), uy = cellY(u.cell), uz = cellZ(u.cell);
    let best: Block | undefined;
    let bestScore = 0;
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          const b = w.blockAt(ux + dx, uy + dy, uz + dz);
          if (!b || !b.built || b.type !== BT.Depot) continue;
          let score = 0;
          if (put) {
            if (b.demolish) continue;
            if (b.stock === 0) score = 1;
            else if (b.store === kind && b.stock < PILE_CAP) score = 2;
          } else if (b.store === kind && b.stock > 0) score = 2 - b.stock / 100; // empty the smallest heap first
          if (score > bestScore) {
            bestScore = score;
            best = b;
          }
        }
      }
    }
    if (best) return best;
    const bc = w.beacon;
    if (ux >= bc.x - 2 && ux <= bc.x + 3 && uz >= bc.z - 2 && uz <= bc.z + 3 && Math.abs(uy - bc.y) <= 2) {
      if (put ? this.camp[kind] < CAMP_CAP : this.camp[kind] > 0) return null;
    }
    return undefined;
  }

  /** Is this unit standing at the camp by the beacon? */
  atCamp(u: Unit): boolean {
    const bc = this.world.beacon;
    const ux = cellX(u.cell), uy = cellY(u.cell), uz = cellZ(u.cell);
    return ux >= bc.x - 2 && ux <= bc.x + 3 && uz >= bc.z - 2 && uz <= bc.z + 3 && Math.abs(uy - bc.y) <= 2;
  }

  /** Someone is standing with a load and nowhere to put it. */
  noRoom(kind: ResKind): void {
    if (this.time - this.lastRoomNote < 30) return;
    this.lastRoomNote = this.time;
    this.note(`The stores are full of ${RES_NAME[kind]}: the gatherers have stopped. Build stockpiles - each pallet holds ${PILE_CAP} of one material.`, 'warn');
  }

  /** Material from a digging was tipped out because no store had room for it. */
  spilled(kind: ResKind, n: number): void {
    this.stats.spilled += n;
    if (this.time - this.lastSpillNote < 45) return;
    this.lastSpillNote = this.time;
    this.note(`No store has room for the ${RES_NAME[kind]} from the diggings: it is being tipped out and lost. Lay out stockpiles to keep it.`, 'warn');
  }

  /** The builders are waiting for something. Say what, and where it comes from. */
  shortage(c?: Cost): void {
    if (this.time - this.lastShortNote < 25) return;
    this.lastShortNote = this.time;
    let what = 'materials';
    if (c) for (const k of SPEND) if ((c[k] ?? 0) > this.res[k]) { what = RES_NAME[k]; break; }
    const how: Record<string, string> = {
      planks: this.res.logs > 0 ? ' Logs are waiting at the sawhorse: put a crafter on it.' : ' Planks are sawn from logs: send woodcutters out.',
      stone: ' Quarriers break it from boulders, or dig it out of rock.',
      iron: ' Iron is smelted from ore and brimstone at a furnace.',
      rope: ' Rope is made from flax at a loom.',
      brimglass: ' Brimglass is cast from iron and brimstone at a lamp bench.',
      brimstone: ' Brimstone lies in the rock under the yellow vents: dig for it.',
      earth: ' Earth comes out of the ground: mark some soil to dig.',
    };
    this.note(`Not enough ${what} for the blueprints - the builders are waiting.${how[what] ?? ''}`, 'warn');
  }

  cannotReach(): void {
    this.unreachable++;
    if (this.time - this.lastReachNote < 30) return;
    this.lastReachNote = this.time;
    this.note('Some blueprints are out of reach. Builders place two cells above their feet and jump up one block at a time - give them stairs.', 'warn');
  }

  /** The crew will not dig a hole it cannot get out of. */
  pitNote(): void {
    if (this.time - this.lastPitNote < 240) return;
    this.lastPitNote = this.time;
    this.note('The diggers are leaving steps so they can get out of the pit. Build stairs down into it and they will dig the rest.', 'info');
  }

  /** Is there something for a crafter to do at a workshop of this kind right now? */
  canCraft(type: BT): boolean {
    const r = RECIPES[type];
    if (!r) return false;
    for (const k of Object.keys(r.in) as ResKind[]) if (this.res[k] < (r.in[k] ?? 0)) return false;
    if (this.roomFor(r.out) < r.n) return false;
    // Brimglass is only cast when a blueprint is waiting for it.
    if (type === BT.Bench && (this.blueprintNeed().glass ?? 0) <= this.res.glass) return false;
    if (type === BT.Furnace) {
      // Brimstone is too scarce to burn for iron nobody is waiting for.
      const need = this.blueprintNeed();
      const wanted = need.iron ?? 0;
      if (this.res.iron >= wanted + IRON_AHEAD) return false;
      if (this.res.iron >= wanted && this.res.brim - (need.brim ?? 0) < (r.in.brim ?? 0)) return false;
    }
    return true;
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
    const u = this.addUnit(makeUnit('worker', 0, cell, this.rand));
    this.crew++;
    return u;
  }

  spawnEnemy(kind: UnitKind, cell: number): Unit {
    const u = makeUnit(kind, 1, cell, this.rand);
    const scale = 1 + 0.07 * (this.day - 1);
    u.maxHp = Math.round(u.maxHp * scale);
    u.hp = u.maxHp;
    u.spawnT = 1.1;
    this.addUnit(u);
    this.enemies++;
    this.world.ev({ t: 'spawn', id: u.id, x: u.x, y: u.y, z: u.z });
    return u;
  }

  countRole(role: Role): number {
    let n = 0;
    for (const u of this.units) if (u.alive && u.team === 0 && u.role === role) n++;
    return n;
  }

  setRole(u: Unit, role: Role): void {
    if (u.role === role) return;
    releaseTask(this, u);
    const was = u.maxHp;
    u.role = role;
    u.maxHp = role === 'guard' ? GUARD.hp : role === 'archer' ? ARCHER.hp : UNITS.worker.hp;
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

  /** Move one crew member into (+1) or out of (-1) a trade; builders are the pool both ways. */
  adjustRole(role: Role, delta: number): boolean {
    if (role === 'builder') return false;
    if (delta > 0) {
      let pick: Unit | null = null;
      for (const u of this.units) {
        if (!u.alive || u.team !== 0 || u.role !== 'builder') continue;
        if (!pick || (u.idle && !pick.idle) || (!u.task && pick.task)) pick = u;
      }
      if (!pick) {
        this.note('No builder left to reassign.', 'warn');
        return false;
      }
      if (role === 'guard' || role === 'archer') {
        if (this.countRole(role) >= this.kits[role]) {
          const cost = KIT_COST[role];
          if (!this.canAfford(cost)) {
            this.note(`${role === 'guard' ? 'A blade' : 'A bow'} takes ${costText(cost).replace(', ', ' and ')}.`, 'warn');
            return false;
          }
          this.pay(cost);
          this.kits[role]++;
        }
      }
      this.setRole(pick, role);
      return true;
    }
    let pick: Unit | null = null;
    for (const u of this.units) {
      if (!u.alive || u.team !== 0 || u.role !== role) continue;
      if (!pick || (u.idle && !pick.idle)) pick = u;
    }
    if (!pick) return false;
    this.setRole(pick, 'builder');
    return true;
  }

  hurt(u: Unit, dmg: number, kx = 0, ky = 0, kz = 0, tumble = false): void {
    if (!u.alive) return;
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
    if (u.alive) releaseTask(this, u);
    u.seg = null;
    u.path = null;
    u.rag = true;
    u.ragT = 0;
    u.ragFromY = u.y;
    u.breakId = 0;
    this.phys.startRagdoll(u.id, u.x, u.y, u.z, vx, vy, vz, def.radius, Math.max(def.height, def.radius * 2 + 0.05));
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
      this.note('One of the crew has fallen.', 'bad');
    } else {
      this.stats.kills++;
      this.enemies--;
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
      if (y >= H && y - H <= 1 && !w.colBlocked[colOf(x, z)] && H >= SEA - (enemy ? 1 : 0)) {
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
      u.x = cellX(cell) + 0.5 + u.ox;
      u.z = cellZ(cell) + 0.5 + u.oz;
      u.y = this.nav.footY(cell, u.x, u.z);
      u.stun = 0.7;
      u.qx = 0; u.qy = 0; u.qz = 0; u.qw = 1;
      u.navV = this.world.navVersion;
      if (fell > 2.5 && u.kind !== 'maw') this.hurt(u, (fell - 2) * 9);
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
    for (let dy = -r; dy <= r; dy++) {
      for (let dz = -r; dz <= r; dz++) {
        for (let dx = -r; dx <= r; dx++) {
          const b = w.blockAt(cx + dx, cy + dy, cz + dz);
          if (!b || !b.built) continue;
          const ox = b.x + 0.5 - x, oy = b.y + 0.5 - y, oz = b.z + 0.5 - z;
          const d = Math.hypot(ox, oy, oz);
          if (d > radius) continue;
          const f = 1 - d / radius;
          const inv = 1 / Math.max(d, 0.4);
          this.damageBlock(b, blockDmg * f, ox * inv * 7 * f, 3 + 5 * f, oz * inv * 7 * f, false);
        }
      }
    }
    const bc = w.beacon;
    const bd = Math.hypot(bc.x + 1 - x, bc.z + 1 - z);
    if (bd < radius + 1 && Math.abs(bc.y + 1 - y) < radius + 1) this.damageBeacon(blockDmg * 0.1 * (1 - bd / (radius + 1)));
    // A crater, if the blast was near the ground.
    let dug = 0;
    for (let dz = -2; dz <= 2; dz++) {
      for (let dx = -2; dx <= 2; dx++) {
        const gx = cx + dx, gz = cz + dz;
        if (Math.hypot(gx + 0.5 - x, gz + 0.5 - z) > Math.min(1.7, radius * 0.55)) continue;
        if (!w.terrain.inBounds(gx, gz)) continue;
        const H = w.terrain.h[colOf(gx, gz)];
        if (Math.abs(H - y) > 1.6) continue;
        if (Math.max(Math.abs(gx - bc.x - 0.5), Math.abs(gz - bc.z - 0.5)) < 3) continue;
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
        if (p.x > bc.x - 0.2 && p.x < bc.x + 2.2 && p.z > bc.z - 0.2 && p.z < bc.z + 2.2 && p.y < bc.y + 5) {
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
    for (let dy = -1; dy <= 1; dy++) {
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          const b = w.blockAt(cx + dx, cy + dy, cz + dz);
          if (!b || !b.built) continue;
          const d = Math.hypot(b.x + 0.5 - x, b.y + 0.5 - y, b.z + 0.5 - z);
          if (d > 1.5) continue;
          this.damageBlock(b, UNITS.lobber.blockDmg * (1.15 - d * 0.55), (p.vx / sp) * 3, 1, (p.vz / sp) * 3, true);
        }
      }
    }
    const bc = w.beacon;
    if (Math.hypot(bc.x + 1 - x, bc.z + 1 - z) < 2.4 && y < bc.y + 6) this.damageBeacon(UNITS.lobber.blockDmg * 0.5);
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
      const mx = b.x + 0.5, my = b.y + 0.95, mz = b.z + 0.5;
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
   * Wards: a brimstone lamp whose light the sea-things cannot stand. Every raider it falls on is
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
        c.progress = Math.min(1, c.progress + dt / KINDLE.time);
        b.lit = this.time;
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

  /** A cold cairn light has been woken: it lights the ground around it for wards, and guides more islanders in. */
  lightCairn(c: Cairn): void {
    if (c.lit) return;
    c.lit = true;
    c.progress = 1;
    this.stats.cairns++;
    const w = this.world;
    w.lightDirty = true;
    w.ev({ t: 'cairnLit', id: c.id, x: c.x + 0.5, y: c.y + 2, z: c.z + 0.5 });
    const left = w.cairns.filter((o) => !o.lit).length;
    this.note(
      `The cairn light on the ${this.compassOf(colOf(c.x, c.z))} skerry burns again. Wards work in its light, and one more islander will find the way here each dawn.` +
        (left ? ` ${left} still cold.` : ' All four are lit.'),
      'good',
    );
  }

  /** How many cairn lights are burning. */
  litCairns(): number {
    let n = 0;
    for (const c of this.world.cairns) if (c.lit) n++;
    return n;
  }

  /** Loose masonry, boulders and falling trees hurt whoever they land on. */
  private debrisHits(): void {
    const tp = this.tp;
    const tq = this.tq;
    for (const d of this.phys.landings) {
      this.phys.read(d, tp, tq);
      this.world.ev({ t: 'boulder', x: tp.x, y: tp.y, z: tp.z });
      this.forNear(1, tp.x, tp.z, CATAPULT.splash, (u, d2) => {
        if (Math.abs(u.y - tp.y) > 2.5) return;
        const dist = Math.sqrt(d2);
        const f = 1 - dist / CATAPULT.splash;
        const inv = 1 / Math.max(dist, 0.3);
        this.hurt(u, CATAPULT.dmg * (0.35 + 0.65 * f), (u.x - tp.x) * inv * 7, 5, (u.z - tp.z) * inv * 7, true);
      });
    }
    for (const d of this.phys.debris) {
      if (d.kind === DK_CHUNK || d.hitCd > 0 || d.age < 0.1 || d.wet) continue;
      const v = this.phys.velOf(d);
      const sp = Math.hypot(v.x, v.y, v.z);
      if (sp < 3.4) continue;
      const vx = v.x, vz = v.z;
      this.phys.read(d, tp, tq);
      let px = tp.x, py = tp.y, pz = tp.z;
      let reach = 0.62;
      let weight = d.kind === DK_BOULDER ? 9 : d.type === BT.Stone ? 6 : 2.6;
      if (d.kind === DK_TREE) {
        // The trunk's middle, in world space.
        const l = d.size * 0.6;
        px += 2 * (tq.x * tq.y - tq.w * tq.z) * l;
        py += (1 - 2 * (tq.x * tq.x + tq.z * tq.z)) * l;
        pz += 2 * (tq.y * tq.z + tq.w * tq.x) * l;
        reach = 0.9;
        weight = 4;
      }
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
      const dx = b.x + 0.5 - (bc.x + 1);
      const dz = b.z + 0.5 - (bc.z + 1);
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
    const path = this.nav.findPath(u.cell, free, 5000);
    if (!path) return -1;
    return path.length ? path[path.length - 1] : u.cell;
  }

  /** What will come ashore on night n. */
  raidPlan(n: number): Record<UnitKind, number> {
    return {
      worker: 0,
      scuttler: 3 + 3 * n,
      breaker: n >= 2 ? n - 1 : 0,
      lobber: n >= 3 ? n - 2 : 0,
      maw: n === FINAL_NIGHT ? 1 : n > FINAL_NIGHT ? 1 + ((n - FINAL_NIGHT) >> 1) : 0,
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
    this.landing = sites;
    const plan = this.raidPlan(n);
    const list: UnitKind[] = [];
    for (let i = 0; i < plan.scuttler; i++) list.push('scuttler');
    for (let i = 0; i < plan.breaker; i++) list.splice(this.rng.int(Math.min(3, list.length), list.length), 0, 'breaker');
    for (let i = 0; i < plan.lobber; i++) list.splice(this.rng.int(Math.min(5, list.length), list.length), 0, 'lobber');
    for (let i = 0; i < plan.maw; i++) list.push('maw');
    const window = NIGHT_LEN * 0.5;
    this.spawnQueue = list.map((kind, i) => ({
      at: this.dayLen + 3 + (i / Math.max(1, list.length)) * window + this.rng.range(0, 2.5),
      kind,
      site: sites[i % sites.length],
    }));
    this.spawnQueue.sort((a, b) => a.at - b.at);
    const names = [...new Set(sites.map((s) => this.compassOf(s)))];
    this.world.ev({ t: 'dusk', n });
    this.note(`Night ${n} is coming. Shapes in the water off the ${names.join(' and ')} shore.`, 'warn');
    // Two things a new keeper tends to miss.
    const archers = this.countRole('archer');
    if (archers + this.countRole('guard') === 0) {
      this.note('Nobody is armed. In the Crew panel, give some hands a bow or a blade before dark.', 'warn');
    } else if (!this.tipWalls && archers > 0 && this.world.structs.size >= 12) {
      const bats = new Set(this.battlements());
      let up = false;
      for (const u of this.units) if (u.alive && u.team === 0 && u.role === 'archer' && bats.has(u.station)) up = true;
      if (!up) {
        this.tipWalls = true;
        this.note('Your archers are on the ground, where a wall only blocks their view. Give them steps - a block one high beside a block two high - and they man the wall top by themselves.', 'info');
      }
    }
  }

  private tickClock(dt: number): void {
    this.clock += dt;
    const d = this.dayLen;
    // A minute into the first day: the one thing that loses the first night.
    if (!this.tipArm && this.day === 1 && this.clock >= 70) {
      this.tipArm = true;
      if (this.countRole('archer') + this.countRole('guard') === 0) {
        this.note('Before dark, open the Crew panel and give two or three hands a bow or a blade. Unarmed crew can only shelter by the beacon.', 'info');
      }
    }
    if (!this.warned && this.clock >= d - DUSK_WARN) {
      this.warned = true;
      this.planRaid();
    }
    if (!this.night && this.clock >= d) {
      this.night = true;
      this.quietT = 0;
      this.world.ev({ t: 'night', n: this.day });
    }
    if (this.night) {
      while (this.spawnQueue.length && this.spawnQueue[0].at <= this.clock) {
        const it = this.spawnQueue.shift()!;
        const cell = this.landingCell(it.site);
        if (cell >= 0) this.spawnEnemy(it.kind, cell);
      }
      if (this.spawnQueue.length === 0 && this.enemies === 0) {
        this.quietT += dt;
        if (this.quietT > 6) this.clock = Math.max(this.clock, d + NIGHT_LEN - 5);
      } else this.quietT = 0;
      if (this.clock >= d + NIGHT_LEN) this.dawn();
    }
    this.sheltering = this.bell || (this.autoShelter && this.night && (this.enemies > 0 || this.spawnQueue.length > 0));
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
    for (const u of this.units) if (u.alive && u.team === 1) u.burn = true;
    let arrived = 0;
    const due = ARRIVALS_PER_DAWN + this.litCairns() * CAIRN_ARRIVALS;
    for (let i = 0; i < due && this.crew < MAX_WORKERS; i++) if (this.spawnWorker()) arrived++;
    this.world.ev({ t: 'dawn', n: this.day, a: arrived });
    if (survived === FINAL_NIGHT && !this.endless) {
      this.state = 'won';
      this.world.ev({ t: 'won' });
    } else {
      this.note(
        arrived ? `Dawn of day ${this.day}. ${arrived} more hands have rowed over to join you.` : `Dawn of day ${this.day}.`,
        'good',
      );
    }
  }

  // ---- the main step --------------------------------------------------------------------------

  update(dt: number): void {
    const w = this.world;
    if (this.state === 'lost') {
      // Let the rubble settle, nothing else.
      this.phys.step(dt, this.waterLevel);
      this.syncRagdolls(dt);
      return;
    }
    this.time += dt;
    if (this.state === 'playing') this.tickClock(dt);

    if (w.lightDirty) w.refreshLight();
    if (w.structDirty) this.collapse();
    if (this.blasts.length) {
      const list = this.blasts.splice(0, this.blasts.length);
      for (const b of list) this.explode(b.x, b.y, b.z, KEG.radius, KEG.dmg, KEG.blockDmg);
    }
    if (this.rebuilds.length && this.rebuilds[0].at <= this.time) {
      const r = this.rebuilds.shift()!;
      if (w.canPlace(r.type, r.x, r.y, r.z)) w.addBlueprint(r.type, r.x, r.y, r.z, r.dir);
    }

    this.rebuildHash();
    if (this.enemies > 0 && this.nav.eVersion !== w.navVersion && this.time - this.lastField > 0.35) {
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
      if (u.navV !== w.navVersion && !u.seg) {
        u.navV = w.navVersion;
        if (!this.checkFooting(u)) continue;
      }
      if (u.team === 0) tickCrew(this, u, dt);
      else tickRaider(this, u, dt);
    }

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
      if (this.crew <= 0 && this.state === 'playing') {
        this.state = 'lost';
        this.world.ev({ t: 'lost' });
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
    if (r.logs >= 10 && r.wood < 12 && this.countRole('crafter') === 0 && has(BT.Sawhorse)) {
      this.hint('crafter', 'Logs are piling up unsawn. Builders only saw when they have nothing to build - give the sawhorse a crafter in the Crew panel.');
    } else if (r.logs >= 6 && !has(BT.Sawhorse)) this.hint('sawhorse', 'Logs are no use until they are sawn into planks. Build a sawhorse.');
    else if (r.flax >= 3 && !has(BT.Loom)) this.hint('loom', 'Flax is lying unused. A loom works it into rope, for bows and war machines.');
    else if (r.ore >= 3 && !has(BT.Furnace)) this.hint('furnace', 'Ore is no use raw. A furnace smelts it into iron, burning one brimstone for every three ore.');
    else if (r.ore >= 3 && r.brim < 1 && has(BT.Furnace)) {
      this.hint('brim', 'The furnace is cold: it needs brimstone. Look for vents crusted with yellow, work them, then dig under them.');
    } else if (this.day >= 2 && r.rope < 2 && r.flax === 0 && this.countRole('forager') === 0 && w.nodes.some((n) => n && n.kind === 'flax')) {
      this.hint('forager', 'Rope is running low. Send a forager to the blue-flowered flax, and build a loom to work it.');
    } else if (this.day >= 2 && r.iron < 4 && r.ore === 0 && this.countRole('miner') === 0) {
      this.hint('miner', 'Iron is running low. Miners work the rust-red outcrops; the ore lies in the rock beneath, so mark the ground there to dig.');
    }
    if (this.hinted.size === before) {
      let tight: ResKind | null = null;
      for (const k of ['stone', 'wood', 'logs', 'ore'] as const) if (this.res[k] >= CAMP_CAP - 6 && this.roomFor(k) <= 6) tight = k;
      let dark = false;
      for (const id of w.lamps) {
        const b = w.blocks[id]!;
        if (!b.on && b.type !== BT.Kindler && b.type !== BT.Relay) dark = true;
      }
      let spans = false;
      for (const id of w.structs) if (w.blocks[id]!.type === BT.Span) spans = true;
      if (tight) {
        this.hint('stock', `The camp is nearly full of ${RES_NAME[tight]}, and it only holds ${CAMP_CAP} of each. Lay out stockpiles: each pallet takes ${PILE_CAP} of one material, and the gatherers stop when there is no room.`);
      } else if (dark) {
        this.hint('dark', 'A ward stands outside the beacon\'s light and is dark. Carry the light to it with relay lamps: each must stand in the light of the beacon, a lit cairn or another lit relay.');
      } else if (this.day >= 2 && !spans && this.clock > 20 && !this.night) {
        this.hint('skerries', 'The skerries across the water hold the richest ore and brimstone, and a cold cairn light each. Find where a channel is narrowest and drag a bridge span across from the shore.');
      } else if (spans && w.cairns.some((c) => !c.lit) && this.day >= 3 && !w.lamps.size) {
        this.hint('cairn', 'The old cairn lights on the skerries can be woken. Build a lamp bench to cast brimglass, then set a kindling ward within 3 cells of a cairn.');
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
      else this.world.addNode('tree', x, z, this.rng.int(5, 8));
      return;
    }
  }

  /** A tree or outcrop has been worked out. */
  nodeDone(n: ResNode, by: Unit): void {
    const w = this.world;
    const dx = n.x + 0.5 - by.x;
    const dz = n.z + 0.5 - by.z;
    w.removeNode(n, dx, dz);
    if (n.kind === 'tree' || n.kind === 'flax') {
      if (n.kind === 'tree') this.phys.spawnTree(n.x + 0.5, n.y, n.z + 0.5, dx, dz, 2.6 + n.seed * 1.0, n.seed);
      const wait = n.kind === 'tree' ? 1.2 + this.rand() * 0.8 : 0.9 + this.rand() * 0.5;
      w.regrow.push({ x: n.x, z: n.z, at: this.time + (DAY_LEN + NIGHT_LEN) * wait, kind: n.kind });
      w.regrow.sort((a, b) => a.at - b.at);
    } else {
      this.phys.spawnChunks(n.x + 0.5, n.y + 0.3, n.z + 0.5, 7, 3.2, n.kind === 'ore' ? 2 : n.kind === 'brim' ? 5 : 0, 0.17);
      if (n.kind !== 'rock') {
        this.hint(
          n.kind,
          n.kind === 'ore'
            ? 'That outcrop is worked out, but it only marked the place: the lode lies in the rock below. Mark the ground there to dig.'
            : 'The vent is worked out, but the brimstone itself lies a few cells down in the rock. Mark the ground there to dig.',
        );
      }
    }
  }

  // ---- player commands ------------------------------------------------------------------------

  /** Lay blueprints. Cells that nothing would hold up are refused. Returns how many were placed / refused. */
  placeBlueprints(cells: PlanCell[]): { placed: number; refused: number } {
    const w = this.world;
    const seen = new Set<number>();
    const ok: PlanCell[] = [];
    for (const c of cells) {
      const key = idx(c.x, c.y, c.z);
      if (seen.has(key) || !w.canPlace(c.type, c.x, c.y, c.z)) continue;
      if (c.type === BT.Kindler && !w.cairnNear(c.x, c.z)) continue; // it has nothing to wake here
      seen.add(key);
      ok.push(c);
    }
    const sup = w.planSupport(ok);
    let placed = 0;
    for (let i = 0; i < ok.length; i++) {
      if (!sup[i]) continue;
      if (w.addBlueprint(ok[i].type, ok[i].x, ok[i].y, ok[i].z, ok[i].dir ?? 0)) placed++;
    }
    return { placed, refused: cells.length - placed };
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
      for (let y = H; y < H + 30 && y < 38; y++) {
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

  markDig(cols: { x: number; z: number }[]): number {
    const w = this.world;
    let n = 0;
    const bc = w.beacon;
    for (const c of cols) {
      if (!w.canDig(c.x, c.z)) continue;
      if (c.x >= bc.x - 2 && c.x <= bc.x + 3 && c.z >= bc.z - 2 && c.z <= bc.z + 3) continue;
      const col = colOf(c.x, c.z);
      if (w.digMark[col] >= DIG_DEPTH || w.terrain.h[col] - w.digMark[col] <= SEA) continue;
      w.setDig(c.x, c.z, w.digMark[col] + 1);
      n++;
    }
    return n;
  }

  /**
   * Mark a passage to be dug: cells in a row, each with the level of its floor. It is two cells
   * high, three where the floor steps (so that there is room to jump). Where too little ground
   * lies over it for a roof, it becomes an open cutting instead. Returns how many cells were marked.
   */
  markTunnel(path: { x: number; z: number; f: number }[]): number {
    const w = this.world;
    const t = w.terrain;
    const bc = w.beacon;
    let n = 0;
    for (let i = 0; i < path.length; i++) {
      const p = path[i];
      if (p.x < 2 || p.z < 2 || p.x >= MAP - 2 || p.z >= MAP - 2 || p.f < SEA) continue;
      if (p.x >= bc.x - 3 && p.x <= bc.x + 4 && p.z >= bc.z - 3 && p.z <= bc.z + 4) continue;
      const col = colOf(p.x, p.z);
      const H = t.h[col];
      if (H <= p.f) continue; // open already at this level
      let top = p.f;
      if (i > 0) top = Math.max(top, path[i - 1].f);
      if (i + 1 < path.length) top = Math.max(top, path[i + 1].f);
      top += 1;
      if (top > H - 1 - TUNNEL.roof) {
        if (!w.canDig(p.x, p.z)) continue;
        const depth = Math.min(DIG_DEPTH, H - p.f);
        if (w.digMark[col] < depth) {
          w.setDig(p.x, p.z, depth);
          n++;
        }
        continue;
      }
      for (let y = p.f; y <= top; y++) {
        const cell = idx(p.x, y, p.z);
        if (!t.canCarve(p.x, y, p.z) || w.cellBlock[cell] || w.boreSet.has(cell)) continue;
        w.setBore(cell, true);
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
      const fighter = u.role === 'guard' || u.role === 'archer';
      if (fighter) {
        u.station = dest;
        u.posted = true;
      }
      u.task = { t: 'goto', cell: dest, hold: fighter ? 0 : 12, shelter: false };
      u.path = null;
    }
  }

  orderAttack(ids: number[], targetId: number): void {
    for (const id of ids) {
      const u = this.byId.get(id);
      if (!u || !u.alive || u.team !== 0) continue;
      if (u.role !== 'guard' && u.role !== 'archer') continue;
      releaseTask(this, u);
      u.target = targetId;
      u.forced = true;
    }
  }

  /** Put crew to work on a tree, outcrop or lode (this also changes their trade). */
  orderGather(ids: number[], node: ResNode): void {
    const trade: Record<NodeKind, Role> = { tree: 'woodcutter', flax: 'forager', rock: 'quarrier', ore: 'miner', brim: 'miner' };
    const role = trade[node.kind];
    for (const id of ids) {
      const u = this.byId.get(id);
      if (!u || !u.alive || u.team !== 0 || u.rag) continue;
      if (u.role === 'guard' || u.role === 'archer') continue;
      this.setRole(u, role);
      releaseTask(this, u);
      u.lastNode = node.id;
      u.think = 0;
    }
  }

  continueEndless(): void {
    if (this.state !== 'won') return;
    this.endless = true;
    this.state = 'playing';
    this.note('The fleet has come, and you stay on. The sea is not done with this rock.', 'info');
  }

  /** Cost of a set of planned cells, and whether the hold can pay for all of it right now. */
  costOf(cells: PlanCell[]): Cost {
    const total: Cost = {};
    for (const c of cells) {
      const k = BLOCKS[c.type].cost;
      for (const r of SPEND) if (k[r]) total[r] = (total[r] ?? 0) + k[r]!;
    }
    return total;
  }

  private needV = -1;
  private needCache: Cost = {};
  /** Materials all open blueprints still need (for the HUD, and for the furnace to know what to make). */
  blueprintNeed(): Cost {
    const w = this.world;
    // Blueprints come and go with events; the count and the newest id together are a cheap fingerprint.
    const v = w.blueprints.size * 100003 + w.blocks.length;
    if (v !== this.needV) {
      this.needV = v;
      const total: Cost = {};
      for (const id of w.blueprints) {
        const k = BLOCKS[w.blocks[id]!.type].cost;
        for (const r of SPEND) if (k[r]) total[r] = (total[r] ?? 0) + k[r]!;
      }
      this.needCache = total;
    }
    // Brimglass that is still to be cast needs its own iron and brimstone.
    const direct = this.needCache;
    const cast = Math.max(0, (direct.glass ?? 0) - this.res.glass);
    if (cast === 0) return direct;
    const r = RECIPES[BT.Bench]!.in;
    return { ...direct, iron: (direct.iron ?? 0) + cast * (r.iron ?? 0), brim: (direct.brim ?? 0) + cast * (r.brim ?? 0) };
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
