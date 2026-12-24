import * as THREE from 'three';
import { UNITS, MAP, RES_NAME } from '../sim/config';
import type { ResKind } from '../sim/config';
import { groundLift } from '../sim/units';
import type { Game, PlaceSign } from '../sim/game';

const P_VERT = /* glsl */ `
attribute vec4 color;
attribute float size;
uniform float uScale;
varying vec4 vColor;
void main() {
  vColor = color;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = size * uScale / max(0.1, -mv.z);
  gl_Position = projectionMatrix * mv;
}`;

const P_FRAG = /* glsl */ `
precision highp float;
uniform vec3 uLight;
varying vec4 vColor;
void main() {
  float d = length(gl_PointCoord - 0.5);
  float a = smoothstep(0.5, 0.18, d) * vColor.a;
  if (a < 0.004) discard;
  gl_FragColor = vec4(vColor.rgb * uLight, a);
}`;

/** A pool of soft round sprites simulated on the CPU. */
export class Particles {
  readonly points: THREE.Points;
  private readonly max: number;
  private readonly pos: Float32Array;
  private readonly col: Float32Array;
  private readonly size: Float32Array;
  private readonly vel: Float32Array;
  private readonly life: Float32Array;
  private readonly life0: Float32Array;
  private readonly size0: Float32Array;
  private readonly alpha0: Float32Array;
  private readonly grav: Float32Array;
  private readonly drag: Float32Array;
  private readonly grow: Float32Array;
  private next = 0;
  private alive = 0;
  private readonly material: THREE.ShaderMaterial;

