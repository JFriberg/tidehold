// Model gallery: every model under the game's own sky, light and post-processing, so it can be
// looked at close, from the distance it is played at, from far away, and at night.
// A development page (gallery.html); the game does not load it.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { LOG, MAP } from './sim/config';
import type { Game } from './sim/game';
import { Stage } from './render/stage';
import { type Geo, modelMaterial, setArtFrame } from './art/kit';
import { P } from './art/palette';
import * as build from './art/build';
import { BT, fenceForm, fenceSides } from './sim/config';
import { WORK_SIZE, beaconObject, cairnObject, deviceObject, furnaceBars, furnaceStock } from './art/machines';
import { masonryBlock } from './art/masonry';
import { FILL_LEVELS, GOODS, type Mat, PILE_DECK, PILE_LEVELS, goods, logPiece, looseGoods, pileBase, pileGoods, pileKerb } from './art/goods';
import { keptGoods, lyingGoods, rackFlag } from './art/arms';
import * as nature from './art/nature';
import { LOAD, RIG, crewArm, crewBody, crewLeg } from './art/folk';
import { ROLES, UNITS, type ResKind, type Role, type UnitKind } from './sim/config';
import type { Unit } from './sim/units';

const canvas = document.getElementById('scene') as HTMLCanvasElement;
const stage = new Stage(canvas);
stage.resize(true);
window.addEventListener('resize', () => stage.resize());

// The stage wants a game for its clock and its water; this is the little it reads.
const GROUND = 10;
const clock = { phase: 0.35, darkness: 0 };
const fake = {
  get phase() { return clock.phase; },
  get darkness() { return clock.darkness; },
  waterLevel: 2.55,
  terrain: { version: 1, h: new Uint8Array(MAP * MAP).fill(GROUND), sea: new Uint8Array(MAP * MAP) },
} as unknown as Game;

const root = new THREE.Group();
root.position.set(MAP / 2, GROUND, MAP / 2);
stage.scene.add(root);

const groundMat = new THREE.MeshStandardMaterial({ color: P.grass, roughness: 0.96 });
const ground = new THREE.Mesh(new THREE.PlaneGeometry(400, 400).rotateX(-Math.PI / 2), groundMat);
ground.receiveShadow = true;
root.add(ground);

const mat = modelMaterial();
const show = new THREE.Group();
root.add(show);

function put(g: Geo, x: number, y: number, z: number, ry = 0, s = 1): THREE.Mesh {
  const m = new THREE.Mesh(g, mat);
  m.position.set(x, y, z);
  m.rotation.y = ry;
  m.scale.setScalar(s);
  m.castShadow = true;
  m.receiveShadow = true;
  show.add(m);
  return m;
}

interface Scene {
  build(): void;
  /** Camera: target x, y, z, then distance. */
  view: [number, number, number, number];
}

const scenes: Record<string, Scene> = {
  blocks: {
    view: [0, 1, 0, 9],
    build() {
      const stone = [0, 1, 2].map((v) => build.stoneBlock(v));
      const broken = [1, 2].map((l) => build.stoneBroken(l));
      const timber = [0, 1].map((l) => build.timberBlock(l));
      // One of each, in a row.
      [...stone, ...broken, ...timber].forEach((g, i) => put(g, -6 + i * 1.6, 0.5, 3));
      // A stone wall, four high.
      let k = 7;
      for (let x = -5; x < 0; x++) {
        for (let y = 0; y < 4; y++) {
          k = (k * 73 + 11) % 101;
          const g = y === 1 && x === -3 ? broken[0] : y === 0 && x === -1 ? broken[1] : stone[k % 3];
          const m = put(g, x + 0.5, y + 0.5, -1.5, (k % 4) * (Math.PI / 2));
          m.userData.tone = 0.93 + (k % 15) / 100;
        }
      }
      // A timber platform on posts.
      for (let x = 1; x < 5; x++) {
        for (let z = -3; z < -1; z++) put(timber[0], x + 0.5, 2.5, z + 0.5, ((x + z) & 1) * (Math.PI / 2));
        put(timber[(x & 1) === 0 ? 0 : 1], x + 0.5, 0.5, -2.5);
        put(timber[0], x + 0.5, 1.5, -2.5, Math.PI / 2);
      }
      // A gate, two cells wide and two high, in a wall of long stones: one door ajar.
      const long = [build.longStone(0), build.longStone(1)];
      for (const x of [5, 8]) for (let y = 0; y < 3; y++) put(stone[(x + y) % 3], x + 0.5, y + 0.5, -1.5);
      put(long[0], 7, 2.5, -1.5);
      put(build.gateFrame(), 7, 1, -1.5);
      put(build.gateLeaf(0), 7 - build.GATE_HINGE, 1, -1.5, -0.55);
      put(build.gateLeaf(0), 7 + build.GATE_HINGE, 1, -1.5, Math.PI);
      // The same gate hard hit, shut, with a cracked long stone beside it.
      put(build.gateFrame(), 12, 1, -1.5);
      put(build.gateLeaf(0), 12 - build.GATE_HINGE, 1, -1.5, 0);
      put(build.gateLeaf(1), 12 + build.GATE_HINGE, 1, -1.5, Math.PI);
      // Long stones laid in courses, the joints staggered, beside ordinary blocks.
      for (let y = 0; y < 3; y++) {
        const shift = y & 1;
        if (shift) put(stone[y % 3], 14.5, y + 0.5, -1.5);
        for (let x = 14 + shift; x + 1 < 20; x += 2) put(long[y === 1 && x === 15 ? 1 : 0], x + 1, y + 0.5, -1.5, ((x + y) & 2) ? Math.PI : 0);
        if (shift) put(stone[(y + 1) % 3], 19.5, y + 0.5, -1.5);
      }
    },
  },
  stairs: {
    view: [0, 1.4, 0, 9],
    build() {
      const stone = [0, 1, 2].map((v) => build.stoneBlock(v));
      const flight = [build.stairsBlock(0), build.stairsBlock(1)];
      // One of each, alone.
      put(flight[0], -5, 0.5, 3);
      put(flight[1], -3.4, 0.5, 3);
      // A staircase of four flights up to a wall walk, stone under every flight.
      for (let i = 0; i < 4; i++) {
        put(flight[i === 2 ? 1 : 0], -3.5 + i, i + 0.5, 0.5);
        for (let y = 0; y < i; y++) put(stone[(i + y) % 3], -3.5 + i, y + 0.5, 0.5, ((i + y) & 3) * (Math.PI / 2));
      }
      for (let x = 0; x < 5; x++) for (let y = 0; y < 4; y++) put(stone[(x + y) % 3], 0.5 + x, y + 0.5, 0.5, ((x * 3 + y) & 3) * (Math.PI / 2));
      // The same thing without stairs: a block to jump onto, and another.
      put(stone[0], -3.5, 0.5, -3.5);
      put(stone[1], -2.5, 0.5, -3.5);
      put(stone[2], -2.5, 1.5, -3.5);
      // A flight turned each of the four ways, as the placing tool can set it.
      for (let d = 0; d < 4; d++) put(flight[0], 3 + d * 1.4, 0.5, 3.5, -d * (Math.PI / 2));
      unit('worker', 'builder', -4.6, 0.5, Math.PI / 2);
      unit('worker', 'archer', 2.5, 0.5, 0).y = GROUND + 4;
    },
  },
};

function add(o: THREE.Object3D, x: number, y: number, z: number, ry = 0): THREE.Object3D {
  o.position.set(x, y, z);
  o.rotation.y = ry;
  show.add(o);
  return o;
}

scenes.machines = {
  view: [0, 0.6, 0, 7],
  build() {
    const types = [BT.Depot, BT.Ballista, BT.Catapult, BT.Keg, BT.Spikes, BT.Brazier];
    types.forEach((t, i) => add(deviceObject(t), -3.75 + i * 1.5, 0, 0));
    // Each again on a stone block, where most of them will stand.
    const stone = build.stoneBlock(0);
    types.forEach((t, i) => {
      put(stone, -3.75 + i * 1.5, 0.5, -2.5);
      add(deviceObject(t), -3.75 + i * 1.5, 1, -2.5, 0.6);
    });
  },
};

