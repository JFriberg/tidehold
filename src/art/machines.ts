// The things the crew sets down rather than stacks: the stockpile pallet, the four workshops
// (sawhorse, loom, furnace, lamp bench), ballista, catapult, powder keg, spikes, brazier, the lamps of
// the ward family (relay lamp, sear, spark and mend wards, kindling ward), the cairn lights of the
// skerries, and the beacon itself. Each is a small group of meshes; parts the game moves or shows
// and hides are found by name (turret, kick, bolt, arm, shot, flame, saw, beater, bellows, fire,
// light, hot, cold, lamp, beams).
import * as THREE from 'three';
import { BT } from '../sim/config';
import { type Geo, type Skin, artMaterial, ball, boulder, box, cone, cyl, ico, jitter, lathe, merge, model, prism, rnd, taper, tint, topTint, torus, tube } from './kit';
import { P } from './palette';
import { cog, hopperGoods, pileBase } from './goods';

const WOOD: Skin = { c: P.wood, vary: 0.1, rough: 0.9 };
const WOOD_L: Skin = { c: P.woodLight, vary: 0.1, rough: 0.9 };
const WOOD_D: Skin = { c: P.woodDark, vary: 0.08, rough: 0.9 };
const TAR: Skin = { c: P.woodTar, vary: 0.08, rough: 0.88 };
const IRON: Skin = { c: P.iron, rough: 0.45, metal: 0.6, vary: 0.05 };
const IRON_D: Skin = { c: P.ironDark, rough: 0.5, metal: 0.55, vary: 0.05 };
const ROPE: Skin = { c: P.rope, rough: 1 };
const CANVAS: Skin = { c: P.cream, vary: 0.04, rough: 1 };

function part(g: Geo, name = '', shadow = true): THREE.Mesh {
  const m = new THREE.Mesh(g, artMaterial());
  m.name = name;
  m.castShadow = shadow;
  m.receiveShadow = true;
  return m;
}

const X90 = Math.PI / 2;

/** The lit lens of the beacon and of a cairn: its own material, so that the game can dim it. */
const lampMat = new THREE.MeshStandardMaterial({ color: 0xfff0c8, emissive: 0xffb347, emissiveIntensity: 2.2, roughness: 0.5 });

/** A lens with no light in it: dull glass, a little glossy. */
function dressLens(g: Geo, hex: number): Geo {
  return tint(g, hex, 1);
}

/** A leg that starts at the origin and runs down and outwards. */
function leg(len: number, thick: number, splay: number, turn: number, s: Skin): Geo {
  return box(thick, len, thick, s).translate(0, -len / 2, 0).rotateX(-splay).rotateY(turn);
}

/**
 * A stockpile: a timber staging two cells square with a post at each corner, as high as the stack
 * it may hold (see `pileBase` in goods.ts). Its origin is the middle of its 2 x 2 footprint, on
 * the ground. It is drawn empty; what lies on it is drawn by the game from `pileGoods`, so the
 * staging says "store" and the stack on it says of what, and how much.
 */
function depot(root: THREE.Group): void {
  root.add(part(pileBase()));
}

function ballista(root: THREE.Group): void {
  // Tripod.
  const base: Geo[] = [];
  for (let i = 0; i < 3; i++) base.push(leg(0.62, 0.075, 0.42, (i * Math.PI * 2) / 3 + 0.5, WOOD_D).translate(0, 0.56, 0));
  base.push(cyl(0.11, 0.13, 0.1, 8, TAR).translate(0, 0.53, 0));
  base.push(cyl(0.17, 0.17, 0.04, 10, IRON_D).translate(0, 0.6, 0));
  root.add(part(model(base, { dist: 0.3 })));

  const turret = new THREE.Group();
  turret.name = 'turret';
  turret.position.set(0, 0.62, 0);
  root.add(turret);
  const kick = new THREE.Group();
  kick.name = 'kick';
  turret.add(kick);

  const top: Geo[] = [];
  // Stock, with a darker rail on top for the bolt to ride in.
  top.push(box(0.12, 0.1, 1.0, WOOD).translate(0, 0.05, 0.02));
  top.push(box(0.05, 0.02, 0.86, WOOD_D).translate(0, 0.108, 0.06));
  // Spring frame at the front.
  top.push(box(0.34, 0.2, 0.09, TAR).translate(0, 0.07, 0.4));
  for (const sx of [-1, 1]) top.push(cyl(0.045, 0.045, 0.24, 7, ROPE).translate(sx * 0.11, 0.07, 0.4));
  // Bow arms, swept back, iron at the tips.
  for (const sx of [-1, 1]) {
    top.push(taper(box(0.07, 0.5, 0.05, WOOD_D), 0.6).rotateZ(-sx * X90).translate(sx * 0.33, 0, 0).rotateY(-sx * 0.32).translate(0, 0.07, 0.4));
    top.push(box(0.04, 0.07, 0.05, IRON).translate(sx * 0.545, 0.07, 0.225));
  }
  // Winch at the back.
  top.push(cyl(0.035, 0.035, 0.26, 6, IRON_D).rotateZ(X90).translate(0, 0.07, -0.4));
  for (const sx of [-1, 1]) top.push(box(0.02, 0.16, 0.02, IRON_D).rotateX(sx * 0.6).translate(sx * 0.13, 0.07, -0.4));
  // String, drawn back to the trigger.
  for (const sx of [-1, 1]) top.push(tube([[sx * 0.55, 0.075, 0.225], [0, 0.125, -0.16]], 0.008, 4, ROPE, 1));
  kick.add(part(model(top, { ground: null, dist: 0.2 })));

  const bolt: Geo[] = [];
  bolt.push(cyl(0.016, 0.016, 0.74, 5, WOOD_L).rotateX(X90).translate(0, 0.135, 0.2));
  bolt.push(cone(0.034, 0.12, 5, IRON).rotateX(X90).translate(0, 0.135, 0.62));
  for (const a of [0, 1, 2]) bolt.push(box(0.004, 0.05, 0.11, { c: P.cream, rough: 1 }).translate(0, 0.03, 0).rotateZ((a * Math.PI * 2) / 3).translate(0, 0.135, -0.1));
  kick.add(part(model(bolt, false), 'bolt', false));
}

function catapult(root: THREE.Group): void {
  // A round deck the engine turns on.
  root.add(part(model([cyl(0.47, 0.49, 0.06, 14, TAR).translate(0, 0.03, 0)], false)));

  const turret = new THREE.Group();
  turret.name = 'turret';
  turret.position.set(0, 0.06, 0);
  root.add(turret);

  const fr: Geo[] = [];
  for (const sx of [-1, 1]) {
    fr.push(box(0.09, 0.09, 0.9, WOOD_D).translate(sx * 0.3, 0.05, 0));
    // Uprights, braced back and front.
    fr.push(box(0.08, 0.6, 0.09, WOOD).translate(sx * 0.3, 0.38, 0.12));
    fr.push(box(0.06, 0.52, 0.06, WOOD_D).rotateX(0.75).translate(sx * 0.3, 0.3, -0.1));
    fr.push(box(0.06, 0.4, 0.06, WOOD_D).rotateX(-0.7).translate(sx * 0.3, 0.26, 0.28));
    // Wheels.
    for (const sz of [-1, 1]) {
      fr.push(cyl(0.12, 0.12, 0.05, 10, WOOD_L).rotateZ(X90).translate(sx * 0.385, 0.07, sz * 0.3));
      fr.push(cyl(0.035, 0.035, 0.07, 6, IRON_D).rotateZ(X90).translate(sx * 0.385, 0.07, sz * 0.3));
    }
  }
  for (const z of [-0.4, 0.4]) fr.push(box(0.69, 0.08, 0.08, WOOD_D).translate(0, 0.05, z));
  // The twisted rope the arm is sprung on, and the padded beam that stops it.
  fr.push(cyl(0.075, 0.075, 0.52, 8, ROPE).rotateZ(X90).translate(0, 0.44, 0.12));
  fr.push(box(0.7, 0.09, 0.09, WOOD).translate(0, 0.69, 0.14));
  fr.push(box(0.3, 0.11, 0.05, CANVAS).translate(0, 0.69, 0.085));
  turret.add(part(model(fr, { ground: null, dist: 0.25 })));

  const arm = new THREE.Group();
  arm.name = 'arm';
  arm.position.set(0, 0.44, 0.12);
  turret.add(arm);
  const a: Geo[] = [];
  a.push(taper(box(0.075, 0.95, 0.075, WOOD), 0.75).rotateX(-X90).translate(0, 0, -0.36));
  // Spoon.
  a.push(lathe([[0.03, 0], [0.13, 0.03], [0.15, 0.1]], 8, IRON_D, 'bottom').translate(0, 0.02, -0.82));
  a.push(box(0.09, 0.03, 0.2, IRON_D).translate(0, 0.045, -0.7));
  arm.add(part(model(a, { ground: null, dist: 0.2 })));
  const shot = part(model([boulder(0.2, 0.17, 0.2, 9, 5, { c: P.rock, vary: 0.1, rough: 0.95 }).translate(0, 0.14, -0.82)], false), 'shot');
  arm.add(shot);
}

function keg(root: THREE.Group): void {
  const parts: Geo[] = [];
  const prof: [number, number][] = [[0.2, 0], [0.252, 0.15], [0.268, 0.31], [0.252, 0.47], [0.2, 0.62]];
  parts.push(lathe(prof, 12, { c: [P.woodDark, P.wood], vary: 0.12, rough: 0.9, smooth: false }));
  // A painted band: this one is not for drinking.
  parts.push(lathe([[0.262, 0.2], [0.274, 0.31], [0.262, 0.42]], 12, { c: P.danger, rough: 0.8, smooth: false, vary: 0.08 }, 'none'));
  for (const [r, y] of [[0.232, 0.08], [0.262, 0.2], [0.262, 0.42], [0.232, 0.54]] as const) parts.push(cyl(r + 0.01, r + 0.01, 0.04, 12, IRON_D).translate(0, y, 0));
  parts.push(cyl(0.03, 0.03, 0.04, 6, WOOD_D).translate(0.09, 0.63, 0));
  // Fuse, with a live end.
  parts.push(tube([[0.09, 0.64, 0], [0.12, 0.72, 0.03], [0.08, 0.8, 0.07]], 0.011, 4, ROPE));
  parts.push(ico(0.028, 0, { c: P.ember, glow: 4, rough: 1 }).translate(0.08, 0.81, 0.07));
  root.add(part(model(parts, { dist: 0.3 })));
}

