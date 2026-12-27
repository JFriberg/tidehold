import RAPIER from '@dimforge/rapier3d-compat';
import { MAP, BT, BLOCKS, GRAVITY, MAX_DEBRIS, LOG, TREE_BODY, extent, idx, type ResKind } from './config';
import type { Block, PhysHooks, ResNode, World } from './world';
import type { RNG } from './rng';

const G_STATIC = 1;
const G_DEBRIS = 2;
const G_RAG = 4;
/** The trunks of standing trees: nothing walks into them (they stand in columns of their own), but logs and tumbling bodies do. */
const G_TREE = 8;
const groups = (member: number, filter: number): number => ((member << 16) | filter) >>> 0;
/** The ground is given to the physics in patches this many columns square... */
const PATCH = 16;
const PATCHES = MAP / PATCH;
/** ...wherever something that can move is within this many cells, and for this many steps after it was last needed. */
const MARGIN = 4;
const PATCH_KEEP = 240;

export const DK_BLOCK = 0; // a block knocked loose
export const DK_CHUNK = 1; // small rubble
export const DK_BOULDER = 2; // catapult shot
export const DK_LOG = 3; // a log: a felled tree falls apart into them
export const DK_ROCK = 4; // a boulder that lost its footing, or a piece of one

/** Scratch values: a block's solid shape, a loose piece's room, a log's two ends. */
const BLOCK_BOX = { x: 0, y: 0, z: 0, hx: 0, hy: 0, hz: 0 };
const BOUNDS = { x: 0, y: 0, z: 0, hx: 0, hy: 0, hz: 0 };
const ENDS = { ax: 0, ay: 0, az: 0, bx: 0, by: 0, bz: 0 };

export interface Debris {
  /** Counts up from 1; the crew keep track of the piece they are fetching by it. */
  id: number;
  body: RAPIER.RigidBody;
  kind: number;
  type: BT;
  /** Half extent (blocks, chunks), radius (boulders), half length (logs). */
  size: number;
  age: number;
  /** Seconds it lasts before it fades. A piece that is kept lasts until someone carries it off. */
  life: number;
  /** It stays where it comes to rest, and is worth `worth` of `res` (one, for all but a rock) to whoever picks it up. */
  keep: boolean;
  res: ResKind | null;
  worth: number;
  /** For a rock: what it was worth when it fell (the view shrinks it as it is carried off), and how fast it was falling one step ago. */
  worth0: number;
  pvy: number;
  /** The unit on its way to fetch it (0 = nobody), and the game time until which the crew leaves it be (nobody could get to it). */
  claim: number;
  badUntil: number;
  /** The keeper asked for it: it is fetched before anything else that lies about. */
  wanted: boolean;
  /** Seconds it has lain still. */
  rest: number;
  /** For a log: seconds it has stood still on end (it is pushed over; see LOG). */
  up: number;
  /** How fast it was moving over the ground one step ago (what it hits, it hits with that). */
  pvx: number;
  pvz: number;
  /** How many standing trees it can still bring down: one for each log of a trunk felled with the axe, none for any other. */
  power: number;
  /** 1 while alive, shrinks to 0 as it fades out. */
  scale: number;
  wet: boolean;
  /** Cooldown before this body may hurt a unit again. */
  hitCd: number;
  landed: boolean;
  dead: boolean;
  seed: number;
  /** For chunks: what they are made of (the view tints the shard by it). */
  tint: number;
}

export interface RagState {
  x: number; y: number; z: number;
  qx: number; qy: number; qz: number; qw: number;
  speed: number;
}

/**
 * Rigid-body physics (Rapier). Terrain and standing blocks are fixed colliders; anything that
 * comes loose - collapsing masonry, rubble, felled trees, boulders, units knocked off their feet -
 * is a dynamic body simulated here.
 */
export class Physics implements PhysHooks {
  readonly world: RAPIER.World;
  readonly debris: Debris[] = [];
  /** Boulders that touched down this step (the game applies the splash). */
  readonly landings: Debris[] = [];
  /** How many of the pieces are ones that stay (fallen blocks, logs). */
  kept = 0;
  private nextId = 1;
  private readonly byId = new Map<number, Debris>();
  /**
   * The ground is only given to the physics where something can move: a patch of it (PATCH columns
   * square) is there for as long as a loose piece or a tumbling body is on it or beside it. The rest of
   * the island costs nothing. For each patch that is there: its boxes row by row, and the step it was last needed in.
   */
  private readonly patches = new Map<number, { rows: RAPIER.Collider[][]; used: number }>();
  private steps = 0;
  private readonly blockCols = new Map<number, RAPIER.Collider>();
  /** The standing trees, patch by patch, and the trunks that are there now. */
  private readonly trees = new Map<number, Set<ResNode>>();
  private readonly treeCols = new Map<number, RAPIER.Collider>();
  private readonly rag = new Map<number, RAPIER.RigidBody>();
  /** The eight corners of one sloping column, for the solid it is made into. */
  private readonly hull = new Float32Array(24);
  private readonly tmpV = { x: 0, y: 0, z: 0 };
  private readonly tmpQ = { x: 0, y: 0, z: 0, w: 1 };

