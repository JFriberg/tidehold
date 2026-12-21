// The things the crew sets down rather than stacks: depot, the three workshops (sawhorse, loom,
// furnace), ballista, catapult, powder keg, spikes, brazier and ward, and the beacon itself. Each is
// a small group of meshes; parts the game moves are found by name (turret, kick, bolt, arm, shot,
// flame, saw, beater, bellows, fire, light, lamp, beams).
import * as THREE from 'three';
import { BT } from '../sim/config';
import { type Geo, type Skin, artMaterial, ball, boulder, box, cone, cyl, ico, jitter, lathe, model, prism, taper, topTint, torus, tube } from './kit';
import { P } from './palette';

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

/** A leg that starts at the origin and runs down and outwards. */
function leg(len: number, thick: number, splay: number, turn: number, s: Skin): Geo {
  return box(thick, len, thick, s).translate(0, -len / 2, 0).rotateX(-splay).rotateY(turn);
}

function depot(root: THREE.Group): void {
  const parts: Geo[] = [];
  // Pallet.
  parts.push(box(0.92, 0.05, 0.92, WOOD_D).translate(0, 0.085, 0));
  for (const z of [-0.34, 0, 0.34]) parts.push(box(0.92, 0.06, 0.1, TAR).translate(0, 0.03, z));
  // Crates, one on another.
  parts.push(box(0.44, 0.38, 0.42, WOOD_L, 0.018).translate(-0.19, 0.3, -0.17));
  for (const y of [0.17, 0.43]) parts.push(box(0.455, 0.05, 0.435, WOOD_D).translate(-0.19, y, -0.17));
  parts.push(box(0.3, 0.25, 0.3, WOOD, 0.015).rotateY(0.45).translate(-0.2, 0.615, -0.15));
  // Barrel.
  parts.push(lathe([[0.115, 0], [0.15, 0.12], [0.15, 0.27], [0.115, 0.39]], 10, { ...WOOD, smooth: false }).translate(0.22, 0.11, 0.2));
  for (const y of [0.2, 0.41]) parts.push(cyl(0.147, 0.147, 0.035, 10, IRON_D).translate(0.22, y, 0.2));
  // Sack.
  parts.push(ball(0.15, { c: P.canvas, rough: 1 }, 8, 6).scale(1, 0.8, 1).translate(0.2, 0.22, -0.24));
  parts.push(cone(0.05, 0.09, 6, { c: P.canvas, rough: 1 }).translate(0.2, 0.36, -0.24));
  // Posts and a slanted awning with one stripe.
  for (const sx of [-1, 1]) {
    parts.push(box(0.06, 1.0, 0.06, TAR).translate(sx * 0.41, 0.6, -0.41));
    parts.push(box(0.06, 0.78, 0.06, TAR).translate(sx * 0.41, 0.49, 0.41));
  }
  const slope = Math.atan2(0.22, 0.82);
  parts.push(box(1.0, 0.03, 0.96, CANVAS).rotateX(slope).translate(0, 1.0, 0));
  parts.push(box(0.22, 0.034, 0.965, { c: P.brass, rough: 1 }).rotateX(slope).translate(0, 1.002, 0));
  root.add(part(model(parts, { dist: 0.3, strength: 0.75 })));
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
function sawhorse(root: THREE.Group): void {
  const parts: Geo[] = [];
  const bark: Skin = { c: [P.trunk, P.trunkLight], rough: 1, vary: 0.1 };
  // Two trestles of crossed legs, tied by a rail.
  for (const z of [-0.27, 0.27]) {
    for (const lean of [-1, 1]) parts.push(box(0.065, 0.66, 0.065, WOOD_D).rotateZ(lean * 0.5).translate(0, 0.27, z));
    parts.push(box(0.07, 0.07, 0.1, IRON_D).translate(0, 0.3, z));
  }
  parts.push(box(0.05, 0.05, 0.6, TAR).translate(0, 0.3, 0));
  // The log lying in the crotch of the legs, bark on, pale at the ends.
  parts.push(cyl(0.108, 0.1, 0.9, 8, bark, true).rotateX(X90).translate(0, 0.49, 0));
  for (const z of [-0.45, 0.45]) parts.push(cyl(0.1, 0.1, 0.006, 8, { c: P.endGrain, rough: 1 }).rotateX(X90).translate(0, 0.49, z));
  // The cut it is being sawn at.
  parts.push(cyl(0.112, 0.112, 0.012, 8, { c: P.endGrain, rough: 1 }, true).rotateX(X90).translate(0, 0.49, 0.08));
  // Sawn planks, stacked on two bearers, and what fell under the saw.
  for (const z of [-0.2, 0.2]) parts.push(box(0.24, 0.035, 0.05, TAR).translate(0.34, 0.018, z));
  for (let i = 0; i < 4; i++) {
    const off = i === 3 ? 0.03 : 0;
    parts.push(box(0.2, 0.036, 0.62 - i * 0.02, { c: i % 2 ? P.woodLight : P.endGrain, rough: 0.9, vary: 0.08 }).rotateY(off).translate(0.34, 0.055 + i * 0.038, off));
  }
  parts.push(ball(0.15, { c: [P.woodLight, P.endGrain], rough: 1, smooth: false, vary: 0.08 }, 7, 4).scale(1, 0.3, 0.8).translate(-0.22, 0.02, 0.1));
  root.add(part(model(parts, { dist: 0.3, strength: 0.75 })));

  // Bow saw: a bent wooden frame, a steel blade across its mouth.
  const saw: Geo[] = [
    tube([[-0.26, 0.0, 0], [-0.24, 0.2, 0], [0, 0.27, 0], [0.24, 0.2, 0], [0.26, 0.0, 0]], 0.016, 5, WOOD_L, 8),
    box(0.52, 0.03, 0.006, { c: P.steel, rough: 0.45, metal: 0.6 }),
  ];
  const sawPart = part(model(saw, false), 'saw');
  sawPart.position.set(0, 0.56, 0.08);
  root.add(sawPart);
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
    parts.push(box(0.09, 0.07, 0.5, TAR).translate(sx * 0.36, 0.035, 0));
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
  for (let i = 0; i < 3; i++) parts.push(torus(0.1 - i * 0.006, 0.024, 10, 5, { c: i === 1 ? P.linen : P.rope, rough: 1 }).translate(0.26, 0.03 + i * 0.042, 0.3));
  // A sheaf of flax leaning on the other post.
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * Math.PI * 2;
    const x = -0.36 + Math.cos(a) * 0.035, z = 0.26 + Math.sin(a) * 0.035;
    parts.push(tube([[x + 0.02, 0.0, z + 0.06], [x - 0.04, 0.62 + (i % 3) * 0.03, z - 0.17]], 0.008, 3, { c: [P.flaxDark, P.flax], rough: 1 }, 1));
    if (i % 2 === 0) parts.push(ico(0.024, 0, { c: P.flaxFlower, rough: 1 }).translate(x - 0.04, 0.64 + (i % 3) * 0.03, z - 0.17));
  }
  parts.push(cyl(0.05, 0.05, 0.03, 7, ROPE, true).rotateX(-0.36).translate(-0.37, 0.3, 0.2));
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
function furnace(root: THREE.Group): void {
  const parts: Geo[] = [];
  const rough: Skin = { c: [P.stoneDark, P.stone], rough: 0.98, smooth: false, vary: 0.12 };
  // The stack: three courses, each a little narrower, each turned against the one below.
  const courses: [number, number, number, number][] = [[0.45, 0.42, 0.0, 0.3], [0.41, 0.36, 0.3, 0.27], [0.35, 0.29, 0.57, 0.23]];
  courses.forEach(([r0, r1, y, h], i) => {
    const g = lathe([[r0, 0], [r0 + 0.012, h * 0.45], [r1, h]], 9, rough, 'none').rotateY(i * 0.35);
    parts.push(jitter(g, 0.012, 61 + i).translate(0, y, 0));
  });
  // A collar of clay round the throat, and the black of the throat itself.
  parts.push(lathe([[0.3, 0.8], [0.31, 0.86], [0.2, 0.875]], 9, { c: P.clay, rough: 0.95, smooth: false, vary: 0.08 }, 'none'));
  parts.push(cyl(0.2, 0.2, 0.012, 9, { c: P.soot, rough: 1 }).translate(0, 0.868, 0));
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
  parts.push(prism(arch(0.36, 0.36), 0.16, { c: P.stoneLight, vary: 0.08, rough: 0.97 }).translate(0, 0.0, 0.4));
  parts.push(prism(arch(0.24, 0.27), 0.05, { c: P.soot, rough: 1 }).translate(0, 0.0, 0.462));
  // Soot licking up the stone above the mouth.
  parts.push(box(0.2, 0.2, 0.01, { c: P.soot, rough: 1 }).rotateX(-0.2).translate(0, 0.46, 0.418));
  // Bellows on the side: two boards, a leather bag, an iron nozzle into the stack.
  const side: Geo[] = [
    box(0.16, 0.02, 0.3, WOOD_D).translate(0, 0.0, 0),
    lathe([[0.005, 0], [0.085, 0.04], [0.085, 0.09], [0.005, 0.12]], 7, { c: P.leatherDark, rough: 0.9, smooth: false }, 'none').scale(0.9, 1, 1.6).translate(0, 0.005, 0),
    cyl(0.018, 0.026, 0.14, 6, IRON_D).rotateX(X90).translate(0, 0.02, -0.2),
  ];
  for (const g of side) parts.push(g.rotateY(-X90).translate(0.56, 0.14, 0.05).rotateY(-0.25));
  // What it is fed with: a heap of ore, and a few lumps of brimstone.
  for (const [x, z, sz] of [[-0.42, 0.34, 0.07], [-0.33, 0.42, 0.055], [-0.46, 0.44, 0.045]] as const) {
    parts.push(ico(sz, 0, { c: P.ore, rough: 0.7, metal: 0.3, vary: 0.16 }).scale(1, 0.75, 1).translate(x, sz * 0.6, z));
  }
  parts.push(ico(0.04, 0, { c: P.brim, rough: 0.6, vary: 0.14, glow: 0.3 }).translate(-0.37, 0.1, 0.39));
  const body = model(parts, { dist: 0.32, strength: 0.75 });
  // Soot gathers towards the top.
  topTint(body, P.soot, 0.16, 1);
  root.add(part(body));

  // The fire: a bed of embers in the mouth and a glow in the throat.
  const fire: Geo[] = [
    prism(arch(0.2, 0.2), 0.02, { c: [P.ember, 0xffd27a], glow: 3.4, rough: 1 }).translate(0, 0.01, 0.468),
    cyl(0.17, 0.17, 0.01, 9, { c: P.ember, glow: 2.6, rough: 1 }).translate(0, 0.876, 0),
  ];
  for (const [x, y] of [[-0.05, 0.03], [0.04, 0.045], [0.0, 0.085]] as const) fire.push(ico(0.036, 0, { c: 0xffc46a, glow: 4, rough: 1 }).translate(x, y, 0.485));
  const firePart = part(model(fire, false), 'fire', false);
  root.add(firePart);

  const bellows = part(model([box(0.16, 0.02, 0.3, WOOD_L).rotateY(-X90)], false), 'bellows', false);
  bellows.position.set(0.56, 0.27, 0.05);
  bellows.rotation.y = -0.25;
  root.add(bellows);
}

/**
 * Ward: a standing stone crusted with brimstone, crowned by an iron cage in which a lump of it
 * burns with a pale light like daybreak. Tall, thin and pale where a brazier is squat and orange.
 * The light is its own part, so the game can make it pulse.
 */
function ward(root: THREE.Group): void {
  const parts: Geo[] = [];
  const stone: Skin = { c: [P.stoneDark, P.stoneLight], rough: 0.97, vary: 0.09 };
  // A ring of small stones round the foot.
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * Math.PI * 2 + 0.3;
    const r = 0.3 + (i % 2) * 0.03;
    parts.push(boulder(0.17, 0.11, 0.15, 5, 311 + i, { c: i % 3 ? P.rock : P.rockLight, rough: 0.97, vary: 0.1 }).rotateY(a).translate(Math.cos(a) * r, 0.04, Math.sin(a) * r));
  }
  // The stone itself: four-sided, tapering, leaning a hair, its corners knocked off.
  const body = taper(box(0.3, 0.92, 0.26, stone, 0.035), 0.56, 0.6);
  jitter(body, 0.012, 77);
  parts.push(body.rotateZ(0.035).translate(0, 0.46, 0));
  // A groove cut round it, picked out in yellow.
  parts.push(box(0.262, 0.03, 0.232, { c: P.brim, rough: 0.7, glow: 0.5 }).rotateZ(0.035).translate(0.004, 0.5, 0));
  // Brimstone crusting the foot and one shoulder.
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
    default:
      root.add(part(model([box(0.8, 0.8, 0.8, WOOD, 0.03).translate(0, 0.4, 0)])));
  }
  return root;
}

// ---- the beacon ------------------------------------------------------------------------------------

const lampMat = new THREE.MeshStandardMaterial({ color: 0xfff0c8, emissive: 0xffb347, emissiveIntensity: 2.2, roughness: 0.5 });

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
