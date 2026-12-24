import * as THREE from 'three';
import { BT, MAP, M_BRIM, M_GRASS, M_ORE, M_ROCK, M_SAND, SEA, extent, isShaped, isStairs, isTimber } from '../sim/config';

/** A way through a wall, by what it is made of: a timber door or gate, and the gate that is all iron. */
const WAY_INK: Partial<Record<BT, string>> = { [BT.Door]: '#d9a864', [BT.Gate]: '#d9a864', [BT.IronGate]: '#7f8a96' };
import type { Game } from '../sim/game';
import type { CameraRig } from '../render/camera';
import type { Stage } from '../render/stage';

const SIZE = 188;
const K = SIZE / MAP;

/** A top-down map of the island. Click or drag on it to move the view. */
export class Minimap {
  private readonly ctx: CanvasRenderingContext2D;
  private readonly base: HTMLCanvasElement;
  private readonly bctx: CanvasRenderingContext2D;
  private game: Game;
  private baseVersion = -1;
  private baseNodes = -1;
  private t = 0;
  private slow = 0;
  private readonly ray = new THREE.Raycaster();
  private readonly ndc = new THREE.Vector2();
  /** Where the other players point, each in their colour. */
  pointers: { x: number; z: number; color: string }[] = [];
  /** Places that were pointed out a moment ago. */
  private readonly blips: { x: number; z: number; color: string; t: number }[] = [];

  /** Flash a place that someone pointed out. */
  blip(x: number, z: number, color: string): void {
    this.blips.push({ x, z, color, t: this.t });
  }

  constructor(private readonly canvas: HTMLCanvasElement, private readonly stage: Stage, private readonly rig: CameraRig, game: Game) {
    this.game = game;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = SIZE * dpr;
    canvas.height = SIZE * dpr;
    this.ctx = canvas.getContext('2d')!;
    this.ctx.scale(dpr, dpr);
    this.base = document.createElement('canvas');
    this.base.width = MAP;
    this.base.height = MAP;
    this.bctx = this.base.getContext('2d')!;
    const go = (e: PointerEvent): void => {
      const r = canvas.getBoundingClientRect();
      const x = ((e.clientX - r.left) / r.width) * MAP;
      const z = ((e.clientY - r.top) / r.height) * MAP;
      this.rig.lookAt(x, z);
    };
    let down = false;
    canvas.addEventListener('pointerdown', (e) => {
      down = true;
      canvas.setPointerCapture(e.pointerId);
      go(e);
    });
    canvas.addEventListener('pointermove', (e) => {
      if (down) go(e);
    });
    canvas.addEventListener('pointerup', () => {
      down = false;
    });
  }

  attach(game: Game): void {
    this.game = game;
    this.baseVersion = -1;
  }

  private drawBase(): void {
    const g = this.game;
    const t = g.terrain;
    const img = this.bctx.createImageData(MAP, MAP);
    const d = img.data;
    for (let z = 0; z < MAP; z++) {
      for (let x = 0; x < MAP; x++) {
        const c = z * MAP + x;
        const h = t.h[c];
        let r: number, gg: number, b: number;
        if (t.wet(c)) {
          const k = h / SEA;
          r = 16 + 22 * k;
          gg = 44 + 50 * k;
          b = 62 + 50 * k;
        } else {
          const m = t.mat[c];
          if (m === M_SAND) [r, gg, b] = [196, 184, 150];
          else if (m === M_GRASS) [r, gg, b] = [104, 136, 84];
          else if (m === M_ROCK) [r, gg, b] = [128, 132, 138];
          // A lode laid open shows on the map in its own colour.
          else if (m === M_ORE) [r, gg, b] = [168, 96, 66];
          else if (m === M_BRIM) [r, gg, b] = [214, 194, 66];
          else [r, gg, b] = [130, 106, 80];
          // Simple relief: light from the north-west.
          const hn = x > 0 && z > 0 ? t.h[c - MAP - 1] : h;
          const shade = 1 + Math.max(-0.28, Math.min(0.28, (h - hn) * 0.12)) + (h - SEA - 3) * 0.018;
          r *= shade;
          gg *= shade;
          b *= shade;
        }
        const node = g.world.nodeAtCol(x, z);
        if (node) {
          if (node.kind === 'tree') [r, gg, b] = [58, 98, 60];
          else if (node.kind === 'ore') [r, gg, b] = [186, 100, 64];
          else if (node.kind === 'brim') [r, gg, b] = [236, 212, 64];
          else if (node.kind === 'flax') [r, gg, b] = [124, 150, 226];
          else [r, gg, b] = [164, 166, 170];
        }
        const i = c * 4;
        d[i] = r;
        d[i + 1] = gg;
        d[i + 2] = b;
        d[i + 3] = 255;
      }
    }
    this.bctx.putImageData(img, 0, 0);
  }