scenes.workshops = {
  view: [0, 0.6, 0, 6.5],
  build() {
    const types = [BT.Sawhorse, BT.Loom, BT.Furnace, BT.Ward, BT.Brazier];
    types.forEach((t, i) => add(deviceObject(t), -3.2 + i * 1.6, 0, 0));
    // Seen from behind and from the side, and someone for scale.
    types.forEach((t, i) => add(deviceObject(t), -3.2 + i * 1.6, 0, -2.4, Math.PI));
    types.forEach((t, i) => add(deviceObject(t), -3.2 + i * 1.6, 0, -4.8, Math.PI / 2));
    unit('worker', 'crafter', -3.2, 1.0, Math.PI);
    unit('worker', 'crafter', -1.6, 1.0, Math.PI);
    unit('worker', 'crafter', 0, 1.0, Math.PI);
  },
};

// The furnace as it fills: its bins empty, half full and full, with no bars, some and all eight on its plate.
scenes.furnace = {
  view: [0, 1.0, 0, 9],
  build() {
    const size = WORK_SIZE[BT.Furnace] ?? 1;
    const stock = (g: Geo, x: number, z: number, ry: number): void => {
      const mesh = put(g, x, 0, z, ry, size);
      mesh.castShadow = true;
    };
    ([[0, 0, 0], [2, 1, 3], [4, 4, 8]] as const).forEach(([ore, brim, bars], i) => {
      const x = -4.4 + i * 4.4;
      add(deviceObject(BT.Furnace), x, 0, 0);
      if (ore) stock(furnaceStock('ore', ore), x, 0, 0);
      if (brim) stock(furnaceStock('brim', brim), x, 0, 0);
      if (bars) stock(furnaceBars(bars), x, 0, 0);
    });
    // From behind and from the side, full.
    for (const [x, ry] of [[-2.2, Math.PI], [2.2, Math.PI / 2]] as const) {
      add(deviceObject(BT.Furnace), x, 0, -4.2, ry);
      stock(furnaceStock('ore', 3), x, -4.2, ry);
      stock(furnaceStock('brim', 2), x, -4.2, ry);
      stock(furnaceBars(5), x, -4.2, ry);
    }
    unit('worker', 'crafter', -4.4, 1.7, Math.PI);
    unit('worker', 'crafter', 2.4, 1.9, Math.PI);
  },
};

// The four benches where things are made to order: the lamp bench, the armourer's, the bowyer's, the fitter's.
scenes.benches = {
  view: [0, 0.8, 0, 8.5],
  build() {
    const types = [BT.Bench, BT.Armoury, BT.Bowyer, BT.Fitter];
    types.forEach((t, i) => add(deviceObject(t), -4.2 + i * 2.8, 0, 0));
    types.forEach((t, i) => add(deviceObject(t), -4.2 + i * 2.8, 0, -3, Math.PI));
    types.forEach((t, i) => add(deviceObject(t), -4.2 + i * 2.8, 0, -6, Math.PI / 2));
    unit('worker', 'crafter', -4.2, 1.1, Math.PI);
    unit('worker', 'crafter', -1.4, 1.1, Math.PI);
    unit('worker', 'crafter', 1.4, 1.1, Math.PI);
    unit('worker', 'crafter', 4.2, 1.1, Math.PI);
  },
};

// The ways through a wall: the plank door, the timber gate and the reinforced gate, shut and ajar, in a wall.
scenes.ways = {
  view: [0, 1.2, 0, 10],
  build() {
    const stone = [0, 1, 2].map((v) => build.stoneBlock(v));
    const wall = (x0: number, x1: number, h: number, z: number): void => {
      for (let x = x0; x < x1; x++) for (let y = 0; y < h; y++) put(stone[(x + y * 2 + 60) % 3], x + 0.5, y + 0.5, z, ((x + y) & 3) * (Math.PI / 2));
    };
    // The door: one cell wide and two high, a wall either side and over it.
    wall(-9, -7, 3, 0);
    wall(-6, -4, 3, 0);
    put(stone[0], -6.5, 2.5, 0);
    put(build.doorFrame(), -6.5, 1, 0);
    put(build.doorLeaf(0), -6.5 - build.DOOR_HINGE, 1, 0, -0.9);
    // The two gates, two cells wide and two high.
    ([[-1, 0], [5, 1]] as const).forEach(([x, kind]) => {
      wall(x - 3, x - 1, 3, 0);
      wall(x + 1, x + 3, 3, 0);
      for (const dx of [-0.5, 0.5]) put(stone[1], x + dx, 2.5, 0);
      put(build.gateFrame(kind), x, 1, 0);
      const leaf = build.gateLeaf(0, kind);
      put(leaf, x - build.GATE_HINGE, 1, 0, -0.5);
      put(leaf, x + build.GATE_HINGE, 1, 0, Math.PI + 0.5);
    });
    // Each again by itself, shut, and the broken leaves beside.
    put(build.doorFrame(), -6.5, 1, 4.5);
    put(build.doorLeaf(0), -6.5 - build.DOOR_HINGE, 1, 4.5);
    put(build.doorLeaf(1), -5.2, 1, 4.5);
    ([[-1, 0], [5, 1]] as const).forEach(([x, kind]) => {
      put(build.gateFrame(kind), x, 1, 4.5);
      put(build.gateLeaf(0, kind), x - build.GATE_HINGE, 1, 4.5);
      put(build.gateLeaf(1, kind), x + build.GATE_HINGE, 1, 4.5, Math.PI);
    });
    // Long stairs: one flight, one broken, and a staircase of three with stone under it.
    const flight = [build.stairsBlock(0, 2), build.stairsBlock(1, 2)];
    put(flight[0], 10, 0.5, 4.5);
    put(flight[1], 12.4, 0.5, 4.5);
    for (let i = 0; i < 3; i++) {
      put(flight[0], 10 + i, i + 0.5, 0);
      for (let y = 0; y < i; y++) for (const dz of [-0.5, 0.5]) put(stone[(i + y) % 3], 10 + i, y + 0.5, dz);
    }
    unit('worker', 'builder', -6.5, 1.2, 0);
    unit('worker', 'knight', -1, 1.4, 0);
    unit('worker', 'halberdier', 5, 1.4, 0);
    unit('worker', 'builder', 9, 0.9, Math.PI / 2);
  },
};

scenes.ground = {
  view: [0, 0.5, 0, 6.5],
  build() {
    // What grows, and what shows where a lode lies.
    [0, 1, 2].forEach((v) => put(nature.flaxPlant(v), -3.6 + v * 1.1, 0, 0, v));
    put(nature.vent(), 0.4, 0, 0);
    put(nature.oreRock(), 2.2, 0, 0);
    put(nature.rock(0), 3.9, 0, 0);
    // A lode laid open: lumps lying flat.
    put(nature.oreLumps(), 2.2, 0, 1.8);
    put(nature.brimCrystals(), 0.4, 0, 1.8);
    put(nature.tuft(0), -3.4, 0, 1.6);
    put(nature.tuft(1), -2.4, 0, 1.8);
    put(nature.pine(0), -5.6, 0, -2.2);
    // Every basket load, enlarged three times and set on a block each.
    const stone = build.stoneBlock(0);
    (['logs', 'wood', 'flax', 'rope', 'ore', 'iron', 'brim', 'glass', 'stone', 'gravel'] as Mat[]).forEach((k, i) => {
      put(stone, -4.95 + i * 1.1, 0.5, -2.6);
      put(LOAD[k](), -4.95 + i * 1.1, 1.24, -2.6, 0, 3);
    });
    unit('worker', 'forager', -1.4, 0.6, Math.PI);
    unit('worker', 'miner', 1.3, 0.8, Math.PI);
  },
};

