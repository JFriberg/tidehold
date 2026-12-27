import * as THREE from 'three';
import { BT, BLOCKS, BEACON, DIR4X, DIR4Z, F_STRUCT, FURNACE, LADDER, LOAD, MAP, TURNS_FLAT, extent, fenceForm, fenceSides, idx, isBench, isFence, isGate, isShaped, isStairs, isTimber, M_BRIM, M_GRASS, M_ORE, M_ROCK, M_SAND, SEA, type ResKind, cellX, cellY, cellZ, sizeOf } from '../sim/config';
import type { Game } from '../sim/game';
import { PK_ARROW, PK_BOLT, PK_QUARREL, PK_SPARK } from '../sim/game';
import { DK_BLOCK, DK_BOULDER, DK_CHUNK, DK_LOG, DK_ROCK } from '../sim/physics';
import { hash2 } from '../sim/rng';
import { isLamp } from '../sim/world';
import type { Block, Cairn, Ev } from '../sim/world';
import { DOOR_HINGE, GATE_HINGE, cornerBlock, doorFrame, doorLeaf, gateFrame, gateLeaf, ladder, longStone, planLong, pillarBlock, planBlock, planCorner, planPillar, planStairs, planWinder, planStairStone, sideStairs, stairStone, woodStairs, lampBracket, ropeCleat, ropeLine, RAIL_TOP, shard, spanBlock, spanRail, stairsBlock, stoneBlock, stoneBroken, timberBlock, winderBlock } from '../art/build';
import { masonryBlock, planMasonry } from '../art/masonry';
import { planShape, setWhole } from '../art/pieces';
import { isMat, keptGoods, keptLevel, lyingGoods, lyingLevel, rackFlag } from '../art/arms';
import { type Mat, fillLevel, goods, logPiece, pileKerb } from '../art/goods';
import { artMaterial, modelMaterial } from '../art/kit';
import { SAW, WORK_SIZE, beaconObject, cairnObject, deviceObject, furnaceBars, furnaceStock } from '../art/machines';
import { areaPeg, arrow, brimCrystals, fallenRock, flaxPlant, orderMark, oreLumps, oreRock, pebbles, pine, pineFar, pineShade, rock, rowan, rowanFar, rowanShade, shotStone, sparkMote, spiritWisp, tarBall, tuft, vent } from '../art/nature';
import { PAL, TRADE } from '../art/palette';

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
    /** Shadows fall on it (kept when the pool grows). By default only on what casts them. */
    private readonly shaded = shadows,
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
    m.receiveShadow = this.shaded;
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

  /** Instance `i` of a list kept as plain numbers: sixteen to a matrix, three to a colour. */
  pushFrom(mats: Float32Array, cols: Float32Array, i: number): void {
    if (this.n >= this.cap) this.grow();
    const ma = this.mesh.instanceMatrix.array;
    const ca = this.mesh.instanceColor!.array;
    const mo = this.n * 16, so = i * 16;
    for (let k = 0; k < 16; k++) ma[mo + k] = mats[so + k];
    const co = this.n * 3, sc = i * 3;
    ca[co] = cols[sc];
    ca[co + 1] = cols[sc + 1];
    ca[co + 2] = cols[sc + 2];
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

/** For deciding what is in view the island is cut into squares of this many cells. */
const PATCH = 8;
const PATCH_N = Math.ceil(MAP / PATCH);
/** A patch of ground is in view (1), and inside the box the sun's shadow map covers (2). */
const SEEN = 1, SHADOWED = 2;

/** Draws nothing where it is seen, and still throws its shadow: for the bare stand-ins of the trees. */
const SHADE_ONLY = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false });
/** A tree farther than this from the camera is drawn in its coarse cut: it is a few pixels tall by then. */
const FAR_CUT = 78;

/** How a field is drawn: what it throws shadows with, and what stands in for it a long way off. */
interface FieldOpts {
  /** It throws a shadow (and shadows fall on it either way). */
  shadows?: boolean;
  /** A bare shape that throws the shadow in its place: the thing itself is then drawn only where it is seen. */
  shade?: THREE.BufferGeometry | null;
  /** A coarse cut of it, drawn in its place far from the camera. Only with `shade`. */
  distant?: THREE.BufferGeometry | null;
  /** The largest it is ever drawn at, against the model's own size. */
  grown?: number;
}

/**
 * Things that stand still all over the island: trees, boulders, tufts, pebbles. All of them are kept here, and
 * only those in sight are handed to the graphics card (see WorldView.cull).
 *
 * Small things go by the patch of ground they stand on. What throws a shadow is in two pools: `caster` holds
 * what stands inside the sun's shadow box, in view or not, and `shown` what the camera sees beyond it.
 *
 * A tree is dear, and there are hundreds, so it is handled closer. A bare stand-in throws its shadow (a fifth
 * of the tree's triangles, see Cut in art/nature); the tree itself is tested against the view one by one and
 * drawn only where it is on screen, in its coarse cut when it is a long way from the camera. On an island
 * this size that is the difference between drawing every tree twice a frame and drawing the few dozen that
 * are on screen.
 */
export class Field {
  private readonly shown: Pool;
  private readonly caster: Pool | null;
  private readonly distant: Pool | null;
  /** Tested one by one against the view, not by the patch (the trees). */
  private readonly exact: boolean;
  private mats = new Float32Array(16 * 64);
  private cols = new Float32Array(3 * 64);
  private patches = new Uint16Array(64);
  private n = 0;
  private dirty = true;
  private seen = -1;
  private readonly ball = new THREE.Sphere();
  /** How far the largest of these reaches from where it stands: sideways, and upwards. */
  readonly reach: number;
  readonly top: number;

  constructor(geo: THREE.BufferGeometry, mat: THREE.Material, cap: number, parent: THREE.Object3D, o: FieldOpts = {}) {
    const shadows = o.shadows ?? true;
    const shade = o.shade ?? null;
    const grown = o.grown ?? 1.45;
    this.shown = new Pool(geo, mat, cap, parent, false, true);
    this.exact = shade !== null;
    this.caster = !shadows ? null : shade ? new Pool(shade, SHADE_ONLY, cap, parent, true, false) : new Pool(geo, mat, cap, parent, true, true);
    this.distant = shade && o.distant ? new Pool(o.distant, mat, cap, parent, false, true) : null;
    geo.computeBoundingBox();
    const b = geo.boundingBox!;
    this.reach = Math.max(-b.min.x, b.max.x, -b.min.z, b.max.z) * grown;
    this.top = b.max.y * grown;
    this.ball.radius = Math.hypot(this.reach, this.top / 2);
  }

  begin(): void {
    this.n = 0;
  }

  push(matrix: THREE.Matrix4, color: THREE.Color = WHITE): void {
    if (this.n >= this.patches.length) {
      const mats = new Float32Array(this.mats.length * 2);
      mats.set(this.mats);
      this.mats = mats;
      const cols = new Float32Array(this.cols.length * 2);
      cols.set(this.cols);
      this.cols = cols;
      const patches = new Uint16Array(this.patches.length * 2);
      patches.set(this.patches);
      this.patches = patches;
    }
    const e = matrix.elements;
    this.mats.set(e, this.n * 16);
    color.toArray(this.cols, this.n * 3);
    const px = Math.min(PATCH_N - 1, Math.max(0, Math.floor(e[12] / PATCH)));
    const pz = Math.min(PATCH_N - 1, Math.max(0, Math.floor(e[14] / PATCH)));
    this.patches[this.n] = pz * PATCH_N + px;
    this.n++;
  }

  end(): void {
    this.dirty = true;
  }

  /**
   * Hand over what is now in sight - only when that, or the contents, have changed. `version` counts the
   * changes to which patches are in sight; `moved` says the camera is not where it was a frame ago.
   */
  show(bits: Uint8Array, version: number, view: THREE.Frustum, eye: THREE.Vector3, moved: boolean): void {
    const fresh = this.dirty;
    const patched = fresh || version !== this.seen;
    this.dirty = false;
    this.seen = version;
    const caster = this.caster;
    if (this.exact) {
      if (patched && caster) {
        caster.begin();
        for (let i = 0; i < this.n; i++) if (bits[this.patches[i]] & SHADOWED) caster.pushFrom(this.mats, this.cols, i);
        caster.end();
      }
      if (!fresh && !moved) return;
      const shown = this.shown;
      const distant = this.distant;
      const ball = this.ball;
      const half = this.top / 2;
      const m = this.mats;
      shown.begin();
      if (distant) distant.begin();
      for (let i = 0; i < this.n; i++) {
        const o = i * 16;
        ball.center.set(m[o + 12], m[o + 13] + half, m[o + 14]);
        if (!view.intersectsSphere(ball)) continue;
        (distant && ball.center.distanceToSquared(eye) > FAR_CUT * FAR_CUT ? distant : shown).pushFrom(m, this.cols, i);
      }
      shown.end();
      if (distant) distant.end();
      return;
    }
    if (!patched) return;
    const shown = this.shown;
    shown.begin();
    if (caster) caster.begin();
    for (let i = 0; i < this.n; i++) {
      const b = bits[this.patches[i]];
      if (b === 0) continue;
      // What throws its own shadow from inside the shadow box is seen there too.
      if (caster && b & SHADOWED) caster.pushFrom(this.mats, this.cols, i);
      else if (b & SEEN) shown.pushFrom(this.mats, this.cols, i);
    }
    shown.end();
    if (caster) caster.end();
  }
}