  /**
   * Rubble is part of the game (it falls on people and lies in the way), so how it flies is drawn from
   * a seeded stream of its own: the same island then plays out the same way every time.
   */
  constructor(private readonly w: World, private readonly rnd: RNG) {
    this.world = new RAPIER.World({ x: 0, y: -GRAVITY, z: 0 });
    this.world.numSolverIterations = 4;
    // Sea floor far below, so nothing falls forever.
    this.world.createCollider(
      RAPIER.ColliderDesc.cuboid(MAP, 1, MAP)
        .setTranslation(MAP / 2, -1, MAP / 2)
        .setCollisionGroups(groups(G_STATIC, 0xffff)),
    );
    for (const n of w.nodes) if (n && n.alive && n.kind === 'tree') this.addTree(n);
  }

  // ---- fixed world --------------------------------------------------------------------------

  /** Make sure the ground is there around a point: every patch within MARGIN cells of it. */
  private need(x: number, z: number): void {
    const x0 = Math.max(0, Math.floor((x - MARGIN) / PATCH)), x1 = Math.min(PATCHES - 1, Math.floor((x + MARGIN) / PATCH));
    const z0 = Math.max(0, Math.floor((z - MARGIN) / PATCH)), z1 = Math.min(PATCHES - 1, Math.floor((z + MARGIN) / PATCH));
    for (let pz = z0; pz <= z1; pz++) {
      for (let px = x0; px <= x1; px++) {
        const key = pz * PATCHES + px;
        let p = this.patches.get(key);
        if (!p) {
          p = { rows: [], used: this.steps };
          this.patches.set(key, p);
          for (let i = 0; i < PATCH; i++) {
            p.rows.push([]);
            this.buildRow(p.rows[i], px * PATCH, pz * PATCH + i);
          }
          const trees = this.trees.get(key);
          if (trees) for (const n of trees) this.plantTrunk(n);
        }
        p.used = this.steps;
      }
    }
  }

  /** Take away the ground nothing has been near for a while. */
  private sweepPatches(): void {
    for (const [key, p] of this.patches) {
      if (this.steps - p.used < PATCH_KEEP) continue;
      for (const row of p.rows) for (const c of row) this.world.removeCollider(c, false);
      const trees = this.trees.get(key);
      if (trees) {
        for (const n of trees) {
          const col = this.treeCols.get(n.id);
          if (!col) continue;
          this.world.removeCollider(col, false);
          this.treeCols.delete(n.id);
        }
      }
      this.patches.delete(key);
    }
  }

  /** Terrain colliders for one row of a patch: one box per run of equal-height columns along x. */
  private buildRow(row: RAPIER.Collider[], xFrom: number, z: number): void {
    for (const c of row) this.world.removeCollider(c, true);
    row.length = 0;
    const terrain = this.w.terrain;
    const h = terrain.h;
    const caveN = terrain.caveN;
    const cave = terrain.cave;
    const hull = this.hull;
    const xTo = xFrom + PATCH;
    let x = xFrom;
    while (x < xTo) {
      const hh = h[z * MAP + x];
      if (caveN[z * MAP + x]) {
        // A column with a tunnel through it: one box for every solid stretch, so that things can lie in the tunnel.
        let y0 = 0;
        for (let y = 0; y <= hh; y++) {
          const open = y === hh || cave[(y * MAP + z) * MAP + x] !== 0;
          if (!open) continue;
          if (y > y0) {
            row.push(
              this.world.createCollider(
                RAPIER.ColliderDesc.cuboid(0.5, (y - y0) / 2, 0.5)
                  .setTranslation(x + 0.5, (y + y0) / 2, z + 0.5)
                  .setFriction(0.9)
                  .setCollisionGroups(groups(G_STATIC, 0xffff)),
              ),
            );
          }
          y0 = y + 1;
        }
        x++;
        continue;
      }
      if (terrain.sloped(z * MAP + x)) {
        // Ground that lies in a slope: a solid with the four corners of its top where they are drawn.
        const c = z * MAP + x;
        hull[1] = hull[4] = hull[7] = hull[10] = 0;
        hull[0] = x; hull[2] = z; hull[3] = x + 1; hull[5] = z; hull[6] = x; hull[8] = z + 1; hull[9] = x + 1; hull[11] = z + 1;
        hull[12] = x; hull[13] = terrain.cornerY(c, 0); hull[14] = z;
        hull[15] = x + 1; hull[16] = terrain.cornerY(c, 1); hull[17] = z;
        hull[18] = x; hull[19] = terrain.cornerY(c, 2); hull[20] = z + 1;
        hull[21] = x + 1; hull[22] = terrain.cornerY(c, 3); hull[23] = z + 1;
        const desc = RAPIER.ColliderDesc.convexHull(hull);
        if (desc) {
          row.push(this.world.createCollider(desc.setFriction(0.9).setCollisionGroups(groups(G_STATIC, 0xffff))));
          x++;
          continue;
        }
      }
      let x2 = x + 1;
      while (x2 < xTo && h[z * MAP + x2] === hh && !caveN[z * MAP + x2] && !terrain.sloped(z * MAP + x2)) x2++;
      if (hh > 0) {
        const half = (x2 - x) / 2;
        row.push(
          this.world.createCollider(
            RAPIER.ColliderDesc.cuboid(half, hh / 2, 0.5)
              .setTranslation(x + half, hh / 2, z + 0.5)
              .setFriction(0.9)
              .setCollisionGroups(groups(G_STATIC, 0xffff)),
          ),
        );
      }
      x = x2;
    }
  }