  /** Where a screen corner's view ray meets the ground plane, in map pixels. */
  private corner(nx: number, ny: number, y: number): [number, number] {
    this.ndc.set(nx, ny);
    this.ray.setFromCamera(this.ndc, this.stage.camera);
    const o = this.ray.ray.origin;
    const dir = this.ray.ray.direction;
    let t = dir.y < -0.02 ? (y - o.y) / dir.y : 260;
    t = Math.min(t, 260);
    return [(o.x + dir.x * t) * K, (o.z + dir.z * t) * K];
  }

  update(dt: number): void {
    this.t += dt;
    this.slow -= dt;
    if (this.slow > 0) return;
    this.slow = 0.1;
    const g = this.game;
    const w = g.world;
    let nodes = 0;
    for (const n of w.nodes) if (n) nodes++;
    if (this.baseVersion !== g.terrain.version || this.baseNodes !== nodes) {
      this.baseVersion = g.terrain.version;
      this.baseNodes = nodes;
      this.drawBase();
    }
    const ctx = this.ctx;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(this.base, 0, 0, SIZE, SIZE);
    // Night falls on the map as well.
    const dark = g.darkness;
    if (dark > 0.01) {
      ctx.fillStyle = `rgba(6,12,28,${(0.5 * dark).toFixed(3)})`;
      ctx.fillRect(0, 0, SIZE, SIZE);
    }
    // Blocks.
    for (const id of w.structs) {
      const b = w.blocks[id]!;
      ctx.fillStyle = b.type === BT.Stone || b.type === BT.Long || b.type === BT.Corner || b.type === BT.Pillar || (isShaped(b.type) && !isTimber(b.type)) ? '#e6e2d6' : (WAY_INK[b.type] ?? (b.type === BT.Span ? '#e8c890' : '#c69a66'));
      const [ex, , ez] = extent(b.type, b.dir);
      ctx.fillRect(b.x * K, b.z * K, K * ex + 0.4, K * ez + 0.4);
    }
    ctx.fillStyle = 'rgba(140,200,255,0.75)';
    for (const id of w.blueprints) {
      const b = w.blocks[id]!;
      ctx.fillRect(b.x * K + 0.4, b.z * K + 0.4, K - 0.6, K - 0.6);
    }
    for (const id of w.devices) {
      const b = w.blocks[id]!;
      const lamp = b.type === BT.Ward || b.type === BT.Relay || b.type === BT.Spark || b.type === BT.Mend || b.type === BT.Kindler;
      ctx.fillStyle = isStairs(b.type) ? '#cbc6b8' : lamp ? (b.on ? '#fff6cc' : '#8d97a2') : b.type === BT.Depot || b.type === BT.Rack ? '#b98f5c' : '#f2b04a';
      // (A workshop, a store or an engine stands on more than the one cell.)
      const [ex, , ez] = extent(b.type, b.dir);
      ctx.fillRect(b.x * K, b.z * K, K * ex + 0.4, K * ez + 0.4);
    }
    // The beacon.
    const bc = w.beacon;
    const pulse = 0.6 + 0.4 * Math.sin(this.t * 3);
    // The cairn lights of the skerries: a grey ring while cold, a small sun once lit.
    for (const c of w.cairns) {
      const x = (c.x + 0.5) * K, z = (c.z + 0.5) * K;
      ctx.beginPath();
      ctx.arc(x, z, 2.6, 0, Math.PI * 2);
      if (c.lit) {
        ctx.fillStyle = '#ffd98a';
        ctx.fill();
        ctx.beginPath();
        ctx.arc(x, z, 4.2, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(255,196,96,${0.2 + 0.15 * pulse})`;
        ctx.fill();
      } else if (c.foe) {
        // A drowned light: a cold spot with a sick halo, warming as it is burnt clean.
        ctx.fillStyle = c.progress > 0 ? `rgba(180,235,200,${0.6 + 0.4 * pulse})` : '#5fd6b4';
        ctx.fill();
        ctx.beginPath();
        ctx.arc(x, z, 4.6, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(95,214,180,${0.35 + 0.3 * pulse})`;
        ctx.lineWidth = 1.2;
        ctx.stroke();
      } else {
        ctx.strokeStyle = c.progress > 0 ? `rgba(255,217,138,${0.5 + 0.5 * pulse})` : 'rgba(200,210,220,0.9)';
        ctx.lineWidth = 1.2;
        ctx.stroke();
      }
    }
    if (w.founded) {
      ctx.beginPath();
      ctx.arc((bc.x + 2) * K, (bc.z + 2) * K, 4.2, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(255,196,96,${0.25 + 0.2 * pulse})`;
      ctx.fill();
      ctx.beginPath();
      ctx.arc((bc.x + 2) * K, (bc.z + 2) * K, 2.3, 0, Math.PI * 2);
      ctx.fillStyle = '#ffd98a';
      ctx.fill();
    }
    // Landing sites.
    for (const col of g.landing) {
      const x = ((col % MAP) + 0.5) * K;
      const z = (((col / MAP) | 0) + 0.5) * K;
      ctx.beginPath();
      ctx.arc(x, z, 4 + 3 * pulse, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(226,96,74,${0.5 + 0.5 * pulse})`;
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
    // Units.
    for (const u of g.units) {
      if (!u.alive || u.inside) continue;
      if (u.team === 0) {
        ctx.fillStyle = '#fff6dc';
        ctx.fillRect(u.x * K - 1, u.z * K - 1, 2.2, 2.2);
      } else {
        ctx.fillStyle = '#ff5a48';
        const s = u.kind === 'maw' ? 5 : u.kind === 'breaker' ? 3.4 : 2.6;
        ctx.fillRect(u.x * K - s / 2, u.z * K - s / 2, s, s);
      }
    }
    // Where the other players are pointing, and what was pointed out a moment ago.
    for (const p of this.pointers) {
      ctx.beginPath();
      ctx.arc(p.x * K, p.z * K, 2.4, 0, Math.PI * 2);
      ctx.fillStyle = p.color;
      ctx.fill();
      ctx.strokeStyle = 'rgba(8,12,16,0.8)';
      ctx.lineWidth = 0.8;
      ctx.stroke();
    }
    for (let i = this.blips.length - 1; i >= 0; i--) {
      const p = this.blips[i];
      const age = (this.t - p.t) / 3;
      if (age >= 1) {
        this.blips.splice(i, 1);
        continue;
      }
      ctx.beginPath();
      ctx.arc(p.x * K, p.z * K, 3 + ((age * 3) % 1) * 9, 0, Math.PI * 2);
      ctx.strokeStyle = p.color;
      ctx.globalAlpha = 1 - age;
      ctx.lineWidth = 1.6;
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
    // What the camera sees.
    const y = this.rig.target.y;
    const a = this.corner(-1, -1, y);
    const b = this.corner(1, -1, y);
    const c = this.corner(1, 1, y);
    const d = this.corner(-1, 1, y);
    ctx.beginPath();
    ctx.moveTo(a[0], a[1]);
    ctx.lineTo(b[0], b[1]);
    ctx.lineTo(c[0], c[1]);
    ctx.lineTo(d[0], d[1]);
    ctx.closePath();
    ctx.strokeStyle = 'rgba(255,255,255,0.8)';
    ctx.lineWidth = 1;
    ctx.stroke();
  }
}