function spikes(root: THREE.Group): void {
  const parts: Geo[] = [];
  parts.push(box(0.92, 0.07, 0.13, TAR).rotateY(0.2).translate(0, 0.035, 0));
  parts.push(box(0.13, 0.07, 0.92, TAR).rotateY(0.2).translate(0, 0.04, 0));
  const r = [0.1, 0.9, 0.35, 0.62, 0.2, 0.78, 0.5];
  for (let i = 0; i < 7; i++) {
    const ang = (i / 7) * Math.PI * 2 + 0.3;
    const out = i === 6 ? 0 : 0.2 + r[i] * 0.14;
    const lean = i === 6 ? 0.05 : 0.5 + r[(i + 2) % 7] * 0.25;
    const stake: Geo[] = [
      cyl(0.016, 0.04, 0.36, 6, { ...WOOD_L, smooth: false }).translate(0, 0.18, 0),
      cone(0.022, 0.1, 6, IRON).translate(0, 0.4, 0),
    ];
    for (const g of stake) parts.push(g.rotateX(lean).rotateY(ang).translate(Math.sin(ang) * out, 0.05, Math.cos(ang) * out));
  }
  root.add(part(model(parts, { dist: 0.2 }), '', false));
}

function brazier(root: THREE.Group): void {
  const parts: Geo[] = [];
  for (let i = 0; i < 3; i++) parts.push(leg(0.58, 0.04, 0.24, (i * Math.PI * 2) / 3, IRON_D).translate(0, 0.56, 0));
  parts.push(torus(0.105, 0.016, 10, 5, IRON_D).translate(0, 0.24, 0));
  parts.push(lathe([[0.05, 0.5], [0.19, 0.56], [0.25, 0.66], [0.26, 0.71]], 10, IRON_D, 'bottom'));
  parts.push(cyl(0.235, 0.235, 0.02, 10, { c: 0x241c18, rough: 1 }).translate(0, 0.665, 0));
  const spots: [number, number][] = [[0, 0], [0.11, 0.04], [-0.09, 0.08], [0.02, -0.12], [-0.06, -0.06]];
  for (const [x, z] of spots) parts.push(ico(0.055, 0, { c: P.ember, glow: 1.6, rough: 1, vary: 0.3 }).translate(x, 0.685, z));
  root.add(part(model(parts, { dist: 0.3 })));
  // The flame is its own piece so it can flicker. Its foot is at its origin.
  const fl = lathe([[0.0, 0], [0.1, 0.05], [0.125, 0.15], [0.075, 0.3], [0.0, 0.46]], 7, { c: [P.ember, 0xffe08a], glow: 3.2, rough: 1, smooth: false }, 'none');
  const flame = part(model([fl], false), 'flame', false);
  flame.position.set(0, 0.69, 0);
  root.add(flame);
}

// ---- workshops -------------------------------------------------------------------------------------

/**
 * Sawhorse: a log in a trestle with a bow saw in the cut, sawn planks stacked beside it.
 * The saw is its own part and slides along x while someone works.
 */
/**
 * How much larger than it was modelled each of the works stands: the crew are drawn that much larger
 * than their models, and what they work at is sized to them. The four that are two cells long (their
 * length along x) stand 1.8 times their model; the furnace and the two engines, on two cells by two, twice.
 */
export const WORK_SIZE: Partial<Record<number, number>> = {
  [BT.Sawhorse]: 1.8, [BT.Rack]: 1.8, [BT.Loom]: 1.8, [BT.Bench]: 1.8, [BT.Armoury]: 1.8, [BT.Bowyer]: 1.8, [BT.Fitter]: 1.8,
  [BT.Furnace]: 2, [BT.Ballista]: 2, [BT.Catapult]: 2,
};

/** The saw of the sawhorse: where it rests, how far it swings, and how far it sinks for every unit of work done. */
export const SAW = { x: 0.14, y: 0.775, swing: 0.13, sink: 0.2 } as const;

/**
 * Sawhorse: two trestles of crossed legs, tied by a rail, with a whole log lying in their crotch -
 * the same log that lies in a stockpile, two cells long once the model is brought to size. The bow
 * saw stands across it at the cut and is its own part. Under the log, between the trestles, the
 * planks that have come off it lie on two bearers. Its length runs along x.
 */
function sawhorse(root: THREE.Group): void {
  const parts: Geo[] = [];
  const bark: Skin = { c: [P.trunk, P.trunkLight], rough: 1, vary: 0.1 };
  const end: Skin = { c: P.endGrain, rough: 1 };
  // The trestles: legs crossed wide, so that a thick log lies low in them; a bolt where they cross.
  for (const x of [-0.31, 0.31]) {
    for (const lean of [-1, 1]) parts.push(box(0.07, 0.74, 0.07, WOOD_D, 0.008).rotateX(lean * 0.75).translate(x + lean * 0.036, 0.27, 0));
    parts.push(box(0.16, 0.075, 0.075, IRON_D).translate(x, 0.262, 0));
  }
  // The rail that ties them, low, and a brace from it to each trestle.
  parts.push(box(0.62, 0.05, 0.05, TAR).translate(0, 0.2, 0));
  // The log, bark on, pale at the ends: 0.4 thick and a little over a cell long as modelled.
  parts.push(cyl(0.2, 0.19, 1.04, 10, bark, true).rotateZ(X90).translate(0, 0.555, 0));
  for (const x of [-0.52, 0.52]) parts.push(cyl(0.19, 0.19, 0.008, 10, end).rotateZ(X90).translate(x, 0.555, 0));
  // A branch stub or two, so that it is a log and not a turned post.
  parts.push(cyl(0.03, 0.04, 0.07, 5, bark).rotateX(-0.9).translate(-0.3, 0.7, -0.12));
  parts.push(cyl(0.025, 0.035, 0.06, 5, bark).rotateX(0.8).translate(0.36, 0.69, 0.13));
  // The cut it is being sawn at: a pale ring round it.
  parts.push(cyl(0.206, 0.206, 0.014, 10, end, true).rotateZ(X90).translate(SAW.x, 0.555, 0));
  // Sawn planks under it, on two bearers, and what fell under the saw.
  for (const x of [-0.15, 0.15]) parts.push(box(0.05, 0.035, 0.3, TAR).translate(x, 0.018, 0));
  for (let i = 0; i < 3; i++) {
    const off = i === 2 ? 0.05 : 0;
    parts.push(box(0.5 - i * 0.02, 0.034, 0.2, { c: i % 2 ? P.woodLight : P.endGrain, rough: 0.9, vary: 0.08 }).rotateY(off).translate(off * 0.4, 0.053 + i * 0.036, off * 0.3));
  }
  parts.push(ball(0.13, { c: [P.woodLight, P.endGrain], rough: 1, smooth: false, vary: 0.08 }, 7, 4).scale(0.8, 0.26, 1).translate(SAW.x + 0.02, 0.02, 0.2));
  root.add(part(model(parts, { dist: 0.3, strength: 0.75 })));

  // Bow saw: a bent wooden frame, a steel blade across its mouth. It stands across the log.
  const saw: Geo[] = [
    tube([[0, 0.0, -0.27], [0, 0.2, -0.25], [0, 0.28, 0], [0, 0.2, 0.25], [0, 0.0, 0.27]], 0.016, 5, WOOD_L, 8),
    box(0.006, 0.03, 0.54, { c: P.steel, rough: 0.45, metal: 0.6 }),
  ];
  const sawPart = part(model(saw, false), 'saw');
  sawPart.position.set(SAW.x, SAW.y, 0);
  root.add(sawPart);
}

/** Where the weapons hang on a rack: the height of its pegs, how far behind the middle its rail runs, and each place along it. */
export const RACK = { pegY: 1.3, z: -0.1, places: [-0.27, -0.09, 0.09, 0.27], fork: 0.048 } as const;

/**
 * A weapon rack: a timber stand for one cell. Two braced side frames on sledge feet, a peg rail at
 * the top with a forked pair of pegs for each of its four places, and a board at the foot. It is
 * open on every side and has no roof, so that what hangs on it can be counted from the game's
 * height; the weapons themselves are drawn by the game (see `rackArms` in arms.ts). The front faces +z.
 */
function rack(root: THREE.Group): void {
  const parts: Geo[] = [];
  const pale: Skin = { c: P.woodLight, vary: 0.1, rough: 0.9 };
  for (const sx of [-1, 1]) {
    const x = sx * 0.41;
    // A sledge foot, a post that leans back a little, and a brace from the heel of the foot.
    parts.push(box(0.08, 0.06, 0.52, TAR, 0.012).translate(x, 0.03, -0.01));
    parts.push(box(0.064, 1.36, 0.064, WOOD, 0.01).rotateX(-0.1).translate(x, 0.71, -0.035));
    parts.push(box(0.046, 0.56, 0.046, WOOD_D).rotateX(0.42).translate(x, 0.3, -0.15));
    parts.push(box(0.096, 0.05, 0.12, IRON_D).translate(x, 0.078, 0.04));
  }
  // The peg rail, a cap board over it that sheds the wet, and the pegs: a fork for each place.
  parts.push(box(0.92, 0.075, 0.075, WOOD, 0.012).translate(0, RACK.pegY, RACK.z));
  parts.push(box(0.98, 0.022, 0.15, TAR).rotateX(0.2).translate(0, RACK.pegY + 0.065, RACK.z - 0.02));
  for (const x of RACK.places) {
    for (const f of [-1, 1]) parts.push(cyl(0.011, 0.011, 0.13, 5, pale).rotateX(X90).translate(x + f * RACK.fork, RACK.pegY, RACK.z + 0.1));
  }
  // A back rail that what hangs rests against, and the foot board with a lip.
  parts.push(box(0.82, 0.04, 0.04, WOOD_D).translate(0, 0.9, -0.07));
  parts.push(box(0.84, 0.03, 0.27, pale, 0.006).translate(0, 0.13, 0.03));
  parts.push(box(0.84, 0.055, 0.024, TAR).translate(0, 0.155, 0.17));
  root.add(part(model(parts, { dist: 0.28, strength: 0.7 })));
}