const WHITE = new THREE.Color(1, 1, 1);
const Z_AXIS = new THREE.Vector3(0, 0, 1);
const Y_AXIS = new THREE.Vector3(0, 1, 0);
const CHUNK_TINT = [PAL.stone, PAL.wood, PAL.ore, PAL.tar, PAL.dirt, PAL.brim];
/** What a fallen rock is tinted by, on its own pale stone: grey for a boulder, rust for ore, yellow for brimglass (indexed like CHUNK_TINT). */
const ROCK_TINT: Record<number, THREE.Color> = { 0: new THREE.Color(0.86, 0.86, 0.85), 2: new THREE.Color(0.95, 0.62, 0.5), 5: new THREE.Color(1.0, 0.86, 0.38) };
/** What a loose block is drawn as once it has come down: built of stone, or of timber. */
const STONE_BUILT = new Set<number>([BT.Stone, BT.Long, BT.Corner, BT.Pillar, BT.Stairs, BT.StairStone, BT.SideStairs, BT.Winder, BT.Furnace, BT.Ward, BT.Relay, BT.Spark, BT.Mend]);
for (let t = BT.Loop; t <= BT.Bollard; t++) STONE_BUILT.add(t);
for (let t = BT.ParapetV; t <= BT.ChannelEnd; t++) STONE_BUILT.add(t);
/** The paint on the kerb of a stockpile kept for one material: one colour each, told apart from above. */
const KERB: Record<ResKind, number> = {
  logs: 0x7a5033, wood: 0xe9c98a, stone: 0xbfc4ca, ore: 0xb24a32, iron: 0x4f7fb5, flax: 0x8fb24a, rope: 0xd9903a, brim: 0xe8d23a, parts: 0x7a6fa8, gravel: 0x8d857a,
  // The lamps share the light's own pale blue-green, one shade each; a rack shows the colour of the trade it arms.
  relay: 0x9fe3d2, sear: 0x6fcfc0, spark: 0x58b4d8, mend: 0xf0a9b8, kindle: 0xc9a2ee,
  halberd: TRADE.halberdier, sword: TRADE.knight, crossbow: TRADE.arbalist, bow: TRADE.archer,
};
/** The cloth on a rack that is kept for nothing in particular. */
const FLAG_PLAIN = 0xd8d2c0;
/** Lamps with no front: each is turned a little, so a row of them is not a row of copies. */
const TURNED = new Set<number>([BT.Keg, BT.Spikes, BT.Brazier, BT.Ward, BT.Relay, BT.Spark, BT.Mend, BT.Kindler]);
const DX4 = [1, 0, -1, 0];
const DZ4 = [0, 1, 0, -1];
const PLAN_BLUE = new THREE.Color(0.5, 0.78, 1.0);
const QUARTER = Math.PI / 2;
/** How high above its foot a lamp's light sits: where its thread of light starts and ends. */
const LAMP_LIFT: Partial<Record<BT, number>> = { [BT.Relay]: 1.66, [BT.Ward]: 1.25, [BT.Spark]: 0.8, [BT.Mend]: 0.75, [BT.Kindler]: 0.8 };
/** A stockpile is turned by quarters; its kerb and what lies on it turn with it. */
const pileTurn = (seed: number): number => (Math.floor(seed * 64) & 3) * QUARTER;
/** The middle of a piece's foot. */
const midOf = (b: Block): [number, number] => {
  const [ex, , ez] = extent(b.type, b.dir);
  return [b.x + ex / 2, b.z + ez / 2];
};
/**
 * How a piece that is set down whole is turned: a long flight the way it climbs; a door or a gate
 * along its wall; a workshop the way its keeper faced it (one of four); a lamp any way; a pallet by
 * quarters, so that it still sits square on its cells.
 */
/** How full one of a furnace's bins looks: 0 empty, then a level for every load in it, up to four. */
const hopperLevel = (n: number | undefined): number => (!n || n <= 0 ? 0 : Math.max(1, Math.min(4, Math.ceil(n / LOAD))));

export const turnOf = (type: BT, dir: number, seed: number): number =>
  type === BT.StairStone || type === BT.SideStairs || type === BT.WoodStairs ? -(dir & 3) * QUARTER
    : isGate(type) || type === BT.Long ? (dir & 1 ? QUARTER : 0)
      : TURNS_FLAT.includes(type) ? (dir & 1 ? QUARTER : 0) + (dir & 2 ? Math.PI : 0)
        : TURNED.has(type) ? seed * Math.PI * 2 : type === BT.Depot ? pileTurn(seed) : 0;
const deviceTurn = (b: Block): number => turnOf(b.type, b.dir, b.seed);

/**
 * A piece shown whole and see-through - a blueprint, or the placing cursor. It is drawn twice: first
 * only where it is (nothing is seen of that), then its colour on the nearest of its faces. So it reads
 * as one thing standing there, and not as every part of it through every other.
 */
class Whole {
  private readonly mask: Pool;
  private readonly tint: Pool;

  constructor(geo: THREE.BufferGeometry, maskMat: THREE.Material, tintMat: THREE.Material, order: number, parent: THREE.Object3D) {
    this.mask = new Pool(geo, maskMat, 4, parent, false);
    this.tint = new Pool(geo, tintMat, 4, parent, false);
    this.mask.mesh.renderOrder = order - 0.2;
    this.tint.mesh.renderOrder = order - 0.1;
  }

  begin(): void {
    this.mask.begin();
    this.tint.begin();
  }

  push(matrix: THREE.Matrix4, color: THREE.Color): void {
    this.mask.push(matrix);
    this.tint.push(matrix, color);
  }

  end(): void {
    this.mask.end();
    this.tint.end();
  }
}

/**
 * The placing cursor's material: one colour, a little lighter or darker by which way each face
 * looks - the same by day and by night - so that the shape of what is about to be set down can be read.
 */
