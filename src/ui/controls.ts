import * as THREE from 'three';
import { BT, BLOCKS, BUILD_ORDER, DIR4X, DIR4Z, F_STRUCT, MAP, MAXY, RECIPES, SPEND, UNITS, colOf, costText, idx, type Role } from '../sim/config';
import type { Game } from '../sim/game';
import type { Block, PlanCell, ResNode } from '../sim/world';
import type { Unit } from '../sim/units';
import type { Stage } from '../render/stage';
import type { CameraRig } from '../render/camera';
import type { GhostCell, WorldView } from '../render/worldView';
import type { Overlay } from '../render/fx';

export type Tool = { kind: 'select' } | { kind: 'build'; type: BT } | { kind: 'dig' } | { kind: 'erase' };

/** What the cursor ray hit in the voxel world. */
export interface Pick {
  /** The solid cell that was hit. */
  x: number; y: number; z: number;
  /** Outward normal of the face that was hit. */
  nx: number; ny: number; nz: number;
  /** The point that was hit. */
  px: number; py: number; pz: number;
  t: number;
  block: Block | null;
}

interface Cell {
  x: number;
  y: number;
  z: number;
}

export interface ControlHost {
  toolChanged(): void;
  selectionChanged(): void;
  togglePause(): void;
  stepSpeed(dir: number): void;
  toggleBell(): void;
  toggleMute(): void;
  openMenu(): void;
  toggleFps(): void;
  sfx(name: 'click' | 'error' | 'blueprint' | 'select' | 'order'): void;
  /** A short marker in the world where an order went. */
  ping(x: number, y: number, z: number, kind: 'move' | 'attack' | 'gather'): void;
}

type DragKind = 'box' | 'build' | 'dig' | 'erase' | 'orbit' | 'pan';
interface Drag {
  kind: DragKind;
  button: number;
  x0: number;
  y0: number;
  lx: number;
  ly: number;
  moved: boolean;
  start: Cell | null;
  /** Height of the plane the drag slides on. */
  planeY: number;
}

const MAX_PLAN = 900;
/** The longest staircase one drag lays out. */
const MAX_FLIGHT = 12;
/** The keys of the build tools, in toolbar order. */
export const BUILD_KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0', 'K', 'P', 'L', 'O'] as const;
const KEY_TOOL = new Map<string, number>(BUILD_KEYS.map((k, i) => [/\d/.test(k) ? `Digit${k}` : `Key${k}`, i]));

function lineCols(x0: number, z0: number, x1: number, z1: number): [number, number][] {
  // A 4-connected line, so a wall drawn with it has no diagonal gaps.
  const out: [number, number][] = [[x0, z0]];
  const dx = Math.abs(x1 - x0);
  const dz = Math.abs(z1 - z0);
  const sx = x1 > x0 ? 1 : -1;
  const sz = z1 > z0 ? 1 : -1;
  let x = x0, z = z0, ix = 0, iz = 0;
  while (ix < dx || iz < dz) {
    if ((0.5 + ix) * dz < (0.5 + iz) * dx) {
      x += sx;
      ix++;
    } else {
      z += sz;
      iz++;
    }
    out.push([x, z]);
  }
  return out;
}

function rectCols(x0: number, z0: number, x1: number, z1: number, ring: boolean): [number, number][] {
  const out: [number, number][] = [];
  const ax = Math.min(x0, x1), bx = Math.max(x0, x1);
  const az = Math.min(z0, z1), bz = Math.max(z0, z1);
  for (let z = az; z <= bz; z++) {
    for (let x = ax; x <= bx; x++) {
      if (ring && x !== ax && x !== bx && z !== az && z !== bz) continue;
      out.push([x, z]);
    }
  }
  return out;
}

const ROLE_NAME: Record<Role, string> = {
  builder: 'builder', woodcutter: 'woodcutter', forager: 'forager', quarrier: 'quarrier', miner: 'miner', crafter: 'crafter', guard: 'guard', archer: 'archer',
};

/** Mouse and keyboard: the camera, selecting and ordering the crew, and the building tools. */
export class Controls {
  tool: Tool = { kind: 'select' };
  /** Wall height in cells for dragged blocks. */
  height = 3;
  /** Which way a single flight of stairs climbs when the ground does not say (index into DIR4X / DIR4Z). */
  stairDir = 0;
  /** The cell where the player turned the stairs by hand; there their choice stands. */
  private stairHeld = '';
  readonly selected = new Set<number>();
  hoverUnit = 0;
  enabled = false;
  /** Latest hint for the HUD's hint line. */
  hint = '';

