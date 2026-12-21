import {
  MAP, MAXY, SEA, GRID_N, BT, BLOCKS, RECIPES, F_SUPPORT, F_STRUCT, F_DEVICE, STAIR_SHIFT, FILL_RISE, M_GRASS, M_ROCK, M_SAND,
  BEACON_HP, idx, colOf, cellX, cellY, cellZ, type NodeKind,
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
}

const LAYER = MAP * MAP;
const UNSUPPORTED = 127;

export interface PlanCell {
  x: number;
  y: number;
  z: number;
  type: BT;
  /** Stairs: which way they climb. */
  dir?: number;
}

export class World {
  /** Block id + 1 for every occupied cell (built or blueprint), else 0. */
  readonly cellBlock = new Int32Array(GRID_N);
  /** Navigation / structure flags of built blocks only. */
  readonly flags = new Uint8Array(GRID_N);
  /** 1 = a resource node stands on this column, 2 = the beacon. */
  readonly colBlocked = new Uint8Array(MAP * MAP);
  readonly colNode = new Int32Array(MAP * MAP);
  /** Highest occupied built cell + 1 per column (0 = nothing built). */
  readonly colTop = new Uint8Array(MAP * MAP);
  /** Levels the player has asked to be dug away, per column. */
  readonly digMark = new Uint8Array(MAP * MAP);
  readonly digClaim = new Int32Array(MAP * MAP);
  /** Columns that currently carry a dig mark. */
  readonly digSet = new Set<number>();
  /** Game time until which the crew leaves a marked column alone (digging it would leave no way out). */
  readonly digBad = new Float32Array(MAP * MAP);

  readonly blocks: (Block | undefined)[] = [undefined];
  readonly blueprints = new Set<number>();
  readonly demolish = new Set<number>();
  readonly devices = new Set<number>();
  readonly depots = new Set<number>();
  /** Sawhorses, looms and furnaces. */
  readonly workshops = new Set<number>();
  readonly wards = new Set<number>();
  readonly structs = new Set<number>();
  readonly nodes: (ResNode | undefined)[] = [undefined];
  readonly regrow: { x: number; z: number; at: number; kind: NodeKind }[] = [];
  readonly beacon: { x: number; z: number; y: number; hp: number; maxHp: number };

  /** Bumped whenever walkability may have changed. */
  navVersion = 1;
  structDirty = false;
  readonly events: Ev[] = [];
  phys: PhysHooks | null = null;
  digCount = 0;

  private readonly nodeAt = new Int32Array(GRID_N).fill(-1);