/**
 * Loom: a tall frame strung with pale thread, a strip of finished work at its foot, coils of rope
 * on its pegs and a sheaf of flax leaning on it. The beater bar is its own part and rides up and down.
 */
function loom(root: THREE.Group): void {
  const parts: Geo[] = [];
  const thread: Skin = { c: P.linen, rough: 1 };
  // Feet, posts, and the two beams the threads run between.
  for (const sx of [-1, 1]) {
    parts.push(box(0.09, 0.07, 0.48, TAR).translate(sx * 0.36, 0.035, 0));
    parts.push(box(0.075, 1.04, 0.075, WOOD_D, 0.012).translate(sx * 0.36, 0.56, 0));
    parts.push(box(0.05, 0.36, 0.05, WOOD_D).rotateX(0.62).translate(sx * 0.36, 0.2, -0.13));
  }
  parts.push(cyl(0.05, 0.05, 0.84, 7, WOOD).rotateZ(X90).translate(0, 1.03, 0));
  parts.push(cyl(0.062, 0.062, 0.84, 7, WOOD).rotateZ(X90).translate(0, 0.2, 0));
  // Warp: many threads, drawn as a few strips so the light gets through between them.
  for (let i = 0; i < 9; i++) parts.push(box(0.03, 0.78, 0.006, thread).translate(-0.28 + i * 0.07, 0.62, 0.004 * (i % 2 ? 1 : -1)));
  // The finished work wound on the lower beam: close-woven, with one dyed band.
  parts.push(box(0.6, 0.2, 0.012, { c: [P.canvas, P.linen], rough: 1, vary: 0.04 }).translate(0, 0.33, 0.012));
  parts.push(box(0.6, 0.035, 0.014, { c: P.flaxFlower, rough: 1 }).translate(0, 0.37, 0.013));
  // Rope: two coils hung on a peg, one on the ground.
  parts.push(cyl(0.012, 0.012, 0.1, 5, WOOD_L).rotateX(X90).translate(0.36, 0.78, 0.07));
  for (const [y, r] of [[0.7, 0.085], [0.68, 0.07]] as const) parts.push(torus(r, 0.02, 10, 5, ROPE).rotateX(X90).scale(1, 1.25, 1).translate(0.36, y - 0.02, 0.1 + (r - 0.07)));
  for (let i = 0; i < 3; i++) parts.push(torus(0.09 - i * 0.006, 0.024, 10, 5, { c: i === 1 ? P.linen : P.rope, rough: 1 }).translate(0.2, 0.03 + i * 0.042, 0.15));
  // A sheaf of flax leaning on the other post.
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * Math.PI * 2;
    const x = -0.36 + Math.cos(a) * 0.035, z = 0.2 + Math.sin(a) * 0.035;
    parts.push(tube([[x + 0.02, 0.0, z + 0.06], [x - 0.04, 0.62 + (i % 3) * 0.03, z - 0.17]], 0.008, 3, { c: [P.flaxDark, P.flax], rough: 1 }, 1));
    if (i % 2 === 0) parts.push(ico(0.024, 0, { c: P.flaxFlower, rough: 1 }).translate(x - 0.04, 0.64 + (i % 3) * 0.03, z - 0.17));
  }
  parts.push(cyl(0.05, 0.05, 0.03, 7, ROPE, true).rotateX(-0.36).translate(-0.37, 0.3, 0.14));
  root.add(part(model(parts, { dist: 0.28, strength: 0.7 })));

  const beater = part(model([box(0.66, 0.05, 0.04, WOOD_L, 0.008), box(0.6, 0.012, 0.05, { c: P.woodDark, rough: 0.9 }).translate(0, -0.03, 0)], false), 'beater');
  beater.position.set(0, 0.56, 0.03);
  root.add(beater);
}

/**
 * Furnace: a squat stack of rough stone, wider at the foot, with an arched mouth in front, a
 * soot-black throat on top and a bellows at its side. The fire in the mouth and the glow in the
 * throat are their own parts, shown only while it is lit.
 */
/** The furnace's bellows: in the back corner of its footprint, turned so that the nozzle points at the stack. */
const BELLOWS = { x: 0.4, z: -0.4, turn: 2.356 } as const;

/**
 * Where the furnace keeps things, in the measures of its model (it stands at twice that, on two
 * cells by two). The stack is set back; before its mouth lies a stone plate, where the bars it has
 * made are set down, and either side of the plate stands a timber bin - ore on the left as one
 * faces the mouth, brimglass on the right.
 */
export const FURNACE_AT = { stackZ: -0.13, plateY: 0.05, plateZ: 0.385, binX: 0.38, binZ: 0.35 } as const;

function furnace(root: THREE.Group): void {
  const parts: Geo[] = [];
  const F = FURNACE_AT;
  const rough: Skin = { c: [P.stoneDark, P.stone], rough: 0.98, smooth: false, vary: 0.12 };
  // The stack: three courses, each a little narrower, each turned against the one below.
  const courses: [number, number, number, number][] = [[0.37, 0.345, 0.0, 0.34], [0.335, 0.295, 0.34, 0.3], [0.285, 0.235, 0.64, 0.26]];
  courses.forEach(([r0, r1, y, h], i) => {
    const g = lathe([[r0, 0], [r0 + 0.012, h * 0.45], [r1, h]], 9, rough, 'none').rotateY(i * 0.35);
    parts.push(jitter(g, 0.012, 61 + i).translate(0, y, F.stackZ));
  });
  // A collar of clay round the throat, and the black of the throat itself.
  parts.push(lathe([[0.245, 0.9], [0.255, 0.96], [0.165, 0.975]], 9, { c: P.clay, rough: 0.95, smooth: false, vary: 0.08 }, 'none').translate(0, 0, F.stackZ));
  parts.push(cyl(0.165, 0.165, 0.012, 9, { c: P.soot, rough: 1 }).translate(0, 0.968, F.stackZ));
  // The mouth: a stone arch standing proud of the stack, black inside.
  const arch = (w: number, h: number): [number, number][] => {
    const pts: [number, number][] = [[-w / 2, 0], [w / 2, 0], [w / 2, h - w / 2]];
    for (let i = 1; i < 5; i++) {
      const a = (i / 5) * Math.PI;
      pts.push([(Math.cos(a) * w) / 2, h - w / 2 + (Math.sin(a) * w) / 2]);
    }
    pts.push([-w / 2, h - w / 2]);
    return pts;
  };
  parts.push(prism(arch(0.34, 0.38), 0.16, { c: P.stoneLight, vary: 0.08, rough: 0.97 }).translate(0, 0.0, 0.18));
  parts.push(prism(arch(0.22, 0.26), 0.05, { c: P.soot, rough: 1 }).translate(0, F.plateY, 0.242));
  // Soot licking up the stone above the mouth.
  parts.push(prism([[-0.085, 0], [0.085, 0], [0.06, 0.1], [0.012, 0.21], [-0.03, 0.15], [-0.07, 0.07]], 0.008, { c: P.soot, rough: 1 }).rotateX(-0.2).translate(0, 0.385, 0.232));
  // The plate before the mouth: three flags of pale stone, laid close. The bars are set down on it.
  for (const [x, w, d] of [[-0.165, 0.15, 0.29], [0, 0.17, 0.3], [0.165, 0.15, 0.285]] as const) {
    parts.push(box(w - 0.006, F.plateY, d, { c: [P.stoneLight, P.stone], rough: 0.95, vary: 0.07 }, 0.01).translate(x, F.plateY / 2, 0.5 - d / 2 - 0.004));
  }
  // A bin either side of the plate: boards on edge between four tarred posts, and a dab of paint
  // on the front board that says what goes in - rust for ore, yellow for brimglass.
  for (const sd of [-1, 1]) {
    const bx = sd * F.binX;
    for (const e of [-1, 1]) {
      parts.push(box(0.24, 0.11, 0.014, WOOD, 0.004).translate(bx, 0.065, F.binZ + e * 0.143));
      parts.push(box(0.014, 0.11, 0.272, WOOD_D, 0.004).translate(bx + e * 0.113, 0.065, F.binZ));
      for (const e2 of [-1, 1]) parts.push(box(0.03, 0.15, 0.03, TAR).translate(bx + e * 0.105, 0.075, F.binZ + e2 * 0.135));
    }
    parts.push(box(0.09, 0.05, 0.004, { c: sd < 0 ? P.ore : P.brim, rough: 0.9, vary: 0.05 }).translate(bx, 0.07, F.binZ + 0.152));
  }
  // Bellows in the back corner: two boards, a leather bag, an iron nozzle into the stack.
  const side: Geo[] = [
    box(0.16, 0.02, 0.3, WOOD_D).translate(0, 0.0, 0),
    lathe([[0.005, 0], [0.085, 0.04], [0.085, 0.09], [0.005, 0.12]], 7, { c: P.leatherDark, rough: 0.9, smooth: false }, 'none').scale(0.9, 1, 1.6).translate(0, 0.005, 0),
    cyl(0.018, 0.026, 0.14, 6, IRON_D).rotateX(X90).translate(0, 0.02, -0.2),
  ];
  for (const g of side) parts.push(g.rotateY(BELLOWS.turn).translate(BELLOWS.x, 0.14, BELLOWS.z));
  const body = model(parts, { dist: 0.32, strength: 0.75 });
  // Soot gathers towards the top.
  topTint(body, P.soot, 0.16, 1);
  root.add(part(body));

  // The fire: a bed of embers in the mouth and a glow in the throat.
  const fire: Geo[] = [
    prism(arch(0.18, 0.19), 0.02, { c: [P.ember, 0xffd27a], glow: 3.4, rough: 1 }).translate(0, F.plateY + 0.004, 0.274),
    cyl(0.14, 0.14, 0.01, 9, { c: P.ember, glow: 2.6, rough: 1 }).translate(0, 0.976, F.stackZ),
  ];
  for (const [x, y] of [[-0.05, 0.03], [0.04, 0.045], [0.0, 0.085]] as const) fire.push(ico(0.034, 0, { c: 0xffc46a, glow: 4, rough: 1 }).translate(x, F.plateY + y, 0.286));
  const firePart = part(model(fire, false), 'fire', false);
  root.add(firePart);

  const bellows = part(model([box(0.16, 0.02, 0.3, WOOD_L)], false), 'bellows', false);
  bellows.position.set(BELLOWS.x, 0.27, BELLOWS.z);
  bellows.rotation.y = BELLOWS.turn;
  root.add(bellows);
}

