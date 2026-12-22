import * as THREE from 'three';
import { BT, BLOCKS, CAMP_CAP, F_STRUCT, MAP, M_BRIM, M_GRASS, M_ORE, M_ROCK, M_SAND, SEA, type ResKind, cellX, cellY, cellZ, sizeOf } from '../sim/config';
import type { Game } from '../sim/game';
import { PK_ARROW, PK_BOLT, PK_SPARK } from '../sim/game';
import { DK_BLOCK, DK_BOULDER, DK_CHUNK, DK_LOG } from '../sim/physics';
import { hash2 } from '../sim/rng';
import type { Cairn, Ev } from '../sim/world';
import { cornerBlock, gateFrame, gateLeaf, pillarBlock, planBlock, planCorner, planPillar, planStairs, planWinder, shard, spanBlock, spanRail, stairsBlock, stoneBlock, stoneBroken, timberBlock, winderBlock } from '../art/build';
import { GOODS, fillLevel, goods, logPiece, looseGoods, looseLevel, pileGoods, pileKerb, pileLevel } from '../art/goods';
import { artMaterial, modelMaterial } from '../art/kit';
import { beaconObject, cairnObject, deviceObject } from '../art/machines';
import { arrow, brimCrystals, flaxPlant, oreLumps, oreRock, pebbles, pine, rock, rowan, shotStone, sparkMote, tarBall, tuft, vent } from '../art/nature';
import { PAL } from '../art/palette';

/** A growable instanced mesh that is refilled from scratch whenever its contents change. */
export class Pool {
  mesh: THREE.InstancedMesh;
  n = 0;
  private cap: number;

  constructor(
    private readonly geo: THREE.BufferGeometry,
    private readonly mat: THREE.Material,
    cap: number,
    private readonly parent: THREE.Object3D,
    private readonly shadows = true,
  ) {
    this.cap = cap;
    this.mesh = this.make(cap);
    parent.add(this.mesh);
  }

  private make(cap: number): THREE.InstancedMesh {
    const m = new THREE.InstancedMesh(this.geo, this.mat, cap);
    m.count = 0;
    m.frustumCulled = false;
    m.castShadow = this.shadows;
    m.receiveShadow = this.shadows;
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    // Always carry per-instance colour, so growing never loses it.
    m.setColorAt(0, WHITE);
    return m;
  }

  begin(): void {
    this.n = 0;
  }

  push(matrix: THREE.Matrix4, color: THREE.Color = WHITE): void {
    if (this.n >= this.cap) this.grow();
    this.mesh.setMatrixAt(this.n, matrix);
    this.mesh.setColorAt(this.n, color);
    this.n++;
  }

  end(): void {
    this.mesh.count = this.n;
    // Nothing in it: nothing to draw, and no draw call spent on it.
    this.mesh.visible = this.n > 0;
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  private grow(): void {
    const old = this.mesh;
    this.cap *= 2;
    const next = this.make(this.cap);
    next.instanceMatrix.array.set(old.instanceMatrix.array);
    if (old.instanceColor && next.instanceColor) next.instanceColor.array.set(old.instanceColor.array);
    next.renderOrder = old.renderOrder;
    this.parent.remove(old);
    old.dispose();
    this.parent.add(next);
    this.mesh = next;
  }
}

const WHITE = new THREE.Color(1, 1, 1);
const Z_AXIS = new THREE.Vector3(0, 0, 1);
const Y_AXIS = new THREE.Vector3(0, 1, 0);
const CHUNK_TINT = [PAL.stone, PAL.wood, PAL.ore, PAL.tar, PAL.dirt, PAL.brim];
/** What a loose block is drawn as once it has come down: built of stone, or of timber. */
const STONE_BUILT = new Set<number>([BT.Stone, BT.Corner, BT.Pillar, BT.Stairs, BT.Winder, BT.Furnace, BT.Ward, BT.Relay, BT.Spark, BT.Mend]);
/** The paint on the kerb of a stockpile kept for one material: one colour each, told apart from above. */
const KERB: Record<ResKind, number> = {
  logs: 0x7a5033, wood: 0xe9c98a, stone: 0xbfc4ca, ore: 0xb24a32, iron: 0x4f7fb5, flax: 0x8fb24a, rope: 0xd9903a, brim: 0xe8d23a, glass: 0xf4f0dc, gravel: 0x8d857a,
};
/** Lamps with no front: each is turned a little, so a row of them is not a row of copies. */
const TURNED = new Set<number>([BT.Keg, BT.Spikes, BT.Brazier, BT.Ward, BT.Relay, BT.Spark, BT.Mend, BT.Kindler]);
/** Workshops and pallets: turned by quarters, so they still sit square in their cell. */
const SQUARED = new Set<number>([BT.Sawhorse, BT.Loom, BT.Furnace, BT.Bench, BT.Depot]);
const DX4 = [1, 0, -1, 0];
const DZ4 = [0, 1, 0, -1];
const PLAN_BLUE = new THREE.Color(0.5, 0.78, 1.0);
const QUARTER = Math.PI / 2;
/** How high above its foot a lamp's light sits: where its thread of light starts and ends. */
const LAMP_LIFT: Partial<Record<BT, number>> = { [BT.Relay]: 1.66, [BT.Ward]: 1.25, [BT.Spark]: 0.8, [BT.Mend]: 0.75, [BT.Kindler]: 0.8 };
/** A stockpile is turned by quarters; its kerb and what lies on it turn with it. */
const pileTurn = (seed: number): number => (Math.floor(seed * 64) & 3) * QUARTER;

/** One thread of light, from where it comes to where it goes; a mote runs along it that way. */
interface Thread {
  ax: number;
  ay: number;
  az: number;
  bx: number;
  by: number;
  bz: number;
  arc: number;
  len: number;
  /** 0: light passed on; 1: a lamp on its way to another place. */
  kind: number;
}

export interface GhostCell {
  x: number;
  y: number;
  z: number;
  ok: boolean;
  /** Set when the cell is a flight of stairs: the way it climbs (index into DIR4X / DIR4Z). */
  stair?: number;
  /** Set when the cell is a corner stair: the way in, +4 when it turns to the right. */
  winder?: number;
  /** Set when the cell is a rounded stone: which corner is the round one. */
  corner?: number;
  /** Set when the cell is a pillar. */
  thin?: boolean;
}

/** A lamp the night shows: a brazier, a ward, a furnace at work. */
interface Lamp {
  d: number;
  x: number;
  y: number;
  z: number;
  color: number;
  power: number;
}

/** Which tree a seed grows into: 0 and 1 are pines, 2 a rowan. */
const treeKind = (seed: number): number => {
  const t = (seed * 7.3) % 1;
  return t < 0.4 ? 0 : t < 0.75 ? 1 : 2;
};
// (Not far from one size: every one of them comes down as the same three logs.)
const treeSize = (seed: number): number => 0.9 + seed * 0.2;
/** The wind is from the south-west, and every tree leans away from it, give or take. */
const treeTurn = (seed: number): number => 0.6 + (((seed * 13.7) % 1) - 0.5) * 0.9;

interface GateCell {
  id: number;
  x: number;
  y: number;
  z: number;
  upper: boolean;
  /** The wall runs along z, so the gate is turned a quarter. */
  turned: boolean;
  tone: number;
}

/** Everything in the world that is not terrain and not a unit. */
export class WorldView {
  readonly group = new THREE.Group();
  blocksDirty = true;
  nodesDirty = true;
  digDirty = true;

