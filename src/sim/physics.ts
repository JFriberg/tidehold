import RAPIER from '@dimforge/rapier3d-compat';
import { MAP, SEA, BT, BLOCKS, GRAVITY, MAX_DEBRIS, idx } from './config';
import type { Block, PhysHooks, World } from './world';
import type { RNG } from './rng';

const G_STATIC = 1;
const G_DEBRIS = 2;
const G_RAG = 4;
const groups = (member: number, filter: number): number => ((member << 16) | filter) >>> 0;

export const DK_BLOCK = 0; // a block knocked loose
export const DK_CHUNK = 1; // small rubble
export const DK_BOULDER = 2; // catapult shot
export const DK_TREE = 3; // a felled tree

export interface Debris {
  body: RAPIER.RigidBody;
  kind: number;
  type: BT;
  /** Half extent (blocks, chunks) or radius (boulders); tree height for trees. */
  size: number;
  age: number;
  life: number;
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
  private readonly rowCols: RAPIER.Collider[][] = [];
  private readonly blockCols = new Map<number, RAPIER.Collider>();
  private readonly rag = new Map<number, RAPIER.RigidBody>();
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
    for (let z = 0; z < MAP; z++) {
      this.rowCols.push([]);
      this.buildRow(z);
    }
  }

  // ---- fixed world --------------------------------------------------------------------------

  /** Terrain colliders: one box per run of equal-height columns along x. */
  private buildRow(z: number): void {
    const row = this.rowCols[z];
    for (const c of row) this.world.removeCollider(c, true);
    row.length = 0;
    const h = this.w.terrain.h;
    const caveN = this.w.terrain.caveN;
    const cave = this.w.terrain.cave;
    let x = 0;
    while (x < MAP) {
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
      let x2 = x + 1;
      while (x2 < MAP && h[z * MAP + x2] === hh && !caveN[z * MAP + x2]) x2++;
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

  setColumn(_x: number, z: number): void {
    this.buildRow(z);
    this.wakeAll();
  }

  addBlock(b: Block): void {
    const def = BLOCKS[b.type];
    if (b.type === BT.Spikes) return; // lies flat on the floor, nothing to bump into
    const tall = def.flags & 16 ? 0.4 : 0.5; // devices are a little lower than a full cell
    const half = def.flags & 1024 ? 0.2 : 0.5; // a pillar is slender
    const col = this.world.createCollider(
      RAPIER.ColliderDesc.cuboid(half, tall, half)
        .setTranslation(b.x + 0.5, b.y + tall, b.z + 0.5)
        .setFriction(0.85)
        .setCollisionGroups(groups(G_STATIC, 0xffff)),
    );
    this.blockCols.set(b.id, col);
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

  private push(d: Debris): Debris {
    this.debris.push(d);
    if (this.debris.length > MAX_DEBRIS) {
      // Retire the oldest pieces first.
      let n = this.debris.length - MAX_DEBRIS;
      for (const o of this.debris) {
        if (n <= 0) break;
        if (o.kind === DK_BLOCK || o.kind === DK_CHUNK) {
          o.life = Math.min(o.life, o.age);
          n--;
        }
      }
    }
    return d;
  }

  /** A block comes loose at its old place, with an initial velocity. */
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
        .setCollisionGroups(groups(G_DEBRIS, G_STATIC | G_DEBRIS | G_RAG)),
      body,
    );
    this.push({
      body, kind: DK_BLOCK, type, size: half, age: 0, life: 8 + this.rnd.next() * 3, scale: 1, wet: false, hitCd: 0,
      landed: false, dead: false, seed: this.rnd.next(), tint: 0,
    });
  }

  /** A burst of small rubble. tint: 0 stone, 1 wood, 2 ore, 3 dark (raider), 4 earth, 5 brimstone. */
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
      this.push({
        body, kind: DK_CHUNK, type: BT.None, size: half, age: 0, life: 2.2 + this.rnd.next() * 1.6, scale: 1, wet: false,
        hitCd: 99, landed: false, dead: false, seed: this.rnd.next(), tint,
      });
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
        .setCollisionGroups(groups(G_DEBRIS, G_STATIC | G_DEBRIS | G_RAG)),
      body,
    );
    return this.push({
      body, kind: DK_BOULDER, type: BT.None, size: 0.42, age: 0, life: 7, scale: 1, wet: false, hitCd: 0, landed: false,
      dead: false, seed: this.rnd.next(), tint: 0,
    });
  }

  /** A felled tree: trunk and crown as one body, tipped over away from the axe. */
  spawnTree(x: number, y: number, z: number, dirX: number, dirZ: number, height: number, seed: number): void {
    const len = Math.hypot(dirX, dirZ) || 1;
    const dx = dirX / len;
    const dz = dirZ / len;
    const body = this.world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(x, y + 0.05, z)
        .setAngvel({ x: dz * 1.5, y: 0, z: -dx * 1.5 })
        .setLinvel(dx * 0.5, 0, dz * 0.5)
        .setAngularDamping(0.5)
        .setLinearDamping(0.2),
    );
    const r = 0.19;
    this.world.createCollider(
      RAPIER.ColliderDesc.capsule(height * 0.5 - r, r)
        .setTranslation(0, height * 0.5, 0)
        .setDensity(1.4)
        .setFriction(1.0)
        .setCollisionGroups(groups(G_DEBRIS, G_STATIC | G_DEBRIS | G_RAG)),
      body,
    );
    this.world.createCollider(
      RAPIER.ColliderDesc.ball(0.62)
        .setTranslation(0, height * 0.82, 0)
        .setDensity(0.25)
        .setFriction(1.0)
        .setCollisionGroups(groups(G_DEBRIS, G_STATIC | G_DEBRIS)),
      body,
    );
    this.push({
      body, kind: DK_TREE, type: BT.None, size: height, age: 0, life: 3.4, scale: 1, wet: false, hitCd: 0, landed: false,
      dead: false, seed, tint: 0,
    });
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
        .setCollisionGroups(groups(G_RAG, G_STATIC | G_DEBRIS)),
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

  step(dt: number, waterLevel: number): void {
    this.world.timestep = dt;
    this.world.step();
    this.landings.length = 0;
    const h = this.w.terrain.h;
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
      if (!d.wet && p.y < waterLevel - 0.15 && ground < SEA) {
        d.wet = true;
        d.body.setLinearDamping(3.5);
        d.body.setAngularDamping(3.5);
        if (d.kind !== DK_CHUNK) this.w.ev({ t: 'splash', x: p.x, y: waterLevel, z: p.z, n: d.size });
      }
      if (d.kind === DK_BOULDER && !d.landed && d.age > 0.2) {
        let top = ground;
        if (inMap) top = Math.max(top, this.w.colTop[iz * MAP + ix]);
        if (p.y - d.size <= top + 0.25 || d.wet) {
          d.landed = true;
          this.landings.push(d);
        }
      }
      if (p.y < -8) d.dead = true;
      if (d.age > d.life) {
        d.scale -= dt * 2.2;
        if (d.scale <= 0) d.dead = true;
      }
      if (d.dead) {
        this.world.removeRigidBody(d.body);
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

export { RAPIER, idx as _idx, G_STATIC, G_DEBRIS, G_RAG };