  constructor(max: number, additive: boolean) {
    this.max = max;
    this.pos = new Float32Array(max * 3);
    this.col = new Float32Array(max * 4);
    this.size = new Float32Array(max);
    this.vel = new Float32Array(max * 3);
    this.life = new Float32Array(max);
    this.life0 = new Float32Array(max);
    this.size0 = new Float32Array(max);
    this.alpha0 = new Float32Array(max);
    this.grav = new Float32Array(max);
    this.drag = new Float32Array(max);
    this.grow = new Float32Array(max);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('color', new THREE.BufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('size', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    this.material = new THREE.ShaderMaterial({
      vertexShader: P_VERT,
      fragmentShader: P_FRAG,
      transparent: true,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      uniforms: { uScale: { value: 600 }, uLight: { value: new THREE.Vector3(1, 1, 1) } },
    });
    this.points = new THREE.Points(geo, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = additive ? 12 : 11;
  }

  setScale(viewportHeightPx: number, fovDeg: number): void {
    this.material.uniforms.uScale.value = viewportHeightPx / (2 * Math.tan((fovDeg * Math.PI) / 360));
  }

  setLight(r: number, g: number, b: number): void {
    (this.material.uniforms.uLight.value as THREE.Vector3).set(r, g, b);
  }

  emit(
    x: number, y: number, z: number, vx: number, vy: number, vz: number,
    r: number, g: number, b: number, a: number, size: number, life: number, grav = 0, drag = 0, grow = 0,
  ): void {
    const i = this.next;
    this.next = (this.next + 1) % this.max;
    this.pos[i * 3] = x; this.pos[i * 3 + 1] = y; this.pos[i * 3 + 2] = z;
    this.vel[i * 3] = vx; this.vel[i * 3 + 1] = vy; this.vel[i * 3 + 2] = vz;
    this.col[i * 4] = r; this.col[i * 4 + 1] = g; this.col[i * 4 + 2] = b; this.col[i * 4 + 3] = a;
    this.size[i] = size; this.size0[i] = size; this.alpha0[i] = a;
    this.life[i] = life; this.life0[i] = life;
    this.grav[i] = grav; this.drag[i] = drag; this.grow[i] = grow;
    this.alive = Math.max(this.alive, 1);
  }

  update(dt: number): void {
    if (this.alive === 0) return;
    let any = 0;
    const { pos, vel, life, life0, col, size, size0, alpha0, grav, drag, grow } = this;
    for (let i = 0; i < this.max; i++) {
      if (life[i] <= 0) continue;
      life[i] -= dt;
      if (life[i] <= 0) {
        col[i * 4 + 3] = 0;
        size[i] = 0;
        continue;
      }
      any++;
      const k = Math.max(0, 1 - drag[i] * dt);
      vel[i * 3] *= k; vel[i * 3 + 1] = vel[i * 3 + 1] * k - grav[i] * dt; vel[i * 3 + 2] *= k;
      pos[i * 3] += vel[i * 3] * dt; pos[i * 3 + 1] += vel[i * 3 + 1] * dt; pos[i * 3 + 2] += vel[i * 3 + 2] * dt;
      const t = life[i] / life0[i];
      col[i * 4 + 3] = alpha0[i] * Math.min(1, t * 2.2);
      size[i] = size0[i] * (1 + grow[i] * (1 - t));
    }
    this.alive = any;
    const geo = this.points.geometry;
    geo.attributes.position.needsUpdate = true;
    geo.attributes.color.needsUpdate = true;
    geo.attributes.size.needsUpdate = true;
  }
}

const rnd = (a: number): number => (Math.random() - 0.5) * 2 * a;

/** Dust, chips, spray and sparks for the things that happen in the world. */
export class Effects {
  readonly soft = new Particles(2600, false);
  readonly glow = new Particles(900, true);

  update(dt: number, darkness: number): void {
    const l = 1 - 0.72 * darkness;
    this.soft.setLight(l, l * (1 + 0.08 * darkness), l * (1 + 0.3 * darkness));
    this.soft.update(dt);
    this.glow.update(dt);
  }

  dust(x: number, y: number, z: number, n: number, spread: number, size = 0.9, tone = 0.62): void {
    for (let i = 0; i < n; i++) {
      const v = 0.7 + Math.random() * 0.25;
      this.soft.emit(x + rnd(spread), y + rnd(spread * 0.5), z + rnd(spread), rnd(1.2), 0.3 + Math.random() * 0.9, rnd(1.2), tone * v, tone * v * 0.96, tone * v * 0.88, 0.26, size * (0.6 + Math.random() * 0.6), 0.7 + Math.random() * 0.8, -0.2, 1.8, 1.3);
    }
  }

  chips(x: number, y: number, z: number, n: number, r: number, g: number, b: number, speed = 3): void {
    for (let i = 0; i < n; i++) {
      this.soft.emit(x + rnd(0.2), y + rnd(0.2), z + rnd(0.2), rnd(speed), 1.5 + Math.random() * speed, rnd(speed), r, g, b, 1, 0.16 + Math.random() * 0.12, 0.5 + Math.random() * 0.4, 14, 0.4, 0);
    }
  }

  spray(x: number, y: number, z: number, n: number, power: number): void {
    for (let i = 0; i < n; i++) {
      this.soft.emit(x + rnd(0.3), y, z + rnd(0.3), rnd(power * 0.6), 1.5 + Math.random() * power, rnd(power * 0.6), 0.86, 0.93, 1.0, 0.8, 0.22 + Math.random() * 0.2, 0.6 + Math.random() * 0.5, 12, 0.3, 0.6);
    }
  }

  sparks(x: number, y: number, z: number, n: number, r: number, g: number, b: number, speed = 4): void {
    for (let i = 0; i < n; i++) {
      this.glow.emit(x, y, z, rnd(speed), Math.random() * speed, rnd(speed), r, g, b, 1, 0.14 + Math.random() * 0.1, 0.25 + Math.random() * 0.3, 9, 0.8, 0);
    }
  }

  blast(x: number, y: number, z: number, radius: number): void {
    for (let i = 0; i < 26; i++) {
      this.glow.emit(x + rnd(0.5), y + rnd(0.4), z + rnd(0.5), rnd(radius * 2.2), Math.random() * radius * 2.4, rnd(radius * 2.2), 1.0, 0.55 + Math.random() * 0.3, 0.15, 0.9, 1.3 + Math.random() * 1.4, 0.3 + Math.random() * 0.35, -1, 3.2, 1.2);
    }
    for (let i = 0; i < 34; i++) {
      const v = 0.18 + Math.random() * 0.2;
      this.soft.emit(x + rnd(1), y + rnd(0.6), z + rnd(1), rnd(radius * 1.3), 1 + Math.random() * 3.2, rnd(radius * 1.3), v, v, v, 0.62, 1.5 + Math.random() * 1.6, 1.4 + Math.random() * 1.5, -0.9, 1.5, 1.8);
    }
    this.sparks(x, y, z, 28, 1.0, 0.75, 0.3, 9);
  }

  smoke(x: number, y: number, z: number, n: number): void {
    for (let i = 0; i < n; i++) {
      const v = 0.1 + Math.random() * 0.1;
      this.soft.emit(x + rnd(0.2), y, z + rnd(0.2), rnd(0.3), 0.8 + Math.random() * 0.8, rnd(0.3), v, v, v * 1.2, 0.5, 0.5 + Math.random() * 0.4, 0.8 + Math.random() * 0.6, -0.4, 0.8, 1.5);
    }
  }
}

interface FloatText {
  x: number; y: number; z: number;
  s: string;
  color: string;
  t: number;
  /** Which line it is drawn on: texts that start at the same place stack, they do not land on each other. */
  row: number;
}

/** 2D drawing on top of the 3D view: health bars, floating numbers, the selection box, raid pointers. */
/** Beyond this far from the eye the crew's names are not shown: they would only be specks. */
const NAME_FAR = 92;
const NAME_FONT = '600 10px system-ui, -apple-system, sans-serif';
const BUBBLE_FONT = '600 11px system-ui, -apple-system, sans-serif';
/** How wide a line in a chat bubble may be, in pixels. */
const BUBBLE_W = 132;
const SIGN_FONT = '700 10.5px system-ui, -apple-system, sans-serif';
/** From how far a sign over a stuck hand is shown, and for how long after the hand last said so. */
const SIGN_FAR = 190;
const SIGN_LIFE = { path: 7.5, need: 5, full: 5 } as const;
/** The picture on a sign, by what it is about (ids of the icons in the page). */
const SIGN_ICON: Record<string, string> = {
  wood: 'i-wood', logs: 'i-logs', stone: 'i-stone', gravel: 'i-gravel', ore: 'i-ore', iron: 'i-iron', flax: 'i-flax', rope: 'i-rope', brim: 'i-brim', parts: 'i-parts',
  halberd: 'i-halberd', sword: 'i-blade', crossbow: 'i-crossbow', bow: 'i-bow', relay: 'i-b-relay', sear: 'i-b-ward', spark: 'i-b-spark', mend: 'i-b-mend', kindle: 'i-b-kindler',
};
/** What a sign says, in two or three words. */
export function signText(why: string, kind: string | null): string {
  const what = kind ? RES_NAME[kind as ResKind] ?? kind : '';
  if (why === 'path') return 'No way';
  if (why === 'full') return what ? `No room: ${what}` : 'No room';
  return what ? `No ${what}` : 'Nothing to build with';
}

/** A box with rounded ends, as a path. */
function pill(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const k = Math.min(r, h / 2, w / 2);
  ctx.beginPath();
  ctx.moveTo(x + k, y);
  ctx.lineTo(x + w - k, y);
  ctx.arcTo(x + w, y, x + w, y + k, k);
  ctx.lineTo(x + w, y + h - k);
  ctx.arcTo(x + w, y + h, x + w - k, y + h, k);
  ctx.lineTo(x + k, y + h);
  ctx.arcTo(x, y + h, x, y + h - k, k);
  ctx.lineTo(x, y + k);
  ctx.arcTo(x, y, x + k, y, k);
  ctx.closePath();
}

export class Overlay {
  private readonly ctx: CanvasRenderingContext2D;
  private readonly texts: FloatText[] = [];
  private readonly v = new THREE.Vector3();
  private w = 1;
  private h = 1;
  private dpr = 1;
  box: { x0: number; y0: number; x1: number; y1: number } | null = null;
  /** Where the other players point: a small marker in each one's colour, with their name. */
  pointers: { x: number; y: number; z: number; color: string; name: string }[] = [];
  /** Whether the crew's names are shown over their heads. */
  names = true;
  private readonly nameW = new Map<string, number>();
  /** What one of the crew is saying, by unit: a small bubble over their head. */
  private readonly bubbles = new Map<number, { lines: string[]; w: number; t: number; life: number }>();
  /** Notes rising from an instrument. */
  private readonly notes: { x: number; y: number; z: number; t: number; sway: number; glyph: string }[] = [];
  /** Where this frame's name tags have been put, so that two do not lie on top of each other. */
  private readonly placed: number[] = [];
  /** Signs over places where work stands still (a plan with nothing to build it from, a workshop with nowhere to put what it makes). */
  places: PlaceSign[] = [];
  /** The page's icons, drawn once each in the sign's colour. */
  private readonly icons = new Map<string, HTMLImageElement | null>();

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext('2d')!;
  }

  resize(w: number, h: number): void {
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.w = w;
    this.h = h;
    this.canvas.width = Math.round(w * this.dpr);
    this.canvas.height = Math.round(h * this.dpr);
  }

  text(x: number, y: number, z: number, s: string, color: string): void {
    if (this.texts.length > 40) this.texts.shift();
    // The lowest line no text still young at this place is on.
    let taken = 0;
    for (const t of this.texts) if (t.t < 0.9 && Math.abs(t.x - x) < 1.6 && Math.abs(t.z - z) < 1.6 && Math.abs(t.y - y) < 2.5) taken |= 1 << t.row;
    let row = 0;
    while (row < 5 && taken & (1 << row)) row++;
    this.texts.push({ x, y, z, s, color, t: 0, row });
  }

  /** One of the crew says something: a small bubble over their head for a few seconds. */
  say(id: number, s: string, life = 4.6): void {
    const ctx = this.ctx;
    ctx.font = BUBBLE_FONT;
    // Wrapped to a narrow bubble: two or three short lines.
    const lines: string[] = [];
    let line = '';
    let w = 0;
    for (const word of s.split(' ')) {
      const next = line ? `${line} ${word}` : word;
      if (line && ctx.measureText(next).width > BUBBLE_W) {
        lines.push(line);
        line = word;
      } else line = next;
    }
    if (line) lines.push(line);
    for (const l of lines) w = Math.max(w, ctx.measureText(l).width);
    this.bubbles.set(id, { lines, w, t: 0, life });
  }

  /** One of the page's icons as a picture in the sign's colour (null until it has loaded, or if there is none). */
  private icon(id: string): HTMLImageElement | null {
    let img = this.icons.get(id);
    if (img === undefined) {
      const sym = typeof document !== 'undefined' ? document.getElementById(id) : null;
      if (!sym) img = null;
      else {
        const box = sym.getAttribute('viewBox') ?? '0 0 24 24';
        img = new Image();
        img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box}" width="36" height="36" style="color:#ffd58a">${sym.innerHTML}</svg>`)}`;
      }
      this.icons.set(id, img);
    }
    return img && img.complete && img.naturalWidth > 0 ? img : null;
  }

  /** Draw a sign with its foot at (x, y): a dark tag, an amber rim, a picture and two words. Returns its height. */
  private sign(x: number, y: number, why: string, kind: string | null, alpha: number): number {
    const ctx = this.ctx;
    ctx.font = SIGN_FONT;
    const text = signText(why, kind);
    const img = this.icon(why === 'path' ? 'i-noway' : SIGN_ICON[kind ?? ''] ?? 'i-noway');
    const tw = ctx.measureText(text).width;
    const iw = img ? 17 : 0;
    const bw = tw + iw + 14, bh = 19;
    const bx = Math.max(4, Math.min(this.w - bw - 4, x - bw / 2));
    const by = y - bh;
    ctx.globalAlpha = alpha;
    ctx.fillStyle = 'rgba(24,18,8,0.9)';
    pill(ctx, bx, by, bw, bh, 9.5);
    ctx.fill();
    ctx.strokeStyle = '#e7a94a';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    if (img) ctx.drawImage(img, bx + 6, by + 2.5, 14, 14);
    ctx.fillStyle = '#ffd58a';
    ctx.textAlign = 'left';
    ctx.fillText(text, bx + 7 + iw, by + bh / 2 + 0.5);
    ctx.textAlign = 'center';
    return bh;
  }

  /** Is this one saying something now? */
  speaking(id: number): boolean {
    return this.bubbles.has(id);
  }

  /** How many are saying something now. */
  get speakers(): number {
    return this.bubbles.size;
  }

  /** Nobody says anything any more (a new game). */
  hush(): void {
    this.bubbles.clear();
    this.notes.length = 0;
    this.places = [];
  }

  /** A note rises from an instrument at this place. */
  note(x: number, y: number, z: number): void {
    if (this.notes.length > 36) this.notes.shift();
    this.notes.push({ x, y, z, t: 0, sway: Math.random() * 6.28, glyph: Math.random() < 0.6 ? '\u266A' : '\u266B' });
  }

  /** Project a world point to CSS pixels. Returns false when it is behind the camera. */
  project(cam: THREE.Camera, x: number, y: number, z: number, out: { x: number; y: number }): boolean {
    const v = this.v.set(x, y, z).project(cam);
    out.x = (v.x * 0.5 + 0.5) * this.w;
    out.y = (-v.y * 0.5 + 0.5) * this.h;
    return v.z < 1 && v.z > -1;
  }

  draw(game: Game, cam: THREE.PerspectiveCamera, selected: ReadonlySet<number>, dt: number, time: number): void {
    const ctx = this.ctx;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.w, this.h);
    const o = { x: 0, y: 0 };
    const camPos = cam.position;

    // The crew's names over their heads - small, and only from near enough to read them - and over the
    // name what one of them is saying.
    const placed = this.placed;
    placed.length = 0;
    for (const [id, b] of this.bubbles) {
      b.t += dt;
      if (b.t > b.life) this.bubbles.delete(id);
    }
    {
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (const u of game.units) {
        if (!u.alive || u.team !== 0 || u.inside || !u.name || u.spawnT > 0.2) continue;
        const bubble = this.bubbles.get(u.id);
        const dist = Math.hypot(u.x - camPos.x, u.y - camPos.y, u.z - camPos.z);
        // Stuck for want of something, or of a way there: it shows, from far off, for as long as it lasts.
        const stuck = u.stuck && dist < SIGN_FAR && game.time - u.stuckT < SIGN_LIFE[u.stuck] ? u.stuck : '';
        if (dist > NAME_FAR && !bubble && !stuck) continue;
        const def = UNITS[u.kind];
        if (!this.project(cam, u.x, u.y + groundLift(game.terrain, u) + def.height + (u.sat ? -0.12 : 0.36), u.z, o)) continue;
        if (o.x < -60 || o.y < -30 || o.x > this.w + 60 || o.y > this.h + 60) continue;
        let top = o.y - 8;
        const a = Math.max(0, Math.min(1, (NAME_FAR - dist) / 16));
        if (this.names && a > 0.02) {
          ctx.font = NAME_FONT;
          let w = this.nameW.get(u.name);
          if (w === undefined) this.nameW.set(u.name, (w = ctx.measureText(u.name).width));
          const bw = w + 11, bh = 14;
          // Not on top of another's: up a line, twice at most.
          let y = o.y - 8 - bh;
          for (let tries = 0; tries < 2; tries++) {
            let hit = false;
            for (let i = 0; i < placed.length; i += 3) if (Math.abs(placed[i] - o.x) < (placed[i + 2] + bw) / 2 + 1 && Math.abs(placed[i + 1] - y) < bh) hit = true;
            if (!hit) break;
            y -= bh + 1;
          }
          placed.push(o.x, y, bw);
          ctx.globalAlpha = a * 0.8;
          ctx.fillStyle = 'rgba(12,17,22,0.8)';
          pill(ctx, o.x - bw / 2, y, bw, bh, 7);
          ctx.fill();
          ctx.globalAlpha = a;
          ctx.fillStyle = selected.has(u.id) ? '#ffdf9a' : '#e7edf1';
          ctx.fillText(u.name, o.x, y + bh / 2 + 0.5);
          top = y;
        }
        if (stuck && !bubble) {
          const left = SIGN_LIFE[stuck] - (game.time - u.stuckT);
          top -= this.sign(o.x, top - 3, stuck, u.stuckFor, Math.max(0, Math.min(1, left / 0.5))) + 3;
        }
        if (bubble) {
          ctx.font = BUBBLE_FONT;
          const lh = 14;
          const bw = bubble.w + 18, bh = bubble.lines.length * lh + 10;
          const fade = Math.min(1, bubble.t / 0.18, (bubble.life - bubble.t) / 0.4);
          // It pops up out of the head, and settles.
          const pop = 1 - Math.pow(1 - Math.min(1, bubble.t / 0.22), 3);
          const bx = Math.max(6, Math.min(this.w - bw - 6, o.x - bw / 2));
          const by = top - 7 - bh * pop;
          ctx.globalAlpha = Math.max(0, fade);
          ctx.fillStyle = 'rgba(10,14,18,0.35)';
          pill(ctx, bx + 1, by + 2, bw, bh, 8);
          ctx.fill();
          ctx.fillStyle = '#f4eedc';
          pill(ctx, bx, by, bw, bh, 8);
          ctx.fill();
          ctx.beginPath();
          ctx.moveTo(o.x - 5, by + bh - 1);
          ctx.lineTo(o.x + 5, by + bh - 1);
          ctx.lineTo(o.x, by + bh + 6);
          ctx.closePath();
          ctx.fill();
          ctx.fillStyle = '#2b3037';
          for (let i = 0; i < bubble.lines.length; i++) ctx.fillText(bubble.lines[i], bx + bw / 2, by + 5 + lh * (i + 0.5) + 0.5);
        }
      }
      // The same over a place of work.
      for (const p of this.places) {
        if (!this.project(cam, p.x, p.y, p.z, o)) continue;
        if (o.x < -80 || o.y < -30 || o.x > this.w + 80 || o.y > this.h + 40) continue;
        const dist = Math.hypot(p.x - camPos.x, p.y - camPos.y, p.z - camPos.z);
        if (dist > SIGN_FAR) continue;
        this.sign(o.x, o.y - 2, p.why, p.kind, Math.max(0, Math.min(1, (SIGN_FAR - dist) / 30)));
      }
      ctx.globalAlpha = 1;
      ctx.textBaseline = 'alphabetic';
    }

    // Notes from a mouth organ: they rise, sway and fade.
    if (this.notes.length) {
      ctx.textAlign = 'center';
      for (let i = this.notes.length - 1; i >= 0; i--) {
        const n = this.notes[i];
        n.t += dt;
        if (n.t > 1.7) {
          this.notes.splice(i, 1);
          continue;
        }
        if (!this.project(cam, n.x, n.y + n.t * 0.75, n.z, o)) continue;
        const dist = Math.hypot(n.x - camPos.x, n.y - camPos.y, n.z - camPos.z);
        const px = Math.max(9, Math.min(19, 620 / dist));
        const x = o.x + Math.sin(n.t * 4.2 + n.sway) * px * 0.45;
        ctx.font = `600 ${px.toFixed(1)}px Georgia, 'Times New Roman', serif`;
        ctx.globalAlpha = Math.min(1, n.t / 0.15, (1.7 - n.t) / 0.7);
        ctx.fillStyle = 'rgba(8,12,16,0.7)';
        ctx.fillText(n.glyph, x + 1, o.y + 1);
        ctx.fillStyle = '#ffe9b0';
        ctx.fillText(n.glyph, x, o.y);
      }
      ctx.globalAlpha = 1;
    }

    // Health bars over anyone who is hurt or selected.
    for (const u of game.units) {
      if (!u.alive || u.spawnT > 0.2) continue;
      const hurt = u.hp < u.maxHp - 0.5;
      const sel = selected.has(u.id);
      if (!hurt && !sel) continue;
      const def = UNITS[u.kind];
      if (!this.project(cam, u.x, u.y + groundLift(game.terrain, u) + def.height + 0.38, u.z, o)) continue;
      if (o.x < -40 || o.y < -40 || o.x > this.w + 40 || o.y > this.h + 40) continue;
      const dist = Math.hypot(u.x - camPos.x, u.y - camPos.y, u.z - camPos.z);
      const bw = Math.max(16, Math.min(46, (780 / dist) * (0.6 + def.radius)));
      const bh = bw > 30 ? 4 : 3;
      const f = Math.max(0, u.hp / u.maxHp);
      ctx.fillStyle = 'rgba(8,12,16,0.72)';
      ctx.fillRect(o.x - bw / 2 - 1, o.y - 1, bw + 2, bh + 2);
      ctx.fillStyle = u.team === 0 ? (f > 0.5 ? '#7fc68a' : f > 0.25 ? '#f2b04a' : '#e2604a') : '#d0584a';
      ctx.fillRect(o.x - bw / 2, o.y, bw * f, bh);
    }

    // Floating texts.
    ctx.font = '600 13px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    for (let i = this.texts.length - 1; i >= 0; i--) {
      const t = this.texts[i];
      t.t += dt;
      if (t.t > 1.3) {
        this.texts.splice(i, 1);
        continue;
      }
      if (!this.project(cam, t.x, t.y + t.t * 0.9, t.z, o)) continue;
      const ty = o.y - t.row * 15;
      ctx.globalAlpha = Math.min(1, (1.3 - t.t) * 2.5);
      ctx.fillStyle = 'rgba(8,12,16,0.8)';
      ctx.fillText(t.s, o.x + 1, ty + 1);
      ctx.fillStyle = t.color;
      ctx.fillText(t.s, o.x, ty);
    }
    ctx.globalAlpha = 1;