  constructor(readonly terrain: Terrain, private readonly rng: RNG) {
    const t = terrain;
    this.beacon = { x: t.startX - 1, z: t.startZ - 1, y: t.startY, hp: BEACON_HP, maxHp: BEACON_HP };
    for (let dz = 0; dz < 2; dz++) {
      for (let dx = 0; dx < 2; dx++) {
        const c = colOf(this.beacon.x + dx, this.beacon.z + dz);
        this.colBlocked[c] = 2;
        // The beacon stands on level ground whatever the noise did.
        t.h[c] = t.startY;
        t.h0[c] = t.startY;
        t.mat[c] = M_GRASS;
        t.mat0[c] = M_GRASS;
        t.soil[c] = Math.max(1, t.soil[c]);
      }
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
    if (y < this.terrain.h[z * MAP + x]) return true;
    return (this.flags[idx(x, y, z)] & F_STRUCT) !== 0;
  }

  /** Terrain or any built block with one of the given flags. */
  solid(x: number, y: number, z: number, mask: number): boolean {
    if (x < 0 || z < 0 || x >= MAP || z >= MAP || y < 0) return true;
    if (y >= MAXY) return false;
    if (y < this.terrain.h[z * MAP + x]) return true;
    return (this.flags[idx(x, y, z)] & mask) !== 0;
  }

  // ---- blocks -------------------------------------------------------------------------------

  /** Could a blueprint of this type go into this cell at all? */
  canPlace(type: BT, x: number, y: number, z: number): boolean {
    if (!this.inGrid(x, y, z) || y > MAXY - 4) return false;
    if (x < 1 || z < 1 || x >= MAP - 1 || z >= MAP - 1) return false;
    const c = colOf(x, z);
    if (y < this.terrain.h[c]) return false;
    if (this.terrain.h[c] < SEA - 1) return false; // not out in deep water
    if (this.colBlocked[c]) return false;
    if (this.cellBlock[idx(x, y, z)]) return false;
    if (type === BT.None) return false;
    // Earth only goes on the ground (or on earth still to be tipped), and only so high.
    if (type === BT.Earth && y >= this.terrain.h0[c] + FILL_RISE) return false;
    return true;
  }

  addBlueprint(type: BT, x: number, y: number, z: number, dir = 0): Block | null {
    if (!this.canPlace(type, x, y, z)) return null;
    const def = BLOCKS[type];
    const b: Block = {
      id: this.blocks.length, type, x, y, z, hp: def.hp, maxHp: def.hp, built: false, stress: UNSUPPORTED,
      claimed: 0, badUntil: 0, demolish: false, uses: 0, seed: this.rng.next(), dir: dir & 3, work: 0, lit: -100,
    };
    this.blocks.push(b);
    this.cellBlock[idx(x, y, z)] = b.id;
    this.blueprints.add(b.id);
    if (this.digMark[colOf(x, z)]) this.setDig(x, z, 0);
    this.ev({ t: 'blockAdd', block: b });
    return b;
  }

  /** Turn a blueprint into a real block. */
  finishBlock(b: Block): void {
    if (b.built) return;
    const def = BLOCKS[b.type];
    b.built = true;
    b.claimed = 0;
    b.hp = def.hp;
    this.blueprints.delete(b.id);
    const i = idx(b.x, b.y, b.z);
    this.flags[i] = b.type === BT.Stairs ? def.flags | (b.dir << STAIR_SHIFT) : def.flags;
    const c = colOf(b.x, b.z);
    if (b.y + 1 > this.colTop[c]) this.colTop[c] = b.y + 1;
    if (def.flags & F_STRUCT) this.structs.add(b.id);
    if (def.flags & F_DEVICE) this.devices.add(b.id);
    if (b.type === BT.Depot) this.depots.add(b.id);
    if (RECIPES[b.type]) this.workshops.add(b.id);
    if (b.type === BT.Ward) this.wards.add(b.id);
    b.stress = this.localStress(b);
    this.phys?.addBlock(b);
    this.navVersion++;
    this.structDirty = true;
    this.ev({ t: 'blockBuilt', block: b });
  }

  /** Place a finished block directly (start of game, tests, debug). */
  addBuilt(type: BT, x: number, y: number, z: number, dir = 0): Block | null {
    const b = this.addBlueprint(type, x, y, z, dir);
    if (b) this.finishBlock(b);
    return b;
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
    const i = idx(b.x, b.y, b.z);
    this.cellBlock[i] = 0;
    this.blocks[b.id] = undefined;
    this.blueprints.delete(b.id);
    this.demolish.delete(b.id);
    if (b.built) {
      this.flags[i] = 0;
      this.structs.delete(b.id);
      this.devices.delete(b.id);
      this.depots.delete(b.id);
      this.workshops.delete(b.id);
      this.wards.delete(b.id);
      const c = colOf(b.x, b.z);
      if (this.colTop[c] === b.y + 1) {
        let top = b.y;
        const floor = this.terrain.h[c];
        while (top > floor && this.flags[idx(b.x, top - 1, b.z)] === 0) top--;
        this.colTop[c] = top > floor ? top : 0;
      }
      this.phys?.removeBlock(b);
      if (how === 'debris') this.phys?.spawnDebris(b.type, b.x + 0.5, b.y + 0.5, b.z + 0.5, ix, iy, iz);
      this.navVersion++;
      this.structDirty = true;
    }
    this.ev({ t: 'blockRemove', block: b, s: how });
  }

  /** Stress this block would have right now, judging by its built neighbours. */
  localStress(b: { x: number; y: number; z: number; type: BT }): number {
    const def = BLOCKS[b.type];
    const t = this.terrain;
    const H = t.h[colOf(b.x, b.z)];
    const below = b.y > 0 ? this.blockAt(b.x, b.y - 1, b.z) : undefined;
    if (def.flags & F_DEVICE) {
      if (b.y === H) return 0;
      if (below && below.built && BLOCKS[below.type].flags & F_SUPPORT && below.stress !== UNSUPPORTED) return 0;
      return UNSUPPORTED;
    }
    if (b.y === H) return 0;
    let s = UNSUPPORTED;
    if (below && below.built && BLOCKS[below.type].flags & F_STRUCT && below.stress !== UNSUPPORTED) s = below.stress;
    for (const [dx, dz] of NEIGH4) {
      if (t.height(b.x + dx, b.z + dz) > b.y) s = Math.min(s, 1);
      const n = this.blockAt(b.x + dx, b.y, b.z + dz);
      if (n && n.built && BLOCKS[n.type].flags & F_STRUCT && n.stress !== UNSUPPORTED) s = Math.min(s, n.stress + 1);
    }
    const above = this.blockAt(b.x, b.y + 1, b.z);
    if (above && above.built && BLOCKS[above.type].flags & F_STRUCT && above.stress !== UNSUPPORTED) {
      s = Math.min(s, above.stress + 1);
    }
    return s <= def.span ? s : UNSUPPORTED;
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
  private supportPass(cells: number[], spans: number[]): Int8Array {
    const n = cells.length;
    const stress = new Int8Array(n).fill(UNSUPPORTED);
    const nodeAt = this.nodeAt;
    const h = this.terrain.h;
    for (let i = 0; i < n; i++) nodeAt[cells[i]] = i;
    const buckets: number[][] = [[], [], [], [], []];
    for (let i = 0; i < n; i++) {
      const cell = cells[i];
      const x = cellX(cell);
      const y = cellY(cell);
      const z = cellZ(cell);
      if (y <= h[z * MAP + x]) {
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
    for (let s = 0; s < 4; s++) {
      const q = buckets[s];
      for (let qi = 0; qi < q.length; qi++) {
        const i = q[qi];
        if (stress[i] !== s) continue;
        const cell = cells[i];
        const x = cellX(cell);
        const y = cellY(cell);
        const z = cellZ(cell);
        if (y + 1 < MAXY) {
          const j = nodeAt[cell + LAYER];
          if (j >= 0 && stress[j] > s && s <= spans[j]) {
            stress[j] = s;
            q.push(j);
          }
        }
        const s1 = s + 1;
        if (s1 > 3) continue;
        const next = buckets[s1];
        let j: number;
        if (x > 0 && (j = nodeAt[cell - 1]) >= 0 && stress[j] > s1 && s1 <= spans[j]) { stress[j] = s1; next.push(j); }
        if (x < MAP - 1 && (j = nodeAt[cell + 1]) >= 0 && stress[j] > s1 && s1 <= spans[j]) { stress[j] = s1; next.push(j); }
        if (z > 0 && (j = nodeAt[cell - MAP]) >= 0 && stress[j] > s1 && s1 <= spans[j]) { stress[j] = s1; next.push(j); }
        if (z < MAP - 1 && (j = nodeAt[cell + MAP]) >= 0 && stress[j] > s1 && s1 <= spans[j]) { stress[j] = s1; next.push(j); }
        if (y > 0 && (j = nodeAt[cell - LAYER]) >= 0 && stress[j] > s1 && s1 <= spans[j]) { stress[j] = s1; next.push(j); }
      }
    }
    for (let i = 0; i < n; i++) nodeAt[cells[i]] = -1;
    return stress;
  }

  /** Recompute support for everything built and return the blocks that nothing holds up any more. */
  findUnsupported(): Block[] {
    this.structDirty = false;
    const list: Block[] = [];
    const cells: number[] = [];
    const spans: number[] = [];
    for (const id of this.structs) {
      const b = this.blocks[id]!;
      list.push(b);
      cells.push(idx(b.x, b.y, b.z));
      spans.push(BLOCKS[b.type].span);
    }
    const stress = this.supportPass(cells, spans);
    const out: Block[] = [];
    for (let i = 0; i < list.length; i++) {
      list[i].stress = stress[i];
      if (stress[i] === UNSUPPORTED) out.push(list[i]);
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
    const add = (x: number, y: number, z: number, type: BT): number => {
      if (!(BLOCKS[type].flags & F_STRUCT)) return -1;
      cells.push(idx(x, y, z));
      spans.push(BLOCKS[type].span);
      return cells.length - 1;
    };
    for (const id of this.structs) {
      const b = this.blocks[id]!;
      add(b.x, b.y, b.z, b.type);
    }
    for (const id of this.blueprints) {
      const b = this.blocks[id]!;
      add(b.x, b.y, b.z, b.type);
    }
    const candNode: number[] = [];
    const seen = new Map<number, number>();
    for (const c of cands) {
      const cell = idx(c.x, c.y, c.z);
      if (this.cellBlock[cell] || seen.has(cell)) {
        candNode.push(-2);
        continue;
      }
      const ni = add(c.x, c.y, c.z, c.type);
      seen.set(cell, ni);
      candNode.push(ni);
    }
    const stress = this.supportPass(cells, spans);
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
      // A device: needs the ground or a supported block directly below.
      if (c.y === H) return true;
      const bi = lookup.get(idx(c.x, c.y - 1, c.z));
      return bi !== undefined && stress[bi] !== UNSUPPORTED;
    });
  }

  // ---- digging ------------------------------------------------------------------------------

  /** Set how many levels are still to be dug from a column (0 clears the mark). */
  setDig(x: number, z: number, n: number): void {
    const c = colOf(x, z);
    this.digMark[c] = n;
    if (n > 0) this.digSet.add(c);
    else {
      this.digSet.delete(c);
      this.digClaim[c] = 0;
      this.digBad[c] = 0;
    }
    this.ev({ t: 'digMark', x, z, n });
  }

  canDig(x: number, z: number): boolean {
    if (x < 1 || z < 1 || x >= MAP - 1 || z >= MAP - 1) return false;
    const c = colOf(x, z);
    const h = this.terrain.h[c];
    if (h <= SEA || this.colBlocked[c]) return false;
    if (this.cellBlock[idx(x, h, z)]) return false;
    return true;
  }

  /** Remove the top voxel of a column. Returns the removed material, or -1 if it could not be done. */
  dig(x: number, z: number): number {
    if (!this.canDig(x, z)) return -1;
    const removed = this.terrain.lower(x, z);
    this.phys?.setColumn(x, z);
    this.navVersion++;
    this.structDirty = true;
    this.digCount++;
    this.ev({ t: 'terrain', x, z });
    return removed;
  }

  // ---- resource nodes -----------------------------------------------------------------------

  nodeAtCol(x: number, z: number): ResNode | undefined {
    if (x < 0 || z < 0 || x >= MAP || z >= MAP) return undefined;
    const id = this.colNode[z * MAP + x];
    return id ? this.nodes[id] : undefined;
  }

  addNode(kind: NodeKind, x: number, z: number, amount: number): ResNode | null {
    const c = colOf(x, z);
    if (this.colBlocked[c]) return null;
    const n: ResNode = {
      id: this.nodes.length, kind, x, z, y: this.terrain.h[c], amount, max: amount, users: 0, alive: true,
      seed: this.rng.next(), badUntil: 0,
    };
    this.nodes.push(n);
    this.colBlocked[c] = 1;
    this.colNode[c] = n.id;
    this.navVersion++;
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
    this.navVersion++;
    this.ev({ t: 'nodeRemove', node: n, a: fx, b: fz });
  }

  private nodeFree(x: number, z: number): boolean {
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
    const seed = t.seed | 0;

    // Trees: woods where the noise is high, a few loners elsewhere.
    for (let z = 2; z < MAP - 2; z++) {
      for (let x = 2; x < MAP - 2; x++) {
        const c = colOf(x, z);
        if (!t.reach[c] || t.mat[c] !== M_GRASS) continue;
        const d = dist(x, z);
        if (d < 8.5) continue;
        const f = fbm(x * 0.085, z * 0.085, seed + 71, 3);
        let p = smoothstep(0.5, 0.7, f) * 0.5 + 0.012;
        if (d < 15) p *= 0.55;
        if (rng.next() < p && this.nodeFree(x, z)) this.addNode('tree', x, z, rng.int(6, 9));
      }
    }
    const ensure = (kind: NodeKind, count: number, rMin: number, rMax: number, ok: (c: number) => boolean, amt: () => number): void => {
      let have = 0;
      for (const n of this.nodes) if (n && n.kind === kind && dist(n.x, n.z) <= rMax) have++;
      for (let tries = 0; have < count && tries < 4000; tries++) {
        const ang = rng.range(0, Math.PI * 2);
        const r = rng.range(rMin, rMax);
        const x = Math.round(sx + Math.cos(ang) * r);
        const z = Math.round(sz + Math.sin(ang) * r);
        if (x < 2 || z < 2 || x >= MAP - 2 || z >= MAP - 2) continue;
        const c = colOf(x, z);
        if (!t.reach[c] || !ok(c) || !this.nodeFree(x, z)) continue;
        if (this.addNode(kind, x, z, amt())) have++;
      }
    };
    ensure('tree', 16, 9.5, 21, (c) => t.mat[c] === M_GRASS, () => rng.int(6, 9));

    // Stone outcrops: at the foot of steep ground, plus scattered boulders.
    for (let z = 2; z < MAP - 2; z++) {
      for (let x = 2; x < MAP - 2; x++) {
        const c = colOf(x, z);
        if (!t.reach[c] || t.mat[c] === M_SAND) continue;
        if (dist(x, z) < 9) continue;
        let cliff = false;
        for (const [dx, dz] of NEIGH4) if (t.height(x + dx, z + dz) - t.h[c] >= 2) cliff = true;
        const p = cliff ? 0.16 : t.mat[c] === M_ROCK ? 0.05 : 0.005;
        if (rng.next() < p && this.nodeFree(x, z)) this.addNode('rock', x, z, rng.int(18, 28));
      }
    }
    ensure('rock', 7, 9.5, 19, (c) => t.mat[c] !== M_SAND, () => rng.int(20, 28));

    // Flax: a few stands on open turf, much scarcer than the woods.
    let stands = 0;
    for (let tries = 0; stands < 7 && tries < 5000; tries++) {
      const x = rng.int(4, MAP - 5);
      const z = rng.int(4, MAP - 5);
      const c = colOf(x, z);
      const d = dist(x, z);
      if (!t.reach[c] || t.mat[c] !== M_GRASS || d < (stands === 0 ? 10 : 13) || d > (stands === 0 ? 17 : 40)) continue;
      if (!this.nodeFree(x, z)) continue;
      let near = false;
      for (const n of this.nodes) if (n && n.kind === 'flax' && Math.hypot(n.x - x, n.z - z) < 9) near = true;
      if (near) continue;
      let placed = 0;
      const want = rng.int(2, 4);
      for (let k = 0; k < 30 && placed < want; k++) {
        const x2 = x + (k === 0 ? 0 : rng.int(-2, 2));
        const z2 = z + (k === 0 ? 0 : rng.int(-2, 2));
        if (x2 < 2 || z2 < 2 || x2 >= MAP - 2 || z2 >= MAP - 2) continue;
        const c2 = colOf(x2, z2);
        if (!t.reach[c2] || t.mat[c2] !== M_GRASS || !this.nodeFree(x2, z2)) continue;
        if (this.addNode('flax', x2, z2, rng.int(4, 6))) placed++;
      }
      if (placed) stands++;
    }

    // Ore and brimstone lie in the rock. What shows on top is only a marker: an outcrop of ore, or
    // a vent crusted with yellow. The lode itself has to be dug for.
    for (const lode of t.lodes) {
      const kind: NodeKind = lode.kind === 'ore' ? 'ore' : 'brim';
      let done = false;
      for (let r = 0; r <= 3 && !done; r++) {
        for (let k = 0; k < (r === 0 ? 1 : 14) && !done; k++) {
          const x = lode.x + (r === 0 ? 0 : rng.int(-r, r));
          const z = lode.z + (r === 0 ? 0 : rng.int(-r, r));
          if (x < 2 || z < 2 || x >= MAP - 2 || z >= MAP - 2) continue;
          const c = colOf(x, z);
          if (!t.reach[c] || t.mat[c] === M_SAND || !this.nodeFree(x, z)) continue;
          done = this.addNode(kind, x, z, kind === 'ore' ? rng.int(5, 8) : rng.int(5, 7)) !== null;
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
            done = this.addNode(kind, x, z, kind === 'ore' ? rng.int(5, 8) : rng.int(5, 7)) !== null;
          }
        }
      }
    }
    this.events.length = 0; // nothing is listening yet; the view builds nodes from the list
  }
}

export { UNSUPPORTED };