/**
 * What lies in one of the furnace's bins - ore or brimglass, at one of four levels, a load to each -
 * in the furnace's own frame, so that it is drawn with the furnace's own turn and size.
 */
export function furnaceStock(kind: 'ore' | 'brim', level: number): Geo {
  return hopperGoods(kind, level).scale(0.122, 0.125, 0.156).translate(kind === 'ore' ? -FURNACE_AT.binX : FURNACE_AT.binX, 0.004, FURNACE_AT.binZ);
}

/** The bars on the furnace's plate, `n` of them (1 to 8): four to a course, cast with a taper. In the furnace's own frame. */
export function furnaceBars(n: number): Geo {
  const F = FURNACE_AT;
  const r = rnd(331);
  const parts: Geo[] = [];
  for (let k = 0; k < Math.max(1, Math.min(8, n)); k++) {
    const course = k >> 2, i = k & 3;
    const bar = taper(box(0.098, 0.062, 0.2, IRON, 0.007), 0.8, 0.94);
    parts.push(bar.rotateY((r() - 0.5) * 0.07 + (course ? Math.PI : 0)).translate((i - 1.5) * 0.115 + (r() - 0.5) * 0.008, F.plateY + 0.031 + course * 0.063, F.plateZ + (r() - 0.5) * 0.014));
  }
  return model(parts, { dist: 0.1, strength: 0.5 });
}

/**
 * Ward: a standing stone crusted with brimglass, crowned by an iron cage in which a lump of it
 * burns with a pale light like daybreak. Tall, thin and pale where a brazier is squat and orange.
 * The light is its own part, so the game can make it pulse.
 */
function ward(root: THREE.Group): void {
  const parts: Geo[] = [];
  const stone: Skin = { c: [P.stoneDark, P.stoneLight], rough: 0.97, vary: 0.09 };
  // A ring of small stones round the foot: a part of its own, left behind when the ward is taken up.
  const foot: Geo[] = [];
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * Math.PI * 2 + 0.3;
    const r = 0.3 + (i % 2) * 0.03;
    foot.push(boulder(0.17, 0.11, 0.15, 5, 311 + i, { c: i % 3 ? P.rock : P.rockLight, rough: 0.97, vary: 0.1 }).rotateY(a).translate(Math.cos(a) * r, 0.04, Math.sin(a) * r));
  }
  root.add(part(model(foot, { dist: 0.2, strength: 0.6 }), 'foot'));
  // The stone itself: four-sided, tapering, leaning a hair, its corners knocked off.
  const body = taper(box(0.3, 0.92, 0.26, stone, 0.035), 0.56, 0.6);
  jitter(body, 0.012, 77);
  parts.push(body.rotateZ(0.035).translate(0, 0.46, 0));
  // A groove cut round it, picked out in yellow.
  parts.push(box(0.262, 0.03, 0.232, { c: P.brim, rough: 0.7, glow: 0.5 }).rotateZ(0.035).translate(0.004, 0.5, 0));
  // Brimglass crusting the foot and one shoulder.
  for (const [x, y, z, sz] of [[0.15, 0.1, 0.1, 0.06], [-0.13, 0.08, 0.13, 0.05], [0.05, 0.07, -0.16, 0.055], [-0.16, 0.16, -0.04, 0.04], [0.11, 0.27, 0.1, 0.035]] as const) {
    parts.push(ico(sz, 0, { c: sz > 0.05 ? P.brim : P.brimLight, rough: 0.6, vary: 0.14, glow: 0.3 }).scale(0.9, 1.35, 0.9).translate(x, y, z));
  }
  // The cage: an iron dish, four prongs curving up and in, a ring at the top.
  parts.push(lathe([[0.03, 0.9], [0.13, 0.94], [0.15, 0.99]], 8, IRON_D, 'bottom'));
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    const c = Math.cos(a), sn = Math.sin(a);
    parts.push(tube([[c * 0.14, 0.97, sn * 0.14], [c * 0.175, 1.1, sn * 0.175], [c * 0.13, 1.24, sn * 0.13], [c * 0.05, 1.33, sn * 0.05]], 0.012, 4, IRON_D, 5));
  }
  parts.push(torus(0.05, 0.012, 8, 4, IRON_D).translate(0, 1.33, 0));
  parts.push(cone(0.02, 0.09, 5, IRON_D).translate(0, 1.39, 0));
  // The lump that burns, under the light.
  parts.push(ico(0.07, 0, { c: P.brim, rough: 0.6, vary: 0.12, glow: 1.2 }).scale(1, 0.8, 1).translate(0, 1.02, 0));
  root.add(part(model(parts, { dist: 0.3, strength: 0.7 })));

  const light = part(model([ico(0.105, 1, { c: [P.wardLight, 0xffffff], glow: 2.3, rough: 1 }).scale(1, 1.25, 1)], false), 'light', false);
  light.position.set(0, 1.13, 0);
  root.add(light);
}

const STONE_S: Skin = { c: [P.stoneDark, P.stoneLight], rough: 0.97, vary: 0.09 };
const GLASS = (glow: number): Skin => ({ c: [P.wardLight, 0xffffff], glow, rough: 1 });

/** A few small stones round a foot: every lamp of the ward family stands in such a ring. */
function footRing(root: THREE.Group, r: number, n: number, seed: number): void {
  // (A part of its own, named `foot`: the stones are packed round a lamp where it stands, and stay
  // behind when it is taken up - a lamp in a store or on a back is drawn without them.)
  const parts: Geo[] = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + seed * 0.37;
    const rr = r + (i % 2) * 0.03;
    parts.push(boulder(0.16, 0.1, 0.14, 5, seed + i, { c: i % 3 ? P.rock : P.rockLight, rough: 0.97, vary: 0.1 }).rotateY(a).translate(Math.cos(a) * rr, 0.035, Math.sin(a) * rr));
  }
  root.add(part(model(parts, { dist: 0.2, strength: 0.6 }), 'foot'));
}

/**
 * The lamp bench, where brimglass is cast: a heavy trestle table with a clay crucible on a stone
 * hearth at one end, a mould tray with two cast lenses at the other, and a rack behind on which a
 * finished cage hangs. Low and long, with one tall hook: nothing else in the yard has that outline.
 */
function bench(root: THREE.Group): void {
  const parts: Geo[] = [];
  // Table.
  parts.push(box(0.94, 0.06, 0.46, WOOD_L, 0.012).translate(0, 0.47, 0.04));
  for (const x of [-0.38, 0.38]) {
    parts.push(leg(0.46, 0.06, 0.1, 0, WOOD_D).translate(x, 0.45, -0.1));
    parts.push(leg(0.46, 0.06, 0.1, Math.PI, WOOD_D).translate(x, 0.45, 0.18));
  }
  parts.push(box(0.8, 0.045, 0.045, WOOD_D).translate(0, 0.16, 0.06));
  // Hearth and crucible, at the left end.
  parts.push(box(0.36, 0.07, 0.36, STONE_S, 0.02).translate(-0.26, 0.535, 0.06));
  parts.push(lathe([[0.075, 0.57], [0.125, 0.62], [0.135, 0.74], [0.11, 0.79], [0.085, 0.79], [0.085, 0.66]], 9, { c: P.clay, rough: 0.9, vary: 0.08, smooth: false }, 'none').translate(-0.26, 0, 0.06));
  // Mould tray with two lenses cooling in it.
  parts.push(box(0.34, 0.035, 0.24, TAR).translate(0.22, 0.517, 0.1));
  for (const x of [0.14, 0.3]) {
    parts.push(torus(0.062, 0.012, 8, 4, IRON_D).rotateX(X90).translate(x, 0.55, 0.1));
    parts.push(lathe([[0, 0.02], [0.04, 0.012], [0.052, 0]], 8, GLASS(0.9), 'bottom').translate(x, 0.545, 0.1));
  }
  // Tongs, lying across the corner.
  parts.push(box(0.26, 0.014, 0.014, IRON_D).rotateY(0.3).translate(0.02, 0.51, 0.2));
  parts.push(box(0.26, 0.014, 0.014, IRON_D).rotateY(0.42).translate(0.02, 0.512, 0.21));
  // The rack behind: a post, an arm, and a finished cage hanging from it.
  parts.push(box(0.06, 1.26, 0.06, TAR).translate(0.4, 0.63, -0.22));
  parts.push(box(0.4, 0.05, 0.05, TAR).translate(0.22, 1.2, -0.22));
  parts.push(box(0.05, 0.3, 0.05, TAR).rotateZ(-0.75).translate(0.3, 1.08, -0.22));
  parts.push(cyl(0.006, 0.006, 0.16, 4, IRON_D).translate(0.08, 1.1, -0.22));
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + 0.4;
    const c = Math.cos(a), sn = Math.sin(a);
    parts.push(tube([[0.08 + c * 0.02, 1.02, -0.22 + sn * 0.02], [0.08 + c * 0.075, 0.93, -0.22 + sn * 0.075], [0.08 + c * 0.03, 0.83, -0.22 + sn * 0.03]], 0.008, 4, IRON_D, 4));
  }
  parts.push(ico(0.045, 0, GLASS(1.1)).translate(0.08, 0.925, -0.22));
  root.add(part(model(parts, { dist: 0.28, strength: 0.7 })));

  // The melt in the crucible: glows while the bench is worked.
  const fire = part(model([cyl(0.083, 0.083, 0.02, 9, { c: [P.ember, P.flame], glow: 2.4, rough: 1 })], false), 'fire', false);
  fire.position.set(-0.26, 0.765, 0.06);
  root.add(fire);
}