  private game: Game;
  private readonly ray = new THREE.Raycaster();
  private readonly ndc = new THREE.Vector2();
  private readonly held = new Set<string>();
  private mx = 0;
  private my = 0;
  private inside = false;
  private drag: Drag | null = null;
  private shift = false;
  private alt = false;
  private pick: Pick | null = null;
  private hoverNode: ResNode | null = null;
  private ghostKey = '';
  private ghostAge = 0;
  private lastPlan: PlanCell[] = [];
  private lastPlanOk: boolean[] = [];
  private lastClickT = 0;
  private lastClickId = 0;
  private readonly v = new THREE.Vector3();
  private readonly tipEl: HTMLElement;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly stage: Stage,
    private readonly rig: CameraRig,
    private view: WorldView,
    private readonly overlay: Overlay,
    game: Game,
    private readonly host: ControlHost,
  ) {
    this.game = game;
    this.tipEl = document.getElementById('cursor-tip')!;
    canvas.addEventListener('pointerdown', this.onDown);
    canvas.addEventListener('pointermove', this.onMove);
    canvas.addEventListener('pointerup', this.onUp);
    canvas.addEventListener('pointercancel', this.onCancel);
    canvas.addEventListener('pointerleave', () => {
      if (!this.drag) this.inside = false;
    });
    canvas.addEventListener('pointerenter', () => {
      this.inside = true;
    });
    canvas.addEventListener('wheel', this.onWheel, { passive: false });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', () => {
      this.held.clear();
      this.syncKeys();
      this.shift = this.alt = false;
    });
  }

  /** Point the controls at a new game (a fresh island). */
  attach(game: Game, view: WorldView): void {
    this.game = game;
    this.view = view;
    this.selected.clear();
    this.hoverUnit = 0;
    this.drag = null;
    this.overlay.box = null;
    this.tool = { kind: 'select' };
    this.height = 3;
    this.stairDir = 0;
    this.stairHeld = '';
    this.ghostKey = '';
    this.lastPlan = [];
    this.host.toolChanged();
    this.host.selectionChanged();
  }

  setTool(tool: Tool): void {
    const same = tool.kind === this.tool.kind && (tool.kind !== 'build' || (this.tool.kind === 'build' && this.tool.type === tool.type));
    this.tool = same && tool.kind !== 'select' ? { kind: 'select' } : tool;
    this.cancelDrag();
    this.ghostKey = '';
    this.host.toolChanged();
  }

  select(ids: Iterable<number>, add = false): void {
    if (!add) this.selected.clear();
    for (const id of ids) this.selected.add(id);
    this.host.selectionChanged();
  }

  // ---- rays and picking ---------------------------------------------------------------------

  private setRay(px: number, py: number): THREE.Ray {
    const r = this.canvas.getBoundingClientRect();
    this.ndc.set(((px - r.left) / r.width) * 2 - 1, -((py - r.top) / r.height) * 2 + 1);
    this.ray.setFromCamera(this.ndc, this.stage.camera);
    return this.ray.ray;
  }

  /** Walk the ray through the voxel grid until it meets ground or a block. */
  private pickVoxel(ray: THREE.Ray): Pick | null {
    const w = this.game.world;
    const h = w.terrain.h;
    const o = ray.origin;
    const d = ray.direction;
    // Clip against the grid's box.
    let t0 = 0;
    let t1 = 600;
    let enterAxis = -1;
    const lo = [0, 0, 0];
    const hi = [MAP, MAXY, MAP];
    const oo = [o.x, o.y, o.z];
    const dd = [d.x, d.y, d.z];
    for (let a = 0; a < 3; a++) {
      if (Math.abs(dd[a]) < 1e-9) {
        if (oo[a] < lo[a] || oo[a] > hi[a]) return null;
        continue;
      }
      let ta = (lo[a] - oo[a]) / dd[a];
      let tb = (hi[a] - oo[a]) / dd[a];
      if (ta > tb) [ta, tb] = [tb, ta];
      if (ta > t0) {
        t0 = ta;
        enterAxis = a;
      }
      if (tb < t1) t1 = tb;
      if (t0 > t1) return null;
    }
    const ts = t0 + 1e-4;
    const p = [oo[0] + dd[0] * ts, oo[1] + dd[1] * ts, oo[2] + dd[2] * ts];
    const cell = [Math.floor(p[0]), Math.floor(p[1]), Math.floor(p[2])];
    const step = [0, 0, 0];
    const tMax = [Infinity, Infinity, Infinity];
    const tDelta = [Infinity, Infinity, Infinity];
    for (let a = 0; a < 3; a++) {
      cell[a] = Math.max(lo[a], Math.min(hi[a] - 1, cell[a]));
      if (dd[a] > 1e-9) {
        step[a] = 1;
        tDelta[a] = 1 / dd[a];
        tMax[a] = ts + (cell[a] + 1 - p[a]) / dd[a];
      } else if (dd[a] < -1e-9) {
        step[a] = -1;
        tDelta[a] = -1 / dd[a];
        tMax[a] = ts + (cell[a] - p[a]) / dd[a];
      }
    }
    let axis = enterAxis;
    let t = ts;
    for (let i = 0; i < 400; i++) {
      const cx = cell[0], cy = cell[1], cz = cell[2];
      if (cx < 0 || cy < 0 || cz < 0 || cx >= MAP || cy >= MAXY || cz >= MAP) return null;
      const ground = cy < h[cz * MAP + cx];
      const id = ground ? 0 : w.cellBlock[idx(cx, cy, cz)];
      if (ground || id) {
        const n = [0, 0, 0];
        if (axis >= 0) n[axis] = -step[axis];
        else n[1] = 1;
        return {
          x: cx, y: cy, z: cz, nx: n[0], ny: n[1], nz: n[2],
          px: oo[0] + dd[0] * t, py: oo[1] + dd[1] * t, pz: oo[2] + dd[2] * t, t,
          block: id ? (w.blocks[id] ?? null) : null,
        };
      }
      axis = tMax[0] < tMax[1] ? (tMax[0] < tMax[2] ? 0 : 2) : tMax[1] < tMax[2] ? 1 : 2;
      t = tMax[axis];
      if (t > t1 + 1e-3) return null;
      cell[axis] += step[axis];
      tMax[axis] += tDelta[axis];
    }
    return null;
  }

  private pickUnit(ray: THREE.Ray, maxT: number, team: number): Unit | null {
    const o = ray.origin;
    const d = ray.direction;
    let best: Unit | null = null;
    let bestT = maxT + 0.7;
    for (const u of this.game.units) {
      if (!u.alive || u.spawnT > 0.5) continue;
      if (team >= 0 && u.team !== team) continue;
      const def = UNITS[u.kind];
      const cx = u.x - o.x;
      const cy = u.y + def.height * 0.5 - o.y;
      const cz = u.z - o.z;
      const tc = cx * d.x + cy * d.y + cz * d.z;
      if (tc < 0) continue;
      const r = Math.max(0.42, def.height * 0.55, tc * 0.011);
      const d2 = cx * cx + cy * cy + cz * cz - tc * tc;
      if (d2 > r * r) continue;
      const t = tc - Math.sqrt(r * r - d2);
      if (t < bestT) {
        bestT = t;
        best = u;
      }
    }
    return best;
  }

  private pickNode(ray: THREE.Ray, pick: Pick | null): ResNode | null {
    const w = this.game.world;
    if (pick && !pick.block && pick.ny === 1) {
      const n = w.nodeAtCol(pick.x, pick.z);
      if (n) return n;
    }
    const o = ray.origin;
    const d = ray.direction;
    const maxT = pick ? pick.t + 0.5 : 400;
    let best: ResNode | null = null;
    let bestT = maxT;
    for (const n of w.nodes) {
      if (!n || !n.alive) continue;
      const tree = n.kind === 'tree';
      const cx = n.x + 0.5 - o.x;
      const cy = n.y + (tree ? 1.7 : 0.35) - o.y;
      const cz = n.z + 0.5 - o.z;
      const tc = cx * d.x + cy * d.y + cz * d.z;
      if (tc < 0 || tc > bestT + 2) continue;
      const r = tree ? 1.15 : 0.75;
      const d2 = cx * cx + cy * cy + cz * cz - tc * tc;
      if (d2 > r * r) continue;
      const t = tc - Math.sqrt(r * r - d2);
      if (t < bestT) {
        bestT = t;
        best = n;
      }
    }
    return best;
  }

  /** Where the ray crosses the horizontal plane at height y. */
  private planeCell(ray: THREE.Ray, y: number): { x: number; z: number } | null {
    const d = ray.direction;
    if (Math.abs(d.y) < 1e-5) return null;
    const t = (y - ray.origin.y) / d.y;
    if (t < 0 || t > 800) return null;
    return {
      x: Math.max(1, Math.min(MAP - 2, Math.floor(ray.origin.x + d.x * t))),
      z: Math.max(1, Math.min(MAP - 2, Math.floor(ray.origin.z + d.z * t))),
    };
  }

  /** The empty cell in front of the face the cursor is on. */
  private frontCell(p: Pick): Cell {
    return { x: p.x + p.nx, y: p.y + p.ny, z: p.z + p.nz };
  }

  /** First free cell above the ground and anything already standing in a column. */
  private baseOf(x: number, z: number): number {
    const w = this.game.world;
    let y = w.terrain.h[colOf(x, z)];
    while (y < MAXY - 4 && w.cellBlock[idx(x, y, z)]) y++;
    return y;
  }

  // ---- planning what a drag will build ------------------------------------------------------

  /**
   * Which way one flight of stairs set in cell `s` should climb: up onto whatever stands one level
   * higher beside it, best of all with level ground at its foot. Where the ground gives no answer,
   * or the player has turned it here by hand, the way they chose.
   */
  private stairDirAt(s: Cell): number {
    if (this.stairHeld === `${s.x},${s.y},${s.z}`) return this.stairDir;
    let best = -1;
    let bestScore = 0;
    for (let d = 0; d < 4; d++) {
      const ux = s.x + DIR4X[d], uz = s.z + DIR4Z[d];
      const fx = s.x - DIR4X[d], fz = s.z - DIR4Z[d];
      if (ux < 1 || uz < 1 || ux >= MAP - 1 || uz >= MAP - 1 || fx < 1 || fz < 1 || fx >= MAP - 1 || fz >= MAP - 1) continue;
      if (this.baseOf(ux, uz) !== s.y + 1) continue;
      const score = 1 + (this.baseOf(fx, fz) === s.y ? 2 : 0) + (d === this.stairDir ? 0.5 : 0);
      if (score > bestScore) {
        bestScore = score;
        best = d;
      }
    }
    return best >= 0 ? best : this.stairDir;
  }

  /**
   * Stairs: a click sets one flight. A drag runs a staircase from the bottom step in the direction
   * dragged, one level up for every cell, with stone laid under each flight to carry it. It stops
   * where it meets the hill or something built.
   */
  private stairCells(s: Cell, cx: number, cz: number): PlanCell[] {
    const w = this.game.world;
    const dx = cx - s.x, dz = cz - s.z;
    if (dx === 0 && dz === 0) return [{ x: s.x, y: s.y, z: s.z, type: BT.Stairs, dir: this.stairDirAt(s) }];
    const dir = Math.abs(dx) >= Math.abs(dz) ? (dx > 0 ? 0 : 2) : dz > 0 ? 1 : 3;
    const n = Math.min(MAX_FLIGHT, Math.max(Math.abs(dx), Math.abs(dz)) + 1);
    const out: PlanCell[] = [];
    for (let i = 0; i < n; i++) {
      const x = s.x + DIR4X[dir] * i, z = s.z + DIR4Z[dir] * i, y = s.y + i;
      if (x < 1 || z < 1 || x >= MAP - 1 || z >= MAP - 1 || y > MAXY - 5) break;
      if (w.terrain.h[colOf(x, z)] > y || w.cellBlock[idx(x, y, z)]) break;
      for (let yy = this.baseOf(x, z); yy < y; yy++) out.push({ x, y: yy, z, type: BT.Stone });
      out.push({ x, y, z, type: BT.Stairs, dir });
    }
    return out;
  }

  /** Earth to tip: one level over the whole dragged area, on the ground or on earth already laid out there. */
  private fillCells(s: Cell, cx: number, cz: number): PlanCell[] {
    const w = this.game.world;
    const out: PlanCell[] = [];
    for (const [x, z] of rectCols(s.x, s.z, cx, cz, false)) {
      if (out.length >= MAX_PLAN) break;
      let y = w.terrain.h[colOf(x, z)];
      for (;;) {
        const b = w.blocks[w.cellBlock[idx(x, y, z)]];
        if (!b || b.type !== BT.Earth || y >= MAXY - 5) break;
        y++;
      }
      out.push({ x, y, z, type: BT.Earth });
    }
    return out;
  }

  private buildCells(type: BT, s: Cell, cx: number, cz: number): PlanCell[] {
    const def = BLOCKS[type];
    const out: PlanCell[] = [];
    if (type === BT.Stairs) return this.stairCells(s, cx, cz);
    if (type === BT.Earth) return this.fillCells(s, cx, cz);
    if (!def.drag) {
      for (let k = 0; k < def.stack; k++) out.push({ x: cx, y: s.y + k, z: cz, type });
      return out;
    }
    const cols = this.shift ? rectCols(s.x, s.z, cx, cz, false) : this.alt ? rectCols(s.x, s.z, cx, cz, true) : lineCols(s.x, s.z, cx, cz);
    const struct = (def.flags & F_STRUCT) !== 0;
    const top = s.y + this.height - 1;
    for (const [x, z] of cols) {
      if (out.length >= MAX_PLAN) break;
      if (!struct) {
        out.push({ x, y: this.baseOf(x, z), z, type }); // a trap lies on whatever is there
      } else if (this.height === 1) {
        out.push({ x, y: s.y, z, type }); // one level layer: a floor or a walkway
      } else {
        // A level top where the ground allows it, but never lower than the chosen height above
        // the ground it stands on: on a slope the wall steps up with the hill.
        const b = this.baseOf(x, z);
        const colTop = Math.max(top, this.game.world.terrain.h[colOf(x, z)] + this.height - 1);
        for (let y = Math.max(b, colTop - 11); y <= colTop; y++) out.push({ x, y, z, type });
      }
    }
    return out;
  }

  private refreshGhost(dt: number): void {
    const w = this.game.world;
    const tool = this.tool;
    const p = this.pick;
    const drag = this.drag;
    this.ghostAge += dt;
    let key = '';
    let cells: GhostCell[] = [];
    let tip = '';
    let bad = false;
    this.lastPlan = [];
    if (!this.enabled || !this.inside) {
      key = 'none';
    } else if (tool.kind === 'build') {
      const def = BLOCKS[tool.type];
      let s: Cell | null = null;
      let cx = 0, cz = 0;
      if (drag && drag.kind === 'build' && drag.start) {
        s = drag.start;
        // Until the cursor has really moved it is a click, and a click builds where it pointed.
        const c = drag.moved ? this.planeCell(this.ray.ray, drag.planeY) : null;
        cx = c ? c.x : s.x;
        cz = c ? c.z : s.z;
      } else if (p) {
        s = this.startCell(tool.type, p);
        cx = s.x;
        cz = s.z;
      }
      if (s) {
        key = `b${tool.type}:${s.x},${s.y},${s.z}:${cx},${cz}:${this.shift ? 1 : 0}${this.alt ? 1 : 0}:${this.height}:${this.stairDir}${this.stairHeld}:${w.blocks.length}:${w.terrain.version}`;
        if (key !== this.ghostKey || this.ghostAge > 0.4) {
          const plan = this.buildCells(tool.type, s, cx, cz);
          const placeable = plan.filter((c) => w.canPlace(c.type, c.x, c.y, c.z));
          const sup = w.planSupport(placeable);
          const okSet = new Set<number>();
          placeable.forEach((c, i) => {
            if (sup[i]) okSet.add(idx(c.x, c.y, c.z));
          });
          this.lastPlan = plan;
          this.lastPlanOk = plan.map((c) => okSet.has(idx(c.x, c.y, c.z)));
          cells = plan.map((c, i) => ({ x: c.x, y: c.y, z: c.z, ok: this.lastPlanOk[i], stair: c.type === BT.Stairs ? (c.dir ?? 0) : undefined }));
          const good = plan.filter((_, i) => this.lastPlanOk[i]);
          const cost = this.game.costOf(good);
          const res = this.game.res;
          const short = SPEND.some((k) => (cost[k] ?? 0) > res[k]);
          tip = costText(cost).replace(/, /g, ' · ');
          if (tool.type === BT.Stairs) {
            const flights = good.filter((c) => c.type === BT.Stairs).length;
            if (flights > 1) tip += ` · ${flights} levels up`;
          } else if (def.drag && (def.flags & F_STRUCT)) tip += `${tip ? ' · ' : ''}${this.height} high`;
          const refused = plan.length - good.length;
          if (good.length === 0) {
            tip = !plan.length ? '' : tool.type === BT.Earth ? 'Earth can only be tipped onto open ground, and only so high' : 'Nothing to stand on here';
            bad = true;
          } else if (refused > 0) {
            tip += tool.type === BT.Earth ? ` · ${refused} cannot be filled` : ` · ${refused} will not hold`;
          }
          if (short && good.length) tip += tool.type === BT.Earth ? ' · more earth than you have dug' : ' · more than you have';
          this.setTip(tip, bad || short);
          this.view.setGhost(cells);
          this.ghostKey = key;
          this.ghostAge = 0;
        } else {
          this.lastPlan = this.keptPlan;
        }
        this.keptPlan = this.lastPlan;
        return;
      }
      key = 'none';
    } else if (tool.kind === 'dig' || tool.kind === 'erase') {
      let cols: [number, number][] = [];
      if (drag && (drag.kind === 'dig' || drag.kind === 'erase') && drag.start) {
        const c = this.planeCell(this.ray.ray, drag.planeY) ?? { x: drag.start.x, z: drag.start.z };
        cols = rectCols(drag.start.x, drag.start.z, c.x, c.z, false);
      } else if (p) {
        cols = [[p.x, p.z]];
      }
      const single = cols.length === 1 && p;
      key = `${tool.kind}:${cols.length ? cols[0].join(',') : ''}:${cols.length}:${single && p ? p.y : ''}:${w.blocks.length}:${w.terrain.version}`;
      if (key !== this.ghostKey || this.ghostAge > 0.4) {
        if (tool.kind === 'dig') {
          for (const [x, z] of cols) {
            if (cells.length > MAX_PLAN) break;
            const hh = w.terrain.h[colOf(x, z)];
            cells.push({ x, y: hh - 1, z, ok: w.canDig(x, z) });
          }
          const n = cells.filter((c) => c.ok).length;
          this.setTip(n ? `Dig ${n} ${n === 1 ? 'cell' : 'cells'} one level down` : 'Cannot dig here', n === 0);
          this.view.setGhost(cells, 0xffb040, 0x8a3a30);
        } else {
          if (single && p && p.block) {
            cells.push({ x: p.block.x, y: p.block.y, z: p.block.z, ok: false });
            this.setTip(p.block.built ? `Take down this ${BLOCKS[p.block.type].name.toLowerCase()}` : 'Withdraw this blueprint', false);
          } else {
            for (const [x, z] of cols) {
              const hh = w.terrain.h[colOf(x, z)];
              for (let y = hh; y < Math.min(MAXY - 2, hh + 30); y++) {
                if (w.cellBlock[idx(x, y, z)] && cells.length < MAX_PLAN) cells.push({ x, y, z, ok: false });
              }
            }
            this.setTip(cells.length ? `Take down ${cells.length} ${cells.length === 1 ? 'block' : 'blocks'}` : '', false);
          }
          this.view.setGhost(cells);
        }
        this.ghostKey = key;
        this.ghostAge = 0;
      }
      return;
    } else {
      key = 'none';
    }
    if (key !== this.ghostKey) {
      this.ghostKey = key;
      this.view.setGhost([]);
      this.setTip('', false);
    }
  }
  private keptPlan: PlanCell[] = [];

  /** The cell a build tool starts from when the cursor is on the face `p`. */
  private startCell(type: BT, p: Pick): Cell {
    // Earth goes on the ground of the column pointed at, whichever face of it the cursor is on.
    if (type === BT.Earth && !p.block) return { x: p.x, y: this.game.world.terrain.h[colOf(p.x, p.z)], z: p.z };
    return this.frontCell(p);
  }

  private setTip(text: string, bad: boolean): void {
    const el = this.tipEl;
    if (!text) {
      el.classList.add('hidden');
      return;
    }
    if (el.textContent !== text) el.textContent = text;
    el.classList.remove('hidden');
    el.classList.toggle('bad', bad);
  }

  // ---- pointer ------------------------------------------------------------------------------

  private onDown = (e: PointerEvent): void => {
    if (!this.enabled) return;
    this.canvas.setPointerCapture(e.pointerId);
    this.mx = e.clientX;
    this.my = e.clientY;
    this.inside = true;
    this.shift = e.shiftKey;
    this.alt = e.altKey;
    if (this.drag) return;
    const ray = this.setRay(e.clientX, e.clientY);
    const pick = this.pickVoxel(ray);
    this.pick = pick;
    const base: Drag = { kind: 'box', button: e.button, x0: e.clientX, y0: e.clientY, lx: e.clientX, ly: e.clientY, moved: false, start: null, planeY: 0 };
    if (e.button === 2) {
      this.drag = { ...base, kind: 'orbit' };
      return;
    }
    if (e.button === 1) {
      this.drag = { ...base, kind: 'pan' };
      e.preventDefault();
      return;
    }
    if (e.button !== 0) return;
    const tool = this.tool;
    if (tool.kind === 'select') {
      this.drag = e.altKey ? { ...base, kind: 'orbit' } : base;
      return;
    }
    if (!pick) return;
    if (tool.kind === 'build') {
      const s = this.startCell(tool.type, pick);
      this.drag = { ...base, kind: 'build', start: s, planeY: s.y };
    } else {
      this.drag = { ...base, kind: tool.kind, start: { x: pick.x, y: pick.y, z: pick.z }, planeY: pick.y + 1 };
    }
    this.ghostKey = '';
  };

  private onMove = (e: PointerEvent): void => {
    this.mx = e.clientX;
    this.my = e.clientY;
    this.shift = e.shiftKey;
    this.alt = e.altKey;
    const d = this.drag;
    if (!d) return;
    const dx = e.clientX - d.lx;
    const dy = e.clientY - d.ly;
    d.lx = e.clientX;
    d.ly = e.clientY;
    if (!d.moved && Math.hypot(e.clientX - d.x0, e.clientY - d.y0) > 5) d.moved = true;
    if (d.kind === 'orbit') {
      if (d.moved) this.rig.orbit(dx, dy);
    } else if (d.kind === 'pan') {
      this.rig.pan(dx, dy);
    } else if (d.kind === 'box') {
      const r = this.canvas.getBoundingClientRect();
      this.overlay.box = d.moved ? { x0: d.x0 - r.left, y0: d.y0 - r.top, x1: e.clientX - r.left, y1: e.clientY - r.top } : null;
    }
  };

  private onCancel = (): void => {
    this.cancelDrag();
  };

  private cancelDrag(): void {
    this.drag = null;
    this.overlay.box = null;
    this.ghostKey = '';
  }

  private onUp = (e: PointerEvent): void => {
    if (this.canvas.hasPointerCapture(e.pointerId)) this.canvas.releasePointerCapture(e.pointerId);
    const d = this.drag;
    if (!d || e.button !== d.button) return;
    this.drag = null;
    this.overlay.box = null;
    this.ghostKey = '';
    if (!this.enabled) return;
    const game = this.game;
    const ray = this.setRay(e.clientX, e.clientY);
    switch (d.kind) {
      case 'orbit':
        if (!d.moved && d.button === 2) this.rightClick(ray);
        break;
      case 'pan':
        break;
      case 'box':
        if (d.moved) this.boxSelect(d, e);
        else this.clickSelect(ray, e.shiftKey);
        break;
      case 'build': {
        if (this.tool.kind !== 'build' || !d.start) break;
        const type = this.tool.type;
        const c = BLOCKS[type].drag && d.moved ? (this.planeCell(ray, d.planeY) ?? d.start) : d.start;
        const plan = this.buildCells(type, d.start, c.x, c.z);
        const res = game.placeBlueprints(plan);
        if (res.placed > 0) {
          this.host.sfx('blueprint');
          if (res.refused > 0 && plan.length > 1) game.note(`${res.placed} laid out. ${res.refused} ${type === BT.Earth ? 'could not be filled' : 'had nothing to stand on'}.`, 'info');
        } else {
          this.host.sfx('error');
          game.note(
            type === BT.Earth
              ? 'Earth can only be tipped onto open ground, and no more than four levels above where the ground first lay.'
              : 'Nothing can stand there. Blocks need the ground, or another block, to carry them.',
            'warn',
          );
        }
        break;
      }
      case 'dig': {
        if (!d.start) break;
        const c = this.planeCell(ray, d.planeY) ?? d.start;
        const cols = rectCols(d.start.x, d.start.z, d.moved ? c.x : d.start.x, d.moved ? c.z : d.start.z, false).map(([x, z]) => ({ x, z }));
        const n = game.markDig(cols);
        this.host.sfx(n ? 'blueprint' : 'error');
        if (!n) game.note('That ground cannot be dug: it is at the waterline, built on, or under the beacon.', 'warn');
        break;
      }
      case 'erase': {
        if (!d.start) break;
        if (!d.moved) {
          const p = this.pickVoxel(ray);
          if (p && p.block) {
            game.eraseBlock(p.block);
            this.host.sfx('click');
          } else if (p && game.eraseColumns([{ x: p.x, z: p.z }])) this.host.sfx('click');
          break;
        }
        const c = this.planeCell(ray, d.planeY) ?? d.start;
        const cols = rectCols(d.start.x, d.start.z, c.x, c.z, false).map(([x, z]) => ({ x, z }));
        const n = game.eraseColumns(cols);
        this.host.sfx(n ? 'click' : 'error');
        break;
      }
    }
  };

  private onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    if (!this.enabled) return;
    let dy = e.deltaY;
    if (e.deltaMode === 1) dy *= 32;
    dy = Math.max(-160, Math.min(160, dy));
    const p = this.pick;
    this.rig.zoom(dy * (e.ctrlKey ? 0.008 : 0.0017), p ? this.v.set(p.px, p.py, p.pz) : undefined);
  };

  // ---- selecting and ordering ---------------------------------------------------------------

  private clickSelect(ray: THREE.Ray, add: boolean): void {
    const pick = this.pickVoxel(ray);
    const u = this.pickUnit(ray, pick ? pick.t : 400, 0);
    const now = performance.now();
    if (u) {
      if (now - this.lastClickT < 320 && this.lastClickId === u.id) {
        // Double click: everyone of the same trade that is in view.
        const ids: number[] = [];
        const o = { x: 0, y: 0 };
        for (const other of this.game.units) {
          if (!other.alive || other.team !== 0 || other.role !== u.role) continue;
          if (!this.overlay.project(this.stage.camera, other.x, other.y + 0.5, other.z, o)) continue;
          if (o.x < 0 || o.y < 0 || o.x > this.stage.width || o.y > this.stage.height) continue;
          ids.push(other.id);
        }
        this.select(ids, add);
      } else if (add && this.selected.has(u.id)) {
        this.selected.delete(u.id);
        this.host.selectionChanged();
      } else {
        this.select([u.id], add);
      }
      this.lastClickT = now;
      this.lastClickId = u.id;
      this.host.sfx('select');
      return;
    }
    this.lastClickId = 0;
    if (!add && this.selected.size) this.select([]);
  }

  private boxSelect(d: Drag, e: PointerEvent): void {
    const r = this.canvas.getBoundingClientRect();
    const x0 = Math.min(d.x0, e.clientX) - r.left;
    const x1 = Math.max(d.x0, e.clientX) - r.left;
    const y0 = Math.min(d.y0, e.clientY) - r.top;
    const y1 = Math.max(d.y0, e.clientY) - r.top;
    const o = { x: 0, y: 0 };
    const ids: number[] = [];
    for (const u of this.game.units) {
      if (!u.alive || u.team !== 0) continue;
      if (!this.overlay.project(this.stage.camera, u.x, u.y + UNITS[u.kind].height * 0.5, u.z, o)) continue;
      if (o.x >= x0 && o.x <= x1 && o.y >= y0 && o.y <= y1) ids.push(u.id);
    }
    this.select(ids, e.shiftKey);
    if (ids.length) this.host.sfx('select');
  }

  private rightClick(ray: THREE.Ray): void {
    const game = this.game;
    if (this.tool.kind !== 'select') {
      this.setTool({ kind: 'select' });
      return;
    }
    const ids = [...this.selected].filter((id) => game.byId.get(id)?.alive);
    if (!ids.length) return;
    const pick = this.pickVoxel(ray);
    const foe = this.pickUnit(ray, pick ? pick.t : 400, 1);
    if (foe) {
      const fighters = ids.filter((id) => {
        const r = game.byId.get(id)!.role;
        return r === 'guard' || r === 'archer';
      });
      if (fighters.length) {
        game.orderAttack(fighters, foe.id);
        this.host.ping(foe.x, foe.y + 0.2, foe.z, 'attack');
        this.host.sfx('order');
      } else {
        this.host.sfx('error');
        game.note('Only guards and archers fight. Arm some of the crew in the Crew panel.', 'warn');
      }
      return;
    }
    // A workshop: whoever is selected and not a fighter becomes a crafter and goes to work it.
    const shop = pick?.block;
    if (shop && shop.built && RECIPES[shop.type]) {
      const hands = ids.map((id) => game.byId.get(id)!).filter((u) => u.role !== 'guard' && u.role !== 'archer');
      if (hands.length) {
        for (const u of hands) if (u.role !== 'crafter') game.setRole(u, 'crafter');
        this.host.ping(shop.x + 0.5, shop.y + 0.1, shop.z + 0.5, 'gather');
        this.host.sfx('order');
      } else this.host.sfx('error');
      return;
    }
    const node = this.pickNode(ray, pick);
    if (node) {
      const hands = ids.filter((id) => {
        const r = game.byId.get(id)!.role;
        return r !== 'guard' && r !== 'archer';
      });
      if (hands.length) {
        game.orderGather(hands, node);
        this.host.ping(node.x + 0.5, node.y + 0.1, node.z + 0.5, 'gather');
        this.host.sfx('order');
      } else this.host.sfx('error');
      return;
    }
    if (!pick) return;
    const f = pick.ny === 1 ? { x: pick.x, y: pick.y + 1, z: pick.z } : this.frontCell(pick);
    const cell = game.nav.nearestStandable(f.x, f.y, f.z, 3);
    if (cell < 0) {
      this.host.sfx('error');
      return;
    }
    game.orderMove(ids, cell);
    const cx = cell % MAP;
    const cz = ((cell / MAP) | 0) % MAP;
    const cy = (cell / (MAP * MAP)) | 0;
    this.host.ping(cx + 0.5, cy + 0.08, cz + 0.5, 'move');
    this.host.sfx('order');
  }

  // ---- keyboard -----------------------------------------------------------------------------

  private syncKeys(): void {
    const h = this.held;
    const k = this.rig.keys;
    k.fwd = (h.has('KeyW') || h.has('ArrowUp') ? 1 : 0) - (h.has('KeyS') || h.has('ArrowDown') ? 1 : 0);
    k.right = (h.has('KeyD') || h.has('ArrowRight') ? 1 : 0) - (h.has('KeyA') || h.has('ArrowLeft') ? 1 : 0);
    k.turn = (h.has('KeyE') ? 1 : 0) - (h.has('KeyQ') ? 1 : 0);
  }

  private onKeyDown = (e: KeyboardEvent): void => {
    const el = e.target as HTMLElement | null;
    if (el && (el.tagName === 'INPUT' || el.tagName === 'SELECT' || el.tagName === 'TEXTAREA')) return;
    this.shift = e.shiftKey;
    this.alt = e.altKey;
    if (e.metaKey || e.ctrlKey) return;
    if (e.code === 'Escape') {
      e.preventDefault();
      if (!this.enabled) {
        this.host.openMenu();
        return;
      }
      if (this.drag && this.drag.kind !== 'orbit' && this.drag.kind !== 'pan') this.cancelDrag();
      else if (this.tool.kind !== 'select') this.setTool({ kind: 'select' });
      else if (this.selected.size) this.select([]);
      else this.host.openMenu();
      return;
    }
    if (!this.enabled) return;
    this.held.add(e.code);
    this.syncKeys();
    if (e.repeat) {
      if (e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault();
      return;
    }
    const slot = KEY_TOOL.get(e.code);
    if (slot !== undefined && slot < BUILD_ORDER.length) {
      this.setTool({ kind: 'build', type: BUILD_ORDER[slot] });
      this.host.sfx('click');
      return;
    }
    if (e.code.startsWith('Digit')) return;
    const stairs = this.tool.kind === 'build' && this.tool.type === BT.Stairs;
    switch (e.code) {
      case 'KeyG':
        this.setTool({ kind: 'dig' });
        this.host.sfx('click');
        break;
      case 'KeyT':
        this.setTool({ kind: 'build', type: BT.Earth });
        this.host.sfx('click');
        break;
      case 'KeyX':
        this.setTool({ kind: 'erase' });
        this.host.sfx('click');
        break;
      case 'KeyR':
      case 'KeyF':
        if (stairs) {
          // Turn the flight a quarter, starting from the way it is shown now; the choice holds for this cell.
          const s = this.pick ? this.frontCell(this.pick) : null;
          const now = s ? this.stairDirAt(s) : this.stairDir;
          this.stairDir = (now + (e.code === 'KeyR' ? 1 : 3)) & 3;
          this.stairHeld = s ? `${s.x},${s.y},${s.z}` : '';
        } else this.height = e.code === 'KeyR' ? Math.min(8, this.height + 1) : Math.max(1, this.height - 1);
        this.ghostKey = '';
        this.host.toolChanged();
        break;
      case 'KeyB':
        this.host.toggleBell();
        break;
      case 'Space':
        e.preventDefault();
        this.host.togglePause();
        break;
      case 'Equal':
      case 'NumpadAdd':
        this.host.stepSpeed(1);
        break;
      case 'Minus':
      case 'NumpadSubtract':
        this.host.stepSpeed(-1);
        break;
      case 'KeyH':
        this.rig.home();
        break;
      case 'KeyM':
        this.host.toggleMute();
        break;
      case 'F3':
        e.preventDefault();
        this.host.toggleFps();
        break;
      case 'ArrowUp':
      case 'ArrowDown':
      case 'ArrowLeft':
      case 'ArrowRight':
        e.preventDefault();
        break;
    }
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    this.shift = e.shiftKey;
    this.alt = e.altKey;
    this.held.delete(e.code);
    this.syncKeys();
  };

  // ---- per frame ----------------------------------------------------------------------------

  update(dt: number): void {
    if (!this.enabled) {
      if (this.ghostKey !== 'none') this.refreshGhost(dt);
      this.hoverUnit = 0;
      return;
    }
    // Forget the dead.
    if (this.selected.size) {
      let changed = false;
      for (const id of this.selected) {
        const u = this.game.byId.get(id);
        if (!u || !u.alive) {
          this.selected.delete(id);
          changed = true;
        }
      }
      if (changed) this.host.selectionChanged();
    }
    this.hoverUnit = 0;
    this.hoverNode = null;
    if (this.inside) {
      const ray = this.setRay(this.mx, this.my);
      this.pick = this.pickVoxel(ray);
      if (this.tool.kind === 'select' && !this.drag) {
        const u = this.pickUnit(ray, this.pick ? this.pick.t : 400, -1);
        if (u) this.hoverUnit = u.id;
        else if (this.selected.size) this.hoverNode = this.pickNode(ray, this.pick);
      }
    } else {
      this.pick = null;
    }
    this.refreshGhost(dt);
    // The tip follows the cursor.
    if (!this.tipEl.classList.contains('hidden')) {
      this.tipEl.style.transform = `translate(${Math.round(this.mx + 18)}px, ${Math.round(this.my + 20)}px)`;
    }
    this.canvas.style.cursor = this.drag && (this.drag.kind === 'orbit' || this.drag.kind === 'pan') && this.drag.moved ? 'grabbing' : this.tool.kind === 'select' ? (this.hoverUnit ? 'pointer' : 'default') : 'crosshair';
    this.hint = this.makeHint();
  }

  private makeHint(): string {
    const t = this.tool;
    const game = this.game;
    if (t.kind === 'build') {
      const def = BLOCKS[t.type];
      if (t.type === BT.Stairs) return 'Stairs: click to set one flight (R / F turn it), or drag from the bottom step to run a staircase up, with stone laid under it. Right-click to finish.';
      if (t.type === BT.Earth) return 'Fill: drag over the ground to raise it one level with earth you have dug. Drag again to go higher. Right-click to finish.';
      if (def.drag && def.flags & F_STRUCT) {
        return `${def.name}: drag to draw a wall, ${this.height} high (R / F). Shift-drag fills, Alt-drag draws a ring. Two high stops raiders. Right-click to finish.`;
      }
      if (def.drag) return `${def.name}: click or drag along the ground. Right-click to finish.`;
      return `${def.name}: click to place. Right-click to finish.`;
    }
    if (t.kind === 'dig') return 'Dig: drag over ground to lower it one level; drag again to go deeper. Soil gives earth, rock gives stone, lodes give ore and brimstone. Right-click to finish.';
    if (t.kind === 'erase') return 'Take down: click a block or drag over an area. Blueprints are withdrawn at once, built blocks are salvaged by builders.';
    if (this.selected.size) {
      const hov = this.hoverUnit ? game.byId.get(this.hoverUnit) : undefined;
      if (hov && hov.team === 1) return 'Right-click: attack (guards and archers).';
      if (this.hoverNode) {
        const k = this.hoverNode.kind;
        const what = k === 'tree' ? 'fell this tree' : k === 'rock' ? 'break up this boulder' : k === 'flax' ? 'cut this flax' : k === 'ore' ? 'work this outcrop of ore' : 'work this brimstone vent';
        const trade: Role = k === 'tree' ? 'woodcutter' : k === 'rock' ? 'quarrier' : k === 'flax' ? 'forager' : 'miner';
        return `Right-click: ${what} (they change trade to ${ROLE_NAME[trade]}).`;
      }
      const hb = this.pick?.block;
      if (hb && hb.built && RECIPES[hb.type]) return `Right-click: work this ${BLOCKS[hb.type].name.toLowerCase()} (they change trade to crafter).`;
      return 'Right-click the ground to send them there. Fighters hold the spot you give them.';
    }
    return '';
  }
}