// The lamps of the ward family, the bench their glass is cast at, and a cairn light cold and lit.
scenes.lamps = {
  view: [0, 0.8, 0, 8],
  build() {
    const types = [BT.Bench, BT.Relay, BT.Ward, BT.Spark, BT.Mend, BT.Kindler];
    types.forEach((t, i) => add(deviceObject(t), -4.5 + i * 1.5, 0, 0));
    // The same six with no light reaching them: lens hidden, as the game shows a dark ward.
    types.forEach((t, i) => {
      const o = add(deviceObject(t), -4.5 + i * 1.5, 0, -2.4, Math.PI / 2);
      const light = o.getObjectByName('light');
      if (light && t !== BT.Bench) light.visible = false;
      const fire = o.getObjectByName('fire');
      if (fire) fire.visible = false;
    });
    // A spark ward cooling.
    const hotOne = add(deviceObject(BT.Spark), 4.5, 0, -2.4);
    hotOne.getObjectByName('light')!.visible = false;
    hotOne.getObjectByName('hot')!.visible = true;
    // A cairn light cold, one woken, and one drowned.
    add(cairnObject(0.2), -2.2, 0, 2.8);
    const lit = add(cairnObject(0.7), 1.2, 0, 2.8);
    lit.getObjectByName('cold')!.visible = false;
    lit.getObjectByName('light')!.visible = true;
    const drowned = add(cairnObject(0.45), 4.6, 0, 2.8);
    drowned.getObjectByName('cold')!.visible = false;
    for (const name of ['growth', 'coldfire', 'gloom']) drowned.getObjectByName(name)!.visible = true;
    unit('worker', 'crafter', -4.5, 0.9, Math.PI);
    unit('worker', 'builder', -0.5, 2.8, Math.PI / 2);
  },
};

// The pieces this round added to the masonry: rounded stone, pillars and corner stairs, alone and built with.
scenes.masonry = {
  view: [0, 1.4, 0, 12],
  build() {
    const stone = [0, 1, 2].map((v) => build.stoneBlock(v));
    const round = [build.cornerBlock(0), build.cornerBlock(1)];
    const pil = [0, 1, 2, 3].map((p) => build.pillarBlock(p));
    const turnR = build.winderBlock(1), turnL = build.winderBlock(-1);
    const Q = Math.PI / 2;
    let k = 5;
    const pick = (): Geo => stone[(k = (k * 73 + 11) % 101) % 3];
    // One of each, in a row at the front: rounded whole and broken, a pillar alone and cracked, both hands of corner stair, and one damaged.
    put(round[0], -6, 0.5, 4.5);
    put(round[1], -4.5, 0.5, 4.5);
    put(pil[0], -3, 0.5, 4.5);
    put(build.pillarBlock(0, 1), -1.5, 0.5, 4.5);
    put(turnR, 0, 0.5, 4.5);
    put(turnL, 1.5, 0.5, 4.5);
    put(build.winderBlock(1, 1), 3, 0.5, 4.5);
    // A round turret, two cells across and four high, with a wall running into it and its corner rounded.
    for (let y = 0; y < 4; y++) {
      for (let d = 0; d < 4; d++) {
        const x = d === 0 || d === 3 ? -5 : -6, z = d < 2 ? 0 : -1;
        // dir d: the round corner lies between DIR4[d] and DIR4[d + 1].
        const dir = x === -5 ? (z === 0 ? 0 : 3) : z === 0 ? 1 : 2;
        put(round[y === 1 && d === 2 ? 1 : 0], x + 0.5, y + 0.5, z + 0.5, -dir * Q);
      }
    }
    for (let x = -4; x < 0; x++) for (let y = 0; y < 3; y++) put(pick(), x + 0.5, y + 0.5, 0.5);
    for (let z = -3; z < 0; z++) for (let y = 0; y < 3; y++) put(pick(), 0.5, y + 0.5, z + 0.5);
    for (let y = 0; y < 3; y++) put(round[0], 0.5, y + 0.5, 0.5, 0);
    // An arcade: pillars three high carrying a deck of stone, open underneath.
    for (let i = 0; i < 4; i++) {
      const x = 2.5 + i * 2;
      put(pil[1], x, 0.5, -2.5);
      put(pil[2], x, 1.5, -2.5);
      put(pil[3], x, 2.5, -2.5);
    }
    for (let x = 2; x < 9; x++) put(pick(), x + 0.5, 3.5, -2.5);
    unit('worker', 'builder', 5.5, -2.5, Q);
    // A winding stair: four right-hand flights round one newel, each a level up and carried on stone.
    const well: [number, number, number][] = [[0, 0, 0], [0, 1, 1], [-1, 1, 2], [-1, 0, 3]];
    well.forEach(([cx, cz, dir], lvl) => {
      for (let y = 0; y < lvl; y++) put(pick(), 7.5 + cx, y + 0.5, 3.5 + cz);
      put(turnR, 7.5 + cx, lvl + 0.5, 3.5 + cz, -dir * Q);
    });
    unit('worker', 'quarrier', 7.5, 3.5, Q).y = GROUND + 0.5;
    // A stair that turns a corner: a straight flight, a corner stair, a straight flight, up to a landing.
    const flight = build.stairsBlock(0);
    put(flight, 2.5, 0.5, 1.5);
    put(pick(), 3.5, 0.5, 1.5);
    put(turnR, 3.5, 1.5, 1.5);
    for (let y = 0; y < 2; y++) put(pick(), 3.5, y + 0.5, 2.5);
    put(flight, 3.5, 2.5, 2.5, -Q);
    for (let y = 0; y < 3; y++) put(pick(), 3.5, y + 0.5, 3.5);
    unit('worker', 'woodcutter', 3.5, 3.5, 0).y = GROUND + 3;
  },
};

// Round nine's stairs: one of each at the front, whole and hard hit, and behind them each built with.
scenes.flights = {
  view: [0, 1.6, 0, 13],
  build() {
    const Q = Math.PI / 2;
    const stone = [0, 1, 2].map((v) => build.stoneBlock(v));
    let k = 3;
    const pick = (): Geo => stone[(k = (k * 73 + 11) % 101) % 3];
    const ss = build.stairStone(0), wallR = build.sideStairs(1, 0), wallL = build.sideStairs(-1, 0), wood = build.woodStairs(0);
    const timber = build.timberBlock(0);
    // In a row: stair stone whole and hit, walled stairs of both hands and hit, wooden stairs whole and hit, a plain flight to tell them from.
    put(ss, -6.5, 0.5, 5);
    put(build.stairStone(1), -4, 0.5, 5);
    put(wallR, -2, 0.5, 5);
    put(wallL, -0.5, 0.5, 5);
    put(build.sideStairs(1, 1), 1, 0.5, 5);
    put(wood, 2.5, 0.5, 5);
    put(build.woodStairs(1), 4, 0.5, 5);
    put(build.stairsBlock(0), 5.5, 0.5, 5);
    // A staircase of stair stones: each stands on the block of the one before, nothing under it.
    for (let i = 0; i < 5; i++) put(ss, -6 + i, i + 0.5, 1.5);
    for (let y = 0; y < 5; y++) for (let x = 0; x < 2; x++) put(pick(), -0.5 + x, y + 0.5, 1.5);
    unit('worker', 'builder', -3.5, 1.5, 0).y = GROUND + 2.6;
    // Walled stairs up the face of a wall: the cheek wall on the open side, the flights filled in underneath.
    for (let i = 0; i < 4; i++) {
      for (let y = 0; y < i; y++) put(pick(), 2.5 + i, y + 0.5, -1.5);
      put(wallR, 2.5 + i, i + 0.5, -1.5);
      for (let y = 0; y < 5; y++) put(pick(), 2.5 + i, y + 0.5, -2.5);
    }
    for (let y = 0; y < 4; y++) put(pick(), 6.5, y + 0.5, -1.5);
    unit('worker', 'woodcutter', 4.5, -1.5, 0).y = GROUND + 2.5;
    // Wooden stairs up to a timber deck.
    for (let i = 0; i < 3; i++) {
      for (let y = 0; y < i; y++) put(timber, -6.5 + i, y + 0.5, -2.5);
      put(wood, -6.5 + i, i + 0.5, -2.5);
    }
    for (let x = 0; x < 3; x++) put(timber, -3.5 + x, 2.5, -2.5);
    for (const x of [-3.5, -1.5]) for (let y = 0; y < 2; y++) put(masonryBlock(BT.Post, 0), x, y + 0.5, -2.5);
  },
};