    // The other players' cursors.
    if (this.pointers.length) {
      ctx.font = '600 11px system-ui, -apple-system, sans-serif';
      ctx.textAlign = 'left';
      for (const p of this.pointers) {
        if (!this.project(cam, p.x, p.y, p.z, o)) continue;
        if (o.x < -20 || o.y < -20 || o.x > this.w + 20 || o.y > this.h + 20) continue;
        ctx.beginPath();
        ctx.moveTo(o.x, o.y);
        ctx.lineTo(o.x + 11, o.y + 4.5);
        ctx.lineTo(o.x + 4.5, o.y + 11);
        ctx.closePath();
        ctx.fillStyle = p.color;
        ctx.strokeStyle = 'rgba(8,12,16,0.85)';
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.fill();
        const tw = ctx.measureText(p.name).width;
        ctx.fillStyle = 'rgba(8,12,16,0.72)';
        ctx.fillRect(o.x + 12, o.y + 9, tw + 8, 15);
        ctx.fillStyle = p.color;
        ctx.fillText(p.name, o.x + 16, o.y + 20);
      }
      ctx.textAlign = 'center';
    }

    // Pointers to where the raid lands.
    if (game.landing.length) {
      const pulse = 0.6 + 0.4 * Math.sin(time * 4);
      for (const col of game.landing) {
        const wx = (col % MAP) + 0.5;
        const wz = ((col / MAP) | 0) + 0.5;
        const front = this.project(cam, wx, 5, wz, o);
        const m = 46;
        let px = o.x;
        let py = o.y;
        const on = front && px > m && py > m + 60 && px < this.w - m && py < this.h - m;
        if (!on) {
          // Clamp to the screen edge along the line from the centre.
          let dx = px - this.w / 2;
          let dy = py - this.h / 2;
          if (!front) {
            dx = -dx;
            dy = -dy;
          }
          const k = Math.min((this.w / 2 - m) / Math.max(1, Math.abs(dx)), (this.h / 2 - m - 40) / Math.max(1, Math.abs(dy)));
          px = this.w / 2 + dx * k;
          py = this.h / 2 + dy * k;
          const ang = Math.atan2(dy, dx);
          ctx.save();
          ctx.translate(px, py);
          ctx.rotate(ang);
          ctx.globalAlpha = 0.55 + 0.45 * pulse;
          ctx.fillStyle = '#e2604a';
          ctx.beginPath();
          ctx.moveTo(15, 0);
          ctx.lineTo(-7, -10);
          ctx.lineTo(-2, 0);
          ctx.lineTo(-7, 10);
          ctx.closePath();
          ctx.fill();
          ctx.restore();
          ctx.globalAlpha = 1;
        } else {
          ctx.globalAlpha = 0.6 + 0.4 * pulse;
          ctx.fillStyle = '#e2604a';
          ctx.font = '600 11px system-ui, -apple-system, sans-serif';
          ctx.fillText('LANDING', px, py - 8);
          ctx.globalAlpha = 1;
        }
      }
    }

    // The selection box.
    const b = this.box;
    if (b) {
      const x = Math.min(b.x0, b.x1);
      const y = Math.min(b.y0, b.y1);
      const w = Math.abs(b.x1 - b.x0);
      const h = Math.abs(b.y1 - b.y0);
      ctx.fillStyle = 'rgba(242,176,74,0.12)';
      ctx.fillRect(x, y, w, h);
      ctx.strokeStyle = 'rgba(242,176,74,0.9)';
      ctx.lineWidth = 1;
      ctx.strokeRect(x + 0.5, y + 0.5, w, h);
    }
  }
}