const STEEL: Skin = { c: P.steel, rough: 0.35, metal: 0.7, vary: 0.04 };

/**
 * The armourer's bench: an anvil on a stump, a grindstone in its frame, and between them a stake
 * with a finished helm on it. Low, round and one thin upright: an anvil's horn and a wheel are read
 * from any side. The iron on the anvil is its own part, and glows while the bench is worked.
 */
function armoury(root: THREE.Group): void {
  const parts: Geo[] = [];
  // The stump, banded so it does not split, and the anvil on it: waist, face, horn and heel.
  const ax = -0.31, az = 0.05;
  parts.push(cyl(0.15, 0.17, 0.3, 9, { c: [P.trunk, P.trunkLight], rough: 1, vary: 0.1 }, true).translate(ax, 0.15, az));
  parts.push(cyl(0.151, 0.151, 0.006, 9, { c: P.endGrain, rough: 1, vary: 0.08 }).translate(ax, 0.302, az));
  parts.push(torus(0.158, 0.014, 9, 4, IRON_D).rotateX(X90).translate(ax, 0.24, az));
  parts.push(taper(box(0.2, 0.035, 0.13, IRON_D, 0.006), 0.9).translate(ax, 0.322, az));
  parts.push(box(0.11, 0.085, 0.08, IRON_D, 0.006).translate(ax, 0.38, az));
  parts.push(box(0.26, 0.065, 0.11, IRON, 0.01).translate(ax + 0.025, 0.452, az));
  parts.push(cone(0.05, 0.17, 7, IRON).scale(1, 1, 0.9).rotateZ(X90).translate(ax - 0.185, 0.455, az));
  // A hammer lying against the stump.
  parts.push(box(0.032, 0.3, 0.032, WOOD_L).rotateZ(0.5).translate(ax + 0.2, 0.135, az + 0.1));
  parts.push(box(0.1, 0.055, 0.055, IRON_D, 0.005).rotateZ(0.5).translate(ax + 0.265, 0.255, az + 0.1));
  // The stake, and the helm on it: a round skull with a brim and a bar down over the nose.
  parts.push(box(0.045, 0.6, 0.045, TAR).translate(0.0, 0.3, -0.19));
  parts.push(box(0.2, 0.04, 0.04, TAR).translate(0.0, 0.03, -0.19));
  parts.push(box(0.04, 0.04, 0.2, TAR).translate(0.0, 0.03, -0.19));
  parts.push(lathe([[0.104, 0.0], [0.1, 0.03], [0.09, 0.075], [0.062, 0.115], [0, 0.13]], 9, STEEL, 'none').translate(0.0, 0.59, -0.19));
  parts.push(lathe([[0.104, 0.0], [0.128, -0.014], [0.128, -0.022], [0.1, -0.012]], 9, IRON, 'none').translate(0.0, 0.592, -0.19));
  parts.push(box(0.022, 0.1, 0.014, IRON).translate(0.0, 0.565, -0.088));
  // The grindstone: a wheel of pale stone on an axle between two trestles, a trough under it, a crank.
  const gx = 0.31;
  parts.push(cyl(0.21, 0.21, 0.065, 14, { c: [P.stoneLight, P.stone], rough: 0.98, vary: 0.06 }).rotateX(X90).translate(gx, 0.34, 0.02));
  parts.push(cyl(0.032, 0.032, 0.22, 6, IRON_D).rotateX(X90).translate(gx, 0.34, 0.02));
  for (const z of [-0.075, 0.115]) {
    parts.push(leg(0.4, 0.045, 0.3, X90, WOOD_D).translate(gx, 0.365, z));
    parts.push(leg(0.4, 0.045, 0.3, -X90, WOOD_D).translate(gx, 0.365, z));
  }
  parts.push(box(0.44, 0.08, 0.12, TAR, 0.008).translate(gx, 0.08, 0.02));
  parts.push(box(0.4, 0.006, 0.09, { c: 0x2d4654, rough: 0.3 }).translate(gx, 0.122, 0.02));
  parts.push(box(0.018, 0.12, 0.018, IRON_D).translate(gx, 0.4, 0.15));
  parts.push(cyl(0.013, 0.013, 0.07, 5, WOOD_L).rotateX(X90).translate(gx, 0.46, 0.18));
  root.add(part(model(parts, { dist: 0.26, strength: 0.7 })));

  // The iron in work, lying on the anvil's face: glows while somebody is at the bench.
  const fire = part(model([box(0.2, 0.022, 0.034, { c: [P.ember, P.flame], glow: 2.8, rough: 1 })], false), 'fire', false);
  fire.position.set(-0.28, 0.4955, 0.05);
  root.add(fire);
}

/**
 * The bowyer's bench: a shaving horse - a long low beam on splayed legs with a sloping rest and a
 * clamp that a foot holds shut - with a stave in work on it, and at its end a stand of staves and
 * one strung bow. Long and low, with a sheaf of thin uprights at one end.
 */
function bowyer(root: THREE.Group): void {
  const parts: Geo[] = [];
  const pale: Skin = { c: [P.woodLight, P.endGrain], rough: 0.85, vary: 0.08 };
  // The horse.
  parts.push(box(0.74, 0.05, 0.13, WOOD_L, 0.01).translate(0.1, 0.3, 0.06));
  for (const [x, turn] of [[-0.2, -X90], [0.4, X90]] as const) {
    for (const sz of [-1, 1]) parts.push(leg(0.33, 0.045, 0.24, turn + sz * 0.5, WOOD_D).translate(x, 0.3, 0.06 + sz * 0.035));
  }
  // The rest, sloping up to the clamp, and the clamp itself: an arm through the beam with a
  // block of a head above and a bar for the foot below.
  parts.push(box(0.34, 0.03, 0.11, WOOD, 0.006).rotateZ(0.2).translate(0.03, 0.375, 0.06));
  parts.push(box(0.04, 0.05, 0.11, WOOD_D).translate(0.17, 0.35, 0.06));
  parts.push(box(0.04, 0.46, 0.04, WOOD_D).rotateZ(-0.12).translate(0.2, 0.3, 0.06));
  parts.push(box(0.1, 0.075, 0.13, WOOD, 0.01).translate(0.172, 0.5, 0.06));
  parts.push(box(0.04, 0.035, 0.2, WOOD_D).translate(0.228, 0.085, 0.06));
  // The stave in work, held under the head, and what has come off it.
  parts.push(box(0.6, 0.02, 0.03, pale).rotateZ(0.2).translate(-0.06, 0.4, 0.06));
  const r = rnd(417);
  for (let i = 0; i < 6; i++) parts.push(torus(0.02, 0.006, 5, 3, pale).rotateX(r() * 2).rotateY(r() * 6).translate(-0.25 + r() * 0.3, 0.012, 0.16 + r() * 0.08));
  // The stand at the end: two posts and two rails, staves leaning in it, and one bow strung.
  const sx = -0.44;
  for (const z of [-0.2, 0.0]) parts.push(box(0.04, 0.72, 0.04, TAR).translate(sx, 0.36, z));
  for (const y of [0.3, 0.68]) parts.push(box(0.035, 0.035, 0.26, TAR).translate(sx, y, -0.1));
  for (const [z, lean, len] of [[-0.17, 0.05, 1.02], [-0.12, -0.04, 0.98], [-0.03, 0.07, 1.0]] as const) {
    parts.push(box(0.022, len, 0.03, pale).rotateX(lean).translate(sx + 0.04, len / 2, z));
  }
  // (The bow: a stave bent to its string.)
  parts.push(tube([[sx + 0.045, 0.02, -0.075], [sx + 0.135, 0.27, -0.075], [sx + 0.15, 0.5, -0.075], [sx + 0.135, 0.73, -0.075], [sx + 0.045, 0.98, -0.075]], 0.013, 5, { c: P.wood, rough: 0.8, vary: 0.06 }, 10));
  parts.push(box(0.004, 0.96, 0.004, ROPE).translate(sx + 0.045, 0.5, -0.075));
  // A tub of shafts, fletched and waiting for their heads.
  parts.push(lathe([[0.06, 0], [0.075, 0.16], [0.066, 0.16], [0.054, 0.012]], 8, TAR, 'bottom').translate(0.43, 0, -0.16));
  for (let i = 0; i < 5; i++) {
    const a = i * 1.3, lean = 0.1 + r() * 0.1;
    const shaft: Geo[] = [box(0.008, 0.36, 0.008, pale).translate(0, 0.18, 0), box(0.03, 0.07, 0.003, CANVAS).translate(0, 0.31, 0), box(0.003, 0.07, 0.03, CANVAS).translate(0, 0.31, 0)];
    for (const g of shaft) parts.push(g.rotateX(lean).rotateY(a).translate(0.43, 0.03, -0.16));
  }
  root.add(part(model(parts, { dist: 0.26, strength: 0.7 })));
}