// Round nine's stone: merlons, an inner parapet, crown pillar and pier, channel stones. One of each
// at the front, whole and hard hit; behind them a wall top, an arcade and a gutter.
scenes.stonework = {
  view: [0, 1.6, 0, 14],
  build() {
    const Q = Math.PI / 2;
    const stone = [0, 1, 2].map((v) => build.stoneBlock(v));
    let k = 9;
    const pick = (): Geo => stone[(k = (k * 73 + 11) % 101) % 3];
    const kinds: BT[] = [];
    for (let t = BT.ParapetV; t <= BT.ChannelEnd; t++) kinds.push(t);
    const whole = new Map<BT, Geo>(kinds.map((t) => [t, masonryBlock(t, 0)]));
    const set = (t: BT, x: number, y: number, z: number, face = 1): THREE.Mesh => put(whole.get(t) ?? masonryBlock(t, 0), x + 0.5, y + 0.5, z + 0.5, (1 - face) * Q);
    let x = -9;
    for (const t of kinds) {
      put(whole.get(t)!, x + 0.5, 0.5, 6.5);
      put(masonryBlock(t, 1), x + 0.5, 0.5, 4.5);
      x += 1.5;
    }
    // A wall three high with a fighting top: merlons of the four kinds with gaps between, a parapet behind the gaps.
    for (let i = 0; i < 9; i++) for (let y = 0; y < 3; y++) put(pick(), -8.5 + i, y + 0.5, 0.5);
    const teeth = [BT.Merlon, BT.MerlonSlit, BT.MerlonGable, BT.MerlonSpire, BT.Merlon];
    teeth.forEach((t, i) => set(t, -9 + i * 2, 3, 0));
    for (let i = 0; i < 4; i++) set(BT.Parapet, -8 + i * 2, 3, 0);
    unit('worker', 'archer', -5.5, -0.5, 0).y = GROUND;
    // An arcade: crown pillars on pillars carrying a deck two cells out; a crown pier at each end.
    const pil = [0, 1, 2, 3].map((p) => build.pillarBlock(p));
    for (let i = 0; i < 3; i++) {
      put(pil[0], 3.5 + i * 2, 0.5, -1.5);
      set(BT.CrownPillar, 3 + i * 2, 1, -2);
    }
    for (const px of [1, 9]) {
      put(pick(), px + 0.5, 0.5, -1.5);
      set(BT.CrownPier, px, 1, -2);
    }
    for (let i = 0; i < 9; i++) for (let z = -3; z <= -1; z++) put(pick(), 1.5 + i, 2.5, z + 0.5);
    unit('worker', 'builder', 6.5, -1.5, Q);
    // A gutter of channel stones: a run, a corner, a tee, a cross and an end.
    set(BT.ChannelEnd, 2, 0, 2, 0);
    set(BT.Channel, 3, 0, 2, 0);
    set(BT.ChannelT, 4, 0, 2, 1);
    set(BT.Channel, 5, 0, 2, 0);
    set(BT.ChannelX, 6, 0, 2);
    set(BT.Channel, 7, 0, 2, 0);
    set(BT.ChannelL, 8, 0, 2, 2);
    set(BT.Channel, 4, 0, 3, 1);
    set(BT.Channel, 6, 0, 3, 1);
    set(BT.Channel, 6, 0, 1, 1);
    set(BT.Channel, 8, 0, 3, 1);
    // The inner parapet where a wall-walk turns inwards.
    for (let i = 0; i < 3; i++) put(pick(), -1.5 + i, 0.5, 2.5);
    for (let i = 0; i < 2; i++) put(pick(), 0.5, 0.5, 3.5 + i);
    set(BT.Parapet, -2, 1, 2, 3);
    set(BT.Parapet, -1, 1, 2, 3);
    set(BT.ParapetV, 0, 1, 2, 0);
    set(BT.Parapet, 0, 1, 3, 0);
  },
};

// Round nine's carpentry: post, beam, framed wall, window, palisade, fence, roof. One of each at the
// front, whole and hard hit; behind them a house, a yard fenced and palisaded, and a propped beam.
scenes.timber = {
  view: [0, 1.8, 0, 14],
  build() {
    const Q = Math.PI / 2;
    const kinds: BT[] = [];
    for (let t = BT.Post; t <= BT.RoofCap; t++) kinds.push(t);
    const whole = new Map<BT, Geo>(kinds.map((t) => [t, masonryBlock(t, 0)]));
    // `face` is the side the piece turns its face to: 0 +x, 1 +z, 2 -x, 3 -z.
    const set = (t: BT, x: number, y: number, z: number, face = 1): THREE.Mesh => put(whole.get(t)!, x + 0.5, y + 0.5, z + 0.5, (1 - face) * Q);
    let x = -8;
    for (const t of kinds) {
      put(whole.get(t)!, x + 0.5, 0.5, 6.5);
      put(masonryBlock(t, 1), x + 0.5, 0.5, 4.5);
      x += 1.6;
    }
    // A house five long and three deep: framed walls two high, windows, a door's gap, a roof with a ridge.
    const hx = -7, hz = -3;
    for (let i = 0; i < 5; i++) {
      for (const [z, face] of [[0, 3], [2, 1]] as const) {
        for (let y = 0; y < 2; y++) {
          const door = z === 2 && i === 2;
          if (door) continue;
          set(y === 1 && (i === 1 || i === 3) ? BT.Window : BT.Frame, hx + i, y, hz + z, face);
        }
        set(BT.Roof, hx + i, 2, hz + z, face);
      }
      set(BT.Ridge, hx + i, 3, hz + 1, 1);
    }
    for (const i of [0, 4]) {
      for (let y = 0; y < 3; y++) set(BT.Frame, hx + i, y, hz + 1, i ? 0 : 2);
    }
    put(build.doorFrame(), hx + 2.5, 1, hz + 2.5);
    put(build.doorLeaf(0), hx + 2.5 - build.DOOR_HINGE, 1, hz + 2.5, -0.9);
    unit('worker', 'woodcutter', hx + 2.5, hz + 4.2, 0);
    // A hipped roof on a small store three cells square: corners and slopes round a peak, on framed walls.
    const sx = 0, sz = -4;
    for (let dx = 0; dx < 3; dx++) {
      for (let dz = 0; dz < 3; dz++) {
        if (dx === 1 && dz === 1) {
          set(BT.RoofCap, sx + 1, 2, sz + 1);
          continue;
        }
        const edge = dx === 1 || dz === 1;
        // A slope faces out; a corner's two outer sides are its face and the side a quarter turn before it.
        const face = edge ? (dx === 2 ? 0 : dz === 2 ? 1 : dx === 0 ? 2 : 3) : dx === 2 ? (dz === 2 ? 1 : 0) : dz === 2 ? 2 : 3;
        if (!(dx === 1 && dz === 2)) set(edge && dz !== 0 ? BT.Window : BT.Frame, sx + dx, 0, sz + dz, edge ? face : 1);
        set(edge ? BT.Roof : BT.RoofL, sx + dx, 1, sz + dz, face);
      }
    }
    // A yard: palisade along the back, fence round the front, one fence that parts it and one across
    // that. All of it is laid as straight fence, as in play: each piece takes its shape from those beside
    // it, so the corner, the two places where three meet and the crossing come by themselves.
    for (let i = 0; i < 5; i++) set(BT.Palisade, 4 + i, 0, -3, 3);
    const laid: [number, number][] = [[6, -1], [8, -1]];
    for (let i = 0; i < 5; i++) laid.push([4 + i, 1]);
    for (let i = 0; i < 3; i++) laid.push([4, -2 + i], [7, -2 + i]);
    const fenced = new Set(laid.map(([fx, fz]) => `${fx},${fz}`));
    const joint = new Map<number, Geo>([[0, whole.get(BT.Fence)!], [1, whole.get(BT.FenceL)!], [2, masonryBlock(BT.Fence, 0, 7)], [3, masonryBlock(BT.Fence, 0, 15)]]);
    for (const [fx, fz] of laid) {
      const [form, quarters] = fenceForm(fenceSides(BT.Fence, 0, fx, 0, fz, (ax, _y, az) => fenced.has(`${ax},${az}`)));
      put(joint.get(form)!, fx + 0.5, 0.5, fz + 0.5, -quarters * Q);
    }
    unit('worker', 'builder', 5.5, -0.5, Q);
    // A frame: posts with braced heads, beams run between them; a deck of timber on one bay.
    for (const px of [-2, 1]) {
      set(BT.Post, px, 0, 2);
      set(BT.Brace, px, 1, 2, 1);
    }
    for (const i of [-1, 0]) set(BT.Beam, i, 1, 2, 1);
  },
};