  setColumn(x: number, z: number): void {
    const p = this.patches.get(Math.floor(z / PATCH) * PATCHES + Math.floor(x / PATCH));
    if (p) this.buildRow(p.rows[z % PATCH], Math.floor(x / PATCH) * PATCH, z);
    this.wakeAll();
  }

  /**
   * The solid shape a built block has for whatever tumbles against it: its middle, and half its size
   * each way. False for one that has none (spikes lie flat on the floor, nothing to bump into).
   */
  blockBox(b: Block, out: { x: number; y: number; z: number; hx: number; hy: number; hz: number }): boolean {
    if (b.type === BT.Spikes) return false;
    const def = BLOCKS[b.type];
    const [ex, ey, ez] = extent(b.type, b.dir);
    const tall = (def.flags & 16 ? 0.4 : 0.5) * ey; // devices are a little lower than their cells
    const slim = (def.flags & 1024) !== 0; // a pillar is slender
    out.x = b.x + ex * 0.5; out.y = b.y + tall; out.z = b.z + ez * 0.5;
    out.hx = slim ? 0.2 : 0.5 * ex; out.hy = tall; out.hz = slim ? 0.2 : 0.5 * ez;
    return true;
  }

  addBlock(b: Block): void {
    const box = BLOCK_BOX;
    if (!this.blockBox(b, box)) return;
    const col = this.world.createCollider(
      RAPIER.ColliderDesc.cuboid(box.hx, box.hy, box.hz)
        .setTranslation(box.x, box.y, box.z)
        .setFriction(0.85)
        .setCollisionGroups(groups(G_STATIC, 0xffff)),
    );
    this.blockCols.set(b.id, col);
  }

  /** A standing tree. Its trunk is only there, as something to run into, where the ground is. */
  addTree(n: ResNode): void {
    const key = Math.floor(n.z / PATCH) * PATCHES + Math.floor(n.x / PATCH);
    let set = this.trees.get(key);
    if (!set) this.trees.set(key, (set = new Set()));
    set.add(n);
    if (this.patches.has(key)) this.plantTrunk(n);
  }

  private plantTrunk(n: ResNode): void {
    if (this.treeCols.has(n.id)) return;
    const col = this.world.createCollider(
      RAPIER.ColliderDesc.cylinder(TREE_BODY.h * 0.5, TREE_BODY.r)
        .setTranslation(n.x + 0.5, n.y + TREE_BODY.h * 0.5, n.z + 0.5)
        .setFriction(0.9)
        .setCollisionGroups(groups(G_TREE, G_DEBRIS | G_RAG)),
    );
    this.treeCols.set(n.id, col);
  }

  removeTree(n: ResNode): void {
    this.trees.get(Math.floor(n.z / PATCH) * PATCHES + Math.floor(n.x / PATCH))?.delete(n);
    const col = this.treeCols.get(n.id);
    if (!col) return;
    this.world.removeCollider(col, true);
    this.treeCols.delete(n.id);
    this.wakeAll();
  }

  removeBlock(b: Block): void {
    const col = this.blockCols.get(b.id);
    if (!col) return;
    this.world.removeCollider(col, true);
    this.blockCols.delete(b.id);
  }

  private wakeAll(): void {
    for (const d of this.debris) d.body.wakeUp();
  }

  // ---- loose things -------------------------------------------------------------------------

  private make(body: RAPIER.RigidBody, kind: number, type: BT, size: number, life: number, hitCd: number, seed: number, tint: number, res: ResKind | null = null): Debris {
    const keep = res !== null;
    const d: Debris = {
      id: this.nextId++, body, kind, type, size, age: 0, life: keep ? Infinity : life, keep, res, worth: 1, worth0: 1, pvy: 0, claim: 0, badUntil: 0, wanted: false, rest: 0, up: 0, pvx: 0, pvz: 0, power: 0,
      scale: 1, wet: false, hitCd, landed: false, dead: false, seed, tint,
    };
    this.debris.push(d);
    this.byId.set(d.id, d);
    if (keep) this.kept++;
    const fleeting = this.debris.length - this.kept;
    if (!keep && fleeting > MAX_DEBRIS) {
      // Retire the oldest rubble first.
      let n = fleeting - MAX_DEBRIS;
      for (const o of this.debris) {
        if (n <= 0) break;
        if (!o.keep && (o.kind === DK_BLOCK || o.kind === DK_CHUNK)) {
          o.life = Math.min(o.life, o.age);
          n--;
        }
      }
    }
    return d;
  }