function cursorMaterial(): THREE.MeshBasicMaterial {
  const mat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.4, depthWrite: false, fog: false });
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying float vFace;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vec3 faceN = normal;
        #ifdef USE_INSTANCING
          faceN = mat3(instanceMatrix) * faceN;
        #endif
        vFace = 0.64 + 0.36 * dot(normalize(mat3(modelMatrix) * faceN), vec3(0.38, 0.84, 0.38));`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vFace;')
      .replace('#include <color_fragment>', '#include <color_fragment>\n  diffuseColor.rgb *= vFace;');
  };
  return mat;
}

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
  /** Set when the piece fills more than this one cell: how many cells along x, up and along z, from this corner. */
  box?: readonly [number, number, number];
  /** Set when the cell is a shaped stone: which, and the way it is turned. */
  shaped?: BT;
  turn?: number;
  /** Set when a piece that is set down whole stands here (its lowest corner): which; `turn` is its `dir`. */
  whole?: BT;
}

/** The shaped stones, in the order of their numbers. */
const SHAPED: readonly BT[] = [
  ...Array.from({ length: BT.Bollard - BT.Loop + 1 }, (_, i) => (BT.Loop + i) as BT),
  ...Array.from({ length: BT.RoofCap - BT.ParapetV + 1 }, (_, i) => (BT.ParapetV + i) as BT),
];
/** A whole piece that comes in two hands is kept as two shapes: which one this is. */
const handOf = (type: BT, dir: number): number => (type === BT.SideStairs && dir & 4 ? 1 : 0);
/**
 * How a shaped stone is turned and where its middle is. The models face +z; `dir` names the side
 * the face is turned to. The long bay stone lies over two cells: `dir` & 1 says along which axis,
 * `dir` & 2 that its curve faces the other way.
 */
function shapedPose(type: BT, x: number, y: number, z: number, dir: number, p: THREE.Vector3): number {
  if (type === BT.LongBay) {
    const turned = (dir & 1) === 1;
    p.set(x + (turned ? 0.5 : 1), y + 0.5, z + (turned ? 1 : 0.5));
    return (turned ? QUARTER : 0) + (dir & 2 ? Math.PI : 0);
  }
  p.set(x + 0.5, y + 0.5, z + 0.5);
  return (1 - (dir & 3)) * QUARTER;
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
  /** The middle of the cells the gate (or the door) fills. */
  x: number;
  y: number;
  z: number;
  /** It lies along z (else along x). */
  turned: boolean;
  tone: number;
  /** Hard hit: one of its doors hangs broken. */
  hurt: boolean;
  /** 0: the timber gate; 1: the reinforced gate; 2: a plank door, with its one leaf. */
  kind: number;
}

/** Everything in the world that is not terrain and not a unit. */
export class WorldView {
  readonly group = new THREE.Group();
  blocksDirty = true;
  nodesDirty = true;
  digDirty = true;

  private readonly stone: Pool[];
  private readonly timber: Pool[];
  private readonly longs: Pool[];
  /** Gates and doors, by kind (see GateCell): the frame of each, and its leaf whole and broken. */
  private readonly gateFrames: Pool[];
  private readonly gateLeaves: Pool[][];
  private readonly bpLong: Pool;
  /** Pieces that are set down whole, as blueprints and under the cursor: one shape each, made when first wanted. */
  private readonly bpWhole = new Map<number, Whole>();
  private readonly ghostWhole = new Map<number, Whole>();
  private readonly maskMat = new THREE.MeshBasicMaterial({ colorWrite: false, transparent: true });
  private readonly bpWholeMat: THREE.Material;
  private readonly ghostWholeMat: THREE.Material;
  private readonly stairs: Pool[];
  /** The long flights, two cells wide: whole, broken. */
  private readonly stairStones: Pool[];
  private readonly sideStairs: Pool[];
  private readonly woodStairs: Pool[];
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
  /** The shaped stones: whole and broken of each, and their plain shapes for plans and for the cursor. */
  private readonly masonry = new Map<number, Pool[]>();
  private readonly bpMasonry = new Map<number, Pool>();
  private readonly ghostMasonry = new Map<number, Pool>();
  /** A fence where three runs meet, and where four do (see fenceForm): whole and broken, and their plain shapes for plans and for the cursor. */
  private readonly fenceJoin: Pool[][];
  private readonly bpFenceJoin: Pool[];
  private readonly ghostFenceJoin: Pool[];
  private readonly ghostCorner: Pool;
  private readonly ghostPillar: Pool;
  private readonly ghostWinder: Pool[];
  private readonly kerbs: Pool;
  private readonly flags: Pool;
  private readonly looseHeaps = new Map<string, Pool>();
  private looseDirty = true;
  private readonly devices = new Map<number, THREE.Group>();
  private readonly trees: Field[];
  /** Logs lying about: each one a body of its own. */
  private readonly logs: Pool;
  private readonly rocks: Field[];
  private readonly ores: Field;
  private readonly vents: Field;
  private readonly flax: Field[];
  private readonly oreLumps: Field;
  private readonly brimLumps: Field;
  private readonly tufts: Field[];
  private readonly pebbles: Field;
  private readonly debrisStone: Pool;
  private readonly debrisWood: Pool;
  private readonly shards: Pool;
  private readonly boulders: Pool;
  /** Boulders that lost their footing, and the pieces they broke into. */
  private readonly fallen: Pool;
  private readonly shafts: Pool;
  private readonly tars: Pool;
  private readonly motes: Pool;
  /** The fallen who wait by the lamp, and the marks over what the keeper pointed at. */
  private readonly wisps: Pool;
  private readonly pegs: Pool;
  /** The place of work to show lit (the one the pointer is over in the Work panel), or 0. */
  hotArea = 0;
  private readonly marks: Pool;
  private readonly digs: Pool;
  private readonly bores: Pool;
  private readonly spans: Pool[];
  private readonly rails: Pool;
  /** The ropes a bridge hangs from, and where they are made fast on their posts. */
  private readonly ropeLines: Pool;
  private readonly cleats: Pool;
  private ropeSeen = -1;
  /** The brackets under lamps that hang on a wall. */
  private readonly brackets: Pool;
  private readonly heaps = new Map<string, Pool>();
  /** The pit ladders that stand, by how many cells they climb; and the ghost of one that is planned but has no pit yet. */
  private readonly ladders = new Map<number, Pool>();
  private ladderGhost: Pool | null = null;
  private laddersDirty = true;
  /** What the furnaces hold: ore and brimglass in their bins, bars on their plates. */
  private readonly furnaceGoods = new Map<string, Pool>();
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
  /** Everything that stands still all over the island, and which patches of ground are in sight (see cull). */
  private readonly fields: Field[] = [];
  private readonly patchBits = new Uint8Array(PATCH_N * PATCH_N);
  private readonly patchLo = new Float32Array(PATCH_N * PATCH_N);
  private readonly patchHi = new Float32Array(PATCH_N * PATCH_N);
  private readonly patchBox = new THREE.Box3();
  private sightVersion = 0;
  private cullTick = 0;
  private patchesStale = true;
  private unshadowed = false;
  private fieldReach = 1;
  private fieldTop = 1;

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
    this.stairStones = [stairStone(0), stairStone(1)].map((geo) => new Pool(geo, art, 16, g));
    this.sideStairs = [sideStairs(1, 0), sideStairs(-1, 0), sideStairs(1, 1), sideStairs(-1, 1)].map((geo) => new Pool(geo, art, 8, g));
    this.woodStairs = [woodStairs(0), woodStairs(1)].map((geo) => new Pool(geo, art, 16, g));
    this.corners = [cornerBlock(0), cornerBlock(1)].map((geo) => new Pool(geo, art, 32, g));
    this.pillars = [0, 1, 2, 3, 0, 1, 2, 3].map((piece, i) => new Pool(pillarBlock(piece, i < 4 ? 0 : 1), art, i < 4 ? 32 : 8, g));
    this.winders = [winderBlock(1, 0), winderBlock(-1, 0), winderBlock(1, 1), winderBlock(-1, 1)].map((geo) => new Pool(geo, art, 16, g));
    this.kerbs = new Pool(pileKerb(), art, 32, g);
    this.flags = new Pool(rackFlag(), art, 16, g);
    this.spans = [spanBlock(0), spanBlock(1)].map((geo, i) => new Pool(geo, art, i ? 8 : 32, g));
    this.rails = new Pool(spanRail(), art, 64, g);
    this.ropeLines = new Pool(ropeLine(), art, 128, g);
    this.cleats = new Pool(ropeCleat(), art, 16, g);
    this.brackets = new Pool(lampBracket(), art, 16, g);
    this.longs = [longStone(0), longStone(1)].map((geo, i) => new Pool(geo, art, i ? 32 : 256, g));
    this.gateFrames = [gateFrame(0), gateFrame(1), doorFrame()].map((geo) => new Pool(geo, art, 8, g));
    this.gateLeaves = [[gateLeaf(0, 0), gateLeaf(1, 0)], [gateLeaf(0, 1), gateLeaf(1, 1)], [doorLeaf(0), doorLeaf(1)]].map((pair) => pair.map((geo) => new Pool(geo, art, 8, g)));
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
    this.bpLong = new Pool(planLong(), bpMat, 64, g, false);
    this.bpLong.mesh.renderOrder = 6;
    // (Drawn after its own unseen first pass, a hair nearer, so that the two never fight.)
    this.bpWholeMat = bpMat.clone();
    Object.assign(this.bpWholeMat, { polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 });
    this.bpWinder = planTurn.map((geo) => new Pool(geo, bpMat, 8, g, false));
    for (const pool of [this.bpCorner, this.bpPillar, ...this.bpWinder]) pool.mesh.renderOrder = 6;
    const planShaped = new Map<number, THREE.BufferGeometry>();
    for (const type of SHAPED) {
      this.masonry.set(type, [new Pool(masonryBlock(type, 0), art, 16, g), new Pool(masonryBlock(type, 1), art, 4, g)]);
      const plain = planMasonry(type);
      planShaped.set(type, plain);
      const bp = new Pool(plain, bpMat, 8, g, false);
      bp.mesh.renderOrder = 6;
      this.bpMasonry.set(type, bp);
    }
    // A fence joins the fences beside it: where three runs meet, and four, it has a shape of its own.
    const FENCE_JOINS = [7, 15];
    const planJoin = FENCE_JOINS.map((sides) => planMasonry(BT.Fence, sides));
    this.fenceJoin = FENCE_JOINS.map((sides) => [new Pool(masonryBlock(BT.Fence, 0, sides), art, 8, g), new Pool(masonryBlock(BT.Fence, 1, sides), art, 4, g)]);
    this.bpFenceJoin = planJoin.map((geo) => new Pool(geo, bpMat, 8, g, false));
    for (const pool of this.bpFenceJoin) pool.mesh.renderOrder = 6;
    const treeGeo = [pine(0), pine(1), rowan()];
    // (A tree is drawn at up to 1.1 of its size, and a fifth taller again.)
    const treeShade = [pineShade(0), pineShade(1), rowanShade()];
    const treeFar = [pineFar(0), pineFar(1), rowanFar()];
    this.trees = treeGeo.map((geo, i) => this.field(geo, windy, 128, { shade: treeShade[i], distant: treeFar[i], grown: 1.25 }));
    this.logs = new Pool(logPiece(), art, 64, g);
    this.rocks = [rock(0), rock(1), rock(2)].map((geo) => this.field(geo, art, 32));
    this.ores = this.field(oreRock(), art, 32);
    this.vents = this.field(vent(), art, 16);
    this.flax = [flaxPlant(0), flaxPlant(1), flaxPlant(2)].map((geo) => this.field(geo, reedy, 32));
    this.oreLumps = this.field(oreLumps(), art, 64, { shadows: false });
    this.brimLumps = this.field(brimCrystals(), art, 32, { shadows: false });
    this.tufts = [tuft(0), tuft(1), tuft(2)].map((geo) => this.field(geo, grassy, 256, { shadows: false }));
    this.pebbles = this.field(pebbles(), art, 128, { shadows: false });
    this.debrisStone = new Pool(stoneBroken(1), art, 256, g);
    this.debrisWood = new Pool(timberBlock(1), art, 128, g);
    this.shards = new Pool(shard(5), art, 512, g);
    this.boulders = new Pool(shotStone(), art, 32, g);
    this.fallen = new Pool(fallenRock(), art, 48, g);
    this.shafts = new Pool(arrow(), art, 128, g, false);
    this.tars = new Pool(tarBall(), art, 32, g, false);
    this.motes = new Pool(sparkMote(), art, 32, g, false);
    this.wisps = new Pool(spiritWisp(), art, 32, g, false);
    this.marks = new Pool(orderMark(), art, 16, g, false);
    this.pegs = new Pool(areaPeg(), art, 256, g, false);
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
    const ghostMat = cursorMaterial();
    this.ghostWholeMat = cursorMaterial();
    Object.assign(this.ghostWholeMat, { opacity: 0.55, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 });
    this.ghost = new Pool(plan, ghostMat, 256, g, false);
    this.ghost.mesh.renderOrder = 7;
    this.ghostStairs = new Pool(planFlight, ghostMat, 64, g, false);
    this.ghostStairs.mesh.renderOrder = 7;
    this.ghostCorner = new Pool(planRound, ghostMat, 32, g, false);
    this.ghostPillar = new Pool(planPost, ghostMat, 32, g, false);
    this.ghostWinder = planTurn.map((geo) => new Pool(geo, ghostMat, 4, g, false));
    for (const pool of [this.ghostCorner, this.ghostPillar, ...this.ghostWinder]) pool.mesh.renderOrder = 7;
    for (const type of SHAPED) {
      const ghost = new Pool(planShaped.get(type)!, ghostMat, 8, g, false);
      ghost.mesh.renderOrder = 7;
      this.ghostMasonry.set(type, ghost);
    }
    this.ghostFenceJoin = planJoin.map((geo) => new Pool(geo, ghostMat, 8, g, false));
    for (const pool of this.ghostFenceJoin) pool.mesh.renderOrder = 7;

    this.beacon = beaconObject();
    const b = game.world.beacon;
    // The model was made two cells square: it stands twice that, a house for a crew two cells tall.
    this.beacon.position.set(b.x + BEACON.half, b.y, b.z + BEACON.half);
    this.beacon.scale.setScalar(BEACON.size / 2);
    // (Until the keeper has chosen its place it stands nowhere.)
    this.beacon.visible = game.world.founded;
    g.add(this.beacon);
    this.lamp = this.beacon.getObjectByName('lamp') as THREE.Mesh;
    this.beams = this.beacon.getObjectByName('beams') as THREE.Mesh;
    this.beaconLight.position.set(b.x + BEACON.half, b.y + BEACON.lamp, b.z + BEACON.half);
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

  /**
   * The pit ladders: one for every column that has one, as tall as the wall it leans on. Where the
   * pit is not two cells deep yet the ladder is only planned, and shows as the ghost of a short one.
   */
  private rebuildLadders(): void {
    const w = this.game.world;
    const m = this.m;
    const used = new Set<Pool>();
    if (!this.ladderGhost) {
      this.ladderGhost = new Pool(ladder(2), this.bpWholeMat, 4, this.group, false);
      this.ladderGhost.mesh.renderOrder = 6;
    }
    this.ladderGhost.begin();
    for (const c of w.ladderSet) {
      const v = w.ladder[c];
      if (!v) continue;
      const d = v - 1;
      const x = c % MAP, z = (c - x) / MAP;
      const y = w.terrain.h[c];
      const nx = x + DIR4X[d], nz = z + DIR4Z[d];
      const rise = nx < 0 || nz < 0 || nx >= MAP || nz >= MAP ? 0 : w.terrain.h[nz * MAP + nx] - y;
      m.compose(this.p.set(x + 0.5, y, z + 0.5), this.q.setFromAxisAngle(Y_AXIS, -d * QUARTER), this.s.set(1, 1, 1));
      if (rise < 2) {
        this.ladderGhost.push(m, this.c.copy(PLAN_BLUE).lerp(WHITE, 0.45));
        continue;
      }
      const n = Math.min(LADDER.most, rise);
      let pool = this.ladders.get(n);
      if (!pool) {
        pool = new Pool(ladder(n), this.heapMat, 4, this.group);
        this.ladders.set(n, pool);
      }
      if (!used.has(pool)) {
        used.add(pool);
        pool.begin();
      }
      pool.push(m, WHITE);
    }
    this.ladderGhost.end();
    for (const pool of this.ladders.values()) {
      if (!used.has(pool)) pool.begin();
      pool.end();
    }
  }

  /** What a furnace holds, by what and how much ("o2": ore, two loads; "i5": five bars); made the first time it is needed. */
  private furnacePool(key: string): Pool {
    let pool = this.furnaceGoods.get(key);
    if (!pool) {
      const n = Number(key.slice(1));
      pool = new Pool(key[0] === 'i' ? furnaceBars(n) : furnaceStock(key[0] === 'o' ? 'ore' : 'brim', n), this.heapMat, 2, this.group);
      this.furnaceGoods.set(key, pool);
    }
    return pool;
  }

  /** The heap for one material at one size; made the first time it is needed. */
  private heap(kind: Mat, level: number): Pool {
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
      const key = `${h.kind}${lyingLevel(h.kind, h.n)}`;
      let pool = this.looseHeaps.get(key);
      if (!pool) {
        pool = new Pool(lyingGoods(h.kind, lyingLevel(h.kind, h.n)), this.heapMat, 8, this.group);
        this.looseHeaps.set(key, pool);
      }
      if (!used.has(pool)) {
        used.add(pool);
        pool.begin();
      }
      // Two kinds may share a cell: each lies a little to its own side of it.
      const off = h.seed * Math.PI * 2;
      const hx = h.x + 0.5 + Math.cos(off) * 0.12, hz = h.z + 0.5 + Math.sin(off) * 0.12;
      // Lying on the ground itself, it lies on the slope of it.
      const up = h.y === w.terrain.h[h.z * MAP + h.x] ? w.terrain.liftAt(hx, hz) : 0;
      m.compose(this.p.set(hx, h.y + up, hz), this.q.setFromAxisAngle(Y_AXIS, h.seed * 6.283), this.s.set(1, 1, 1));
      pool.push(m, WHITE);
    }
    for (const pool of this.looseHeaps.values()) {
      if (!used.has(pool)) pool.begin();
      pool.end();
    }
  }

  /**
   * What the stores hold, and what waits where it was carried to: a stack on every stockpile that
   * holds something, weapons on the racks, and a small heap of each material that has been brought
   * to a building site or a workshop and not yet used.
   */
  private rebuildStores(): void {
    const game = this.game;
    const w = game.world;
    const m = this.m;
    const used = new Set<Pool>();
    const use = (pool: Pool): Pool => {
      if (!used.has(pool)) {
        used.add(pool);
        pool.begin();
      }
      return pool;
    };
    // A painted kerb round every stockpile that is kept for one kind of thing, built or still planned;
    // a strip of cloth on every rack, in the colour of the trade it arms.
    this.kerbs.begin();
    this.flags.begin();
    for (const b of w.blocks) {
      if (!b) continue;
      if (b.type === BT.Depot && b.want) {
        m.compose(this.p.set(b.x + 1, b.y, b.z + 1), this.q.setFromAxisAngle(Y_AXIS, pileTurn(b.seed)), this.s.set(1, 1, 1));
        this.c.setHex(KERB[b.want]);
        if (!b.built) this.c.lerp(PLAN_BLUE, 0.35);
        this.kerbs.push(m, this.c);
      } else if (b.type === BT.Rack && b.built) {
        const [mx, mz] = midOf(b);
        m.compose(this.p.set(mx, b.y, mz), this.q.setFromAxisAngle(Y_AXIS, deviceTurn(b)), this.s.setScalar(WORK_SIZE[BT.Rack] ?? 1));
        const kind = b.want ?? (b.stock > 0 ? b.store : null);
        this.flags.push(m, this.c.setHex(kind ? KERB[kind] : FLAG_PLAIN));
      }
      // What has been carried here and waits: beside a workshop, or in the place of the block to be.
      // (A furnace that stands keeps its ore and brimglass in its own bins: see below.)
      if (b.got && !(b.built && b.type === BT.Furnace)) {
        let i = 0;
        for (const k in b.got) {
          const kind = k as ResKind;
          const n = b.got[kind] ?? 0;
          if (n <= 0 || !isMat(kind)) continue;
          const a = b.seed * 6.283 + i * 2.1;
          const size = b.built ? 0.42 : 0.5;
          const off = b.built ? 0.3 : i === 0 ? 0 : 0.2;
          const [mx, mz] = midOf(b);
          m.compose(this.p.set(mx + Math.cos(a) * off, b.y, mz + Math.sin(a) * off), this.q.setFromAxisAngle(Y_AXIS, a), this.s.set(size, size, size));
          use(this.heap(kind, fillLevel(n, 6))).push(m, WHITE);
          i++;
        }
      }
    }
    this.kerbs.end();
    this.flags.end();
    // What stands on each stockpile and hangs on each rack: piece for piece where it can be counted.
    for (const id of w.depots) {
      const b = w.blocks[id];
      if (!b || b.stock <= 0 || !b.store) continue;
      const level = keptLevel(b.store, b.stock);
      const key = `${b.store}${level}`;
      let pool = this.piles.get(key);
      if (!pool) {
        pool = new Pool(keptGoods(b.store, level), this.heapMat, 4, this.group);
        this.piles.set(key, pool);
      }
      const [mx, mz] = midOf(b);
      m.compose(this.p.set(mx, b.y, mz), this.q.setFromAxisAngle(Y_AXIS, deviceTurn(b)), this.s.setScalar(b.type === BT.Rack ? (WORK_SIZE[BT.Rack] ?? 1) : 1));
      use(pool).push(m, WHITE);
    }
    // A furnace: ore in the bin on one side of its plate, brimglass in the other - a load to each
    // level - and the bars it has made on the plate itself, piece for piece.
    for (const id of w.furnaces) {
      const b = w.blocks[id];
      if (!b || !b.built) continue;
      const [mx, mz] = midOf(b);
      m.compose(this.p.set(mx, b.y, mz), this.q.setFromAxisAngle(Y_AXIS, deviceTurn(b)), this.s.setScalar(WORK_SIZE[BT.Furnace] ?? 1));
      const ore = hopperLevel(b.got?.ore), brim = hopperLevel(b.got?.brim);
      if (ore) use(this.furnacePool(`o${ore}`)).push(m, WHITE);
      if (brim) use(this.furnacePool(`b${brim}`)).push(m, WHITE);
      if (b.stock > 0) use(this.furnacePool(`i${Math.min(FURNACE.plate, b.stock)}`)).push(m, WHITE);
    }
    for (const pool of [...this.heaps.values(), ...this.piles.values(), ...this.furnaceGoods.values()]) {
      if (!used.has(pool)) pool.begin();
      pool.end();
    }
    this.storeSig = this.storeSignature();
  }

  /** Everything the picture of the stores depends on, as one string: when it changes, they are drawn again. */
  private storeSignature(): string {
    const w = this.game.world;
    let sig = '';
    for (const b of w.blocks) {
      if (!b) continue;
      if (b.type === BT.Depot && b.want) sig += `k${b.id}${b.want}${b.built ? 1 : 0};`;
      else if (b.type === BT.Rack && b.built) sig += `r${b.id}${b.want ?? b.store ?? ''};`;
      if (b.built && b.type === BT.Furnace) sig += `f${b.id}:${hopperLevel(b.got?.ore)}${hopperLevel(b.got?.brim)}${b.stock};`;
      else if (b.got) {
        for (const k in b.got) {
          const n = b.got[k as ResKind] ?? 0;
          if (n > 0) sig += `g${b.id}${k}${fillLevel(n, 6)}${b.built ? 1 : 0};`;
        }
      }
    }
    for (const id of w.depots) {
      const b = w.blocks[id];
      if (!b || b.stock <= 0 || !b.store) continue;
      sig += `${id}:${b.store}${keptLevel(b.store, b.stock)};`;
    }
    return sig;
  }

  /** Would the stores look different from what is drawn? Cheap enough to ask a few times a second. */
  private storesChanged(): boolean {
    return this.storeSignature() !== this.storeSig;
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
    if (!b || this.devices.has(id) || isStairs(b.type)) return;
    const o = deviceObject(b.type);
    // A stockpile stands on two cells by two: its model's origin is the middle of them.
    const [mx, mz] = midOf(b);
    o.position.set(mx, b.y, mz);
    o.rotation.y = deviceTurn(b);
    this.group.add(o);
    this.devices.set(id, o);
  }

  /**
   * The beacon as it would stand with the corner of its foot at (x, z) on ground of the height `y`:
   * a pale shape of it, warm where it may stand and red where it may not. Null takes it away.
   */
  setSite(site: { x: number; z: number; y: number; ok: boolean } | null): void {
    if (!site) {
      if (this.siteGhost) this.siteGhost.visible = false;
      return;
    }
    if (!this.siteGhost) {
      this.siteGhost = beaconObject();
      this.siteGhost.scale.setScalar(BEACON.size / 2);
      this.siteGhost.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh) return;
        // The beams and the glow of the lamp are for a beacon that burns.
        if (o.name === 'beams') {
          o.visible = false;
          return;
        }
        mesh.material = this.siteMat;
        mesh.castShadow = false;
        mesh.receiveShadow = false;
        mesh.renderOrder = 9;
      });
      this.group.add(this.siteGhost);
    }
    this.siteGhost.visible = true;
    this.siteGhost.position.set(site.x + BEACON.half, site.y, site.z + BEACON.half);
    this.siteMat.color.setHex(site.ok ? 0xffd9a0 : 0xff5a4a);
    this.siteMat.opacity = site.ok ? 0.62 : 0.4;
  }
  private siteGhost: THREE.Group | null = null;
  private readonly siteMat = new THREE.MeshBasicMaterial({ color: 0xffd9a0, transparent: true, opacity: 0.62, depthWrite: false });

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
      case 'founded': {
        // The keeper has set the beacon down: there it stands, and the grass makes way for its foot.
        const b = this.game.world.beacon;
        this.beacon.position.set(b.x + BEACON.half, b.y, b.z + BEACON.half);
        this.beaconLight.position.set(b.x + BEACON.half, b.y + BEACON.lamp, b.z + BEACON.half);
        this.beacon.visible = true;
        this.turfVersion = -1;
        this.setSite(null);
        break;
      }
      case 'digMark':
      case 'boreMark':
      case 'terrain':
        this.digDirty = true;
        this.laddersDirty = true;
        break;
      case 'ladder':
        this.laddersDirty = true;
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
    const shaped = [flights, this.ghostCorner, this.ghostPillar, ...this.ghostWinder, ...this.ghostMasonry.values(), ...this.ghostFenceJoin];
    pool.begin();
    for (const sp of shaped) sp.begin();
    for (const sp of this.ghostWhole.values()) sp.begin();
    const m = this.m;
    // Fences being laid out join each other, and those that stand or are planned already.
    const w = this.game.world;
    let laid: Set<number> | null = null;
    for (const cell of cells) if (cell.shaped !== undefined && isFence(cell.shaped) && w.inGrid(cell.x, cell.y, cell.z)) (laid ??= new Set()).add(idx(cell.x, cell.y, cell.z));
    const fenceThere = (x: number, y: number, z: number): boolean => {
      if (!w.inGrid(x, y, z)) return false;
      if (laid!.has(idx(x, y, z))) return true;
      const n = w.blockAt(x, y, z);
      return !!n && isFence(n.type);
    };
    for (const cell of cells) {
      const c = this.c.setHex(cell.ok ? okColor : badColor);
      if (cell.whole !== undefined) {
        // The thing itself, as it will stand.
        const [ex, , ez] = extent(cell.whole, cell.turn ?? 0);
        m.compose(this.p.set(cell.x + ex / 2, cell.y, cell.z + ez / 2), this.q.setFromAxisAngle(Y_AXIS, turnOf(cell.whole, cell.turn ?? 0, 0)), this.s.set(1, 1, 1));
        this.wholeOf(this.ghostWhole, cell.whole, this.ghostWholeMat, 7, handOf(cell.whole, cell.turn ?? 0)).push(m, c);
        continue;
      }
      if (cell.shaped !== undefined) {
        let angle = shapedPose(cell.shaped, cell.x, cell.y, cell.z, cell.turn ?? 0, this.p);
        let shape = this.ghostMasonry.get(cell.shaped)!;
        if (laid && isFence(cell.shaped)) {
          const [form, quarters] = fenceForm(fenceSides(cell.shaped, cell.turn ?? 0, cell.x, cell.y, cell.z, fenceThere));
          shape = form >= 2 ? this.ghostFenceJoin[form - 2] : this.ghostMasonry.get(form ? BT.FenceL : BT.Fence)!;
          angle = -quarters * QUARTER;
        }
        m.compose(this.p, this.q.setFromAxisAngle(Y_AXIS, angle), this.s.set(1.02, 1.02, 1.02));
        shape.push(m, c);
        continue;
      }
      // A piece with a shape of its own is shown as that shape, turned the way it will stand.
      const turn = cell.stair ?? (cell.winder !== undefined ? cell.winder & 3 : cell.corner);
      if (turn !== undefined || cell.thin) {
        m.compose(this.p.set(cell.x + 0.5, cell.y + 0.5, cell.z + 0.5), this.q.setFromAxisAngle(Y_AXIS, -(turn ?? 0) * QUARTER), this.s.set(1.02, 1.02, 1.02));
        const shape = cell.stair !== undefined ? flights : cell.winder !== undefined ? this.ghostWinder[cell.winder & 4 ? 0 : 1] : cell.corner !== undefined ? this.ghostCorner : this.ghostPillar;
        shape.push(m, c);
      } else if (cell.box) {
        const [bx, by, bz] = cell.box;
        m.makeScale(bx + 0.02, by + 0.02, bz + 0.02);
        m.setPosition(cell.x + bx * 0.5, cell.y + by * 0.5, cell.z + bz * 0.5);
        pool.push(m, c);
      } else {
        m.makeScale(1.02, 1.02, 1.02);
        m.setPosition(cell.x + 0.5, cell.y + 0.5, cell.z + 0.5);
        pool.push(m, c);
      }
    }
    pool.end();
    for (const sp of shaped) sp.end();
    for (const sp of this.ghostWhole.values()) sp.end();
  }

  /** The see-through shape of a piece that is set down whole, in one of the two sets (blueprints, cursor): made when first wanted. */
  private wholeOf(set: Map<number, Whole>, type: BT, mat: THREE.Material, order: number, hand = 0): Whole {
    const key = type + hand * 1000;
    let whole = set.get(key);
    if (!whole) {
      whole = new Whole(planShape(type, hand), this.maskMat, mat, order, this.group);
      whole.begin();
      set.set(key, whole);
    }
    return whole;
  }

  private rebuildBlocks(): void {
    const w = this.game.world;
    const m = this.m;
    const c = this.c;
    const q = this.q;
    const p = this.p;
    const s = this.s;
    const pools = [...this.stone, ...this.longs, ...this.timber, ...this.stairs, ...this.stairStones, ...this.sideStairs, ...this.woodStairs, ...this.corners, ...this.pillars, ...this.winders, ...this.spans, this.rails, ...this.gateFrames, this.brackets];
    for (const pair of this.masonry.values()) pools.push(...pair);
    for (const pair of this.fenceJoin) pools.push(...pair);
    for (const pool of pools) pool.begin();
    // A fence takes its shape from the fences beside it: a built one from those that stand, a planned one from those planned as well.
    const fenceBuilt = (x: number, y: number, z: number): boolean => {
      const n = w.blockAt(x, y, z);
      return !!n && n.built && isFence(n.type);
    };
    const fenceAny = (x: number, y: number, z: number): boolean => {
      const n = w.blockAt(x, y, z);
      return !!n && isFence(n.type);
    };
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
      } else if (isShaped(b.type)) {
        let angle = shapedPose(b.type, b.x, b.y, b.z, b.dir, p);
        let pair = this.masonry.get(b.type)!;
        if (isFence(b.type)) {
          const [form, quarters] = fenceForm(fenceSides(b.type, b.dir, b.x, b.y, b.z, fenceBuilt));
          pair = form >= 2 ? this.fenceJoin[form - 2] : this.masonry.get(form ? BT.FenceL : BT.Fence)!;
          angle = -quarters * QUARTER;
        }
        m.compose(p, q.setFromAxisAngle(Y_AXIS, angle), s);
        pair[health > 0.5 ? 0 : 1].push(m, c);
      } else if (b.type === BT.StairStone) {
        // A flight and a block over two cells: the model is centred on the middle of them, and climbs towards +x.
        const [ex, , ez] = extent(b.type, b.dir);
        m.compose(p.set(b.x + ex / 2, b.y + 0.5, b.z + ez / 2), q.setFromAxisAngle(Y_AXIS, -(b.dir & 3) * QUARTER), s);
        this.stairStones[health > 0.5 ? 0 : 1].push(m, c);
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
      } else if (b.type === BT.Long) {
        // One stone over two cells: the model lies along x, about the middle of them.
        const turned = (b.dir & 1) === 1;
        p.set(b.x + (turned ? 0.5 : 1), b.y + 0.5, b.z + (turned ? 1 : 0.5));
        m.compose(p, q.setFromAxisAngle(Y_AXIS, (turned ? QUARTER : 0) + (turns & 2 ? Math.PI : 0)), s);
        this.longs[health > 0.5 ? 0 : 1].push(m, c);
      } else if (isGate(b.type)) {
        // Two cells high and one or two wide, in one piece: the model is centred on the middle of its cells.
        const turned = (b.dir & 1) === 1;
        const kind = b.type === BT.Door ? 2 : b.type === BT.IronGate ? 1 : 0;
        const [ex, , ez] = extent(b.type, b.dir);
        const gx = b.x + ex / 2, gy = b.y + 1, gz = b.z + ez / 2;
        m.compose(p.set(gx, gy, gz), q.setFromAxisAngle(Y_AXIS, turned ? QUARTER : 0), s);
        this.gateFrames[kind].push(m, c);
        this.gates.push({ id, x: gx, y: gy, z: gz, turned, tone, hurt: health <= 0.5, kind });
      }
    }
    // A lamp that hangs on a wall: the bracket it stands on, turned to that wall.
    for (const id of w.devices) {
      const b = w.blocks[id]!;
      if (!b.built || !isLamp(b.type)) continue;
      const side = w.hungOn(b);
      if (side < 0) continue;
      m.compose(p.set(b.x + 0.5, b.y, b.z + 0.5), q.setFromAxisAngle(Y_AXIS, -side * QUARTER), s.set(1, 1, 1));
      this.brackets.push(m, WHITE);
    }
    // Flights of stairs: a device as far as the rules go, drawn like a block. The model climbs towards +x.
    for (const id of w.devices) {
      const b = w.blocks[id]!;
      if (!isStairs(b.type)) continue;
      const health = Math.max(0, b.hp / b.maxHp);
      const tone = (0.94 + b.seed * 0.12) * (0.8 + 0.2 * health);
      c.setRGB(tone, tone, tone);
      if (b.demolish) c.setRGB(c.r * 0.6 + 0.5, c.g * 0.45, c.b * 0.4);
      // Every model is entered at the -x edge; a corner stair's `dir` also says which hand it turns to, a walled one's which side its wall is on.
      m.compose(p.set(b.x + 0.5, b.y + 0.5, b.z + 0.5), q.setFromAxisAngle(Y_AXIS, -(b.dir & 3) * QUARTER), s.set(1, 1, 1));
      if (b.type === BT.Stairs) this.stairs[health > 0.5 ? 0 : 1].push(m, c);
      else if (b.type === BT.WoodStairs) this.woodStairs[health > 0.5 ? 0 : 1].push(m, c);
      else if (b.type === BT.SideStairs) this.sideStairs[(b.dir & 4 ? 1 : 0) + (health > 0.5 ? 0 : 2)].push(m, c);
      else this.winders[(b.dir & 4 ? 0 : 1) + (health > 0.5 ? 0 : 2)].push(m, c);
    }
    for (const pool of pools) pool.end();
    const bpShaped = [this.bpStairs, this.bpCorner, this.bpPillar, ...this.bpWinder, this.bpLong, ...this.bpMasonry.values(), ...this.bpFenceJoin];
    this.bpPool.begin();
    for (const pool of bpShaped) pool.begin();
    for (const whole of this.bpWhole.values()) whole.begin();
    const now = this.game.time;
    for (const id of w.blueprints) {
      const b = w.blocks[id]!;
      const bad = b.badUntil > now;
      if (setWhole(b.type)) {
        // A store, a workshop, an engine, a lamp, a door, a gate, a long flight, a span of deck: the thing itself, as it will stand.
        const [ex, , ez] = extent(b.type, b.dir);
        m.compose(p.set(b.x + ex / 2, b.y, b.z + ez / 2), q.setFromAxisAngle(Y_AXIS, deviceTurn(b)), s.set(1, 1, 1));
        if (bad) c.setRGB(1.0, 0.42, 0.34);
        // Where a lamp is to be carried to: the colour of its light, not of something to be built.
        else if (b.from) c.setRGB(1.0, 0.88, 0.52);
        else c.copy(STONE_BUILT.has(b.type) || b.type === BT.IronGate ? PAL.stone : PAL.wood).lerp(PLAN_BLUE, 0.5);
        this.wholeOf(this.bpWhole, b.type, this.bpWholeMat, 6, handOf(b.type, b.dir)).push(m, c);
        continue;
      }
      if (b.type === BT.Stairs || b.type === BT.Winder || b.type === BT.Corner || b.type === BT.Pillar) {
        const turn = b.type === BT.Pillar ? 0 : b.dir & 3;
        m.compose(p.set(b.x + 0.5, b.y + 0.5, b.z + 0.5), q.setFromAxisAngle(Y_AXIS, -turn * QUARTER), s.set(0.95, 0.95, 0.95));
        if (bad) c.setRGB(1.0, 0.42, 0.34);
        else c.copy(PAL.stone).lerp(PLAN_BLUE, 0.5);
        const pool = b.type === BT.Stairs ? this.bpStairs : b.type === BT.Corner ? this.bpCorner : b.type === BT.Pillar ? this.bpPillar : this.bpWinder[b.dir & 4 ? 0 : 1];
        pool.push(m, c);
        continue;
      }
      if (isShaped(b.type)) {
        let angle = shapedPose(b.type, b.x, b.y, b.z, b.dir, p);
        let plan = this.bpMasonry.get(b.type)!;
        if (isFence(b.type)) {
          const [form, quarters] = fenceForm(fenceSides(b.type, b.dir, b.x, b.y, b.z, fenceAny));
          plan = form >= 2 ? this.bpFenceJoin[form - 2] : this.bpMasonry.get(form ? BT.FenceL : BT.Fence)!;
          angle = -quarters * QUARTER;
        }
        m.compose(p, q.setFromAxisAngle(Y_AXIS, angle), s.set(0.95, 0.95, 0.95));
        if (bad) c.setRGB(1.0, 0.42, 0.34);
        else c.copy(isTimber(b.type) ? PAL.wood : PAL.stone).lerp(PLAN_BLUE, 0.5);
        plan.push(m, c);
        continue;
      }
      if (b.type === BT.Long) {
        // A piece of two cells is shown whole, the way it will lie.
        const turned = (b.dir & 1) === 1;
        m.compose(p.set(b.x + (turned ? 0.5 : 1), b.y + 0.5, b.z + (turned ? 1 : 0.5)), q.setFromAxisAngle(Y_AXIS, turned ? QUARTER : 0), s.set(0.96, 0.96, 0.96));
        if (bad) c.setRGB(1.0, 0.42, 0.34);
        else c.copy(PAL.stone).lerp(PLAN_BLUE, 0.5);
        this.bpLong.push(m, c);
        continue;
      }
      // What is left is a plain block of stone or timber, or earth to be tipped in: each fills its cell.
      m.makeScale(0.94, 0.94, 0.94);
      m.setPosition(b.x + 0.5, b.y + 0.5, b.z + 0.5);
      if (bad) c.setRGB(1.0, 0.42, 0.34);
      else if (b.type === BT.Earth) c.copy(PAL.dirt).lerp(PLAN_BLUE, 0.3);
      else c.copy(STONE_BUILT.has(b.type) ? PAL.stone : PAL.wood).lerp(PLAN_BLUE, 0.5);
      this.bpPool.push(m, c);
    }
    this.bpPool.end();
    for (const pool of bpShaped) pool.end();
    for (const whole of this.bpWhole.values()) whole.end();
  }

  /**
   * The ropes a bridge hangs from. Along each open side of the deck a main rope comes down from the
   * head of the post on that side, sagging to the height of the rail where the post's reach ends; at
   * every cell a hanger goes from it down to the deck. Where the ropes of two banks meet they are
   * joined. All of it follows from what the structure says hangs from which post.
   */
  private rebuildRopes(): void {
    const w = this.game.world;
    const t = w.terrain;
    const m = this.m, q = this.q, v = this.v;
    this.ropeLines.begin();
    this.cleats.begin();
    const seg = (ax: number, ay: number, az: number, bx: number, by: number, bz: number): void => {
      const dx = bx - ax, dy = by - ay, dz = bz - az;
      const len = Math.hypot(dx, dy, dz);
      if (len < 0.03) return;
      m.compose(this.p.set(ax, ay, az), q.setFromUnitVectors(Y_AXIS, v.set(dx / len, dy / len, dz / len)), this.s.set(1, len, 1));
      this.ropeLines.push(m, WHITE);
    };
    // How high above the deck the rail's upper rope runs: where the main rope comes down to.
    const rail = RAIL_TOP - 0.5;
    interface Pt { x: number; y: number; z: number; post: number; top: number; dist: number }
    const pts = new Map<number, Pt>();
    for (const [cell, posts] of w.ropes) {
      if (posts.length < 8) continue;
      const x = cellX(cell), y = cellY(cell), z = cellZ(cell);
      for (let d = 0; d < 4; d++) {
        const nx = DX4[d], nz = DZ4[d];
        if (w.blockAt(x + nx, y, z + nz) || t.ground(x + nx, y, z + nz)) continue;
        // The post for this side: one that stands on this side of the cell (or in line with it), the
        // one with the most reach to spare; failing that, whichever holds the cell best.
        let pick = -1, score = -1e9;
        for (let i = 0; i < 8; i += 2) {
          if (posts[i] < 0) continue;
          const dx = (posts[i] % MAP) - x, dz = Math.floor(posts[i] / MAP) - z;
          const side = dx * nx + dz * nz;
          const spare = 2 * (posts[i + 1] - y) - Math.abs(dx) - Math.abs(dz);
          const sc = (side >= 0 ? 1000 : 0) + spare * 4 + Math.min(side, 3);
          if (sc > score) {
            score = sc;
            pick = i;
          }
        }
        if (pick < 0) continue;
        const px = posts[pick] % MAP, pz = Math.floor(posts[pick] / MAP), top = posts[pick + 1];
        // A rope runs along the side of a deck, towards its post - not across the deck's end.
        const across = Math.abs((px - x) * nx + (pz - z) * nz);
        const along = Math.abs((px - x) * nz) + Math.abs((pz - z) * nx);
        if (along < across) continue;
        const k = top - y;
        const dist = Math.abs(px - x) + Math.abs(pz - z);
        const out = 1 - Math.min(1, dist / (2 * k));
        pts.set(cell * 4 + d, { x: x + 0.5 + nx * 0.455, y: y + 1 + rail + (k + 0.2 - rail) * out * out, z: z + 0.5 + nz * 0.455, post: posts[pick], top, dist });
      }
    }
    const heads = new Set<number>();
    for (const [key, pt] of pts) {
      const cell = Math.floor(key / 4), d = key & 3;
      // The hanger, from the rope down to the deck's edge.
      seg(pt.x, cellY(cell) + 0.92, pt.z, pt.x, pt.y, pt.z);
      // The main rope: on to the next cell nearer the post, or up to the post's head from the nearest.
      const step = DZ4[d] !== 0 ? 1 : MAP;
      const a = pts.get((cell - step) * 4 + d), b = pts.get((cell + step) * 4 + d);
      const inward = a && a.post === pt.post && a.dist < pt.dist ? a : b && b.post === pt.post && b.dist < pt.dist ? b : null;
      if (inward) seg(pt.x, pt.y, pt.z, inward.x, inward.y, inward.z);
      else {
        const px = pt.post % MAP, pz = Math.floor(pt.post / MAP);
        seg(pt.x, pt.y, pt.z, px + 0.5, pt.top + 1.2, pz + 0.5);
        heads.add(pt.post * 64 + pt.top);
      }
      // Where the ropes of two posts meet over the deck, they are tied together.
      if (b && b.post !== pt.post) seg(pt.x, pt.y, pt.z, b.x, b.y, b.z);
    }
    for (const head of heads) {
      const col = Math.floor(head / 64), top = head % 64;
      const px = col % MAP, pz = Math.floor(col / MAP);
      // (A post that goes on up, as a wall does, takes the rope straight into its face.)
      if (w.blockAt(px, top + 1, pz) || t.ground(px, top + 1, pz)) continue;
      m.compose(this.p.set(px + 0.5, top + 1, pz + 0.5), q.identity(), this.s.set(1, 1, 1));
      this.cleats.push(m, WHITE);
    }
    this.ropeLines.end();
    this.cleats.end();
  }

  /** Gate doors swing open while one of the crew is close, and shut behind them. */
  private updateGates(dt: number): void {
    const game = this.game;
    const m = this.m;
    for (const pair of this.gateLeaves) for (const pool of pair) pool.begin();
    for (const gate of this.gates) {
      let want = 0;
      // (A door is opened from nearer by than a gate.)
      const near = gate.kind === 2 ? 2.6 : 4.4;
      for (const u of game.units) {
        if (u.team !== 0 || !u.alive) continue;
        const dx = u.x - gate.x, dz = u.z - gate.z;
        if (dx * dx + dz * dz < near && Math.abs(u.y - (gate.y - 1)) < 2.2) {
          want = 1;
          break;
        }
      }
      let open = this.gateOpen.get(gate.id) ?? 0;
      open += (want - open) * Math.min(1, dt * 5);
      this.gateOpen.set(gate.id, open);
      const swing = open * 1.45;
      const c = this.c.setRGB(gate.tone, gate.tone, gate.tone);
      const base = gate.turned ? QUARTER : 0;
      const leaves = this.gateLeaves[gate.kind];
      if (gate.kind === 2) {
        // A door has the one leaf, on the post at its left.
        this.q.setFromAxisAngle(Y_AXIS, base - swing);
        this.p.set(-DOOR_HINGE, 0, 0).applyAxisAngle(Y_AXIS, base).add(this.v.set(gate.x, gate.y, gate.z));
        m.compose(this.p, this.q, this.s.set(1, 1, 1));
        leaves[gate.hurt ? 1 : 0].push(m, c);
        continue;
      }
      for (const side of [-1, 1]) {
        // Each door hangs on its post and reaches to the middle; both open the same way.
        this.q.setFromAxisAngle(Y_AXIS, base + (side < 0 ? -swing : Math.PI + swing));
        this.p.set(side * GATE_HINGE, 0, 0).applyAxisAngle(Y_AXIS, base).add(this.v.set(gate.x, gate.y, gate.z));
        m.compose(this.p, this.q, this.s.set(1, 1, 1));
        // The damage shows on one door: the other still hangs true.
        leaves[gate.hurt && side > 0 ? 1 : 0].push(m, c);
      }
    }
    for (const pair of this.gateLeaves) for (const pool of pair) pool.end();
    if (this.gateOpen.size > this.gates.length + 8) this.gateOpen.clear();
  }

  /** A pool of things that stand still all over the island: only those in sight are drawn (see cull). */
  private field(geo: THREE.BufferGeometry, mat: THREE.Material, cap: number, o: FieldOpts = {}): Field {
    const f = new Field(geo, mat, cap, this.group, o);
    this.fields.push(f);
    this.fieldReach = Math.max(this.fieldReach, f.reach + 0.5);
    this.fieldTop = Math.max(this.fieldTop, f.top + 0.5);
    return f;
  }

  /** How high and how low the ground lies on each patch: what stands on it is somewhere between, or a tree's height above. */
  private measurePatches(): void {
    const h = this.game.world.terrain.h;
    for (let pz = 0; pz < PATCH_N; pz++) {
      for (let px = 0; px < PATCH_N; px++) {
        let lo = 1e9, hi = -1e9;
        for (let z = pz * PATCH; z < Math.min(MAP, (pz + 1) * PATCH); z++) {
          for (let x = px * PATCH; x < Math.min(MAP, (px + 1) * PATCH); x++) {
            const y = h[z * MAP + x];
            if (y < lo) lo = y;
            if (y > hi) hi = y;
          }
        }
        this.patchLo[pz * PATCH_N + px] = lo - 0.5;
        this.patchHi[pz * PATCH_N + px] = hi + this.fieldTop;
      }
    }
  }

  /**
   * Hand the graphics card only what stands on ground the camera sees, or near enough to throw a shadow
   * into view: the trees, boulders and tufts of the whole island are not drawn every frame. Called once a
   * frame, after update; it is a few hundred box tests, and the pools are refilled only when a patch of
   * ground comes into sight or leaves it.
   */
  cull(view: THREE.Frustum, shadow: THREE.Frustum | null, eye: THREE.Vector3, moved: boolean): void {
    const bits = this.patchBits;
    // With the camera at rest only the sun moves what is in sight, and slowly: a look every few frames will do.
    if (moved || this.patchesStale || (shadow === null) !== this.unshadowed || (this.cullTick++ & 3) === 0) {
      this.patchesStale = false;
      this.unshadowed = shadow === null;
      const box = this.patchBox;
      const r = this.fieldReach;
      let changed = false;
      for (let pz = 0; pz < PATCH_N; pz++) {
        for (let px = 0; px < PATCH_N; px++) {
          const i = pz * PATCH_N + px;
          box.min.set(px * PATCH - r, this.patchLo[i], pz * PATCH - r);
          box.max.set((px + 1) * PATCH + r, this.patchHi[i], (pz + 1) * PATCH + r);
          const b = (view.intersectsBox(box) ? SEEN : 0) | (shadow && shadow.intersectsBox(box) ? SHADOWED : 0);
          if (b !== bits[i]) {
            bits[i] = b;
            changed = true;
          }
        }
      }
      if (changed) this.sightVersion++;
    }
    for (const f of this.fields) f.show(bits, this.sightVersion, view, eye, moved);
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
      // (On a slope, what grows or lies there stands on the slope.)
      p.set(n.x + 0.5, n.y + w.terrain.liftAt(n.x + 0.5, n.z + 0.5), n.z + 0.5);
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
        if (x >= bc.x - 1 && x <= bc.x + BEACON.size && z >= bc.z - 1 && z <= bc.z + BEACON.size) continue;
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
        let pool: Field | null = null;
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
      // A mark on a slope lies at the height of its highest corner, so that none of it is under the turf.
      let top = w.terrain.h[col];
      for (let k = 0; k < 4; k++) top = Math.max(top, w.terrain.cornerY(col, k));
      m.setPosition(x + 0.5, top + 0.03, z + 0.5);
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
    if (this.ropeSeen !== w.ropeVersion) {
      this.ropeSeen = w.ropeVersion;
      this.rebuildRopes();
    }
    if (this.nodesDirty) {
      this.nodesDirty = false;
      this.rebuildNodes();
    }
    if (this.laddersDirty) {
      this.laddersDirty = false;
      this.rebuildLadders();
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
      this.measurePatches();
      this.patchesStale = true;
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
    const loose = [this.debrisStone, this.debrisWood, this.shards, this.boulders, this.logs, this.fallen];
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
      } else if (d.kind === DK_ROCK) {
        // It shrinks as it is broken up and carried off, a basketful at a time.
        const part = Math.cbrt(Math.max(0.15, d.worth / Math.max(1, d.worth0)));
        m.compose(p, q, s.setScalar(d.size * k * (0.62 + 0.38 * part)));
        c.copy(ROCK_TINT[d.tint] ?? ROCK_TINT[0]).multiplyScalar(0.92 + (d.seed % 1) * 0.16);
        this.fallen.push(m, c);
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
      } else if (pr.kind === PK_ARROW || pr.kind === PK_BOLT || pr.kind === PK_QUARREL) {
        this.v.set(pr.vx, pr.vy, pr.vz);
        if (this.v.lengthSq() < 1e-6) this.v.set(0, -1, 0);
        q.setFromUnitVectors(Z_AXIS, this.v.normalize());
        // A ballista's bolt is the longest; a crossbow's is short and stout.
        if (pr.kind === PK_QUARREL) s.set(1.5, 1.5, 0.62);
        else s.setScalar(pr.kind === PK_BOLT ? 1.7 : 1);
        m.compose(p, q, s);
        this.shafts.push(m);
      } else {
        m.compose(p, q.setFromAxisAngle(Y_AXIS, time * 5 + pr.x), s.setScalar(0.2));
        this.tars.push(m);
      }
    }
    this.shafts.end();
    this.tars.end();
    this.motes.end();

    // Souls by the lamp: small spirits of light that dance round it - each on its own round, weaving in
    // and out and up and down. One still in the making is small and slow and keeps close to the glass;
    // one that is ready is full-sized, quick, and swings wide.
    this.wisps.begin();
    const lampAt = w.beacon;
    const ready = Math.min(game.souls, 24);
    const all = Math.min(ready + game.making.length, 30);
    for (let i = 0; i < all; i++) {
      const mk = i < ready ? null : game.making[i - ready];
      const grown = mk ? Math.max(0, Math.min(1, (game.time - mk.born) / Math.max(1, mk.due - mk.born))) : 1;
      const live = mk ? 0.35 : 1;
      const dir = i % 2 ? 1 : -1;
      const a = time * (0.62 + (i % 3) * 0.17) * dir * (0.5 + 0.9 * live) + i * 2.399;
      // The dance: a round that swells and shrinks, with a quick little loop on top of it.
      const r = (mk ? 1.5 + 0.4 * grown : 2.7) + 0.7 * live * Math.sin(time * 1.7 + i * 1.7) + 0.26 * live * Math.sin(time * 4.3 + i);
      const lift = BEACON.lamp - 0.1 + (0.5 + 0.8 * live) * Math.sin(time * (1.3 + 0.9 * live) + i * 2.1) + (mk ? 0 : 0.6 * Math.sin(time * 0.37 + i * 0.9));
      p.set(lampAt.x + BEACON.half + Math.cos(a) * r, lampAt.y + lift, lampAt.z + BEACON.half + Math.sin(a) * r);
      this.v.set(-Math.sin(a) * dir, 0.5 * Math.cos(time * (1.3 + 0.9 * live) + i * 2.1), Math.cos(a) * dir);
      q.setFromUnitVectors(Z_AXIS, this.v.normalize());
      m.compose(p, q, s.setScalar((mk ? 0.5 + 0.6 * grown : 1.45) + 0.1 * Math.sin(time * 3.1 + i)));
      this.wisps.push(m);
    }
    this.wisps.end();

    // What the keeper pointed at: a small pennon over it, bobbing, turning slowly.
    this.marks.begin();
    if (w.wantedNodes.size || game.wantedPieces.size) {
      q.setFromAxisAngle(Y_AXIS, time * 0.9);
      const bob = 0.07 * Math.sin(time * 3.2);
      for (const id of w.wantedNodes) {
        const n = w.nodes[id];
        if (!n) continue;
        m.compose(p.set(n.x + 0.5, n.y + (n.kind === 'tree' ? 7.1 : n.kind === 'flax' ? 1.25 : 1.45) + bob, n.z + 0.5), q, s.setScalar(n.kind === 'tree' ? 1.9 : 1.25));
        this.marks.push(m);
      }
      for (const id of game.wantedPieces) {
        const d = game.phys.piece(id);
        if (!d || d.dead) continue;
        game.phys.read(d, tp, tq);
        m.compose(p.set(tp.x, tp.y + 0.75 + bob, tp.z), q, s.setScalar(1.15));
        this.marks.push(m);
      }
    }
    this.marks.end();

    // Gather areas: pegged out on the ground, a peg every other cell along the edge, each area in its own colour.
    this.pegs.begin();
    for (const a of game.areas.values()) {
      if (a.kind !== 'gather') continue;
      const hot = a.id === this.hotArea;
      c.setHSL(((a.no * 0.618) % 1) * 0.5 + 0.08, hot ? 0.9 : 0.62, hot ? 0.74 : 0.6);
      const sc = hot ? 1.5 + 0.12 * Math.sin(time * 6) : 1.15;
      const wide = a.x1 - a.x0 + 1, deep = a.z1 - a.z0 + 1;
      // The pegs stand on the outer edge of the box: (x0, z0) to (x1 + 1, z1 + 1), on the lattice.
      const step = wide + deep > 120 ? 3 : 2;
      const peg = (x: number, z: number, yaw: number): void => {
        const cx = Math.min(MAP - 1, Math.floor(x - 0.001)), cz = Math.min(MAP - 1, Math.floor(z - 0.001));
        const y = Math.max(w.terrain.surfY(Math.min(x, MAP - 0.01), Math.min(z, MAP - 0.01)), w.terrain.h[cz * MAP + cx] > 0 ? 0 : 0);
        m.compose(p.set(x, y, z), q.setFromAxisAngle(Y_AXIS, yaw), s.setScalar(sc));
        this.pegs.push(m, c);
      };
      for (let i = 0; i <= wide; i += step) {
        peg(a.x0 + Math.min(i, wide), a.z0, 0);
        peg(a.x0 + Math.min(i, wide), a.z1 + 1, Math.PI);
      }
      if (wide % step) {
        peg(a.x1 + 1, a.z0, 0);
        peg(a.x1 + 1, a.z1 + 1, Math.PI);
      }
      for (let i = step; i < deep; i += step) {
        peg(a.x0, a.z0 + i, Math.PI / 2);
        peg(a.x1 + 1, a.z0 + i, -Math.PI / 2);
      }
    }
    this.pegs.end();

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
          saw.position.z = busy ? Math.sin(time * 9.5) * SAW.swing : 0.04;
          saw.position.y = SAW.y - b.work * SAW.sink;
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
      } else if (isBench(b.type)) {
        // The melt in the lamp bench's crucible, the iron on the armourer's anvil.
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
    this.beaconLight.intensity = w.founded ? (5 + 30 * dark) * (0.25 + 0.75 * health) * flick : 0;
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
      } else if (b.type === BT.Furnace || b.type === BT.Bench || b.type === BT.Armoury) {
        if (game.time - b.lit < 2.5) power = (3 + 8 * dark) * (0.85 + 0.15 * Math.sin(time * 13 + id));
        color = 0xff7a30;
        lift = b.type === BT.Bench ? 1.45 : b.type === BT.Armoury ? 0.95 : 1.1;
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
      const [lx, lz] = midOf(b);
      lamps.push({ d: (lx - focus.x) ** 2 + (lz - focus.z) ** 2, x: lx, y: b.y + lift, z: lz, color, power });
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