// The shaped stones: one of each at the front, whole and hard hit, and behind them a length of wall
// that uses them - loops in the wall, a corbelled wall-walk with a parapet, coping on a garden wall.
scenes.kit = {
  view: [0, 1.6, 0, 15],
  build() {
    const Q = Math.PI / 2;
    const stone = [0, 1, 2].map((v) => build.stoneBlock(v));
    let k = 7;
    const pick = (): Geo => stone[(k = (k * 73 + 11) % 101) % 3];
    const kinds: BT[] = [];
    for (let t = BT.Loop; t <= BT.Bollard; t++) kinds.push(t);
    const whole = new Map<BT, Geo>(kinds.map((t) => [t, masonryBlock(t, 0)]));
    // `face` is the side the piece turns its face to: 0 +x, 1 +z, 2 -x, 3 -z.
    const set = (t: BT, x: number, y: number, z: number, face = 1): THREE.Mesh => put(whole.get(t)!, x + 0.5, y + 0.5, z + 0.5, (1 - face) * Q);
    // One of each in a row, whole; behind each, the same hard hit.
    let x = -13;
    for (const t of kinds) {
      const wide = t === BT.LongBay ? 1 : 0;
      put(whole.get(t)!, x + 0.5 + wide * 0.5, 0.5, 6.5);
      put(masonryBlock(t, 1), x + 0.5 + wide * 0.5, 0.5, 4.5);
      x += 1.5 + wide;
    }
    unit('worker', 'builder', -14.5, 6.5, Q);
    // A curtain wall four high along z = 0, from x = -8 to 3, with loop stones in its third course.
    for (let wx = -8; wx <= 3; wx++) {
      for (let y = 0; y < 4; y++) {
        if (y === 2 && (wx === -6 || wx === -3 || wx === 0)) set(BT.Loop, wx, y, 0);
        else put(pick(), wx + 0.5, y + 0.5, 0.5);
      }
    }
    // The wall-walk: corbels out over the front, a ledge course over the back, and the parapet on the corbels.
    for (let wx = -8; wx <= 3; wx++) {
      set(BT.Corbel, wx, 3, 1);
      set(BT.Ledge, wx, 3, -1, 3);
      if (wx === 3) set(BT.Pier, wx, 4, 1);
      else set(BT.Parapet, wx, 4, 1);
    }
    // The wall turns the corner at its left end: corner corbel, corner parapet, and a cross loop in a post on it.
    set(BT.CorbelL, -9, 3, 1, 2);
    set(BT.ParapetL, -9, 4, 1, 2);
    for (let y = 0; y < 4; y++) put(pick(), -8.5, y + 0.5, -0.5);
    // A tower foot at the right end: bay stones between rounded corners, a round end on the spur beside it.
    for (let y = 0; y < 3; y++) {
      set(BT.Bay, 5, y, 1);
      set(BT.Bay, 6, y, 1);
      put(build.cornerBlock(0), 4.5, y + 0.5, 1.5, -1 * Q);
      put(build.cornerBlock(0), 7.5, y + 0.5, 1.5, 0);
    }
    put(whole.get(BT.LongBay)!, 6, 3.5, 1.5);
    set(BT.Cap, 4, 3, 1);
    set(BT.Cap, 7, 3, 1);
    // A low garden wall in front: niche stones, coping along the top, a cap on the end post, a bollard by the gap.
    for (let wx = -6; wx <= -1; wx++) {
      if (wx === -4 || wx === -2) set(BT.Niche, wx, 0, 3);
      else put(pick(), wx + 0.5, 0.5, 3.5);
      set(BT.Coping, wx, 1, 3);
    }
    put(pick(), 0.5, 0.5, 3.5);
    put(pick(), 0.5, 1.5, 3.5);
    set(BT.Cap, 0, 2, 3);
    set(BT.RoundEnd, -7, 0, 3, 2);
    set(BT.RoundEnd, -7, 1, 3, 2);
    set(BT.Bollard, 2, 0, 3);
    set(BT.Bollard, 3.5, 0, 3);
    // A lookout post: tee loop and corner loop one over the other, a cross loop on top.
    put(pick(), 10.5, 0.5, 3.5);
    set(BT.LoopL, 10, 1, 3, 1);
    set(BT.LoopT, 10, 2, 3, 1);
    set(BT.LoopX, 10, 3, 3);
    set(BT.Cap, 10, 4, 3);
    unit('worker', 'archer', -2.5, 0.5, 0).y = GROUND + 4;
    unit('worker', 'halberdier', 1.5, 2.2, Q);
  },
};

// A stockpile yard with every material at its five sizes, the same materials lying loose, and a bridge of spans with its rails.
// What the game paints a kept stockpile's kerb with, one colour for each material.
const PAINT: Record<Mat, number> = { logs: 0x7a5033, wood: 0xe9c98a, stone: 0xbfc4ca, gravel: 0x8d939b, ore: 0xb24a32, iron: 0x4f7fb5, flax: 0x8fb24a, rope: 0xd9903a, brim: 0xe8d23a, parts: 0x7a6fa8 };
// The order a yard is shown in: like beside like, so that what could be mistaken is side by side.
const LOG_LEN = LOG.half * 2;
const PILES: Mat[] = ['logs', 'wood', 'stone', 'gravel', 'ore', 'brim', 'iron', 'parts', 'rope', 'flax'];

/** One stockpile: its base, the kerb in the material's colour if it is kept for one, and the goods at a level. */
function stockpile(kind: Mat | null, level: number, x: number, z: number, ry = 0, kept = false): void {
  put(pileBase(), x, 0, z, ry);
  if (kind && kept) {
    const m = put(pileKerb(), x, 0, z, ry);
    m.material = (m.material as THREE.MeshStandardMaterial).clone();
    (m.material as THREE.MeshStandardMaterial).color.setHex(PAINT[kind]);
  }
  if (kind && level > 0) put(pileGoods(kind, level), x, 0, z, ry);
}

// The camp's small heaps at their five sizes, the same materials lying loose, and a bridge.
scenes.stores = {
  view: [0, 0.6, 0, 9.5],
  build() {
    GOODS.forEach((k, i) => {
      for (let level = 0; level < FILL_LEVELS; level++) put(goods(k, level), -4.95 + i * 1.1, 0, -5.2 + level * 1.15);
      // And lying loose, at its three sizes.
      for (let level = 0; level < 3; level++) put(looseGoods(k, level), -4.95 + i * 1.1, 0, 5 + level * 1.1, i * 0.7);
    });
    // A bridge: six spans in a row, the fourth one damaged, rails on both open sides.
    const span = [build.spanBlock(0), build.spanBlock(1)];
    const rail = build.spanRail();
    const stone = build.stoneBlock(0);
    for (const x of [-4.5, 2.5]) put(stone, x, 0.5, 2.6);
    for (let i = 0; i < 6; i++) {
      put(span[i === 3 ? 1 : 0], -3.5 + i, 0.5, 2.6);
      put(rail, -3.5 + i, 0.5, 2.6);
      put(rail, -3.5 + i, 0.5, 2.6, Math.PI);
    }
    // One span and one rail alone.
    put(span[0], 4.6, 0.5, 2.6);
    put(span[1], 6.2, 0.5, 2.6);
    put(rail, 7.6, 0.5, 2.6);
    unit('worker', 'builder', -1.5, 2.6, Math.PI / 2).y = GROUND + 1;
  },
};

// Every stockpile: one row for each material, empty first and then every level up to full.
scenes.piles = {
  view: [0, 0.9, 0, 30],
  build() {
    PILES.forEach((k, row) => {
      const z = -12.6 + row * 2.8;
      stockpile(k, 0, -16.9, z, 0, true);
      for (let level = 1; level <= PILE_LEVELS[k]; level++) stockpile(k, level, -16.9 + level * 2.6, z, 0, level === PILE_LEVELS[k]);
      unit('worker', 'builder', -18.6, z + 0.2, Math.PI / 2);
    });
  },
};