/**
 * The fitter's bench: a heavy bench with a leg vice at its corner and, behind it, a broad board
 * on two posts with toothed wheels hung on its pegs. A wall of wheels over a table: nothing else
 * in the yard is as broad up there.
 */
function fitter(root: THREE.Group): void {
  const parts: Geo[] = [];
  // The bench: a thick top on two trestle ends, tied by a stretcher.
  parts.push(box(0.92, 0.07, 0.36, WOOD_L, 0.012).translate(0, 0.465, 0.06));
  for (const x of [-0.36, 0.36]) {
    parts.push(box(0.06, 0.43, 0.06, WOOD_D).translate(x, 0.215, -0.07));
    parts.push(box(0.06, 0.43, 0.06, WOOD_D).translate(x, 0.215, 0.19));
    parts.push(box(0.05, 0.05, 0.3, WOOD_D).translate(x, 0.1, 0.06));
  }
  parts.push(box(0.72, 0.045, 0.045, WOOD_D).translate(0, 0.1, 0.06));
  // The leg vice, at the right-hand corner: two jaws, a screw through them, a bar to turn it.
  parts.push(box(0.05, 0.56, 0.09, IRON_D, 0.006).translate(0.4, 0.3, 0.25));
  parts.push(box(0.05, 0.2, 0.09, IRON, 0.006).translate(0.4, 0.46, 0.3));
  parts.push(cyl(0.016, 0.016, 0.16, 6, IRON).rotateX(X90).translate(0.4, 0.44, 0.31));
  parts.push(cyl(0.008, 0.008, 0.15, 5, IRON_D).rotateZ(X90).translate(0.4, 0.44, 0.39));
  // On the top: a wheel half filed, the file, a hammer.
  for (const g of cog(0.07, 0.028, 9)) parts.push(g.translate(-0.05, 0.515, 0.08));
  parts.push(box(0.2, 0.01, 0.022, IRON).rotateY(0.5).translate(0.14, 0.506, 0.14));
  parts.push(box(0.05, 0.022, 0.022, WOOD_D).rotateY(0.5).translate(0.235, 0.512, 0.087));
  parts.push(box(0.16, 0.022, 0.022, WOOD_L).rotateY(-0.4).translate(-0.27, 0.512, 0.14));
  parts.push(box(0.06, 0.04, 0.04, IRON_D, 0.005).rotateY(-0.4).translate(-0.34, 0.522, 0.11));
  // The board behind, on two posts, and the wheels hung on it: three sizes, so it reads as made things.
  for (const x of [-0.4, 0.4]) parts.push(box(0.05, 1.1, 0.05, TAR).translate(x, 0.55, -0.2));
  // (The board is of pale planks, so the dark wheels read against it - and is left out of the
  // shading among the parts: a plank has corners only at its ends, and would come out dark all along.)
  const board: Geo[] = [];
  for (let i = 0; i < 6; i++) board.push(box(0.14, 0.5, 0.025, { c: [P.woodLight, P.endGrain], rough: 0.9, vary: 0.09 }, 0.006).translate(-0.3575 + i * 0.143, 0.83, -0.2));
  parts.push(box(0.9, 0.04, 0.06, TAR).translate(0, 1.09, -0.2));
  for (const [x, y, R, teeth] of [[-0.24, 0.84, 0.125, 11], [0.03, 0.9, 0.085, 9], [0.03, 0.7, 0.06, 8], [0.25, 0.8, 0.105, 10]] as const) {
    for (const g of cog(R, 0.028, teeth)) parts.push(g.rotateX(X90).rotateZ(x * 7).translate(x, y, -0.172));
    parts.push(cyl(0.012, 0.012, 0.05, 5, WOOD_L).rotateX(X90).translate(x, y, -0.165));
  }
  root.add(part(merge([model(parts, { dist: 0.28, strength: 0.7 }), model(board, false)])));
}

/**
 * A relay lamp: a tarred mast on a stone foot with one brimglass lens in an iron hoop at its head.
 * A ring on a stick, seen from anywhere. The lens is its own part: dark until the light reaches it.
 */
function relay(root: THREE.Group): void {
  const parts: Geo[] = [];
  footRing(root, 0.2, 5, 421);
  parts.push(taper(box(0.2, 0.14, 0.2, STONE_S, 0.02), 0.8).translate(0, 0.07, 0));
  parts.push(taper(box(0.085, 1.42, 0.085, TAR), 0.72).translate(0, 0.78, 0));
  for (const a of [0.6, 2.7, 4.8]) parts.push(box(0.035, 0.36, 0.035, TAR).translate(0, 0.16, 0).rotateZ(0.62).translate(0.11, 0.02, 0).rotateY(a));
  // Hoop, its bracket, and a little copper cowl over it.
  parts.push(torus(0.185, 0.02, 12, 4, IRON_D).translate(0, 1.66, 0));
  parts.push(box(0.03, 0.06, 0.03, IRON_D).translate(0, 1.47, 0));
  for (const sx of [-1, 1]) parts.push(box(0.016, 0.016, 0.05, IRON_D).translate(sx * 0.165, 1.66, 0));
  parts.push(lathe([[0.2, 1.84], [0.12, 1.88], [0.0, 1.93]], 8, { c: [0x3f7d6e, 0x79b5a0], rough: 0.7, metal: 0.25, smooth: false, vary: 0.08 }, 'bottom'));
  parts.push(cyl(0.01, 0.01, 0.05, 4, IRON_D).translate(0, 1.86, 0));
  // The frame the lens sits in, seen when the lens is dark.
  parts.push(lathe([[0, 0.022], [0.1, 0.014], [0.165, 0]], 10, { c: 0x4a5560, rough: 0.35, metal: 0.2, smooth: false }, 'none').rotateX(X90).translate(0, 1.66, 0.004));
  parts.push(lathe([[0, 0.022], [0.1, 0.014], [0.165, 0]], 10, { c: 0x4a5560, rough: 0.35, metal: 0.2, smooth: false }, 'none').rotateX(-X90).translate(0, 1.66, -0.004));
  root.add(part(model(parts, { dist: 0.3, strength: 0.7 })));

  const lens = lathe([[0, 0.04], [0.09, 0.03], [0.158, 0.004]], 10, GLASS(2.1), 'none');
  const light = part(model([lens.clone().rotateX(X90), lens.rotateX(-X90)], false), 'light', false);
  light.position.set(0, 1.66, 0);
  root.add(light);
}

/**
 * A spark ward: a squat drum of stone with three iron claws closing over a core of brimglass.
 * Low, wide and spiked, where the sear ward is tall and thin. Two cores, of which the game shows
 * one: `light` while it can throw, `hot` (a dull ember) while it is cooling.
 */
function sparkWard(root: THREE.Group): void {
  const parts: Geo[] = [];
  footRing(root, 0.36, 7, 517);
  parts.push(lathe([[0.33, 0], [0.3, 0.2], [0.24, 0.4], [0.2, 0.46], [0.0, 0.46]], 7, STONE_S, 'none'));
  parts.push(torus(0.245, 0.028, 7, 4, IRON_D).rotateX(X90).translate(0, 0.38, 0));
  parts.push(torus(0.305, 0.02, 7, 4, { c: P.brim, rough: 0.7, glow: 0.45 }).rotateX(X90).translate(0, 0.19, 0));
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + 0.5;
    const c = Math.cos(a), sn = Math.sin(a);
    parts.push(tube([[c * 0.21, 0.4, sn * 0.21], [c * 0.34, 0.66, sn * 0.34], [c * 0.3, 0.92, sn * 0.3], [c * 0.13, 1.1, sn * 0.13]], (t: number) => 0.03 - 0.02 * t, 5, IRON_D, 6));
    parts.push(cone(0.022, 0.1, 5, IRON).rotateZ(0.9).rotateY(-a).translate(c * 0.09, 1.13, sn * 0.09));
    parts.push(ico(0.045, 0, { c: i % 2 ? P.brim : P.brimLight, rough: 0.6, vary: 0.14, glow: 0.3 }).scale(0.9, 1.3, 0.9).translate(c * 0.3, 0.1, sn * 0.3));
  }
  parts.push(lathe([[0.05, 0.46], [0.11, 0.5], [0.13, 0.58]], 7, IRON_D, 'bottom'));
  root.add(part(model(parts, { dist: 0.3, strength: 0.7 })));

  const light = part(model([ico(0.125, 1, GLASS(2.4)).scale(1, 1.1, 1)], false), 'light', false);
  light.position.set(0, 0.76, 0);
  root.add(light);
  const hot = part(model([ico(0.11, 1, { c: [P.danger, P.ember], glow: 1.3, rough: 1 }).scale(1, 1.1, 1)], false), 'hot', false);
  hot.position.set(0, 0.76, 0);
  hot.visible = false;
  root.add(hot);
}

/**
 * A mend ward: a wide copper bowl gone green on a square plinth, roped round, brimming with a warm
 * light. The only lamp of the family that is a bowl, and the only one whose light is rose-gold.
 */
