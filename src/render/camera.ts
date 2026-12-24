import * as THREE from 'three';
import { MAP } from '../sim/config';
import type { Game } from '../sim/game';
import type { Stage } from './stage';

const MIN_DIST = 9;
const MAX_DIST = 118;
const MIN_PITCH = 0.3;
const MAX_PITCH = 1.42;

/** A strategy-game camera: it looks at a point on the ground and orbits, pans and zooms around it. */
export class CameraRig {
  readonly target = new THREE.Vector3(MAP / 2, 6, MAP / 2);
  yaw = -0.6;
  pitch = 0.82;
  dist = 42;
  /** Keys held, set by the controls. */
  readonly keys = { fwd: 0, right: 0, turn: 0 };
  private readonly goal = new THREE.Vector3(MAP / 2, 6, MAP / 2);
  private goalYaw = -0.6;
  private goalPitch = 0.82;
  private goalDist = 42;
  private readonly tmp = new THREE.Vector3();
  private game: Game;

  constructor(private readonly stage: Stage, game: Game) {
    this.game = game;
  }

  setGame(game: Game): void {
    this.game = game;
  }

  private ground(x: number, z: number): number {
    const t = this.game.terrain;
    const xi = Math.max(0, Math.min(MAP - 1, Math.floor(x)));
    const zi = Math.max(0, Math.min(MAP - 1, Math.floor(z)));
    return Math.max(t.h[zi * MAP + xi], this.game.waterLevel);
  }

  /** Jump (or glide) to a place. */
  lookAt(x: number, z: number, snap = false, dist?: number): void {
    this.goal.set(x, this.ground(x, z), z);
    if (dist !== undefined) this.goalDist = dist;
    if (snap) {
      this.target.copy(this.goal);
      this.dist = this.goalDist;
      this.yaw = this.goalYaw;
      this.pitch = this.goalPitch;
    }
  }

  setView(yaw: number, pitch: number, dist: number, snap = false): void {
    this.goalYaw = yaw;
    this.goalPitch = THREE.MathUtils.clamp(pitch, MIN_PITCH, MAX_PITCH);
    this.goalDist = THREE.MathUtils.clamp(dist, MIN_DIST, MAX_DIST);
    if (snap) {
      this.yaw = this.goalYaw;
      this.pitch = this.goalPitch;
      this.dist = this.goalDist;
    }
  }

  home(dist = 46): void {
    const b = this.game.world.beacon;
    this.lookAt(b.x + 2, b.z + 2, false, dist);
  }

  /** Mouse wheel: positive = zoom out. Zooms towards a point on the ground when one is given. */
  zoom(delta: number, toward?: THREE.Vector3): void {
    const before = this.goalDist;
    this.goalDist = THREE.MathUtils.clamp(this.goalDist * Math.exp(delta), MIN_DIST, MAX_DIST);
    if (toward && delta < 0) {
      const k = 1 - this.goalDist / before;
      this.goal.x += (toward.x - this.goal.x) * k * 0.6;
      this.goal.z += (toward.z - this.goal.z) * k * 0.6;
    }
  }

  orbit(dxPx: number, dyPx: number): void {
    this.goalYaw -= dxPx * 0.0052;
    this.goalPitch = THREE.MathUtils.clamp(this.goalPitch + dyPx * 0.0042, MIN_PITCH, MAX_PITCH);
  }

  /** Drag the ground under the cursor (middle button). */
  pan(dxPx: number, dyPx: number): void {
    const k = (this.dist * 0.0016) / Math.max(0.35, Math.sin(this.pitch));
    const s = Math.sin(this.goalYaw);
    const c = Math.cos(this.goalYaw);
    // Screen right is (c, -s) on the ground, screen up is away from the camera.
    this.goal.x += (-dxPx * c - dyPx * s) * k;
    this.goal.z += (dxPx * s - dyPx * c) * k;
  }

  /** Slow turn for the title screen. */
  drift(dt: number, speed: number): void {
    this.goalYaw += dt * speed;
  }

  update(dt: number): void {
    const k = this.keys;
    if (k.fwd || k.right) {
      const sp = (10 + this.goalDist * 0.62) * dt;
      const s = Math.sin(this.goalYaw);
      const c = Math.cos(this.goalYaw);
      // Forward is from the camera towards the target, flattened.
      this.goal.x += (-s * k.fwd + c * k.right) * sp;
      this.goal.z += (-c * k.fwd - s * k.right) * sp;
    }
    if (k.turn) this.goalYaw += k.turn * 1.5 * dt;
    this.goal.x = THREE.MathUtils.clamp(this.goal.x, 3, MAP - 3);
    this.goal.z = THREE.MathUtils.clamp(this.goal.z, 3, MAP - 3);
    this.goal.y = this.ground(this.goal.x, this.goal.z);

    const a = 1 - Math.exp(-dt * 11);
    this.target.x += (this.goal.x - this.target.x) * a;
    this.target.z += (this.goal.z - this.target.z) * a;
    this.target.y += (this.goal.y - this.target.y) * (1 - Math.exp(-dt * 4));
    this.yaw += (this.goalYaw - this.yaw) * a;
    this.pitch += (this.goalPitch - this.pitch) * a;
    this.dist += (this.goalDist - this.dist) * (1 - Math.exp(-dt * 9));

    const cam = this.stage.camera;
    const cp = Math.cos(this.pitch);
    const pos = this.tmp.set(
      this.target.x + Math.sin(this.yaw) * cp * this.dist,
      this.target.y + Math.sin(this.pitch) * this.dist,
      this.target.z + Math.cos(this.yaw) * cp * this.dist,
    );
    // Never dip into a hillside.
    const floor = this.ground(pos.x, pos.z) + 1.6;
    if (pos.y < floor) pos.y = floor;
    cam.position.copy(pos);
    cam.lookAt(this.target);
    cam.updateMatrixWorld();
    this.stage.setFocus(this.target, this.dist);
  }
}