// A yard as it stands in play: stacks at every stage side by side, with walking gaps, a wall and the crew.
scenes.yard = {
  view: [0, 0.9, 0, 13],
  build() {
    const full = (k: Mat): number => PILE_LEVELS[k];
    PILES.forEach((k, i) => stockpile(k, full(k), -6 + (i % 5) * 3, -1.6 + Math.floor(i / 5) * 3, 0, true));
    // Behind them the same ten half full, and an empty one.
    PILES.forEach((k, i) => stockpile(k, Math.ceil(full(k) / 2), -6 + (i % 5) * 3, -7.6 + Math.floor(i / 5) * 3, 0, i % 2 === 0));
    stockpile(null, 0, 9, -1.6);
    stockpile('logs', 1, 9, 1.4);
    // A wall two blocks high behind, for scale, and a few of the crew.
    const stone = build.stoneBlock(0);
    for (let i = 0; i < 16; i++) for (let y = 0; y < 2; y++) put(stone, -7.5 + i, 0.5 + y, -9.6);
    unit('worker', 'builder', -4.5, 3.4, 0.6);
    unit('worker', 'woodcutter', 1.5, 3.3, -0.4);
    unit('worker', 'miner', 7.4, 0, 1.2);
    unit('worker', 'builder', -7.6, -1.4, 1.5);
    put(logPiece(), 4.4, 0.4, 3.6, 0.4).rotation.x = Math.PI / 2;
  },
};

// The trees, each at the three sizes the island grows them in, with the crew, a block, a wall and
// a stockpile for scale, and the three logs a tree comes down as beside the trunk they come out of.
const TREE_WIND = 0.004;
const windy = modelMaterial({ wind: TREE_WIND });
scenes.trees = {
  view: [0, 3.4, 0, 22],
  build() {
    const kinds = [nature.pine(0), nature.pine(1), nature.rowan()];
    kinds.forEach((g, i) => {
      [0.9, 1.0, 1.1].forEach((k, j) => {
        const m = put(g, -11 + i * 8 + j * 2.6, 0, -2.5 + (j % 2) * 2.2, 0.6 + j * 0.5, k);
        m.material = windy;
      });
    });
    // Three logs standing on one another, as they are the moment a tree is felled, and one lying.
    const log = logPiece();
    for (let n = 0; n < 3; n++) put(log, -13.6, LOG_LEN / 2 + n * LOG_LEN, 3.4);
    put(nature.pine(0), -15.4, 0, 3.4, 0).material = windy;
    put(log, -12.2, 0.4, 5.2, 0.5).rotation.x = Math.PI / 2;
    put(build.stoneBlock(0), -9.6, 0.5, 4.2);
    const stone = build.stoneBlock(0);
    for (let i = 0; i < 6; i++) for (let y = 0; y < 3; y++) put(stone, 2 + i, 0.5 + y, 5.4);
    stockpile('logs', 4, -5.4, 4.6, 0, true);
    unit('worker', 'woodcutter', -8.4, 4.2, Math.PI / 2);
    unit('worker', 'builder', 0.2, 3.6, 0);
    unit('worker', 'forager', 9.4, 3.2, 0);
  },
};

// Every load on the back of someone walking: one of each, a log seen from four sides, and the
// same loads enlarged on a block each.
// The weapon rack and what a store keeps that is not a material: blades and bows on racks, one to
// four of each; the five lamps standing on stockpiles, one to four; the same lying loose; and the
// watch beside them, armed and not, for size.
scenes.arms = {
  view: [0, 0.75, 0, 11],
  build() {
    const flag = (x: number, z: number, hex: number): void => {
      const m = put(rackFlag(), x, 0, z);
      m.material = (m.material as THREE.MeshStandardMaterial).clone();
      (m.material as THREE.MeshStandardMaterial).color.setHex(hex);
    };
    // Racks: an empty one, then one to four of each of the four kinds of arms.
    const ARMS: ResKind[] = ['halberd', 'sword', 'crossbow', 'bow'];
    const FLAGS: Partial<Record<ResKind, number>> = { halberd: 0x3f72b8, sword: 0xb5404c, crossbow: 0x9a9a3c, bow: 0x8f5fb8 };
    const rack = (x: number, z: number, kind: ResKind | null, n: number): void => {
      add(deviceObject(BT.Rack), x, 0, z);
      flag(x, z, (kind && FLAGS[kind]) ?? 0xd8d2c0);
      if (kind && n > 0) put(keptGoods(kind, n), x, 0, z);
    };
    rack(-6.6, 3.2, null, 0);
    ARMS.forEach((kind, i) => {
      for (let n = 1; n <= 4; n++) rack((i % 2 ? 0.6 : -6.6) + n * 1.4, i < 2 ? 3.2 : 5.6, kind, n);
    });
    // Seen from behind too: a rack stands whichever way its place turns it.
    for (const [i, kind] of ARMS.entries()) {
      add(deviceObject(BT.Rack), -3.3 + i * 2.2, 0, 8, Math.PI);
      put(keptGoods(kind, 4), -3.3 + i * 2.2, 0, 8, Math.PI);
    }
    // Lamps on stockpiles: a row for each, one to four standing on the deck.
    (['relay', 'sear', 'spark', 'mend', 'kindle'] as ResKind[]).forEach((k, row) => {
      const z = -1.4 - row * 2.7;
      for (let n = 1; n <= 4; n++) {
        put(pileBase(), -7.5 + n * 2.6, 0, z);
        put(keptGoods(k, n), -7.5 + n * 2.6, 0, z);
      }
      // And lying loose, at its three sizes.
      for (let level = 0; level < 3; level++) put(lyingGoods(k, level), 7 + level * 1.8, 0, z);
    });
    for (const [i, k] of ARMS.entries()) for (let level = 0; level < 3; level++) put(lyingGoods(k, level), 8.4 + level * 1.4, 0, 3 + i * 1.5);
    // One of each trade under arms, and beside them one who has not fetched their arms yet.
    (['halberdier', 'knight', 'arbalist', 'archer'] as Role[]).forEach((role, i) => {
      const a = unit('worker', role, -8.4, 3.2 + i * 1.3, Math.PI / 2);
      a.armed = true;
      a.garb = i === 0 ? 1 : i === 1 ? 3 : i === 2 ? 4 : 2;
      unit('worker', role, -9.6, 3.2 + i * 1.3, Math.PI / 2);
    });
    // On the way: each of the arms and two lamps, each on someone's back.
    ([...ARMS, 'relay', 'spark'] as ResKind[]).forEach((k, i) => {
      const u = unit('worker', i % 2 ? 'crafter' : 'builder', -4.4 + i * 1.6, 10, 0);
      holds.set(u, [k, 1]);
    });
  },
};

scenes.loads = {
  view: [0, 0.8, 0, 8],
  build() {
    const kinds: [Mat, number][] = [['logs', 1], ['wood', 3], ['stone', 2], ['gravel', 3], ['ore', 2], ['brim', 2], ['iron', 2], ['rope', 2], ['flax', 2], ['parts', 2]];
    kinds.forEach(([k, n], i) => {
      const u = unit('worker', ROLES[i % ROLES.length], -5.4 + i * 1.2, 0, 0);
      u.seed = 0;
      holds.set(u, [k, n]);
    });
    // A log carried towards, away, and to either side; the last one turned as the game turns loads now.
    [0, Math.PI, Math.PI / 2, -Math.PI / 2].forEach((yaw, i) => {
      const u = unit('worker', i % 2 ? 'builder' : 'woodcutter', -4.6 + i * 2.6, 3, yaw);
      u.seed = 0;
      holds.set(u, ['logs', 1]);
    });
    const odd = unit('worker', 'woodcutter', 6.2, 3, 0);
    odd.seed = 0.31;
    holds.set(odd, ['logs', 1]);
    const stone = build.stoneBlock(0);
    kinds.forEach(([k], i) => {
      if (k === 'logs') return;
      put(stone, -5.4 + i * 1.2, 0.5, -2.6);
      put(LOAD[k](), -5.4 + i * 1.2, 1.24, -2.6, 0, 3);
    });
    // The log a figure carries is the log that lies loose and the log in the stack.
    put(logPiece(), -6.4, 0.4, -2.6, 0).rotation.x = Math.PI / 2;
    for (let i = 0; i < 4; i++) for (let y = 0; y < 2; y++) put(stone, -2 + i, 0.5 + y, 5);
  },
};