function mendWard(root: THREE.Group): void {
  const parts: Geo[] = [];
  footRing(root, 0.38, 6, 613);
  parts.push(taper(box(0.5, 0.34, 0.5, STONE_S, 0.03), 0.84).translate(0, 0.17, 0));
  parts.push(box(0.36, 0.1, 0.36, { c: P.stoneLight, rough: 0.97, vary: 0.07 }, 0.02).translate(0, 0.39, 0));
  for (const y of [0.1, 0.15, 0.2]) parts.push(torus(0.275 - (y - 0.1) * 0.25, 0.018, 4, 4, ROPE).rotateX(X90).rotateY(Math.PI / 4).translate(0, y, 0));
  const copper: Skin = { c: [0x3f7d6e, 0x79b5a0], rough: 0.7, metal: 0.25, smooth: false, vary: 0.08 };
  parts.push(lathe([[0.1, 0.44], [0.3, 0.52], [0.4, 0.66], [0.37, 0.67], [0.28, 0.56], [0.0, 0.5]], 10, copper, 'none'));
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + 0.2;
    parts.push(box(0.035, 0.2, 0.035, IRON_D).rotateZ(0.5).translate(0.33, 0.49, 0).rotateY(a));
  }
  root.add(part(model(parts, { dist: 0.3, strength: 0.7 })));

  // The light brims over the rim, so it is seen from the side as well as from above.
  const light = part(model([lathe([[0, 0.15], [0.2, 0.12], [0.35, 0.0]], 10, { c: [0xffb48a, 0xffe6c0], glow: 2.0, rough: 1, smooth: true }, 'none')], false), 'light', false);
  light.position.set(0, 0.6, 0);
  root.add(light);
}

/**
 * A kindling ward: three poles lashed at the head, and under them a fire-pot of iron on a chain,
 * with a lens in its side. A tripod: it looks like something carried out and set up for a job.
 */
function kindler(root: THREE.Group): void {
  const parts: Geo[] = [];
  footRing(root, 0.22, 5, 709);
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + 0.9;
    const c = Math.cos(a), sn = Math.sin(a);
    parts.push(tube([[c * 0.4, 0, sn * 0.4], [c * 0.02, 1.36, sn * 0.02], [-c * 0.07, 1.56, -sn * 0.07]], (t: number) => 0.034 - 0.012 * t, 5, TAR, 1));
  }
  parts.push(torus(0.05, 0.022, 7, 4, ROPE).rotateX(X90).translate(0, 1.3, 0));
  parts.push(torus(0.055, 0.02, 7, 4, ROPE).rotateX(X90).translate(0, 1.345, 0));
  parts.push(cyl(0.007, 0.007, 0.36, 4, IRON_D).translate(0, 1.1, 0));
  // The pot: a round belly, a rim, a lid with a knob.
  parts.push(lathe([[0.03, 0.56], [0.14, 0.62], [0.17, 0.76], [0.13, 0.88], [0.08, 0.9]], 8, IRON_D, 'bottom'));
  parts.push(lathe([[0.1, 0.9], [0.06, 0.94], [0.0, 0.95]], 8, IRON, 'none'));
  parts.push(ico(0.05, 0, { c: P.brim, rough: 0.6, vary: 0.12, glow: 0.8 }).scale(1, 0.8, 1).translate(0, 0.08, 0));
  root.add(part(model(parts, { dist: 0.3, strength: 0.7 })));

  // A band of light round the belly of the pot, and a glow at its mouth.
  const light = part(model([lathe([[0.176, -0.05], [0.2, 0], [0.176, 0.05]], 8, GLASS(2.2), 'none'), ico(0.075, 0, GLASS(2.2)).scale(1, 0.7, 1).translate(0, 0.17, 0)], false), 'light', false);
  light.position.set(0, 0.76, 0);
  root.add(light);
}

/**
 * A cairn light: an old lamp of the first keepers, on a cairn of sea-worn boulders, one on every
 * skerry. About two metres to its copper cap. It is the beacon's small cousin: the same green cap
 * and iron bars, but squat and rough. Two lenses, of which the game shows one: `cold` (dull, grey)
 * until it has been woken, `light` after; `beams` is a shaft of light standing up from it in the dark.
 *
 * A drowned light is the same lamp after the sea has had it: `growth` is the dark shell that has
 * closed over the cairn, with weed hung from the cap; `coldfire` is the raiders' own cold fire in
 * the lens, and `gloom` the shaft of it that stands over the skerry. Lit clean, all three go.
 * Origin: the middle of its cell, at ground level.
 */
export function cairnObject(seed: number): THREE.Group {
  const root = new THREE.Group();
  const parts: Geo[] = [];
  const s0 = 800 + Math.floor(seed * 90);
  // Three courses of boulders, each smaller and turned against the one below.
  const course = (n: number, r: number, y: number, size: number, turn: number): void => {
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + turn;
      parts.push(
        boulder(size * 1.15, size * 0.82, size, 6, s0 + i + n * 10, { c: (i + n) % 3 ? P.rock : P.rockDark, rough: 0.98, vary: 0.12 })
          .rotateY(a + 0.4)
          .translate(Math.cos(a) * r, y, Math.sin(a) * r),
      );
    }
  };
  course(6, 0.4, 0.17, 0.44, 0.2);
  course(4, 0.24, 0.5, 0.4, 0.9);
  course(3, 0.13, 0.8, 0.34, 0.3);
  parts.push(boulder(0.5, 0.2, 0.46, 6, s0 + 77, { c: P.rockLight, rough: 0.98, vary: 0.1 }).translate(0, 1.04, 0));
  // Moss low on the north side, and a splash of barnacle-white where the spray reaches.
  parts.push(ball(0.2, { c: P.moss, rough: 1, smooth: false, vary: 0.1 }, 6, 4).scale(1.3, 0.5, 0.8).translate(-0.3, 0.24, -0.33));
  parts.push(ball(0.13, { c: P.moss, rough: 1, smooth: false, vary: 0.1 }, 6, 4).scale(1.2, 0.5, 1).translate(0.18, 0.62, -0.26));
  // The lantern: a dish, four bars, a copper cap gone green, a vane-less spike.
  const bars: Skin = { c: P.ironDark, rough: 0.6, metal: 0.5 };
  parts.push(lathe([[0.06, 1.12], [0.2, 1.16], [0.22, 1.22]], 8, bars, 'bottom'));
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    parts.push(box(0.03, 0.4, 0.03, bars).translate(Math.cos(a) * 0.19, 1.4, Math.sin(a) * 0.19));
  }
  parts.push(lathe([[0.3, 1.58], [0.26, 1.63], [0.03, 1.88]], 8, { c: [0x3f7d6e, 0x79b5a0], rough: 0.7, metal: 0.25, smooth: false, vary: 0.08 }, 'bottom'));
  parts.push(cyl(0.012, 0.012, 0.2, 4, bars).translate(0, 1.96, 0));
  root.add(part(model(parts, { dist: 0.45, strength: 0.75 })));

  const lens = (): Geo => lathe([[0, 0], [0.1, 0.05], [0.15, 0.18], [0.1, 0.31], [0, 0.36]], 8, { c: 0xffffff, smooth: true }, 'none');
  const cold = part(model([dressLens(lens(), 0x55616b)], false), 'cold', false);
  cold.position.set(0, 1.22, 0);
  root.add(cold);
  const light = new THREE.Mesh(model([lens()], false), lampMat.clone());
  light.name = 'light';
  light.position.set(0, 1.22, 0);
  light.visible = false;
  root.add(light);

  // A shaft of light standing up from it: thin at the lamp, fading as it rises.
  const shaft = new THREE.CylinderGeometry(0.9, 0.12, 16, 12, 1, true).translate(0, 8, 0).toNonIndexed();
  const sp = shaft.getAttribute('position');
  const col: number[] = [];
  for (let i = 0; i < sp.count; i++) {
    const k = (1 - Math.min(1, sp.getY(i) / 16)) ** 2.4;
    col.push(k, k * 0.86, k * 0.58);
  }
  shaft.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  const beams = new THREE.Mesh(
    shaft,
    new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false }),
  );
  beams.name = 'beams';
  beams.position.set(0, 1.5, 0);
  beams.renderOrder = 4;
  beams.frustumCulled = false;
  root.add(beams);

  // What the sea makes of a lamp it has taken: plates of the same dark shell the raiders wear,
  // lapped over the boulders like scales, barnacles in the joints, weed hanging from the cap.
  const growth: Geo[] = [];
  const shell: Skin = { c: [P.chitin, P.chitinLight], rough: 0.42, vary: 0.1 };
  const rg = (k: number): number => ((Math.sin((s0 + k) * 12.9898) * 43758.5453) % 1 + 1) % 1;
  for (let i = 0; i < 9; i++) {
    const tier = i % 3;
    const a = (i / 9) * Math.PI * 2 + tier * 0.7;
    const rr = 0.56 - tier * 0.13;
    const plate = boulder(0.4 - tier * 0.05, 0.09, 0.32 - tier * 0.04, 5, s0 + 300 + i, shell);
    // Each plate leans in against the cairn, its upper edge under the one above.
    growth.push(plate.rotateZ(1.05 - tier * 0.12).rotateY(-a).translate(Math.cos(a) * rr, 0.2 + tier * 0.3, Math.sin(a) * rr));
  }
  growth.push(boulder(0.42, 0.11, 0.4, 5, s0 + 333, shell).rotateZ(0.2).translate(0.02, 1.08, 0));
  for (let i = 0; i < 10; i++) {
    const a = rg(i) * Math.PI * 2;
    const y = 0.12 + rg(i + 40) * 0.9;
    const rr = 0.56 - y * 0.3;
    growth.push(cyl(0.014, 0.038, 0.05, 5, { c: P.barnacle, rough: 1, vary: 0.08 }).rotateZ(-1.1).rotateY(-a).translate(Math.cos(a) * rr, y, Math.sin(a) * rr));
  }
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + 0.3;
    const cx = Math.cos(a), cz = Math.sin(a);
    const len = 0.5 + rg(i + 80) * 0.5;
    growth.push(
      tube([[cx * 0.27, 1.62, cz * 0.27], [cx * 0.34, 1.62 - len * 0.5, cz * 0.34], [cx * (0.36 + rg(i) * 0.1), 1.62 - len, cz * (0.36 + rg(i) * 0.1)]], (t) => 0.034 - t * 0.02, 4, {
        c: [P.kelp, P.leafDark], rough: 0.5, vary: 0.1,
      }),
    );
  }
  const grown = part(model(growth, { dist: 0.35, strength: 0.7 }), 'growth');
  grown.visible = false;
  root.add(grown);
  const coldfire = part(model([lathe([[0, 0], [0.1, 0.05], [0.15, 0.18], [0.1, 0.31], [0, 0.36]], 8, { c: P.glow, glow: 3.2, rough: 1, smooth: true }, 'none')], false), 'coldfire', false);
  coldfire.position.set(0, 1.22, 0);
  coldfire.visible = false;
  root.add(coldfire);
  const murk = new THREE.CylinderGeometry(1.3, 0.14, 13, 12, 1, true).translate(0, 6.5, 0).toNonIndexed();
  const mp = murk.getAttribute('position');
  const mcol: number[] = [];
  for (let i = 0; i < mp.count; i++) {
    const k = (1 - Math.min(1, mp.getY(i) / 13)) ** 2.2;
    mcol.push(k * 0.34, k * 0.9, k);
  }
  murk.setAttribute('color', new THREE.Float32BufferAttribute(mcol, 3));
  const gloom = new THREE.Mesh(
    murk,
    new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false }),
  );
  gloom.name = 'gloom';
  gloom.position.set(0, 1.5, 0);
  gloom.renderOrder = 4;
  gloom.frustumCulled = false;
  gloom.visible = false;
  root.add(gloom);
  return root;
}

