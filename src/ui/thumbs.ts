// Small pictures of the pieces that can be built, for the building palette: each is the game's own
// model, drawn once with a little renderer of its own and kept as an image.
import * as THREE from 'three';
import type { BT } from '../sim/config';
import { disposePiece, pieceObject } from '../art/pieces';

const SIZE = 112;

/** Draws the pictures one at a time, between frames, and lets go of its renderer when all are done. */
export class Thumbs {
  private readonly done = new Map<BT, string>();
  private readonly waiting = new Map<BT, ((url: string) => void)[]>();
  private queue: BT[] = [];
  private renderer: THREE.WebGLRenderer | null = null;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 50);
  private timer = 0;
  private failed = false;

  constructor() {
    // Daylight as the game has it at noon: sky from above, a warm bounce from below, the sun from the left.
    const hemi = new THREE.HemisphereLight(new THREE.Color(0.72, 0.84, 1.0), new THREE.Color(0.36, 0.33, 0.27), 1.25);
    const sun = new THREE.DirectionalLight(0xfff4e0, 2.9);
    sun.position.set(-0.55, 1, 0.75);
    const fill = new THREE.DirectionalLight(0xbcd3ff, 0.5);
    fill.position.set(1, 0.3, 0.2);
    this.scene.add(hemi, sun, fill);
  }

  /** Ask for the picture of a piece. `use` is called with it at once if it is drawn already, else when it is. */
  want(type: BT, use: (url: string) => void): void {
    const have = this.done.get(type);
    if (have !== undefined) {
      use(have);
      return;
    }
    if (this.failed) return;
    const list = this.waiting.get(type);
    if (list) {
      list.push(use);
      return;
    }
    this.waiting.set(type, [use]);
    this.queue.push(type);
    if (!this.timer) this.timer = window.setTimeout(this.step, 30);
  }

  /** Draw the pictures asked for first before the rest (the ones in sight). */
  first(types: readonly BT[]): void {
    const set = new Set(types);
    this.queue = [...this.queue.filter((t) => set.has(t)), ...this.queue.filter((t) => !set.has(t))];
  }

  private step = (): void => {
    this.timer = 0;
    const type = this.queue.shift();
    if (type === undefined) {
      this.release();
      return;
    }
    let url = '';
    try {
      url = this.draw(type);
    } catch {
      // No second drawing surface to be had: the palette falls back on its line icons.
      this.failed = true;
      this.queue = [];
      this.waiting.clear();
      this.release();
      return;
    }
    this.done.set(type, url);
    for (const use of this.waiting.get(type) ?? []) use(url);
    this.waiting.delete(type);
    this.timer = window.setTimeout(this.step, this.queue.length ? 12 : 400);
  };

  private draw(type: BT): string {
    if (!this.renderer) {
      const r = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true, powerPreference: 'low-power' });
      r.setPixelRatio(1);
      r.setSize(SIZE, SIZE, false);
      r.setClearColor(0x000000, 0);
      r.toneMapping = THREE.ACESFilmicToneMapping;
      r.toneMappingExposure = 1.0;
      r.outputColorSpace = THREE.SRGBColorSpace;
      this.renderer = r;
    }
    const o = pieceObject(type);
    this.scene.add(o);
    // Seen from the front, a little from the right and from above, close enough to fill the picture.
    const box = new THREE.Box3().setFromObject(o);
    const mid = box.getCenter(new THREE.Vector3());
    const view = new THREE.Vector3(0.62, 0.62, 1).normalize();
    const cam = this.camera;
    cam.position.copy(mid).addScaledVector(view, 20);
    cam.up.set(0, 1, 0);
    cam.lookAt(mid);
    cam.updateMatrixWorld(true);
    // The half-size the eight corners of its box need, as the camera sees them.
    let half = 0.1;
    const p = new THREE.Vector3();
    for (let i = 0; i < 8; i++) {
      p.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).applyMatrix4(cam.matrixWorldInverse);
      half = Math.max(half, Math.abs(p.x), Math.abs(p.y));
    }
    half *= 1.06;
    cam.left = -half;
    cam.right = half;
    cam.top = half;
    cam.bottom = -half;
    cam.updateProjectionMatrix();
    this.renderer.render(this.scene, cam);
    const url = this.renderer.domElement.toDataURL('image/png');
    this.scene.remove(o);
    disposePiece(o);
    return url;
  }

  private release(): void {
    if (!this.renderer) return;
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer = null;
  }
}