scenes.beacon = {
  view: [0, 3, 0, 14],
  build() {
    add(beaconObject(), 0, 0, 0);
    const stone = [0, 1, 2].map((v) => build.stoneBlock(v));
    for (let i = -4; i <= 4; i++) for (let y = 0; y < 3; y++) put(stone[(i + y + 9) % 3], i + 0.5, y + 0.5, -4.5);
  },
};

// What lies and hangs about the hold: a rock come loose from dug ground (whole, and the pieces it breaks into),
// the pennon over whatever the keeper pointed at, and the wisps of the fallen on their rounds of the lamp.
scenes.fallen = {
  view: [0.5, 2.6, 0, 13],
  build() {
    add(beaconObject(), 0, 0, 0);
    for (let i = 0; i < 3; i++) {
      const a = 0.5 + i * 2.2;
      put(nature.spiritWisp(), Math.cos(a) * 1.3, 4.6 + i * 0.18, Math.sin(a) * 1.3, -a);
    }
    // A wisp on its own, three times the size, to be judged as a shape.
    put(nature.spiritWisp(), -3.2, 1.2, 2.6, 1.0, 3);
    // The rock: as it falls, and two of the pieces it may break into.
    put(nature.fallenRock(), 3.2, 0.44, 2.4, 0.4, 0.44);
    put(nature.fallenRock(), 4.3, 0.3, 2.9, 2.1, 0.3);
    put(nature.fallenRock(), 4.1, 0.27, 1.9, 4.0, 0.27);
    unit('worker', 'quarrier', 5.3, 2.4, Math.PI);
    // The pennon, over a tree, a boulder and a log that were pointed at.
    put(nature.pine(1), -4.6, 0, -1.2);
    put(nature.orderMark(), -4.6, 7.1, -1.2, 0.6, 1.9);
    put(nature.rock(1), 3.6, 0, -1.6);
    put(nature.orderMark(), 3.6, 1.45, -1.6, 0.6, 1.25);
    put(logPiece(), 1.2, 0.4, 3.4, 0.5).rotation.x = Math.PI / 2;
    put(nature.orderMark(), 1.2, 1.15, 3.4, 0.6, 1.15);
    put(nature.orderMark(), -1.4, 0.2, 3.2, 0.4, 3);
  },
};

// Figures are drawn by the game's own unit view, from stand-in units that this page moves about.
const folk: Unit[] = [];
// The craft pose asks which workshop a figure stands at: three stand-in blocks, one of each.
const shops: Record<number, { type: BT }> = { [-1]: { type: BT.Sawhorse }, [-2]: { type: BT.Loom }, [-3]: { type: BT.Furnace } };
// The figures stand on level ground: every column counts as worked, so nobody is lifted onto a slope.
const flat = { h: new Uint8Array(MAP * MAP).fill(GROUND), cut: new Uint8Array(MAP * MAP).fill(1), surfY: (): number => GROUND };
const cast = { units: folk, byId: new Map<number, Unit>(), world: { blocks: shops }, terrain: flat };
let pose = 'idle';
// What some figures carry whatever the pose: the material, how much, and whether they walk.
const holds = new Map<Unit, [ResKind, number]>();

// The game's unit view and its units belong to the game, and the game is sometimes in pieces while
// it is being worked on. When they cannot be loaded this page still opens: the crew is then drawn
// as plain standing figures (body, arms, legs and what they carry), which is enough for scale.
interface View { group: THREE.Group; update(t: number, selected: Set<number>, n: number): void }
let unitsView: View | null = null;
let makeUnit: ((id: number, kind: UnitKind, team: number, cell: number, rand: () => number) => Unit) | null = null;
try {
  const [uv, um] = await Promise.all([import('./render/unitsView'), import('./sim/units')]);
  makeUnit = um.makeUnit;
  unitsView = new uv.UnitsView(cast as unknown as Game);
  stage.scene.add(unitsView.group);
} catch (err) {
  console.warn('gallery: the game\'s unit view could not be loaded; figures are stand-ins.', err);
}
const standIns = new THREE.Group();
stage.scene.add(standIns);
const standBody = new Map<Role, Geo>();
let standArm: Geo | null = null, standLeg: Geo | null = null;
const standLoad = new Map<string, Geo>();

function unit(kind: UnitKind, role: Role, x: number, z: number, yaw = 0): Unit {
  const u = makeUnit
    ? makeUnit(1, kind, kind === 'worker' ? 0 : 1, 0, Math.random)
    : ({ id: 1, kind, team: kind === 'worker' ? 0 : 1, role, x: 0, y: 0, z: 0, yaw: 0, seed: 0, carry: null, carryN: 0, kit: 0, work: 0, swing: 0, hurt: 0, cd: 0, target: 0, seg: null, rag: false, task: null, alive: true } as unknown as Unit);
  u.role = role;
  u.x = root.position.x + x;
  u.y = GROUND;
  u.z = root.position.z + z;
  u.yaw = yaw;
  folk.push(u);
  cast.byId.set(u.id, u);
  return u;
}

/** The stand-in figures, when the game's own unit view is not there. */
function drawStandIns(): void {
  standIns.clear();
  if (unitsView) return;
  standArm ??= crewArm();
  standLeg ??= crewLeg();
  for (const u of folk) {
    if (u.kind !== 'worker') continue;
    const g = new THREE.Group();
    g.position.set(u.x, u.y, u.z);
    g.rotation.y = u.yaw;
    let body = standBody.get(u.role);
    if (!body) standBody.set(u.role, (body = crewBody(u.role)));
    const part = (geo: Geo, px: number, py: number, pz: number): THREE.Mesh => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(px, py, pz);
      m.castShadow = true;
      m.receiveShadow = true;
      g.add(m);
      return m;
    };
    part(body, 0, 0, 0);
    for (const sx of [-1, 1]) {
      part(standArm, sx * RIG.shoulderX, RIG.shoulderY, 0);
      part(standLeg, sx * RIG.hipX, RIG.hipY, 0);
    }
    if (u.carryN > 0 && u.carry) {
      let load = standLoad.get(u.carry);
      if (!load) standLoad.set(u.carry, (load = (LOAD as Record<string, () => Geo>)[u.carry]()));
      const m = part(load, RIG.creel[0], RIG.creel[1], RIG.creel[2]);
      m.scale.set(1, Math.min(1.5, 0.75 + 0.25 * u.carryN), 1);
      m.rotation.y = u.seed * 6;
    }
    standIns.add(g);
  }
}

const TRADES: readonly Role[] = ROLES;

scenes.crew = {
  view: [0, 0.55, 0, 5],
  build() {
    TRADES.forEach((r, i) => unit('worker', r, -3.15 + i * 0.9, 0));
    // The same eight seen from behind and from the side, and a block for scale.
    TRADES.forEach((r, i) => unit('worker', r, -3.15 + i * 0.9, -1.6, Math.PI));
    TRADES.forEach((r, i) => unit('worker', r, -3.15 + i * 0.9, -3.2, Math.PI / 2));
    put(build.stoneBlock(0), 4.4, 0.5, 0);
    put(build.timberBlock(0), -4.4, 0.5, 0);
  },
};

scenes.raiders = {
  view: [0, 1, 0, 8],
  build() {
    unit('scuttler', 'builder', -3.2, 0.4);
    unit('scuttler', 'builder', -2.4, -0.5, 0.7);
    unit('lobber', 'builder', -1.2, 0);
    unit('breaker', 'builder', 0.4, 0);
    unit('maw', 'builder', 3, 0);
    unit('worker', 'knight', 1.5, 1.2, Math.PI);
    unit('worker', 'builder', -2, 1.4, Math.PI);
    // Filling a moat: each carries a clod of earth over its back.
    unit('scuttler', 'builder', -4.4, 1.3, 0.5).cube = true;
    unit('breaker', 'builder', 1.9, -1, -0.4).cube = true;
    const stone = [0, 1, 2].map((v) => build.stoneBlock(v));
    for (let i = -5; i <= 5; i++) for (let y = 0; y < 3; y++) put(stone[(i + y + 9) % 3], i + 0.5, y + 0.5, -2.5);
  },
};