/** A device (anything set down that is not a plain block). Origin: bottom centre of its cell. */
export function deviceObject(type: BT): THREE.Group {
  const root = new THREE.Group();
  switch (type) {
    case BT.Depot:
      depot(root);
      break;
    case BT.Ballista:
      ballista(root);
      break;
    case BT.Catapult:
      catapult(root);
      break;
    case BT.Keg:
      keg(root);
      break;
    case BT.Spikes:
      spikes(root);
      break;
    case BT.Brazier:
      brazier(root);
      break;
    case BT.Sawhorse:
      sawhorse(root);
      break;
    case BT.Loom:
      loom(root);
      break;
    case BT.Furnace:
      furnace(root);
      break;
    case BT.Ward:
      ward(root);
      break;
    case BT.Bench:
      bench(root);
      break;
    case BT.Armoury:
      armoury(root);
      break;
    case BT.Bowyer:
      bowyer(root);
      break;
    case BT.Fitter:
      fitter(root);
      break;
    case BT.Relay:
      relay(root);
      break;
    case BT.Spark:
      sparkWard(root);
      break;
    case BT.Mend:
      mendWard(root);
      break;
    case BT.Kindler:
      kindler(root);
      break;
    case BT.Rack:
      rack(root);
      break;
    default:
      root.add(part(model([box(0.8, 0.8, 0.8, WOOD, 0.03).translate(0, 0.4, 0)])));
  }
  const size = WORK_SIZE[type];
  if (size) root.scale.setScalar(size);
  return root;
}

// ---- the beacon ------------------------------------------------------------------------------------

/**
 * The beacon: a whitewashed light tower on a stone foot, 2 x 2 cells, about six metres to the vane.
 * Origin: the middle of its footprint, at ground level. The door faces +z.
 */
export function beaconObject(): THREE.Group {
  const root = new THREE.Group();
  const SIDES = 12;
  const parts: Geo[] = [];
  const stone: Skin = { c: P.stoneDark, vary: 0.1, rough: 0.97 };
  // Foot: two steps of heavy stone.
  parts.push(box(2.0, 0.42, 2.0, stone, 0.07).translate(0, 0.21, 0));
  parts.push(box(1.72, 0.3, 1.72, { c: P.stone, vary: 0.1, rough: 0.97 }, 0.06).translate(0, 0.55, 0));
  // Tower: a flared foot, a dark band a third of the way up as a daymark, whitewash above and below.
  const wash: Skin = { c: [0xcfc7b3, P.whitewash], rough: 0.92, smooth: false, vary: 0.035 };
  parts.push(lathe([[0.84, 0.7], [0.76, 0.98], [0.7, 1.75]], SIDES, wash, 'none'));
  parts.push(lathe([[0.7, 1.75], [0.672, 2.45]], SIDES, { c: P.slateDark, rough: 0.9, smooth: false, vary: 0.05 }, 'none'));
  parts.push(lathe([[0.672, 2.45], [0.61, 3.9]], SIDES, { c: P.whitewash, rough: 0.92, smooth: false, vary: 0.035 }, 'none'));
  // Door, in a stone surround.
  const arch = (w: number, h: number): [number, number][] => {
    const pts: [number, number][] = [[-w / 2, 0], [w / 2, 0], [w / 2, h - w / 2]];
    for (let i = 1; i < 6; i++) {
      const a = (i / 6) * Math.PI;
      pts.push([(Math.cos(a) * w) / 2, h - w / 2 + (Math.sin(a) * w) / 2]);
    }
    pts.push([-w / 2, h - w / 2]);
    return pts;
  };
  parts.push(prism(arch(0.56, 0.86), 0.2, { c: P.stoneLight, vary: 0.08, rough: 0.97 }).translate(0, 0.7, 0.72));
  parts.push(prism(arch(0.4, 0.74), 0.06, { c: P.woodDark, vary: 0.08, rough: 0.9 }).translate(0, 0.7, 0.815));
  parts.push(box(0.03, 0.1, 0.03, { c: P.brass, metal: 0.6, rough: 0.4 }).translate(0.12, 1.04, 0.85));
  // Two small windows, climbing round the tower.
  for (const [ang, y, r] of [[2.2, 2.05, 0.69], [4.4, 3.15, 0.64]] as const) {
    parts.push(box(0.2, 0.34, 0.12, { c: P.stoneLight, vary: 0.06, rough: 0.97 }).translate(0, y, r - 0.02).rotateY(ang));
    parts.push(box(0.11, 0.24, 0.13, { c: 0x1d2228, rough: 0.6 }).translate(0, y, r - 0.012).rotateY(ang));
  }
  // Gallery: a stone corbel, a deck, and an iron rail.
  parts.push(lathe([[0.61, 3.9], [0.95, 4.1], [0.95, 4.18], [0.5, 4.18]], SIDES, { c: P.stone, rough: 0.96, smooth: false, vary: 0.06 }, 'none'));
  const rail: Skin = { c: P.ironDark, rough: 0.5, metal: 0.55 };
  for (let i = 0; i < SIDES; i++) {
    const a = ((i + 0.5) / SIDES) * Math.PI * 2;
    parts.push(box(0.03, 0.34, 0.03, rail).translate(Math.sin(a) * 0.9, 4.35, Math.cos(a) * 0.9));
  }
  parts.push(torus(0.9, 0.02, SIDES, 4, rail).translate(0, 4.52, 0));
  parts.push(torus(0.9, 0.012, SIDES, 4, rail).translate(0, 4.36, 0));
  // Lantern room: a low wall, eight glazing bars, a copper roof gone green.
  parts.push(lathe([[0.5, 4.18], [0.5, 4.34]], 8, { c: P.slateDark, rough: 0.8, smooth: false }, 'none'));
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
    parts.push(box(0.045, 0.74, 0.045, rail).translate(Math.sin(a) * 0.48, 4.7, Math.cos(a) * 0.48));
  }
  parts.push(lathe([[0.72, 5.04], [0.66, 5.1], [0.07, 5.62]], 8, { c: [0x3f7d6e, 0x79b5a0], rough: 0.7, metal: 0.25, smooth: false, vary: 0.08 }, 'bottom'));
  parts.push(ball(0.075, { c: P.brass, metal: 0.7, rough: 0.35 }, 8, 6).translate(0, 5.66, 0));
  parts.push(cyl(0.012, 0.012, 0.42, 4, rail).translate(0, 5.9, 0));
  parts.push(prism([[-0.2, -0.03], [0.1, -0.03], [0.1, -0.08], [0.24, 0], [0.1, 0.08], [0.1, 0.03], [-0.2, 0.03], [-0.14, 0]], 0.012, { c: P.ironDark, rough: 0.5, metal: 0.5 }).translate(0, 6.04, 0).rotateY(0.6));
  const body = part(model(parts, { dist: 0.6, strength: 0.7 }));
  root.add(body);

  // The light itself: its own material, so the game can dim it as the beacon takes damage.
  const lamp = new THREE.Mesh(model([lathe([[0.0, 0], [0.2, 0.08], [0.3, 0.3], [0.2, 0.52], [0.0, 0.62]], 8, { c: 0xffffff, smooth: true }, 'none')], false), lampMat.clone());
  lamp.name = 'lamp';
  lamp.position.set(0, 4.36, 0);
  root.add(lamp);

  // Two beams sweeping round, seen only in the dark.
  const beamGeo = new THREE.CylinderGeometry(1.25, 0.14, 18, 16, 1, true);
  beamGeo.rotateZ(Math.PI / 2);
  beamGeo.translate(-9.2, 0, 0);
  const second = beamGeo.clone().rotateY(Math.PI);
  const pos: number[] = [];
  const col: number[] = [];
  for (const g of [beamGeo, second]) {
    const ni = g.toNonIndexed();
    const p = ni.getAttribute('position');
    for (let i = 0; i < p.count; i++) {
      pos.push(p.getX(i), p.getY(i), p.getZ(i));
      const d = Math.min(1, Math.hypot(p.getX(i), p.getZ(i)) / 18.2);
      const k = (1 - d) ** 3;
      col.push(k, k * 0.84, k * 0.55);
    }
  }
  const bg = new THREE.BufferGeometry();
  bg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  bg.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  const beams = new THREE.Mesh(
    bg,
    new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false }),
  );
  beams.name = 'beams';
  beams.position.set(0, 4.66, 0);
  beams.renderOrder = 4;
  beams.frustumCulled = false;
  root.add(beams);
  return root;
}