  /** The piece with this id, if it still lies there. */
  piece(id: number): Debris | undefined {
    const d = this.byId.get(id);
    return d && !d.dead ? d : undefined;
  }

  /** Take a piece out of the world (someone picked it up, or it was swept into a heap). */
  take(d: Debris): void {
    if (d.dead) return;
    d.dead = true;
    d.claim = 0;
    this.byId.delete(d.id);
    if (d.keep) this.kept--;
    d.keep = false;
    this.world.removeRigidBody(d.body);
    const i = this.debris.indexOf(d);
    if (i >= 0) {
      this.debris[i] = this.debris[this.debris.length - 1];
      this.debris.pop();
    }
  }

  /**
   * A block comes loose at its old place, with an initial velocity. It does not go away: it lies where it
   * falls, worth a block of stone or a plank to whoever fetches it. (Worn-out spikes are only splinters.)
   */
  spawnDebris(type: BT, x: number, y: number, z: number, vx: number, vy: number, vz: number): void {
    const def = BLOCKS[type];
    const r = (): number => this.rnd.next() - 0.5;
    const body = this.world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(x, y, z)
        .setLinvel(vx + r() * 0.6, vy + r() * 0.4, vz + r() * 0.6)
        .setAngvel({ x: r() * 3, y: r() * 3, z: r() * 3 })
        .setLinearDamping(0.05)
        .setAngularDamping(0.35),
    );
    const half = type === BT.Spikes ? 0.2 : 0.455;
    this.world.createCollider(
      RAPIER.ColliderDesc.cuboid(half, type === BT.Spikes ? 0.08 : half, half)
        .setDensity(def.density)
        .setFriction(0.8)
        .setRestitution(0.06)
        .setCollisionGroups(groups(G_DEBRIS, G_STATIC | G_DEBRIS | G_RAG | G_TREE)),
      body,
    );
    const res: ResKind | null = type === BT.Spikes || type === BT.Keg ? null : def.density >= 1.5 ? 'stone' : 'wood';
    this.make(body, DK_BLOCK, type, half, 8 + this.rnd.next() * 3, 0, this.rnd.next(), 0, res);
  }

  /** A burst of small rubble. tint: 0 stone, 1 wood, 2 ore, 3 dark (raider), 4 earth, 5 brimglass. */
  spawnChunks(x: number, y: number, z: number, n: number, speed: number, tint: number, size = 0.13): void {
    for (let i = 0; i < n; i++) {
      const a = this.rnd.next() * Math.PI * 2;
      const s = speed * (0.4 + this.rnd.next() * 0.8);
      const body = this.world.createRigidBody(
        RAPIER.RigidBodyDesc.dynamic()
          .setTranslation(x + Math.cos(a) * 0.2, y + this.rnd.next() * 0.3, z + Math.sin(a) * 0.2)
          .setLinvel(Math.cos(a) * s, 2 + this.rnd.next() * speed, Math.sin(a) * s)
          .setAngvel({ x: (this.rnd.next() - 0.5) * 12, y: (this.rnd.next() - 0.5) * 12, z: (this.rnd.next() - 0.5) * 12 })
          .setAngularDamping(0.4),
      );
      const half = size * (0.7 + this.rnd.next() * 0.6);
      this.world.createCollider(
        RAPIER.ColliderDesc.cuboid(half, half * 0.8, half)
          .setDensity(1.6)
          .setFriction(0.8)
          .setRestitution(0.15)
          .setCollisionGroups(groups(G_DEBRIS, G_STATIC)),
        body,
      );
      this.make(body, DK_CHUNK, BT.None, half, 2.2 + this.rnd.next() * 1.6, 99, this.rnd.next(), tint);
    }
  }

  spawnBoulder(x: number, y: number, z: number, vx: number, vy: number, vz: number): Debris {
    const body = this.world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(x, y, z)
        .setLinvel(vx, vy, vz)
        .setAngvel({ x: vz * 0.8, y: 0, z: -vx * 0.8 })
        .setCcdEnabled(true)
        .setLinearDamping(0.02)
        .setAngularDamping(0.25),
    );
    this.world.createCollider(
      RAPIER.ColliderDesc.ball(0.42)
        .setDensity(2.6)
        .setFriction(0.75)
        .setRestitution(0.18)
        .setCollisionGroups(groups(G_DEBRIS, G_STATIC | G_DEBRIS | G_RAG | G_TREE)),
      body,
    );
    return this.make(body, DK_BOULDER, BT.None, 0.42, 7, 0, this.rnd.next(), 0);
  }

  /**
   * A boulder, or a piece of one, that has lost its footing: a body of its own, worth `worth` of `res`
   * to whoever fetches it. `r` is its radius; `tint` as for chunks (0 stone, 2 ore, 5 brimglass).
   */
  spawnRock(x: number, y: number, z: number, vx: number, vy: number, vz: number, r: number, res: ResKind, worth: number, tint: number, seed: number): Debris {
    const body = this.world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(x, y, z)
        .setLinvel(vx, vy, vz)
        .setAngvel({ x: vz * 1.1, y: (seed - 0.5) * 2, z: -vx * 1.1 })
        .setCcdEnabled(true)
        .setLinearDamping(0.08)
        // It is no ball: it rocks, and settles on a flat of its own.
        .setAngularDamping(1.6),
    );
    this.world.createCollider(
      RAPIER.ColliderDesc.ball(r)
        .setDensity(2.6)
        .setFriction(0.95)
        .setRestitution(0.05)
        .setCollisionGroups(groups(G_DEBRIS, G_STATIC | G_DEBRIS | G_RAG | G_TREE)),
      body,
    );
    const d = this.make(body, DK_ROCK, BT.None, r, 8, 0, seed, tint, res);
    d.worth = d.worth0 = Math.max(1, Math.round(worth));
    d.pvy = vy;
    return d;
  }

  /**
   * One log, a body of its own. `upright` = standing on end, as it is the moment the tree is cut (the
   * three of a tree stand on each other and come down together); otherwise lying along x.
   */
  spawnLog(x: number, y: number, z: number, vx: number, vy: number, vz: number, upright: boolean, seed: number, tipX = 0, tipZ = 0): Debris {
    const r = (): number => this.rnd.next() - 0.5;
    const desc = RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(x, y, z)
      .setLinvel(vx, vy, vz)
      // (`tip`: the turn it is given about a level axis, so that a log on end goes over and does not stay standing.)
      .setAngvel({ x: r() * 0.8 + tipX, y: r() * 0.6, z: r() * 0.8 + tipZ })
      .setLinearDamping(0.08)
      .setAngularDamping(0.55);
    if (!upright) desc.setRotation({ x: 0, y: 0, z: Math.SQRT1_2, w: Math.SQRT1_2 });
    const body = this.world.createRigidBody(desc);
    this.world.createCollider(
      RAPIER.ColliderDesc.cylinder(LOG.half, LOG.r)
        .setDensity(0.9)
        .setFriction(0.95)
        .setRestitution(0.05)
        .setCollisionGroups(groups(G_DEBRIS, G_STATIC | G_DEBRIS | G_RAG | G_TREE)),
      body,
    );
    return this.make(body, DK_LOG, BT.None, LOG.half, 0, 0, seed, 0, 'logs');
  }

  /** The two ends of a log, in the world. */
  logEnds(d: Debris, out: { ax: number; ay: number; az: number; bx: number; by: number; bz: number }): void {
    const p = d.body.translation();
    const q = d.body.rotation();
    // The log's own long axis is y: where that points in the world.
    const ux = 2 * (q.x * q.y - q.w * q.z);
    const uy = 1 - 2 * (q.x * q.x + q.z * q.z);
    const uz = 2 * (q.y * q.z + q.w * q.x);
    out.ax = p.x - ux * d.size; out.ay = p.y - uy * d.size; out.az = p.z - uz * d.size;
    out.bx = p.x + ux * d.size; out.by = p.y + uy * d.size; out.bz = p.z + uz * d.size;
  }

  // ---- units off their feet ----------------------------------------------------------------

  startRagdoll(id: number, x: number, y: number, z: number, vx: number, vy: number, vz: number, radius: number, height: number): void {
    if (this.rag.has(id)) return;
    const r = (): number => this.rnd.next() - 0.5;
    const body = this.world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(x, y + height * 0.5 + 0.05, z)
        .setLinvel(vx, vy, vz)
        .setAngvel({ x: r() * 9, y: r() * 4, z: r() * 9 })
        .setLinearDamping(0.1)
        .setAngularDamping(1.2)
        .setCcdEnabled(true),
    );
    const hh = Math.max(0.02, height * 0.5 - radius);
    this.world.createCollider(
      RAPIER.ColliderDesc.capsule(hh, radius)
        .setDensity(1.2)
        .setFriction(0.9)
        .setRestitution(0.1)
        .setCollisionGroups(groups(G_RAG, G_STATIC | G_DEBRIS | G_RAG | G_TREE)),
      body,
    );
    this.rag.set(id, body);
  }

  endRagdoll(id: number): void {
    const body = this.rag.get(id);
    if (!body) return;
    this.world.removeRigidBody(body);
    this.rag.delete(id);
  }

  ragState(id: number, out: RagState): boolean {
    const body = this.rag.get(id);
    if (!body) return false;
    const p = body.translation();
    const q = body.rotation();
    const v = body.linvel();
    out.x = p.x; out.y = p.y; out.z = p.z;
    out.qx = q.x; out.qy = q.y; out.qz = q.z; out.qw = q.w;
    out.speed = Math.hypot(v.x, v.y, v.z);
    return true;
  }

  /** Push every loose body near a blast outward. */
  impulseAround(x: number, y: number, z: number, radius: number, speed: number): void {
    const kick = (body: RAPIER.RigidBody): void => {
      const p = body.translation();
      const dx = p.x - x;
      const dy = p.y - y;
      const dz = p.z - z;
      const d = Math.hypot(dx, dy, dz);
      if (d > radius) return;
      const f = (1 - d / radius) * speed;
      const inv = 1 / Math.max(d, 0.3);
      const v = body.linvel();
      this.tmpV.x = v.x + dx * inv * f;
      this.tmpV.y = v.y + dy * inv * f + f * 0.5;
      this.tmpV.z = v.z + dz * inv * f;
      body.setLinvel(this.tmpV, true);
    };
    for (const d of this.debris) kick(d.body);
    for (const b of this.rag.values()) kick(b);
  }

  // ---- step ---------------------------------------------------------------------------------

  /**
   * What the ground does to a rolling log. The solver knows friction where things slide, but a round
   * thing that rolls does not slide, so nothing in it ever stops a log: this does. Only the roll is
   * braked - the speed across the log's own length, and the turning about that length that goes with
   * it - and by the same amount every second, so that a log comes to a clean stop and stays there.
   * Standing on end and sliding lengthways are left to the solver. A lying log in the air (it has
   * gone over a ledge) loses speed over the ground too, more gently: see LOG.
   */
  private brakeRoll(d: Debris, dt: number): void {
    const body = d.body;
    if (d.wet || body.isSleeping()) return;
    const q = body.rotation();
    // The log's own long axis is y: where that points in the world.
    const ux = 2 * (q.x * q.y - q.w * q.z);
    const uy = 1 - 2 * (q.x * q.x + q.z * q.z);
    const uz = 2 * (q.y * q.z + q.w * q.x);
    const v = body.linvel();
    const om = body.angvel();
    const t = this.tmpV;
    if (uy > LOG.lie || uy < -LOG.lie) {
      // On end, or leaning on something. While it is falling over it is left alone.
      if (v.y > LOG.air || v.y < -LOG.air) return;
      const slow = v.x * v.x + v.z * v.z < 1 && om.x * om.x + om.y * om.y + om.z * om.z < 1;
      if (!slow) return;
      if ((uy > LOG.upright || uy < -LOG.upright) && d.up < LOG.topple) {
        // Standing like a stump, with nothing to hold it: over it goes, the way its top leans - or,
        // dead straight, some way of its own.
        d.up += dt;
        const sign = uy > 0 ? 1 : -1;
        let lx = ux * sign, lz = uz * sign;
        const lean = Math.hypot(lx, lz);
        if (lean < 0.03) {
          const a = d.seed * 6.2832;
          lx = Math.cos(a);
          lz = Math.sin(a);
        } else {
          lx /= lean;
          lz /= lean;
        }
        // (A turn about the level line across the lean takes the top that way.)
        t.x = lz * LOG.shove;
        t.y = om.y;
        t.z = -lx * LOG.shove;
        body.setAngvel(t, true);
        return;
      }
      // Held up by something: once it only creeps and turns on its end, the ground wears that out of it.
      const keep = Math.max(0, 1 - LOG.stand * dt);
      t.x = v.x * keep;
      t.y = v.y;
      t.z = v.z * keep;
      body.setLinvel(t, false);
      t.x = om.x * keep;
      t.y = om.y * keep;
      t.z = om.z * keep;
      body.setAngvel(t, false);
      return;
    }
    d.up = 0;
    const p = body.translation();
    // Is there something under it? The ground or what is built on it, under the log's middle or either end.
    let on = v.y <= LOG.air && v.y >= -LOG.air;
    if (!on) {
      const foot = p.y - LOG.r - LOG.near;
      for (let k = -1; k <= 1 && !on; k++) {
        const x = Math.floor(p.x + ux * d.size * k * 0.8), z = Math.floor(p.z + uz * d.size * k * 0.8);
        if (x < 0 || z < 0 || x >= MAP || z >= MAP) continue;
        const c = z * MAP + x;
        on = foot <= this.w.terrain.h[c] || (this.w.colTop[c] > 0 && foot <= this.w.colTop[c]);
      }
    }
    if (!on) {
      // Over a ledge: what it comes down through takes some of its way off it.
      const keep = Math.pow(LOG.ledge, dt);
      t.x = v.x * keep;
      t.y = v.y;
      t.z = v.z * keep;
      body.setLinvel(t, false);
      t.x = om.x * keep;
      t.y = om.y * keep;
      t.z = om.z * keep;
      body.setAngvel(t, false);
      return;
    }
    // Level, and across the log: the way it rolls.
    const flat = Math.sqrt(ux * ux + uz * uz);
    const px = uz / flat, pz = -ux / flat;
    const roll = v.x * px + v.z * pz;
    const spin = om.x * ux + om.y * uy + om.z * uz;
    const cut = LOG.roll * dt;
    const cutSpin = cut / LOG.r;
    const roll2 = roll > cut ? roll - cut : roll < -cut ? roll + cut : 0;
    const spin2 = spin > cutSpin ? spin - cutSpin : spin < -cutSpin ? spin + cutSpin : 0;
    if (roll2 === roll && spin2 === spin) return;
    t.x = v.x + px * (roll2 - roll);
    t.y = v.y;
    t.z = v.z + pz * (roll2 - roll);
    body.setLinvel(t, false);
    t.x = om.x + ux * (spin2 - spin);
    t.y = om.y + uy * (spin2 - spin);
    t.z = om.z + uz * (spin2 - spin);
    body.setAngvel(t, false);
  }

  step(dt: number, waterLevel: number): void {
    this.steps++;
    // The ground has to be there under everything that can move, before it moves.
    for (const d of this.debris) {
      const p = d.body.translation();
      this.need(p.x, p.z);
      if (d.kind === DK_ROCK) d.pvy = d.body.linvel().y;
      if (d.kind !== DK_LOG) continue;
      this.brakeRoll(d, dt);
      const v = d.body.linvel();
      d.pvx = v.x;
      d.pvz = v.z;
    }
    for (const body of this.rag.values()) {
      const p = body.translation();
      this.need(p.x, p.z);
    }
    if (this.steps % 120 === 0) this.sweepPatches();
    // With nothing loose and nobody tumbling there is nothing to work out.
    if (this.debris.length === 0 && this.rag.size === 0) {
      this.landings.length = 0;
      return;
    }
    this.world.timestep = dt;
    this.world.step();
    this.landings.length = 0;
    const h = this.w.terrain.h;
    const sea = this.w.terrain.sea;
    const list = this.debris;
    for (let i = list.length - 1; i >= 0; i--) {
      const d = list[i];
      d.age += dt;
      if (d.hitCd > 0) d.hitCd -= dt;
      const p = d.body.translation();
      const ix = Math.floor(p.x);
      const iz = Math.floor(p.z);
      const inMap = ix >= 0 && iz >= 0 && ix < MAP && iz < MAP;
      const ground = inMap ? h[iz * MAP + ix] : 0;
      const overSea = !inMap || sea[iz * MAP + ix] !== 0;
      if (!d.wet && p.y < waterLevel - 0.15 && overSea && ground < waterLevel) {
        d.wet = true;
        d.body.setLinearDamping(3.5);
        d.body.setAngularDamping(3.5);
        if (d.kind !== DK_CHUNK) this.w.ev({ t: 'splash', x: p.x, y: waterLevel, z: p.z, n: d.size });
        // What falls into the sea is lost: nobody can wade out for it.
        if (d.keep) {
          d.keep = false;
          this.kept--;
          d.claim = 0;
          d.life = d.age + 3.5;
        }
      }
      if (d.kind === DK_BOULDER && !d.landed && d.age > 0.2) {
        let top = ground;
        if (inMap) top = Math.max(top, this.w.colTop[iz * MAP + ix]);
        if (p.y - d.size <= top + 0.25 || d.wet) {
          d.landed = true;
          this.landings.push(d);
        }
      }
      if (d.keep) {
        const v = d.body.linvel();
        if (v.x * v.x + v.y * v.y + v.z * v.z < 0.09) d.rest += dt;
        else d.rest = 0;
      }
      if (p.y < -8) d.dead = true;
      if (d.age > d.life) {
        d.scale -= dt * 2.2;
        if (d.scale <= 0) d.dead = true;
      }
      if (d.dead) {
        this.world.removeRigidBody(d.body);
        this.byId.delete(d.id);
        if (d.keep) this.kept--;
        d.keep = false;
        list[i] = list[list.length - 1];
        list.pop();
      }
    }
  }

  /** Read a body's transform without allocating. */
  read(d: Debris, pos: { x: number; y: number; z: number }, quat: { x: number; y: number; z: number; w: number }): void {
    const p = d.body.translation();
    const q = d.body.rotation();
    pos.x = p.x; pos.y = p.y; pos.z = p.z;
    quat.x = q.x; quat.y = q.y; quat.z = q.z; quat.w = q.w;
  }

  /**
   * The room a loose piece takes up as it lies now: its middle, and half its size along x, y and z of
   * the world. (A block may lie askew, a log along any line; a rock is as wide every way.)
   */
  bounds(d: Debris, out: { x: number; y: number; z: number; hx: number; hy: number; hz: number }): void {
    const p = d.body.translation();
    out.x = p.x; out.y = p.y; out.z = p.z;
    if (d.kind !== DK_BLOCK && d.kind !== DK_LOG) {
      out.hx = out.hy = out.hz = d.size;
      return;
    }
    const q = d.body.rotation();
    // How far each of the piece's own axes reaches along x, along y and along z of the world.
    const xx = 1 - 2 * (q.y * q.y + q.z * q.z), xy = 2 * (q.x * q.y - q.w * q.z), xz = 2 * (q.x * q.z + q.w * q.y);
    const yx = 2 * (q.x * q.y + q.w * q.z), yy = 1 - 2 * (q.x * q.x + q.z * q.z), yz = 2 * (q.y * q.z - q.w * q.x);
    const zx = 2 * (q.x * q.z - q.w * q.y), zy = 2 * (q.y * q.z + q.w * q.x), zz = 1 - 2 * (q.x * q.x + q.y * q.y);
    if (d.kind === DK_LOG) {
      // Its length lies along its own y; across that it is round.
      const across = (along: number): number => Math.abs(along) * d.size + LOG.r * Math.sqrt(Math.max(0, 1 - along * along));
      out.hx = across(xy); out.hy = across(yy); out.hz = across(zy);
      return;
    }
    out.hx = (Math.abs(xx) + Math.abs(xy) + Math.abs(xz)) * d.size;
    out.hy = (Math.abs(yx) + Math.abs(yy) + Math.abs(yz)) * d.size;
    out.hz = (Math.abs(zx) + Math.abs(zy) + Math.abs(zz)) * d.size;
  }

  /**
   * How far a loose piece reaches into a box of the world (from x0, y0, z0 to x1, y1, z1): the least
   * it would have to be moved to be clear of it. Nothing or less when they are apart. A block is
   * measured as it lies, turned; a log along its length; a rock as a ball.
   */
  reach(d: Debris, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): number {
    const p = d.body.translation();
    /** How far a point is from the box: nothing when it is in it. */
    const away = (x: number, y: number, z: number): number => {
      const dx = Math.max(x0 - x, 0, x - x1), dy = Math.max(y0 - y, 0, y - y1), dz = Math.max(z0 - z, 0, z - z1);
      return Math.sqrt(dx * dx + dy * dy + dz * dz);
    };
    if (d.kind === DK_LOG) {
      // Nine points along its middle: none of them nearer the box than the log is thick.
      this.logEnds(d, ENDS);
      let least = Infinity;
      for (let i = 0; i <= 8; i++) {
        const t = i / 8;
        least = Math.min(least, away(ENDS.ax + (ENDS.bx - ENDS.ax) * t, ENDS.ay + (ENDS.by - ENDS.ay) * t, ENDS.az + (ENDS.bz - ENDS.az) * t));
      }
      return LOG.r - least;
    }
    if (d.kind !== DK_BLOCK) return d.size - away(p.x, p.y, p.z);
    this.bounds(d, BOUNDS);
    const b = BOUNDS;
    let deep = Math.min(Math.min(b.x + b.hx, x1) - Math.max(b.x - b.hx, x0), Math.min(b.y + b.hy, y1) - Math.max(b.y - b.hy, y0), Math.min(b.z + b.hz, z1) - Math.max(b.z - b.hz, z0));
    if (deep <= 0) return deep;
    // A block that lies turned takes less room than the square it stands in: measure across its own
    // three sides as well.
    const q = d.body.rotation();
    const cx = (x0 + x1) * 0.5, cy = (y0 + y1) * 0.5, cz = (z0 + z1) * 0.5, hx = (x1 - x0) * 0.5, hy = (y1 - y0) * 0.5, hz = (z1 - z0) * 0.5;
    const across = (ux: number, uy: number, uz: number): void => {
      deep = Math.min(deep, d.size + hx * Math.abs(ux) + hy * Math.abs(uy) + hz * Math.abs(uz) - Math.abs((p.x - cx) * ux + (p.y - cy) * uy + (p.z - cz) * uz));
    };
    across(1 - 2 * (q.y * q.y + q.z * q.z), 2 * (q.x * q.y + q.w * q.z), 2 * (q.x * q.z - q.w * q.y));
    across(2 * (q.x * q.y - q.w * q.z), 1 - 2 * (q.x * q.x + q.z * q.z), 2 * (q.y * q.z + q.w * q.x));
    across(2 * (q.x * q.z + q.w * q.y), 2 * (q.y * q.z - q.w * q.x), 1 - 2 * (q.x * q.x + q.y * q.y));
    return deep;
  }

  /**
   * Set a loose piece down somewhere else, as a hand would: its middle at (x, y, z), lying still. A
   * block stands square on its base, turned by `turn` about the upright; a log lies level, along x
   * or - with `turn` a quarter - along z; a rock is moved as it lies.
   */
  setDown(d: Debris, x: number, y: number, z: number, turn = 0): void {
    const body = d.body;
    body.setTranslation({ x, y, z }, true);
    if (d.kind === DK_LOG) body.setRotation(turn ? { x: Math.SQRT1_2, y: 0, z: 0, w: Math.SQRT1_2 } : { x: 0, y: 0, z: Math.SQRT1_2, w: Math.SQRT1_2 }, true);
    else if (d.kind === DK_BLOCK) body.setRotation({ x: 0, y: Math.sin(turn * 0.5), z: 0, w: Math.cos(turn * 0.5) }, true);
    body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    d.rest = 0;
    d.up = 0;
    d.pvx = 0; d.pvy = 0; d.pvz = 0;
  }

  speedOf(d: Debris): number {
    const v = d.body.linvel();
    return Math.hypot(v.x, v.y, v.z);
  }

  velOf(d: Debris): { x: number; y: number; z: number } {
    return d.body.linvel();
  }

  /** Release the physics world (when a game is thrown away). */
  dispose(): void {
    this.debris.length = 0;
    this.world.free();
  }

  get bodyCount(): number {
    return this.debris.length + this.rag.size;
  }
}

export { RAPIER, idx as _idx, G_STATIC, G_DEBRIS, G_RAG, G_TREE };
