import * as THREE from 'three';
import { BT, BLOCKS, F_STRUCT, MAP, M_BRIM, M_GRASS, M_ORE, M_ROCK, M_SAND, SEA } from '../sim/config';
import type { Game } from '../sim/game';
import { PK_ARROW, PK_BOLT } from '../sim/game';
import { DK_BLOCK, DK_BOULDER, DK_CHUNK, DK_TREE } from '../sim/physics';
import { hash2 } from '../sim/rng';
import type { Ev } from '../sim/world';
import { gateFrame, gateLeaf, planBlock, planStairs, shard, stairsBlock, stoneBlock, stoneBroken, timberBlock } from '../art/build';
import { artMaterial, modelMaterial } from '../art/kit';
import { beaconObject, deviceObject } from '../art/machines';
import { arrow, brimCrystals, flaxPlant, oreLumps, oreRock, pebbles, pine, rock, rowan, shotStone, tarBall, tuft, vent } from '../art/nature';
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
const STONE_BUILT = new Set<number>([BT.Stone, BT.Stairs, BT.Furnace, BT.Ward]);
const PLAN_BLUE = new THREE.Color(0.5, 0.78, 1.0);
const QUARTER = Math.PI / 2;

export interface GhostCell {
  x: number;
  y: number;
  z: number;
  ok: boolean;
  /** Set when the cell is a flight of stairs: the way it climbs (index into DIR4X / DIR4Z). */
  stair?: number;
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
const treeSize = (seed: number): number => 0.85 + seed * 0.35;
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
  private readonly bpPool: Pool;
  private readonly bpStairs: Pool;
  private readonly devices = new Map<number, THREE.Group>();
  private readonly trees: Pool[];
  private readonly fallen: Pool[];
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
  private readonly digs: Pool;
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
    const windy = modelMaterial({ wind: 0.016 });
    const grassy = modelMaterial({ wind: 0.5 });
    const reedy = modelMaterial({ wind: 0.14, side: THREE.DoubleSide });
    this.stone = [stoneBlock(0), stoneBlock(1), stoneBlock(2), stoneBroken(1), stoneBroken(2)].map((geo, i) => new Pool(geo, art, i < 3 ? 512 : 64, g));
    this.timber = [timberBlock(0), timberBlock(1)].map((geo, i) => new Pool(geo, art, i ? 32 : 256, g));
    this.stairs = [stairsBlock(0), stairsBlock(1)].map((geo, i) => new Pool(geo, art, i ? 16 : 64, g));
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
    const treeGeo = [pine(0), pine(1), rowan()];
    this.trees = treeGeo.map((geo) => new Pool(geo, windy, 256, g));
    this.fallen = treeGeo.map((geo) => new Pool(geo, art, 8, g));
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
    this.digs = new Pool(
      new THREE.PlaneGeometry(1, 1).rotateX(-QUARTER),
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.6, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
      64, g, false,
    );
    const ghostMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.36, depthWrite: false, fog: false });
    this.ghost = new Pool(plan, ghostMat, 256, g, false);
    this.ghost.mesh.renderOrder = 7;
    this.ghostStairs = new Pool(planFlight, ghostMat, 64, g, false);
    this.ghostStairs.mesh.renderOrder = 7;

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
  }

  private addDevice(id: number): void {
    const b = this.game.world.blocks[id];
    // Stairs are many and alike: they are drawn with the blocks, not one object each.
    if (!b || this.devices.has(id) || b.type === BT.Stairs) return;
    const o = deviceObject(b.type);
    o.position.set(b.x + 0.5, b.y, b.z + 0.5);
    // Things with no front are turned a little, so a row of them is not a row of copies.
    if (b.type === BT.Keg || b.type === BT.Spikes || b.type === BT.Brazier || b.type === BT.Ward) o.rotation.y = b.seed * Math.PI * 2;
    // Workshops are turned by quarters, so they still sit square in their cell.
    else if (b.type === BT.Sawhorse || b.type === BT.Loom || b.type === BT.Furnace) o.rotation.y = (Math.floor(b.seed * 64) & 3) * QUARTER;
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
      case 'terrain':
        this.digDirty = true;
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

  setGhost(cells: GhostCell[], okColor = 0x7fe08a, badColor = 0xff5a4a): void {
    const pool = this.ghost;
    const flights = this.ghostStairs;
    pool.begin();
    flights.begin();
    const m = this.m;
    for (const cell of cells) {
      const c = this.c.setHex(cell.ok ? okColor : badColor);
      if (cell.stair !== undefined) {
        m.compose(this.p.set(cell.x + 0.5, cell.y + 0.5, cell.z + 0.5), this.q.setFromAxisAngle(Y_AXIS, -cell.stair * QUARTER), this.s.set(1.02, 1.02, 1.02));
        flights.push(m, c);
      } else {
        m.makeScale(1.02, 1.02, 1.02);
        m.setPosition(cell.x + 0.5, cell.y + 0.5, cell.z + 0.5);
        pool.push(m, c);
      }
    }
    pool.end();
    flights.end();
  }

  private rebuildBlocks(): void {
    const w = this.game.world;
    const m = this.m;
    const c = this.c;
    const q = this.q;
    const p = this.p;
    const s = this.s;
    const pools = [...this.stone, ...this.timber, ...this.stairs, this.gateLow, this.gateHigh];
    for (const pool of pools) pool.begin();
    this.gates.length = 0;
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
      } else if (b.type === BT.Wood) {
        m.compose(p, q.setFromAxisAngle(Y_AXIS, (turns & 1) * Math.PI), s);
        this.timber[health > 0.5 ? 0 : 1].push(m, c);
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
      if (b.type !== BT.Stairs) continue;
      const health = Math.max(0, b.hp / b.maxHp);
      const tone = (0.94 + b.seed * 0.12) * (0.8 + 0.2 * health);
      c.setRGB(tone, tone, tone);
      if (b.demolish) c.setRGB(c.r * 0.6 + 0.5, c.g * 0.45, c.b * 0.4);
      m.compose(p.set(b.x + 0.5, b.y + 0.5, b.z + 0.5), q.setFromAxisAngle(Y_AXIS, -b.dir * QUARTER), s.set(1, 1, 1));
      this.stairs[health > 0.5 ? 0 : 1].push(m, c);
    }
    for (const pool of pools) pool.end();
    this.bpPool.begin();
    this.bpStairs.begin();
    const now = this.game.time;
    for (const id of w.blueprints) {
      const b = w.blocks[id]!;
      const bad = b.badUntil > now;
      if (b.type === BT.Stairs) {
        m.compose(p.set(b.x + 0.5, b.y + 0.5, b.z + 0.5), q.setFromAxisAngle(Y_AXIS, -b.dir * QUARTER), s.set(0.95, 0.95, 0.95));
        if (bad) c.setRGB(1.0, 0.42, 0.34);
        else c.copy(PAL.stone).lerp(PLAN_BLUE, 0.5);
        this.bpStairs.push(m, c);
        continue;
      }
      // Earth to be tipped in fills its cell, like a block; a device is smaller than its cell.
      const dev = !(BLOCKS[b.type].flags & F_STRUCT) && b.type !== BT.Earth;
      m.makeScale(dev ? 0.8 : 0.94, dev ? 0.7 : 0.94, dev ? 0.8 : 0.94);
      m.setPosition(b.x + 0.5, b.y + (dev ? 0.36 : 0.5), b.z + 0.5);
      if (bad) c.setRGB(1.0, 0.42, 0.34);
      else if (b.type === BT.Earth) c.copy(PAL.dirt).lerp(PLAN_BLUE, 0.3);
      else c.copy(STONE_BUILT.has(b.type) ? PAL.stone : PAL.wood).lerp(PLAN_BLUE, 0.5);
      this.bpPool.push(m, c);
    }
    this.bpPool.end();
    this.bpStairs.end();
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
        if (h <= SEA) continue;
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
    const loose = [this.debrisStone, this.debrisWood, this.shards, this.boulders, ...this.fallen];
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
      } else if (d.kind === DK_TREE) {
        const size = treeSize(d.seed) * k;
        q.multiply(this.q2.setFromAxisAngle(Y_AXIS, treeTurn(d.seed)));
        m.compose(p, q, s.set(size, size, size));
        this.fallen[treeKind(d.seed)].push(m);
      }
    }
    for (const pool of loose) pool.end();

    // Arrows, bolts and tar.
    this.shafts.begin();
    this.tars.begin();
    for (const pr of game.projs) {
      p.set(pr.x, pr.y, pr.z);
      if (pr.kind === PK_ARROW || pr.kind === PK_BOLT) {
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
        // The light breathes, and flares while it sears something.
        const light = o.getObjectByName('light');
        if (light) {
          const searing = game.time - b.lit < 0.7;
          const f = searing ? 1.16 + 0.14 * Math.sin(time * 31 + id) : 0.92 + 0.08 * Math.sin(time * 2.4 + id);
          light.scale.setScalar(f);
          light.rotation.y = time * 0.7 + id;
        }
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
      } else if (b.type === BT.Furnace) {
        if (game.time - b.lit < 2.5) power = (3 + 8 * dark) * (0.85 + 0.15 * Math.sin(time * 13 + id));
        color = 0xff7a30;
        lift = 0.55;
      }
      if (power < 0.4) continue;
      lamps.push({ d: (b.x - focus.x) ** 2 + (b.z - focus.z) ** 2, x: b.x + 0.5, y: b.y + lift, z: b.z + 0.5, color, power });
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