function act(dt: number): void {
  folk.forEach((u, i) => {
    u.seg = null;
    u.rag = false;
    u.work = pose === 'work' ? u.work + dt : 0;
    u.target = 0;
    u.carryN = 0;
    u.kit = 0;
    u.swing = Math.max(0, u.swing - dt);
    u.hurt = Math.max(0, u.hurt - dt);
    u.task = null;
    if (pose === 'walk') u.seg = { kind: 0 } as never;
    else if (pose === 'climb') u.seg = { kind: 1 } as never;
    else if (pose === 'jump') {
      // The jump over and over, slowed to a third so it can be looked at.
      const k = ((stage.time * 0.33 + i * 0.07) % 1.4) / 1.0;
      if (k < 1) u.seg = { kind: 3, t: k, dur: 1 } as never;
    } else if (pose === 'craft') {
      u.work += dt;
      u.task = { t: 'craft', block: -1 - (i % 3), phase: 2, timer: 0, out: null };
    } else if (pose === 'cut') {
      u.work += dt;
      u.task = { t: 'gather', node: 0, phase: 1, timer: 0 };
    }
    else if (pose === 'fight' || (pose === 'work' && u.team === 1)) {
      u.target = 1;
      u.cd -= dt;
      if (u.cd <= 0) {
        u.swing = 0.3;
        u.cd = UNITS[u.kind].cd;
      }
    } else if (pose === 'rag') {
      u.rag = true;
      u.qx = Math.SQRT1_2;
      u.qy = 0;
      u.qz = 0;
      u.qw = Math.SQRT1_2;
    } else if (pose === 'carry') {
      u.carry = (['logs', 'wood', 'flax', 'rope', 'ore', 'iron', 'brim', 'stone', 'gravel'] as const)[i % 9];
      u.carryN = 1 + (i % 3);
      if (i % 12 === 11) u.kit = BT.Ballista;
    }
    const held = holds.get(u);
    if (held) {
      u.carry = held[0];
      u.carryN = held[1];
      if (pose === 'idle') u.seg = { kind: 0 } as never;
    }
  });
}

const orbit = new OrbitControls(stage.camera, canvas);
orbit.enableDamping = true;
orbit.maxPolarAngle = Math.PI * 0.49;

const info = document.getElementById('info')!;
let current = '';

function open(name: string): void {
  holds.clear();
  const sc = scenes[name];
  if (!sc) return;
  current = name;
  show.clear();
  folk.length = 0;
  cast.byId.clear();
  const t0 = performance.now();
  sc.build();
  const ms = performance.now() - t0;
  let tris = 0;
  show.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh) tris += m.geometry.getAttribute('position').count / 3;
  });
  info.textContent = `${name}: ${show.children.length} pieces, ${tris} triangles, built in ${ms.toFixed(0)} ms`;
  cam(35, 32, sc.view[3], sc.view[0], sc.view[1], sc.view[2]);
  for (const b of document.querySelectorAll<HTMLButtonElement>('#bar button[data-scene]')) b.classList.toggle('on', b.dataset.scene === name);
}

/** Point the camera: yaw and pitch in degrees, distance, and what to look at. */
function cam(yaw: number, pitch: number, dist: number, x = orbit.target.x - root.position.x, y = orbit.target.y - root.position.y, z = orbit.target.z - root.position.z): void {
  const ya = (yaw * Math.PI) / 180, pa = (pitch * Math.PI) / 180;
  orbit.target.set(root.position.x + x, root.position.y + y, root.position.z + z);
  stage.camera.position.set(
    orbit.target.x + Math.sin(ya) * Math.cos(pa) * dist,
    orbit.target.y + Math.sin(pa) * dist,
    orbit.target.z + Math.cos(ya) * Math.cos(pa) * dist,
  );
  orbit.update();
}

/** Time of day: 0..1 is dawn to dusk, 1..2 the night. */
function tod(phase: number): void {
  clock.phase = phase;
  clock.darkness = THREE.MathUtils.smoothstep(phase, 0.93, 1.06) * (1 - THREE.MathUtils.smoothstep(phase, 1.9, 2));
}

const bar = document.getElementById('bar')!;
for (const name of Object.keys(scenes)) {
  const b = document.createElement('button');
  b.textContent = name;
  b.dataset.scene = name;
  b.addEventListener('click', () => open(name));
  bar.appendChild(b);
}
for (const name of ['idle', 'walk', 'jump', 'work', 'craft', 'cut', 'fight', 'climb', 'carry', 'rag']) {
  const b = document.createElement('button');
  b.textContent = name;
  b.addEventListener('click', () => (pose = name));
  bar.appendChild(b);
}
for (const [label, phase] of [['day', 0.35], ['dusk', 0.93], ['night', 1.4]] as const) {
  const b = document.createElement('button');
  b.textContent = label;
  b.addEventListener('click', () => tod(phase));
  bar.appendChild(b);
}

// For looking a model over from a script: gallery.cam(yaw, pitch, distance, x, y, z), gallery.open(name), gallery.tod(phase).
Object.assign(globalThis, { gallery: { cam, open, tod } });

let last = performance.now();
function frame(now: number): void {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  orbit.update();
  stage.setFocus(orbit.target, stage.camera.position.distanceTo(orbit.target));
  stage.updateEnvironment(fake, dt);
  setArtFrame(stage.time, 1 + 0.8 * clock.darkness);
  const tt = stage.time;
  act(dt);
  if (unitsView) unitsView.update(tt, new Set<number>(), 0);
  else drawStandIns();
  show.traverse((o) => {
    if (o.name === 'turret') o.rotation.y = Math.sin(tt * 0.5) * 0.9;
    else if (o.name === 'arm') o.rotation.x = -0.3 + 2.05 * Math.max(0, Math.sin(tt * 0.8)) ** 6;
    else if (o.name === 'flame') {
      const f = 0.9 + 0.2 * Math.sin(tt * 11) + 0.1 * Math.sin(tt * 23);
      o.scale.set(f, 0.85 + 0.3 * Math.sin(tt * 9) ** 2, f);
      o.rotation.y = tt * 2;
    } else if (o.name === 'beams') {
      o.rotation.y = tt * 0.5;
      ((o as THREE.Mesh).material as THREE.MeshBasicMaterial).opacity = 0.1 * clock.darkness;
    } else if (o.name === 'saw') o.position.x = Math.sin(tt * 9.5) * 0.15;
    else if (o.name === 'beater') o.position.y = 0.56 + Math.abs(Math.sin(tt * 5.2)) * 0.22;
    else if (o.name === 'bellows') o.position.y = 0.27 + 0.035 * (1 + Math.sin(tt * 6.5));
    else if (o.name === 'light') o.scale.setScalar(0.92 + 0.08 * Math.sin(tt * 2.4));
  });
  stage.render(dt);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

/** Triangles, size and build time of the models that are counted and stacked, for keeping an eye on cost. */
function measure(): Record<string, string> {
  const out: Record<string, string> = {};
  const note = (name: string, make: () => Geo): void => {
    const t0 = performance.now();
    const g = make();
    const ms = performance.now() - t0;
    g.computeBoundingBox();
    const b = g.boundingBox!;
    const f = (v: number): string => v.toFixed(2);
    out[name] = `${g.getAttribute('position').count / 3} tris, x ${f(b.min.x)}..${f(b.max.x)}, y ${f(b.min.y)}..${f(b.max.y)}, z ${f(b.min.z)}..${f(b.max.z)}, ${ms.toFixed(0)} ms`;
  };
  note('pileBase', pileBase);
  note('pileKerb', pileKerb);
  note('logPiece', logPiece);
  for (const k of PILES) for (let level = 1; level <= PILE_LEVELS[k]; level++) note(`pile ${k} ${level}`, () => pileGoods(k, level));
  note('pine 0', () => nature.pine(0));
  note('pine 1', () => nature.pine(1));
  note('rowan', () => nature.rowan());
  for (const k of ['logs', 'gravel', 'stone'] as const) note(`load ${k}`, () => LOAD[k]());
  for (const k of GOODS) note(`camp ${k} 4`, () => goods(k, FILL_LEVELS - 1));
  return out;
}

(window as unknown as Record<string, unknown>).gallery = { open, cam, tod, stage, folk, measure, setPose: (p: string) => (pose = p), scenes: Object.keys(scenes), get current() { return current; } };
open(new URLSearchParams(location.search).get('scene') ?? 'blocks');