  private readonly stone: Pool[];
  private readonly timber: Pool[];
  private readonly gateLow: Pool;
  private readonly gateHigh: Pool;
  private readonly leafLow: Pool;
  private readonly leafHigh: Pool;
  private readonly stairs: Pool[];
  /** Rounded stone: whole, broken. */
  private readonly corners: Pool[];
  /** Pillar pieces: alone, foot, middle, head; then the same four cracked. */
  private readonly pillars: Pool[];
  /** Corner stairs: right-hand, left-hand; then the same two damaged. */
  private readonly winders: Pool[];
  private readonly bpPool: Pool;
  private readonly bpStairs: Pool;
  private readonly bpCorner: Pool;
  private readonly bpPillar: Pool;
  private readonly bpWinder: Pool[];
  private readonly ghostCorner: Pool;
  private readonly ghostPillar: Pool;
  private readonly ghostWinder: Pool[];
  private readonly kerbs: Pool;
  private readonly looseHeaps = new Map<string, Pool>();
  private looseDirty = true;
  private readonly devices = new Map<number, THREE.Group>();
  private readonly trees: Pool[];
  /** Logs lying about: each one a body of its own. */
  private readonly logs: Pool;
  private readonly rocks: Pool[];
  private readonly ores: Pool;
  private readonly vents: Pool;
  private readonly flax: Pool[];
  private readonly oreLumps: Pool;
  private readonly brimLumps: Pool;
  private readonly tufts: Pool[];
  private readonly pebbles: Pool;
  private readonly debrisStone: Pool;
  private readonly debrisWood: Pool;
  private readonly shards: Pool;
  private readonly boulders: Pool;
  private readonly shafts: Pool;
  private readonly tars: Pool;
  private readonly motes: Pool;
  private readonly digs: Pool;
  private readonly bores: Pool;
  private readonly spans: Pool[];
  private readonly rails: Pool;
  private readonly heaps = new Map<string, Pool>();
  /** What lies on the stockpiles: one model for each material at each of its levels, made when first needed. */
  private readonly piles = new Map<string, Pool>();
  private readonly heapMat = artMaterial();
  private storesDirty = true;
  private storeCheck = 0;
  private storeSig = '';
  private readonly cairns: { cairn: Cairn; cold: THREE.Object3D; light: THREE.Mesh; beams: THREE.Mesh; growth: THREE.Object3D; coldfire: THREE.Object3D; gloom: THREE.Mesh }[] = [];
  private readonly reach = new THREE.LineSegments(
    new THREE.BufferGeometry(),
    new THREE.LineBasicMaterial({ color: 0xffe9a8, transparent: true, opacity: 0.85, depthTest: false, fog: false }),
  );
  private reachVersion = -1;
  /** Light on its way from lamp to lamp. */
  private readonly threads = new THREE.Mesh(
    new THREE.BufferGeometry(),
    new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.5, depthWrite: false, side: THREE.DoubleSide, fog: false }),
  );
  private readonly threadRuns: Thread[] = [];
  private readonly pulses: Pool;
  private threadSig = '';
  private linksAll = false;
  private readonly ghost: Pool;
  private readonly ghostStairs: Pool;
  private readonly beacon: THREE.Group;
  private readonly beaconLight = new THREE.PointLight(0xffb45a, 0, 30, 2);
  private readonly lamp: THREE.Mesh;
  private readonly beams: THREE.Mesh;
  private readonly lampLights: THREE.PointLight[] = [];
  private readonly lamps: Lamp[] = [];
  private readonly flashes: { light: THREE.PointLight; t: number }[] = [];
  private readonly markers: THREE.Mesh[] = [];
  private readonly markerMat = new THREE.MeshBasicMaterial({ color: 0xff5a3c, transparent: true, opacity: 0.3, depthWrite: false, fog: false });
  private readonly gates: GateCell[] = [];
  private readonly gateOpen = new Map<number, number>();
  private bpRefresh = 0;
  private turfVersion = -1;

  private readonly m = new THREE.Matrix4();
  private readonly m2 = new THREE.Matrix4();
  private readonly p = new THREE.Vector3();
  private readonly q = new THREE.Quaternion();
  private readonly q2 = new THREE.Quaternion();
  private readonly s = new THREE.Vector3();
  private readonly c = new THREE.Color();
  private readonly c2 = new THREE.Color();
  private readonly v = new THREE.Vector3();
  private readonly tp = { x: 0, y: 0, z: 0 };
  private readonly tq = { x: 0, y: 0, z: 0, w: 1 };

  constructor(private readonly game: Game) {
    const g = this.group;
    const art = artMaterial();
    // Tall trees: the sway grows with the square of the height, so a little goes a long way.
    // Trees stand tall enough to hide the ground: from a little way up they give way round the cursor.
    const windy = modelMaterial({ wind: 0.004, peek: 2.3 });
    const grassy = modelMaterial({ wind: 0.5 });
    const reedy = modelMaterial({ wind: 0.14, side: THREE.DoubleSide });
    this.stone = [stoneBlock(0), stoneBlock(1), stoneBlock(2), stoneBroken(1), stoneBroken(2)].map((geo, i) => new Pool(geo, art, i < 3 ? 512 : 64, g));
    this.timber = [timberBlock(0), timberBlock(1)].map((geo, i) => new Pool(geo, art, i ? 32 : 256, g));
    this.stairs = [stairsBlock(0), stairsBlock(1)].map((geo, i) => new Pool(geo, art, i ? 16 : 64, g));
    this.corners = [cornerBlock(0), cornerBlock(1)].map((geo) => new Pool(geo, art, 32, g));
    this.pillars = [0, 1, 2, 3, 0, 1, 2, 3].map((piece, i) => new Pool(pillarBlock(piece, i < 4 ? 0 : 1), art, i < 4 ? 32 : 8, g));
    this.winders = [winderBlock(1, 0), winderBlock(-1, 0), winderBlock(1, 1), winderBlock(-1, 1)].map((geo) => new Pool(geo, art, 16, g));
    this.kerbs = new Pool(pileKerb(), art, 32, g);
    this.spans = [spanBlock(0), spanBlock(1)].map((geo, i) => new Pool(geo, art, i ? 8 : 32, g));
    this.rails = new Pool(spanRail(), art, 64, g);
    this.gateLow = new Pool(gateFrame(false), art, 8, g);
    this.gateHigh = new Pool(gateFrame(true), art, 8, g);
    this.leafLow = new Pool(gateLeaf(false), art, 16, g);
    this.leafHigh = new Pool(gateLeaf(true), art, 16, g);
    const plan = planBlock();
    const bpMat = new THREE.MeshStandardMaterial({ color: 0xffffff, transparent: true, opacity: 0.4, depthWrite: false, roughness: 1 });
    this.bpPool = new Pool(plan, bpMat, 512, g, false);
    this.bpPool.mesh.renderOrder = 6;
    const planFlight = planStairs();
    this.bpStairs = new Pool(planFlight, bpMat, 32, g, false);
    this.bpStairs.mesh.renderOrder = 6;
    const planRound = planCorner(), planPost = planPillar(), planTurn = [planWinder(1), planWinder(-1)];
    this.bpCorner = new Pool(planRound, bpMat, 16, g, false);
    this.bpPillar = new Pool(planPost, bpMat, 16, g, false);
    this.bpWinder = planTurn.map((geo) => new Pool(geo, bpMat, 8, g, false));
    for (const pool of [this.bpCorner, this.bpPillar, ...this.bpWinder]) pool.mesh.renderOrder = 6;
    const treeGeo = [pine(0), pine(1), rowan()];
    this.trees = treeGeo.map((geo) => new Pool(geo, windy, 256, g));
    this.logs = new Pool(logPiece(), art, 64, g);
    this.rocks = [rock(0), rock(1), rock(2)].map((geo) => new Pool(geo, art, 64, g));
    this.ores = new Pool(oreRock(), art, 64, g);
    this.vents = new Pool(vent(), art, 16, g);
    this.flax = [flaxPlant(0), flaxPlant(1), flaxPlant(2)].map((geo) => new Pool(geo, reedy, 32, g));
    this.oreLumps = new Pool(oreLumps(), art, 64, g, false);
    this.brimLumps = new Pool(brimCrystals(), art, 32, g, false);
    this.oreLumps.mesh.receiveShadow = true;
    this.brimLumps.mesh.receiveShadow = true;
    this.tufts = [tuft(0), tuft(1), tuft(2)].map((geo) => new Pool(geo, grassy, 1024, g, false));
    for (const t of this.tufts) t.mesh.receiveShadow = true;
    this.pebbles = new Pool(pebbles(), art, 256, g, false);
    this.pebbles.mesh.receiveShadow = true;
    this.debrisStone = new Pool(stoneBroken(1), art, 256, g);
    this.debrisWood = new Pool(timberBlock(1), art, 128, g);
    this.shards = new Pool(shard(5), art, 512, g);
    this.boulders = new Pool(shotStone(), art, 32, g);
    this.shafts = new Pool(arrow(), art, 128, g, false);
    this.tars = new Pool(tarBall(), art, 32, g, false);
    this.motes = new Pool(sparkMote(), art, 32, g, false);
    // (Dimmer than what a spark ward throws: these are many, and seen by day.)
    this.pulses = new Pool(sparkMote(1.25), art, 64, g, false);
    this.threads.frustumCulled = false;
    this.threads.renderOrder = 4;
    this.threads.visible = false;
    g.add(this.threads);
    this.digs = new Pool(
      new THREE.PlaneGeometry(1, 1).rotateX(-QUARTER),
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.6, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
      64, g, false,
    );
    // Tunnel cells still to be bored: seen through the ground, so a tunnel can be planned from above.
    this.bores = new Pool(
      plan,
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.2, depthWrite: false, depthTest: false, fog: false }),
      64, g, false,
    );
    this.bores.mesh.renderOrder = 5;
    const ghostMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.36, depthWrite: false, fog: false });
    this.ghost = new Pool(plan, ghostMat, 256, g, false);
    this.ghost.mesh.renderOrder = 7;
    this.ghostStairs = new Pool(planFlight, ghostMat, 64, g, false);
    this.ghostStairs.mesh.renderOrder = 7;
    this.ghostCorner = new Pool(planRound, ghostMat, 32, g, false);
    this.ghostPillar = new Pool(planPost, ghostMat, 32, g, false);
    this.ghostWinder = planTurn.map((geo) => new Pool(geo, ghostMat, 4, g, false));
    for (const pool of [this.ghostCorner, this.ghostPillar, ...this.ghostWinder]) pool.mesh.renderOrder = 7;

    this.beacon = beaconObject();
    const b = game.world.beacon;
    this.beacon.position.set(b.x + 1, b.y, b.z + 1);
    g.add(this.beacon);
    this.lamp = this.beacon.getObjectByName('lamp') as THREE.Mesh;
    this.beams = this.beacon.getObjectByName('beams') as THREE.Mesh;
    this.beaconLight.position.set(b.x + 1, b.y + 4.8, b.z + 1);
    g.add(this.beaconLight);
    for (let i = 0; i < 6; i++) {
      const l = new THREE.PointLight(0xff9a48, 0, 12, 2);
      l.visible = false;
      this.lampLights.push(l);
      g.add(l);
    }
    // Devices that already exist (a loaded or pre-built world).
    for (const id of game.world.devices) this.addDevice(id);
    // The cairn lights of the skerries.
    for (const cairn of game.world.cairns) {
      const o = cairnObject(cairn.seed);
      o.position.set(cairn.x + 0.5, cairn.y, cairn.z + 0.5);
      o.rotation.y = cairn.seed * Math.PI * 2;
      g.add(o);
      this.cairns.push({
        cairn,
        cold: o.getObjectByName('cold')!,
        light: o.getObjectByName('light') as THREE.Mesh,
        beams: o.getObjectByName('beams') as THREE.Mesh,
        growth: o.getObjectByName('growth')!,
        coldfire: o.getObjectByName('coldfire')!,
        gloom: o.getObjectByName('gloom') as THREE.Mesh,
      });
    }
    // Where the light reaches: a ring round every source, shown while a lamp is being placed.
    this.reach.visible = false;
    g.add(this.reach);
  }

  /** The heap for one material at one size; made the first time it is needed. */
  private heap(kind: ResKind, level: number): Pool {
    const key = `${kind}${level}`;
    let pool = this.heaps.get(key);
    if (!pool) {
      pool = new Pool(goods(kind, level), this.heapMat, 16, this.group);
      this.heaps.set(key, pool);
    }
    return pool;
  }

  /** Goods lying loose on the ground: one small heap for each, as it fell. */
  private rebuildLoose(): void {
    const w = this.game.world;
    const m = this.m;
    const used = new Set<Pool>();
    for (const h of w.loose.values()) {
      const key = `${h.kind}${looseLevel(h.n)}`;
      let pool = this.looseHeaps.get(key);
      if (!pool) {
        pool = new Pool(looseGoods(h.kind, looseLevel(h.n)), this.heapMat, 8, this.group);
        this.looseHeaps.set(key, pool);
      }
      if (!used.has(pool)) {
        used.add(pool);
        pool.begin();
      }
      // Two kinds may share a cell: each lies a little to its own side of it.
      const off = h.seed * Math.PI * 2;
      m.compose(this.p.set(h.x + 0.5 + Math.cos(off) * 0.12, h.y, h.z + 0.5 + Math.sin(off) * 0.12), this.q.setFromAxisAngle(Y_AXIS, h.seed * 6.283), this.s.set(1, 1, 1));
      pool.push(m, WHITE);
    }
    for (const pool of this.looseHeaps.values()) {
      if (!used.has(pool)) pool.begin();
      pool.end();
    }
  }

  /** What lies in the stores: a heap on every stockpile that holds something, and the camp's heaps round the beacon. */
  private rebuildStores(): void {
    const game = this.game;
    const w = game.world;
    const m = this.m;
    const used = new Set<Pool>();
    const put = (kind: ResKind, level: number, x: number, y: number, z: number, turn: number, size: number): void => {
      const pool = this.heap(kind, level);
      if (!used.has(pool)) {
        used.add(pool);
        pool.begin();
      }
      m.compose(this.p.set(x, y, z), this.q.setFromAxisAngle(Y_AXIS, turn), this.s.set(size, size, size));
      pool.push(m, WHITE);
    };
    let sig = '';
    // A painted kerb round every stockpile that is kept for one material, built or still planned.
    this.kerbs.begin();
    for (const b of w.blocks) {
      if (!b || b.type !== BT.Depot || !b.want) continue;
      m.compose(this.p.set(b.x + 1, b.y, b.z + 1), this.q.setFromAxisAngle(Y_AXIS, pileTurn(b.seed)), this.s.set(1, 1, 1));
      this.c.setHex(KERB[b.want]);
      if (!b.built) this.c.lerp(PLAN_BLUE, 0.35);
      this.kerbs.push(m, this.c);
      sig += `k${b.id}${b.want}${b.built ? 1 : 0};`;
    }
    this.kerbs.end();
    // What lies on each stockpile: piece for piece where it can be counted.
    for (const id of w.depots) {
      const b = w.blocks[id];
      if (!b || b.stock <= 0 || !b.store) continue;
      const level = pileLevel(b.store, b.stock);
      sig += `${id}:${b.store}${level};`;
      const key = `${b.store}${level}`;
      let pool = this.piles.get(key);
      if (!pool) {
        pool = new Pool(pileGoods(b.store, level), this.heapMat, 4, this.group);
        this.piles.set(key, pool);
      }
      if (!used.has(pool)) {
        used.add(pool);
        pool.begin();
      }
      m.compose(this.p.set(b.x + 1, b.y, b.z + 1), this.q.setFromAxisAngle(Y_AXIS, pileTurn(b.seed)), this.s.set(1, 1, 1));
      pool.push(m, WHITE);
    }
    // The camp: small heaps in a ring round the beacon's foot, the door side left clear.
    const bc = w.beacon;
    const cx = bc.x + 1, cz = bc.z + 1;
    GOODS.forEach((kind, i) => {
      const n = game.camp[kind];
      if (n <= 0) return;
      const level = fillLevel(n, CAMP_CAP);
      const a = 0.62 + (i / (GOODS.length - 1)) * (Math.PI * 2 - 1.24) + Math.PI / 2;
      const x = cx + Math.cos(a) * 1.62, z = cz + Math.sin(a) * 1.62;
      const col = Math.floor(z) * MAP + Math.floor(x);
      const h = w.terrain.h[col];
      if (w.blockAt(Math.floor(x), h, Math.floor(z))) return;
      sig += `c${kind}${level};`;
      put(kind, level, x, h, z, a + 1.1, 0.66);
    });
    for (const pool of [...this.heaps.values(), ...this.piles.values()]) {
      if (!used.has(pool)) pool.begin();
      pool.end();
    }
    this.storeSig = sig;
  }

  /** Would the heaps look different from what is drawn? Cheap enough to ask a few times a second. */
  private storesChanged(): boolean {
    const game = this.game;
    const w = game.world;
    let sig = '';
    for (const b of w.blocks) if (b && b.type === BT.Depot && b.want) sig += `k${b.id}${b.want}${b.built ? 1 : 0};`;
    for (const id of w.depots) {
      const b = w.blocks[id];
      if (!b || b.stock <= 0 || !b.store) continue;
      sig += `${id}:${b.store}${pileLevel(b.store, b.stock)};`;
    }
    const bc = w.beacon;
    const cx = bc.x + 1, cz = bc.z + 1;
    GOODS.forEach((kind, i) => {
      const n = game.camp[kind];
      if (n <= 0) return;
      const a = 0.62 + (i / (GOODS.length - 1)) * (Math.PI * 2 - 1.24) + Math.PI / 2;
      const x = cx + Math.cos(a) * 1.62, z = cz + Math.sin(a) * 1.62;
      const h = w.terrain.h[Math.floor(z) * MAP + Math.floor(x)];
      if (w.blockAt(Math.floor(x), h, Math.floor(z))) return;
      sig += `c${kind}${fillLevel(n, CAMP_CAP)};`;
    });
    return sig !== this.storeSig;
  }

  /** Show (or hide) how far the light reaches: a ring round the beacon, every lit relay and every lit cairn. */
  showReach(on: boolean): void {
    // While a lamp is being placed every thread of light is shown, not only those through a relay.
    this.linksAll = on;
    if (on === this.reach.visible && (!on || this.reachVersion === this.game.world.lightVersion)) return;
    this.reach.visible = on;
    if (!on) return;
    const w = this.game.world;
    this.reachVersion = w.lightVersion;
    const pts: number[] = [];
    const t = w.terrain;
    for (const l of w.lightSources()) {
      const steps = Math.max(24, Math.round(l.r * 6));
      let px = 0, py = 0, pz = 0;
      for (let i = 0; i <= steps; i++) {
        const a = (i / steps) * Math.PI * 2;
        const x = l.x + Math.cos(a) * l.r, z = l.z + Math.sin(a) * l.r;
        const cxl = Math.min(MAP - 1, Math.max(0, Math.floor(x))), czl = Math.min(MAP - 1, Math.max(0, Math.floor(z)));
        const y = (t.wet(czl * MAP + cxl) ? SEA : t.h[czl * MAP + cxl]) + 0.25;
        if (i > 0) pts.push(px, py, pz, x, y, z);
        px = x;
        py = y;
        pz = z;
      }
    }
    this.reach.geometry.dispose();
    this.reach.geometry = new THREE.BufferGeometry();
    this.reach.geometry.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  }

  /**
   * Light on its way. A relay shows where it takes its light from and every lamp it passes it on to:
   * a thread from source to lamp, and a mote that runs along it the way the light goes. While a
   * lamp is being placed, the threads of every lamp are shown. A lamp that is to be carried to
   * another place has a thread of another colour to where it is going.
   */
  private rebuildThreads(): void {
    const w = this.game.world;
    const lights = w.lightSources();
    const pos: number[] = [];
    const col: number[] = [];
    const runs = this.threadRuns;
    runs.length = 0;
    const add = (ax: number, ay: number, az: number, bx: number, by: number, bz: number, kind: number): void => {
      const dx = bx - ax, dz = bz - az;
      const len = Math.hypot(dx, dz);
      if (len < 0.2) return;
      const arc = Math.min(1.3, 0.3 + len * 0.07);
      // Two thin ribbons crossed, one lying and one on edge: seen from above and from the side.
      const half = 0.05;
      const nx = (-dz / len) * half, nz = (dx / len) * half;
      const steps = Math.max(5, Math.min(18, Math.round(len * 1.3)));
      const r = kind ? 0.52 : 1.0, g = kind ? 0.8 : 0.9, b = kind ? 1.0 : 0.6;
      let px = ax, py = ay, pz = az;
      for (let i = 1; i <= steps; i++) {
        const t = i / steps;
        // A lamp on its way is shown as a broken line: every other piece is left out.
        const x = ax + dx * t, z = az + dz * t, y = ay + (by - ay) * t + Math.sin(t * Math.PI) * arc;
        if (!kind || i % 2) {
          pos.push(px - nx, py, pz - nz, px + nx, py, pz + nz, x + nx, y, z + nz, px - nx, py, pz - nz, x + nx, y, z + nz, x - nx, y, z - nz);
          pos.push(px, py - half, pz, px, py + half, pz, x, y + half, z, px, py - half, pz, x, y + half, z, x, y - half, z);
          for (let k = 0; k < 12; k++) col.push(r, g, b);
        }
        px = x;
        py = y;
        pz = z;
      }
      runs.push({ ax, ay, az, bx, by, bz, arc, len, kind });
    };
    for (const l of w.links) {
      const src = lights[l.from];
      const to = w.blocks[l.to];
      if (!src || !to) continue;
      // Kind 2 is a relay: its threads are always shown, the others only while a lamp is being placed.
      if (!this.linksAll && src.kind !== 2 && to.type !== BT.Relay) continue;
      const sy = src.y + (src.kind === 0 ? 4.8 : src.kind === 1 ? 1.5 : 1.66);
      add(src.x, sy, src.z, to.x + 0.5, to.y + (LAMP_LIFT[to.type] ?? 0.8), to.z + 0.5, 0);
    }
    for (const id of w.blueprints) {
      const b = w.blocks[id];
      if (!b || !b.from) continue;
      const old = w.blocks[b.from];
      if (old) add(old.x + 0.5, old.y + 0.5, old.z + 0.5, b.x + 0.5, b.y + 0.5, b.z + 0.5, 1);
    }
    const geo = this.threads.geometry;
    geo.dispose();
    const next = new THREE.BufferGeometry();
    next.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    next.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    this.threads.geometry = next;
    this.threads.visible = pos.length > 0;
  }

  private updateThreads(time: number, dark: number): void {
    const w = this.game.world;
    const sig = `${w.lightVersion}:${w.costVersion}:${w.blueprints.size}:${this.linksAll ? 1 : 0}`;
    if (sig !== this.threadSig) {
      this.threadSig = sig;
      this.rebuildThreads();
    }
    (this.threads.material as THREE.MeshBasicMaterial).opacity = 0.34 + 0.3 * dark;
    const m = this.m;
    this.pulses.begin();
    for (const run of this.threadRuns) {
      // One mote for every few cells of thread, all moving from the source to the lamp.
      const count = Math.max(1, Math.round(run.len / 5));
      const speed = (run.kind ? 1.6 : 3.2) / run.len;
      for (let i = 0; i < count; i++) {
        const t = (time * speed + i / count) % 1;
        const x = run.ax + (run.bx - run.ax) * t, z = run.az + (run.bz - run.az) * t;
        const y = run.ay + (run.by - run.ay) * t + Math.sin(t * Math.PI) * run.arc;
        // Faint where it sets out and where it arrives.
        const size = (run.kind ? 0.07 : 0.095) * Math.min(1, Math.sin(t * Math.PI) * 2.2 + 0.25);
        this.v.set(run.bx - run.ax, (run.by - run.ay) + Math.cos(t * Math.PI) * Math.PI * run.arc, run.bz - run.az).normalize();
        m.compose(this.p.set(x, y, z), this.q.setFromUnitVectors(Z_AXIS, this.v), this.s.setScalar(size));
        this.pulses.push(m);
      }
    }
    this.pulses.end();
  }

  private addDevice(id: number): void {
    const b = this.game.world.blocks[id];
    // Stairs are many and alike: they are drawn with the blocks, not one object each.
    if (!b || this.devices.has(id) || b.type === BT.Stairs || b.type === BT.Winder) return;
    const o = deviceObject(b.type);
    // A stockpile stands on two cells by two: its model's origin is the middle of them.
    const half = sizeOf(b.type) / 2;
    o.position.set(b.x + half, b.y, b.z + half);
    if (TURNED.has(b.type)) o.rotation.y = b.seed * Math.PI * 2;
    else if (SQUARED.has(b.type)) o.rotation.y = pileTurn(b.seed);
    this.group.add(o);
    this.devices.set(id, o);
  }

  onEvent(ev: Ev): void {
    switch (ev.t) {
      case 'blockAdd':
      case 'blockMark':
      case 'blockHit':
        this.blocksDirty = true;
        break;
      case 'blockBuilt':
        this.blocksDirty = true;
        if (ev.block && !(BLOCKS[ev.block.type].flags & F_STRUCT)) this.addDevice(ev.block.id);
        break;
      case 'blockRemove': {
        this.blocksDirty = true;
        this.storesDirty = true;
        const o = ev.block ? this.devices.get(ev.block.id) : undefined;
        if (o && ev.block) {
          this.group.remove(o);
          this.devices.delete(ev.block.id);
        }
        break;
      }
      case 'nodeAdd':
      case 'nodeRemove':
      case 'gather':
        this.nodesDirty = true;
        break;
      case 'digMark':
      case 'boreMark':
      case 'terrain':
        this.digDirty = true;
        break;
      case 'pile':
        this.storesDirty = true;
        break;
      case 'loose':
        this.looseDirty = true;
        break;
      case 'cairnLit':
        this.flash(ev.x!, ev.y!, ev.z!, 0xffe2a0, 60, 1.6);
        break;
      case 'explosion':
        this.flash(ev.x!, ev.y! + 0.6, ev.z!, 0xffa640, 40, 0.45);
        break;
      case 'tar':
        this.flash(ev.x!, ev.y! + 0.3, ev.z!, 0x64ffb0, 8, 0.25);
        break;
    }
  }

  private flash(x: number, y: number, z: number, color: number, intensity: number, life: number): void {
    let f = this.flashes.find((e) => e.t <= 0);
    if (!f) {
      if (this.flashes.length >= 4) return;
      f = { light: new THREE.PointLight(color, 0, 22, 1.5), t: 0 };
      this.flashes.push(f);
      this.group.add(f.light);
    }
    f.light.color.setHex(color);
    f.light.position.set(x, y, z);
    f.light.intensity = intensity;
    f.light.userData.i0 = intensity;
    f.light.userData.life = life;
    f.t = life;
  }

  /** The placing cursor. `xray` shows it through the ground (a tunnel being laid out). */
  setGhost(cells: GhostCell[], okColor = 0x7fe08a, badColor = 0xff5a4a, xray = false): void {
    (this.ghost.mesh.material as THREE.Material).depthTest = !xray;
    const pool = this.ghost;
    const flights = this.ghostStairs;
    const shaped = [flights, this.ghostCorner, this.ghostPillar, ...this.ghostWinder];
    pool.begin();
    for (const sp of shaped) sp.begin();
    const m = this.m;
    for (const cell of cells) {
      const c = this.c.setHex(cell.ok ? okColor : badColor);
      // A piece with a shape of its own is shown as that shape, turned the way it will stand.
      const turn = cell.stair ?? (cell.winder !== undefined ? cell.winder & 3 : cell.corner);
      if (turn !== undefined || cell.thin) {
        m.compose(this.p.set(cell.x + 0.5, cell.y + 0.5, cell.z + 0.5), this.q.setFromAxisAngle(Y_AXIS, -(turn ?? 0) * QUARTER), this.s.set(1.02, 1.02, 1.02));
        const shape = cell.stair !== undefined ? flights : cell.winder !== undefined ? this.ghostWinder[cell.winder & 4 ? 0 : 1] : cell.corner !== undefined ? this.ghostCorner : this.ghostPillar;
        shape.push(m, c);
      } else {
        m.makeScale(1.02, 1.02, 1.02);
        m.setPosition(cell.x + 0.5, cell.y + 0.5, cell.z + 0.5);
        pool.push(m, c);
      }
    }
    pool.end();
    for (const sp of shaped) sp.end();
  }

  private rebuildBlocks(): void {
    const w = this.game.world;
    const m = this.m;
    const c = this.c;
    const q = this.q;
    const p = this.p;
    const s = this.s;
    const pools = [...this.stone, ...this.timber, ...this.stairs, ...this.corners, ...this.pillars, ...this.winders, ...this.spans, this.rails, this.gateLow, this.gateHigh];
    for (const pool of pools) pool.begin();
    this.gates.length = 0;
    const t = w.terrain;
    for (const id of w.structs) {
      const b = w.blocks[id]!;
      const health = Math.max(0, b.hp / b.maxHp);
      // Damage shows in the shape of the block; the tone only follows a little.
      const tone = (0.92 + b.seed * 0.16) * (0.8 + 0.2 * health);
      c.setRGB(tone, tone, tone);
      if (b.demolish) c.setRGB(c.r * 0.6 + 0.5, c.g * 0.45, c.b * 0.4);
      p.set(b.x + 0.5, b.y + 0.5, b.z + 0.5);
      s.set(1, 1, 1);
      const turns = Math.floor(b.seed * 97) & 3;
      if (b.type === BT.Stone) {
        const pool = health > 0.66 ? this.stone[Math.floor(b.seed * 31) % 3] : health > 0.33 ? this.stone[3] : this.stone[4];
        m.compose(p, q.setFromAxisAngle(Y_AXIS, turns * QUARTER), s);
        pool.push(m, c);
      } else if (b.type === BT.Corner) {
        // The round side is modelled towards +x +z; `dir` says which corner it is turned to.
        m.compose(p, q.setFromAxisAngle(Y_AXIS, -b.dir * QUARTER), s);
        this.corners[health > 0.5 ? 0 : 1].push(m, c);
      } else if (b.type === BT.Pillar) {
        // One column from foot to head: each cell shows the piece its place in the pillar calls for.
        const under = w.blockAt(b.x, b.y - 1, b.z)?.type === BT.Pillar;
        const over = w.blockAt(b.x, b.y + 1, b.z)?.type === BT.Pillar;
        const piece = under ? (over ? 2 : 3) : over ? 1 : 0;
        m.compose(p, q.setFromAxisAngle(Y_AXIS, 0), s);
        this.pillars[piece + (health > 0.5 ? 0 : 4)].push(m, c);
      } else if (b.type === BT.Wood) {
        m.compose(p, q.setFromAxisAngle(Y_AXIS, (turns & 1) * Math.PI), s);
        this.timber[health > 0.5 ? 0 : 1].push(m, c);
      } else if (b.type === BT.Span) {
        // A span runs the way its neighbours lie: along x unless only z has something to join to.
        const joins = (dx: number, dz: number): boolean => !!w.blockAt(b.x + dx, b.y, b.z + dz) || t.ground(b.x + dx, b.y, b.z + dz);
        const alongX = (joins(1, 0) ? 1 : 0) + (joins(-1, 0) ? 1 : 0);
        const alongZ = (joins(0, 1) ? 1 : 0) + (joins(0, -1) ? 1 : 0);
        const turned = alongZ > alongX;
        m.compose(p, q.setFromAxisAngle(Y_AXIS, turned ? QUARTER : 0), s);
        this.spans[health > 0.5 ? 0 : 1].push(m, c);
        // A rope rail on every side with nothing beside it and nothing standing on it, except across the way it runs.
        if (!w.blockAt(b.x, b.y + 1, b.z)) {
          for (let d = 0; d < 4; d++) {
            if (joins(DX4[d], DZ4[d])) continue;
            const across = turned ? d === 0 || d === 2 : d === 1 || d === 3;
            if (!across) continue;
            // The rail is modelled on the +z side; turn it to side d.
            m.compose(p, q.setFromAxisAngle(Y_AXIS, (1 - d) * QUARTER), s);
            this.rails.push(m, c);
          }
        }
      } else if (b.type === BT.Gate) {
        const upper = w.blockAt(b.x, b.y - 1, b.z)?.type === BT.Gate;
        const wallX = (w.blockAt(b.x - 1, b.y, b.z) ? 1 : 0) + (w.blockAt(b.x + 1, b.y, b.z) ? 1 : 0);
        const wallZ = (w.blockAt(b.x, b.y, b.z - 1) ? 1 : 0) + (w.blockAt(b.x, b.y, b.z + 1) ? 1 : 0);
        const turned = wallZ > wallX;
        m.compose(p, q.setFromAxisAngle(Y_AXIS, turned ? QUARTER : 0), s);
        (upper ? this.gateHigh : this.gateLow).push(m, c);
        this.gates.push({ id, x: b.x, y: b.y, z: b.z, upper, turned, tone });
      }
    }
    // Flights of stairs: a device as far as the rules go, drawn like a block. The model climbs towards +x.
    for (const id of w.devices) {
      const b = w.blocks[id]!;
      if (b.type !== BT.Stairs && b.type !== BT.Winder) continue;
      const health = Math.max(0, b.hp / b.maxHp);
      const tone = (0.94 + b.seed * 0.12) * (0.8 + 0.2 * health);
      c.setRGB(tone, tone, tone);
      if (b.demolish) c.setRGB(c.r * 0.6 + 0.5, c.g * 0.45, c.b * 0.4);
      // Both models are entered at the -x edge; a corner stair's `dir` also says which hand it turns to.
      m.compose(p.set(b.x + 0.5, b.y + 0.5, b.z + 0.5), q.setFromAxisAngle(Y_AXIS, -(b.dir & 3) * QUARTER), s.set(1, 1, 1));
      if (b.type === BT.Stairs) this.stairs[health > 0.5 ? 0 : 1].push(m, c);
      else this.winders[(b.dir & 4 ? 0 : 1) + (health > 0.5 ? 0 : 2)].push(m, c);
    }
    for (const pool of pools) pool.end();
    const bpShaped = [this.bpStairs, this.bpCorner, this.bpPillar, ...this.bpWinder];
    this.bpPool.begin();
    for (const pool of bpShaped) pool.begin();
    const now = this.game.time;
    for (const id of w.blueprints) {
      const b = w.blocks[id]!;
      const bad = b.badUntil > now;
      if (b.type === BT.Stairs || b.type === BT.Winder || b.type === BT.Corner || b.type === BT.Pillar) {
        const turn = b.type === BT.Pillar ? 0 : b.dir & 3;
        m.compose(p.set(b.x + 0.5, b.y + 0.5, b.z + 0.5), q.setFromAxisAngle(Y_AXIS, -turn * QUARTER), s.set(0.95, 0.95, 0.95));
        if (bad) c.setRGB(1.0, 0.42, 0.34);
        else c.copy(PAL.stone).lerp(PLAN_BLUE, 0.5);
        const pool = b.type === BT.Stairs ? this.bpStairs : b.type === BT.Corner ? this.bpCorner : b.type === BT.Pillar ? this.bpPillar : this.bpWinder[b.dir & 4 ? 0 : 1];
        pool.push(m, c);
        continue;
      }
      // Earth to be tipped in fills its cell, like a block; a device is smaller than its cell.
      const dev = !(BLOCKS[b.type].flags & F_STRUCT) && b.type !== BT.Earth;
      const n = sizeOf(b.type);
      if (n > 1) {
        // A stockpile to be: the whole cube it will keep for itself.
        m.makeScale(n * 0.95, n * 0.95, n * 0.95);
        m.setPosition(b.x + n / 2, b.y + n * 0.48, b.z + n / 2);
      } else {
        m.makeScale(dev ? 0.8 : 0.94, dev ? 0.7 : 0.94, dev ? 0.8 : 0.94);
        m.setPosition(b.x + 0.5, b.y + (dev ? 0.36 : 0.5), b.z + 0.5);
      }
      if (bad) c.setRGB(1.0, 0.42, 0.34);
      else if (b.type === BT.Earth) c.copy(PAL.dirt).lerp(PLAN_BLUE, 0.3);
      // Where a lamp is to be carried to: the colour of its light, not of something to be built.
      else if (b.from) c.setRGB(1.0, 0.88, 0.52);
      else c.copy(STONE_BUILT.has(b.type) ? PAL.stone : PAL.wood).lerp(PLAN_BLUE, 0.5);
      this.bpPool.push(m, c);
    }
    this.bpPool.end();
    for (const pool of bpShaped) pool.end();
  }

  /** Gate doors swing open while one of the crew is close, and shut behind them. */
  private updateGates(dt: number): void {
    const game = this.game;
    const m = this.m;
    this.leafLow.begin();
    this.leafHigh.begin();
    for (const gate of this.gates) {
      let want = 0;
      for (const u of game.units) {
        if (u.team !== 0 || !u.alive) continue;
        const dx = u.x - (gate.x + 0.5), dz = u.z - (gate.z + 0.5);
        if (dx * dx + dz * dz < 2.6 && Math.abs(u.y - gate.y) < 2.2) {
          want = 1;
          break;
        }
      }
      let open = this.gateOpen.get(gate.id) ?? 0;
      open += (want - open) * Math.min(1, dt * 6);
      this.gateOpen.set(gate.id, open);
      const swing = open * 1.45;
      const c = this.c.setRGB(gate.tone, gate.tone, gate.tone);
      const base = gate.turned ? QUARTER : 0;
      for (const side of [-1, 1]) {
        // Each leaf hangs on its post and reaches to the middle; both open the same way.
        this.q.setFromAxisAngle(Y_AXIS, base + (side < 0 ? -swing : Math.PI + swing));
        this.p.set(side * 0.33, 0, 0).applyAxisAngle(Y_AXIS, base).add(this.v.set(gate.x + 0.5, gate.y + 0.5, gate.z + 0.5));
        m.compose(this.p, this.q, this.s.set(1, 1, 1));
        (gate.upper ? this.leafHigh : this.leafLow).push(m, c);
      }
    }
    this.leafLow.end();
    this.leafHigh.end();
    if (this.gateOpen.size > this.gates.length + 8) this.gateOpen.clear();
  }

  private rebuildNodes(): void {
    const w = this.game.world;
    const m = this.m;
    const q = this.q;
    const p = this.p;
    const s = this.s;
    const c = this.c;
    const pools = [...this.trees, ...this.rocks, ...this.flax, this.ores, this.vents];
    for (const pool of pools) pool.begin();
    for (const n of w.nodes) {
      if (!n) continue;
      p.set(n.x + 0.5, n.y, n.z + 0.5);
      if (n.kind === 'tree') {
        const k = treeSize(n.seed);
        m.compose(p, q.setFromAxisAngle(Y_AXIS, treeTurn(n.seed)), s.set(k, k * (0.92 + ((n.seed * 5.1) % 1) * 0.2), k));
        const tint = 0.88 + ((n.seed * 3.7) % 1) * 0.24;
        this.trees[treeKind(n.seed)].push(m, c.setRGB(tint, tint, tint));
      } else if (n.kind === 'flax') {
        // A stand that has been half cut shows it.
        const k = 0.92 + ((n.seed * 5.3) % 1) * 0.28;
        m.compose(p, q.setFromAxisAngle(Y_AXIS, n.seed * 6.283), s.set(k, k, k));
        const tint = 0.92 + ((n.seed * 3.7) % 1) * 0.16;
        (n.amount * 2 <= n.max ? this.flax[2] : this.flax[Math.floor(n.seed * 17) & 1]).push(m, c.setRGB(tint, tint, tint));
      } else if (n.kind === 'brim') {
        // A vent stays the size it is; only its crust thins as it is picked over.
        m.compose(p, q.setFromAxisAngle(Y_AXIS, n.seed * 6.283), s.set(1.08, 0.85 + 0.25 * (n.amount / n.max), 1.08));
        this.vents.push(m, c.setRGB(1, 1, 1));
      } else {
        const f = 0.72 + 0.48 * (n.amount / n.max);
        m.compose(p, q.setFromAxisAngle(Y_AXIS, n.seed * 6.283), s.set(1.05 * f, f, 1.05 * f));
        const tint = 0.92 + ((n.seed * 3.7) % 1) * 0.16;
        (n.kind === 'rock' ? this.rocks[Math.floor(n.seed * 29) % 3] : this.ores).push(m, c.setRGB(tint, tint, tint));
      }
    }
    for (const pool of pools) pool.end();
  }

  /** Grass tufts, heather and pebbles, scattered over the ground as it now lies. */
  private rebuildTurf(): void {
    const w = this.game.world;
    const t = w.terrain;
    const m = this.m;
    const q = this.q;
    const p = this.p;
    const s = this.s;
    const c = this.c;
    const pools = [...this.tufts, this.pebbles, this.oreLumps, this.brimLumps];
    for (const pool of pools) pool.begin();
    const bc = w.beacon;
    for (let z = 1; z < MAP - 1; z++) {
      for (let x = 1; x < MAP - 1; x++) {
        const col = z * MAP + x;
        const h = t.h[col];
        if (t.wet(col)) continue;
        if (x >= bc.x - 1 && x <= bc.x + 2 && z >= bc.z - 1 && z <= bc.z + 2) continue;
        const mat = t.mat[col];
        const r = hash2(x, z, t.seed + 91);
        if (mat === M_ORE || mat === M_BRIM) {
          // A lode laid open: what is in the rock lies on it, so it can be told from above.
          const turn = hash2(x, z, t.seed + 17);
          const k = 0.9 + r * 0.25;
          m.compose(p.set(x + 0.5, h, z + 0.5), q.setFromAxisAngle(Y_AXIS, turn * 6.283), s.set(k, k, k));
          (mat === M_ORE ? this.oreLumps : this.brimLumps).push(m, c.setRGB(1, 1, 1));
          continue;
        }
        let pool: Pool | null = null;
        if (mat === M_GRASS) pool = r < 0.24 ? this.tufts[0] : r < 0.31 ? this.tufts[1] : r < 0.37 ? this.tufts[2] : r < 0.4 ? this.pebbles : null;
        else if (mat === M_SAND) pool = r < 0.05 ? this.pebbles : r < 0.08 ? this.tufts[2] : null;
        else if (mat === M_ROCK) pool = r < 0.1 ? this.pebbles : null;
        if (!pool) continue;
        const a = hash2(x, z, t.seed + 17), b = hash2(x, z, t.seed + 53);
        const k = 0.8 + a * 0.6;
        m.compose(p.set(x + 0.2 + a * 0.6, h, z + 0.2 + b * 0.6), q.setFromAxisAngle(Y_AXIS, b * 6.283), s.set(k, k, k));
        const tint = 0.86 + b * 0.28;
        pool.push(m, c.setRGB(tint, tint, tint));
      }
    }
    for (const pool of pools) pool.end();
  }

  private rebuildDigs(): void {
    const w = this.game.world;
    const m = this.m;
    this.digs.begin();
    for (const col of w.digSet) {
      const x = col % MAP;
      const z = (col / MAP) | 0;
      m.makeScale(0.82, 1, 0.82);
      m.setPosition(x + 0.5, w.terrain.h[col] + 0.03, z + 0.5);
      const n = w.digMark[col];
      this.digs.push(m, this.c.setRGB(1.0, 0.72 - Math.min(n, 4) * 0.08, 0.22));
    }
    this.digs.end();
    this.bores.begin();
    for (const cell of w.boreSet) {
      m.makeScale(0.9, 0.9, 0.9);
      m.setPosition(cellX(cell) + 0.5, cellY(cell) + 0.5, cellZ(cell) + 0.5);
      this.bores.push(m, this.c.setRGB(1.0, 0.7, 0.24));
    }
    this.bores.end();
  }

  update(dt: number, time: number, focus: THREE.Vector3): void {
    const game = this.game;
    const w = game.world;
    this.bpRefresh -= dt;
    if (this.bpRefresh <= 0 && w.blueprints.size > 0) {
      this.bpRefresh = 1;
      this.blocksDirty = true;
    }
    if (this.blocksDirty) {
      this.blocksDirty = false;
      this.rebuildBlocks();
    }
    if (this.nodesDirty) {
      this.nodesDirty = false;
      this.rebuildNodes();
    }
    if (this.digDirty) {
      this.digDirty = false;
      this.rebuildDigs();
    }
    this.storeCheck -= dt;
    if (this.storeCheck <= 0) {
      this.storeCheck = 0.4;
      if (this.storesChanged()) this.storesDirty = true;
    }
    if (this.storesDirty) {
      this.storesDirty = false;
      this.rebuildStores();
    }
    if (this.looseDirty) {
      this.looseDirty = false;
      this.rebuildLoose();
    }
    if (this.turfVersion !== w.terrain.version) {
      this.turfVersion = w.terrain.version;
      this.rebuildTurf();
    }
    this.updateGates(dt);

    const m = this.m;
    const p = this.p;
    const q = this.q;
    const s = this.s;
    const c = this.c;
    const tp = this.tp;
    const tq = this.tq;

    // Loose bodies, straight from the physics world.
    const loose = [this.debrisStone, this.debrisWood, this.shards, this.boulders, this.logs];
    for (const pool of loose) pool.begin();
    for (const d of game.phys.debris) {
      game.phys.read(d, tp, tq);
      p.set(tp.x, tp.y, tp.z);
      q.set(tq.x, tq.y, tq.z, tq.w);
      const k = Math.max(0.001, d.scale);
      if (d.kind === DK_BLOCK) {
        const e = d.size * 2 * k;
        m.compose(p, q, s.set(e, d.type === BT.Spikes ? 0.16 * k : e, e));
        const tone = 0.86 + d.seed * 0.14;
        (STONE_BUILT.has(d.type) ? this.debrisStone : this.debrisWood).push(m, c.setRGB(tone, tone, tone));
      } else if (d.kind === DK_CHUNK) {
        const e = d.size * 2 * k;
        m.compose(p, q, s.set(e, e * 0.8, e));
        c.copy(CHUNK_TINT[d.tint] ?? PAL.stone).multiplyScalar(0.8 + d.seed * 0.3);
        this.shards.push(m, c);
      } else if (d.kind === DK_BOULDER) {
        m.compose(p, q, s.setScalar(d.size * k));
        this.boulders.push(m);
      } else if (d.kind === DK_LOG) {
        // Each is turned about its own length, so no two lie with the same knot up.
        q.multiply(this.q2.setFromAxisAngle(Y_AXIS, d.seed * 6.283));
        m.compose(p, q, s.set(k, k, k));
        const tone = 0.9 + (d.seed % 1) * 0.2;
        this.logs.push(m, c.setRGB(tone, tone, tone));
      }
    }
    for (const pool of loose) pool.end();

    // Arrows, bolts and tar.
    this.shafts.begin();
    this.tars.begin();
    this.motes.begin();
    for (const pr of game.projs) {
      p.set(pr.x, pr.y, pr.z);
      if (pr.kind === PK_SPARK) {
        this.v.set(pr.vx, pr.vy, pr.vz);
        if (this.v.lengthSq() < 1e-6) this.v.set(0, 1, 0);
        q.setFromUnitVectors(Z_AXIS, this.v.normalize());
        m.compose(p, q, s.setScalar(0.1 + 0.02 * Math.sin(time * 40 + pr.seed * 9)));
        this.motes.push(m);
      } else if (pr.kind === PK_ARROW || pr.kind === PK_BOLT) {
        this.v.set(pr.vx, pr.vy, pr.vz);
        if (this.v.lengthSq() < 1e-6) this.v.set(0, -1, 0);
        q.setFromUnitVectors(Z_AXIS, this.v.normalize());
        m.compose(p, q, s.setScalar(pr.kind === PK_BOLT ? 1.7 : 1));
        this.shafts.push(m);
      } else {
        m.compose(p, q.setFromAxisAngle(Y_AXIS, time * 5 + pr.x), s.setScalar(0.2));
        this.tars.push(m);
      }
    }
    this.shafts.end();
    this.tars.end();
    this.motes.end();

    // War machines turn towards what they shoot at.
    for (const [id, o] of this.devices) {
      const b = w.blocks[id];
      if (!b) continue;
      if (b.type === BT.Ballista || b.type === BT.Catapult) {
        const t = game.turrets.get(id);
        const turret = o.getObjectByName('turret');
        if (t && turret) {
          const recoil = Math.max(0, t.recoil);
          turret.rotation.order = 'YXZ';
          turret.rotation.y = t.yaw;
          if (b.type === BT.Ballista) {
            turret.rotation.x = -t.pitch;
            const kick = turret.getObjectByName('kick');
            if (kick) kick.position.z = -recoil * 0.14;
            const bolt = turret.getObjectByName('bolt');
            if (bolt) bolt.visible = recoil < 0.35;
          } else {
            // The arm lies cocked, flies up to the stop when it throws, and is wound back down.
            const arm = turret.getObjectByName('arm');
            if (arm) arm.rotation.x = -0.3 + 1.9 * Math.min(1, recoil);
            const shot = turret.getObjectByName('shot');
            if (shot) shot.visible = recoil < 0.2;
          }
        }
      } else if (b.type === BT.Brazier) {
        const flame = o.getObjectByName('flame');
        if (flame) {
          const f = 0.9 + 0.2 * Math.sin(time * 11 + id) + 0.1 * Math.sin(time * 23 + id * 3);
          flame.scale.set(f, 0.85 + 0.3 * Math.sin(time * 9 + id) ** 2, f);
          flame.rotation.y = time * 2 + id;
        }
      } else if (b.type === BT.Sawhorse) {
        // The saw goes to and fro while someone is at it, and sinks through the log as the cut comes on.
        const saw = o.getObjectByName('saw');
        if (saw) {
          const busy = game.time - b.lit < 0.3;
          saw.position.x = busy ? Math.sin(time * 9.5) * 0.15 : 0.05;
          saw.position.y = 0.56 - b.work * 0.11;
        }
      } else if (b.type === BT.Loom) {
        const beater = o.getObjectByName('beater');
        if (beater) beater.position.y = 0.56 + (game.time - b.lit < 0.3 ? Math.abs(Math.sin(time * 5.2)) * 0.22 : 0);
      } else if (b.type === BT.Furnace) {
        // Lit while it is worked, and for a little after.
        const hot = game.time - b.lit < 2.5;
        const fire = o.getObjectByName('fire');
        if (fire) fire.visible = hot;
        const bellows = o.getObjectByName('bellows');
        if (bellows) bellows.position.y = 0.27 + (game.time - b.lit < 0.3 ? 0.035 * (1 + Math.sin(time * 6.5)) : 0);
      } else if (b.type === BT.Ward) {
        // The light breathes, and flares while it sears something. No light reaches it: no light in it.
        const light = o.getObjectByName('light');
        if (light) {
          light.visible = b.on;
          const searing = game.time - b.lit < 0.7;
          const f = searing ? 1.16 + 0.14 * Math.sin(time * 31 + id) : 0.92 + 0.08 * Math.sin(time * 2.4 + id);
          light.scale.setScalar(f);
          light.rotation.y = time * 0.7 + id;
        }
      } else if (b.type === BT.Bench) {
        const fire = o.getObjectByName('fire');
        if (fire) fire.visible = game.time - b.lit < 2.5;
      } else if (b.type === BT.Relay || b.type === BT.Mend || b.type === BT.Kindler) {
        const light = o.getObjectByName('light');
        if (light) {
          light.visible = b.on;
          // A kindling ward at work beats fast; the others breathe.
          const busy = b.type === BT.Kindler || game.time - b.lit < 0.7;
          light.scale.setScalar(busy ? 1.0 + 0.12 * Math.sin(time * 9 + id) : 0.95 + 0.05 * Math.sin(time * 2.1 + id));
        }
      } else if (b.type === BT.Spark) {
        // Bright while it can throw, a dull ember while it cools.
        const cooling = b.coolUntil > game.time;
        const light = o.getObjectByName('light');
        const hot = o.getObjectByName('hot');
        if (light) {
          light.visible = b.on && !cooling;
          light.scale.setScalar(0.9 + 0.1 * Math.sin(time * 5 + id) + 0.5 * Math.min(1, b.heat / 6) * (0.5 + 0.5 * Math.sin(time * 23 + id)));
          light.rotation.y = time * 1.3 + id;
        }
        if (hot) {
          hot.visible = b.on && cooling;
          hot.scale.setScalar(0.9 + 0.08 * Math.sin(time * 3 + id));
        }
      }
    }

    // Cairn lights: cold until woken, flickering while a kindling ward works on them.
    for (const cv of this.cairns) {
      const cn = cv.cairn;
      const waking = !cn.lit && game.time - cn.kindled < 1.5;
      const blink = waking && Math.sin(time * (5 + cn.progress * 22)) > 0.2 - cn.progress * 0.8;
      const shown = cn.lit || blink;
      // A drowned light keeps its shell and its cold fire until it burns clean; the fire gives way as the kindling takes.
      cv.cold.visible = !shown && !cn.foe;
      cv.growth.visible = cn.foe;
      cv.coldfire.visible = cn.foe && !shown;
      cv.light.visible = shown;
      const pulse = 0.94 + 0.06 * Math.sin(time * 2.3 + cn.id * 1.7);
      (cv.light.material as THREE.MeshStandardMaterial).emissiveIntensity = cn.lit ? (1.3 + 1.4 * game.darkness) * pulse : 0.5 + cn.progress * 1.2;
      cv.beams.visible = cn.lit && game.darkness > 0.02;
      (cv.beams.material as THREE.MeshBasicMaterial).opacity = 0.2 * game.darkness * pulse;
      cv.gloom.visible = cn.foe;
      if (cn.foe) {
        const slow = 0.8 + 0.2 * Math.sin(time * 1.1 + cn.id * 2.3);
        (cv.gloom.material as THREE.MeshBasicMaterial).opacity = (0.07 + 0.2 * game.darkness) * slow * (1 - 0.7 * cn.progress);
        cv.coldfire.scale.setScalar(0.94 + 0.08 * Math.sin(time * 3.1 + cn.id));
      }
    }

    // Lights: the beacon, the nearest braziers, blast flashes.
    const dark = game.darkness;
    const bc = w.beacon;
    const health = bc.hp / bc.maxHp;
    const flick = 0.92 + 0.08 * Math.sin(time * 7.3) * Math.sin(time * 3.1);
    this.beaconLight.intensity = (5 + 30 * dark) * (0.25 + 0.75 * health) * flick;
    (this.lamp.material as THREE.MeshStandardMaterial).emissiveIntensity = (1.0 + 1.1 * dark) * (0.2 + 0.8 * health) * flick;
    this.beams.rotation.y = time * 0.45;
    (this.beams.material as THREE.MeshBasicMaterial).opacity = 0.1 * dark * (0.15 + 0.85 * health);
    this.beams.visible = dark > 0.02;
    // Braziers burn orange, wards pale as daybreak, a furnace at work glows from its mouth. Only
    // the few nearest the middle of the view get a real light.
    const lamps = this.lamps;
    lamps.length = 0;
    for (const id of w.devices) {
      const b = w.blocks[id]!;
      let power = 0;
      let color = 0;
      let lift = 0.95;
      if (b.type === BT.Brazier) {
        power = 13 * dark * (0.88 + 0.12 * Math.sin(time * 9 + id));
        color = 0xff9a48;
      } else if (b.type === BT.Ward) {
        const searing = game.time - b.lit < 0.7;
        power = 7 * dark + (searing ? 6 + 2.5 * Math.sin(time * 31 + id) : 0);
        color = 0xfff0c2;
        lift = 1.25;
      } else if (b.type === BT.Furnace || b.type === BT.Bench) {
        if (game.time - b.lit < 2.5) power = (3 + 8 * dark) * (0.85 + 0.15 * Math.sin(time * 13 + id));
        color = 0xff7a30;
        lift = b.type === BT.Bench ? 0.8 : 0.55;
      } else if (b.type === BT.Relay && b.on) {
        power = 6 * dark;
        color = 0xfff0c2;
        lift = 1.66;
      } else if (b.type === BT.Spark && b.on) {
        const cooling = b.coolUntil > game.time;
        power = cooling ? 2.5 * dark : 6 * dark + 2 * Math.min(1, b.heat / 6);
        color = cooling ? 0xff6a3a : 0xfff0c2;
        lift = 0.8;
      } else if (b.type === BT.Mend && b.on) {
        power = 5 * dark + (game.time - b.lit < 0.7 ? 2 : 0);
        color = 0xffc49a;
        lift = 0.75;
      } else if (b.type === BT.Kindler && b.on) {
        power = 4 + 3 * dark;
        color = 0xfff0c2;
        lift = 0.8;
      }
      if (b.type === BT.Ward && !b.on) power = 0;
      if (power < 0.4) continue;
      lamps.push({ d: (b.x - focus.x) ** 2 + (b.z - focus.z) ** 2, x: b.x + 0.5, y: b.y + lift, z: b.z + 0.5, color, power });
    }
    for (const cv of this.cairns) {
      const cn = cv.cairn;
      if (cn.foe) lamps.push({ d: (cn.x - focus.x) ** 2 + (cn.z - focus.z) ** 2, x: cn.x + 0.5, y: cn.y + 1.5, z: cn.z + 0.5, color: 0x66eaff, power: (3 + 9 * dark) * (1 - 0.6 * cn.progress) });
      if (!cn.lit) continue;
      lamps.push({ d: (cn.x - focus.x) ** 2 + (cn.z - focus.z) ** 2, x: cn.x + 0.5, y: cn.y + 1.5, z: cn.z + 0.5, color: 0xffb45a, power: 4 + 12 * dark });
    }
    lamps.sort((a, b) => a.d - b.d);
    let li = 0;
    for (; li < this.lampLights.length && li < lamps.length; li++) {
      const l = this.lampLights[li];
      const n = lamps[li];
      l.visible = true;
      l.color.setHex(n.color);
      l.position.set(n.x, n.y, n.z);
      l.intensity = n.power;
    }
    for (; li < this.lampLights.length; li++) this.lampLights[li].visible = false;
    for (const f of this.flashes) {
      if (f.t <= 0) continue;
      f.t -= dt;
      const k = Math.max(0, f.t / (f.light.userData.life as number));
      f.light.intensity = (f.light.userData.i0 as number) * k * k;
    }

    this.updateThreads(time, dark);

    // Where tonight's raid lands.
    const sites = game.landing;
    const show = sites.length > 0;
    for (let i = 0; i < Math.max(sites.length, this.markers.length); i++) {
      let mk = this.markers[i];
      if (i >= sites.length || !show) {
        if (mk) mk.visible = false;
        continue;
      }
      if (!mk) {
        const geo = new THREE.CylinderGeometry(1.6, 1.6, 14, 20, 1, true);
        geo.translate(0, 7, 0);
        mk = new THREE.Mesh(geo, this.markerMat);
        mk.renderOrder = 8;
        this.markers.push(mk);
        this.group.add(mk);
      }
      const col = sites[i];
      mk.visible = true;
      mk.position.set((col % MAP) + 0.5, game.waterLevel, ((col / MAP) | 0) + 0.5);
      mk.rotation.y = time * 0.4;
    }
    this.markerMat.opacity = show ? 0.16 + 0.12 * Math.sin(time * 3) : 0;
  }
}
