// The raiders: things the tide leaves on the rock at night. Wet dark shell, pale bellies, barnacles
// and weed, and one cold light that every one of them carries somewhere. Four kinds, four outlines:
// scuttler (low, wide, many legs), breaker (hunched, one huge club arm), lobber (a bag on stilts
// with a spout) and maw (a mouth that walks, with a lure). All face +z and stand on y = 0.
import { type Geo, type Skin, ball, boulder, box, cone, cyl, ico, lathe, model, skew, torus, tube } from './kit';
import { P } from './palette';

const SHELL: Skin = { c: [0x1c2b33, P.chitin], rough: 0.42, metal: 0.1, smooth: true };
const SHELL_F: Skin = { c: P.chitin, rough: 0.45, metal: 0.1, vary: 0.1 };
const PLATE: Skin = { c: P.chitinLight, rough: 0.5, metal: 0.1, vary: 0.12 };
const BELLY: Skin = { c: P.belly, rough: 0.6, smooth: true };
const TOOTH: Skin = { c: 0xd9d2bd, rough: 0.6 };
const WEED: Skin = { c: P.kelp, rough: 0.8, vary: 0.1 };
const BARNACLE: Skin = { c: P.barnacle, rough: 1, vary: 0.1 };
const LIGHT: Skin = { c: P.glow, glow: 3.4, rough: 1 };
const X90 = Math.PI / 2;

const barnacle = (x: number, y: number, z: number, s = 1): Geo => cyl(0.018 * s, 0.045 * s, 0.05 * s, 6, BARNACLE).translate(x, y, z);
const weed = (x: number, y: number, z: number, len: number, lean = 0): Geo => box(0.05, len, 0.012, WEED).translate(0, -len / 2, 0).rotateZ(lean).translate(x, y, z);

export const TIDE_RIG = {
  scuttler: { hipY: 0.36, hipX: 0.2, hipZ: [0.15, 0, -0.15] as const },
  lobber: { hipY: 0.52, hipX: 0.19, hipZ: [0.14, -0.14] as const, leg: 1.45 },
  breaker: { hipY: 0.52, hipX: 0.23, club: [-0.5, 1.12, 0.12] as const, arm: [0.46, 1.0, 0.2] as const },
  maw: { hipY: 0.86, hipX: 0.45, leg: 1.62, hinge: [0, 1.5, -0.42] as const },
};

/** A jointed, pointed leg reaching out along +x from the hip (the origin) down to the ground. */
export function stiltLeg(): Geo {
  return model(
    [
      tube([[0, 0, 0], [0.11, 0.1, 0], [0.22, 0.09, 0], [0.32, -0.12, 0], [0.37, -0.35, 0]], (t) => 0.042 - t * 0.032, 5, { c: [0x16232a, P.chitinLight], rough: 0.45, metal: 0.1 }),
      ball(0.05, SHELL, 6, 4).translate(0.2, 0.1, 0),
    ],
    false,
  );
}

/** A thick leg hanging from the hip (the origin), with a splayed three-toed foot. 0.52 long. */
export function stumpLeg(): Geo {
  const parts: Geo[] = [cyl(0.17, 0.13, 0.44, 8, SHELL).translate(0, -0.2, 0), ball(0.175, SHELL, 8, 5).translate(0, -0.02, 0)];
  for (const a of [-0.6, 0, 0.6]) parts.push(cone(0.06, 0.2, 5, PLATE).rotateX(X90).translate(0, -0.47, 0.13).rotateY(a));
  parts.push(cyl(0.14, 0.16, 0.1, 8, SHELL_F).translate(0, -0.47, 0));
  return model(parts, false);
}

export function scuttlerBody(): Geo {
  const parts: Geo[] = [];
  // Shell: a low dome, wider than long, pale underneath.
  parts.push(lathe([[0.18, 0.26], [0.3, 0.33], [0.29, 0.4], [0.17, 0.49], [0, 0.52]], 10, SHELL, 'none').scale(1.12, 1, 0.92));
  parts.push(lathe([[0, 0.22], [0.18, 0.26], [0.3, 0.33]], 10, BELLY, 'none').scale(1.12, 1, 0.92));
  // A ridge of plates down the back.
  for (const [z, s] of [[0.12, 0.8], [-0.02, 1], [-0.16, 0.75]] as const) parts.push(cone(0.07 * s, 0.13 * s, 4, PLATE).rotateX(-0.5).translate(0, 0.53, z));
  // Two short pincers held out in front.
  for (const sx of [-1, 1]) {
    parts.push(tube([[sx * 0.18, 0.36, 0.2], [sx * 0.24, 0.42, 0.34], [sx * 0.17, 0.4, 0.46]], 0.035, 5, SHELL_F));
    parts.push(cone(0.05, 0.16, 4, PLATE).rotateX(X90).translate(sx * 0.14, 0.4, 0.53));
    parts.push(cone(0.03, 0.12, 4, PLATE).rotateX(X90).translate(sx * 0.2, 0.37, 0.52));
    // Eyes on stalks.
    parts.push(tube([[sx * 0.07, 0.48, 0.2], [sx * 0.09, 0.62, 0.25]], 0.016, 4, SHELL_F, 1));
    parts.push(ball(0.04, LIGHT, 6, 4).translate(sx * 0.092, 0.65, 0.255));
  }
  parts.push(barnacle(0.14, 0.47, -0.02), barnacle(-0.17, 0.45, 0.08, 0.8), weed(-0.2, 0.42, -0.2, 0.2, 0.3));
  return model(parts, { ground: null, dist: 0.2, strength: 0.75 });
}

export function breakerBody(): Geo {
  const parts: Geo[] = [];
  // A hunched barrel of a body, leaning forward over its feet.
  parts.push(skew(lathe([[0, 0.42], [0.3, 0.44], [0.46, 0.62], [0.52, 0.86], [0.5, 1.1], [0.36, 1.32], [0.14, 1.43], [0, 1.45]], 10, SHELL).scale(1, 1, 0.86), 0, 0.24));
  // Pale belly plate.
  parts.push(ball(0.36, BELLY, 8, 6).scale(0.95, 1.05, 0.5).translate(0, 0.8, 0.37));
  // Rock-like armour grown over the back and the club shoulder.
  parts.push(boulder(0.56, 0.46, 0.5, 9, 11, PLATE).translate(-0.3, 1.26, 0.1));
  parts.push(boulder(0.36, 0.3, 0.34, 8, 23, PLATE).translate(0.3, 1.22, 0.12));
  parts.push(boulder(0.5, 0.4, 0.34, 8, 31, PLATE).translate(0, 1.2, -0.22));
  // Head sunk between the shoulders: an underbite, two tusks and a slit of light for an eye.
  parts.push(ball(0.21, SHELL, 8, 6).scale(1.15, 0.8, 1).translate(0, 1.04, 0.52));
  parts.push(box(0.3, 0.1, 0.2, SHELL_F, 0.02).translate(0, 0.9, 0.6));
  for (const sx of [-1, 1]) parts.push(cone(0.035, 0.15, 4, TOOTH).translate(sx * 0.11, 1.0, 0.68));
  parts.push(box(0.24, 0.04, 0.04, LIGHT).translate(0, 1.07, 0.705));
  parts.push(barnacle(-0.36, 1.5, 0.12, 1.5).rotateZ(0.2), barnacle(-0.2, 1.47, 0.0, 1.1), barnacle(0.34, 1.37, 0.14, 1.2), barnacle(0.05, 1.4, -0.24, 1.3));
  parts.push(weed(0.44, 1.12, 0.0, 0.42, 0.25), weed(-0.1, 1.1, -0.42, 0.5, -0.1).rotateY(0.3), weed(0.2, 1.05, -0.4, 0.36, 0.1));
  return model(parts, { ground: null, dist: 0.4, strength: 0.75 });
}

/** The breaker's club arm, hanging from the shoulder (the origin). Its fist is a block of reef. */
export function breakerClub(): Geo {
  return model(
    [
      ball(0.2, SHELL, 8, 5),
      cyl(0.15, 0.12, 0.46, 7, SHELL).translate(0, -0.26, 0),
      boulder(0.5, 0.56, 0.48, 11, 47, { c: [P.rockDark, P.barnacle], rough: 0.95, vary: 0.12 }).translate(0, -0.72, 0),
      barnacle(0.12, -0.5, 0.14, 1.4),
      barnacle(-0.14, -0.62, -0.16, 1.2).rotateZ(0.4),
      cone(0.06, 0.2, 4, PLATE).rotateX(X90).translate(0.05, -0.85, 0.26),
      cone(0.05, 0.16, 4, PLATE).rotateX(X90).translate(-0.12, -0.7, 0.26),
    ],
    { ground: null, dist: 0.3, strength: 0.6 },
  );
}

/** The breaker's other arm: thin, with a two-pronged claw. Hangs from the shoulder (the origin). */
export function breakerArm(): Geo {
  return model(
    [
      ball(0.1, SHELL, 6, 4),
      cyl(0.075, 0.06, 0.44, 6, SHELL).translate(0, -0.22, 0),
      cone(0.04, 0.2, 4, PLATE).rotateX(Math.PI).translate(0.04, -0.52, 0.02),
      cone(0.04, 0.2, 4, PLATE).rotateX(Math.PI).translate(-0.04, -0.52, 0.02),
    ],
    false,
  );
}

export function lobberBody(): Geo {
  const parts: Geo[] = [];
  // A swollen bag: pale and thin-skinned below, with a dark saddle of shell on top.
  parts.push(ball(0.33, { c: [P.tarGlow, P.belly], rough: 0.5, smooth: true, glow: 0.35 }, 10, 8).scale(1, 0.98, 1).translate(0, 0.66, 0));
  parts.push(lathe([[0.335, 0.66], [0.31, 0.8], [0.2, 0.93], [0, 0.99]], 10, SHELL, 'none'));
  // The spout it throws from, rising off the back and bending forward.
  parts.push(tube([[0, 0.92, -0.06], [0, 1.08, -0.04], [0, 1.2, 0.08], [0, 1.24, 0.24]], (t) => 0.105 - t * 0.02, 7, SHELL));
  parts.push(torus(0.09, 0.03, 7, 5, PLATE).rotateX(X90 * 0.8).translate(0, 1.245, 0.25));
  parts.push(cyl(0.075, 0.075, 0.02, 7, { c: P.tarGlow, glow: 3, rough: 1 }).rotateX(X90 * 0.8).translate(0, 1.243, 0.262));
  // Blobs of lit tar showing through the skin.
  for (const [x, y, z, r] of [[0.16, 0.52, 0.22, 0.07], [-0.2, 0.6, 0.18, 0.06], [0.02, 0.44, 0.27, 0.05], [-0.1, 0.5, -0.25, 0.07], [0.22, 0.58, -0.16, 0.05]] as const) {
    parts.push(ico(r, 0, { c: P.tarGlow, glow: 2.6, rough: 1, vary: 0.2 }).translate(x, y, z));
  }
  // Two small lit eyes.
  for (const sx of [-1, 1]) parts.push(ball(0.035, LIGHT, 6, 4).translate(sx * 0.1, 0.8, 0.285));
  parts.push(barnacle(0.16, 0.93, -0.1), weed(-0.3, 0.72, -0.05, 0.3, -0.2), weed(0.26, 0.74, -0.18, 0.24, 0.25));
  return model(parts, { ground: null, dist: 0.25, strength: 0.7 });
}

/** The maw's lower half: belly, hips and the lower jaw with its teeth. */
export function mawBody(): Geo {
  const parts: Geo[] = [];
  parts.push(ball(0.8, BELLY, 12, 8).scale(1, 0.72, 0.95).translate(0, 1.0, 0));
  parts.push(lathe([[0.81, 1.0], [0.8, 1.22], [0.7, 1.42]], 12, SHELL, 'none').scale(1, 1, 0.95));
  // Lower jaw: a scoop pushed out in front.
  const jaw = lathe([[0.3, 0.0], [0.62, 0.1], [0.78, 0.34], [0.8, 0.52]], 12, SHELL, 'none').scale(1, 1, 1.12);
  const jawIn = lathe([[0.76, 0.5], [0.7, 0.3], [0.5, 0.14], [0, 0.1]], 12, { c: [0x150b10, 0x5a2030], rough: 0.5, smooth: true }, 'none').scale(1, 1, 1.12);
  parts.push(jaw.translate(0, 1.0, 0.16), jawIn.translate(0, 1.0, 0.16));
  // A faint light far down its throat.
  parts.push(ball(0.2, { c: P.glow, glow: 1.6, rough: 1 }, 6, 4).scale(1, 0.4, 1).translate(0, 1.14, 0.1));
  for (let i = 0; i < 11; i++) {
    const a = ((i - 5) / 5) * 1.75;
    const h = 0.2 + ((i * 7) % 3) * 0.05;
    parts.push(cone(0.05, h, 4, TOOTH).translate(Math.sin(a) * 0.74, 1.52 + h / 2, 0.16 + Math.cos(a) * 0.74 * 1.12));
  }
  parts.push(barnacle(0.6, 1.3, -0.4, 2.2).rotateZ(-0.3), barnacle(-0.66, 1.2, -0.3, 1.8).rotateZ(0.3));
  for (const [x, z, len, lean] of [[0.72, -0.2, 0.7, 0.2], [-0.74, 0.0, 0.8, -0.2], [0.3, -0.72, 0.9, 0.05], [-0.36, -0.7, 0.6, -0.1]] as const) {
    parts.push(box(0.11, len, 0.02, WEED).translate(0, -len / 2, 0).rotateZ(lean).translate(x, 1.24, z));
  }
  return model(parts, { ground: null, dist: 0.6, strength: 0.75 });
}

/** The maw's upper jaw, hinged at the back (the origin): skull, teeth, eyes, spines and the lure. */
export function mawJaw(): Geo {
  const parts: Geo[] = [];
  const up = (g: Geo): Geo => g.translate(0, 0.02, 0.58);
  parts.push(up(lathe([[0.8, 0.0], [0.77, 0.26], [0.56, 0.56], [0.24, 0.72], [0, 0.76]], 12, SHELL, 'none').scale(1, 1, 1.12)));
  parts.push(up(lathe([[0.76, 0.02], [0.6, 0.3], [0, 0.42]], 12, { c: [0x5a2030, 0x150b10], rough: 0.5, smooth: true }, 'none').scale(1, 1, 1.12)));
  for (let i = 0; i < 11; i++) {
    const a = ((i - 5) / 5) * 1.75;
    const h = 0.24 + ((i * 5) % 3) * 0.06;
    parts.push(up(cone(0.055, h, 4, TOOTH).rotateX(Math.PI).translate(Math.sin(a) * 0.75, -h / 2 + 0.02, Math.cos(a) * 0.75 * 1.12)));
  }
  // Brow plates and a row of spines down the skull.
  parts.push(up(boulder(0.5, 0.26, 0.4, 8, 61, PLATE).translate(-0.34, 0.5, 0.5)), up(boulder(0.5, 0.26, 0.4, 8, 67, PLATE).translate(0.34, 0.5, 0.5)));
  for (const [z, s] of [[0.2, 1], [-0.1, 1.2], [-0.42, 1], [-0.7, 0.7]] as const) parts.push(up(cone(0.11 * s, 0.36 * s, 4, PLATE).rotateX(-0.55).translate(0, 0.72 - Math.abs(z) * 0.22, z)));
  for (const sx of [-1, 1]) parts.push(up(ball(0.075, LIGHT, 6, 4).translate(sx * 0.4, 0.4, 0.74)));
  // The lure: a stalk from the brow, bending out over the mouth, with the light on its end.
  parts.push(up(tube([[0, 0.7, 0.3], [0, 1.08, 0.5], [0, 1.16, 0.95], [0, 0.82, 1.2]], (t) => 0.05 - t * 0.032, 5, SHELL_F)));
  parts.push(up(ball(0.13, { c: P.glow, glow: 3, rough: 1 }, 8, 6).translate(0, 0.72, 1.22)));
  parts.push(up(barnacle(0.5, 0.46, -0.2, 2).rotateZ(-0.5)), up(barnacle(-0.3, 0.66, -0.3, 1.6)));
  return model(parts, { ground: null, dist: 0.6, strength: 0.75 });
}

/**
 * A clod of earth, torn out of the ground: what a raider carries to fill its way through a moat.
 * Pale dry soil with stones in it, darker and damp below, and a torn fringe of turf down one side.
 * It is carried high over the raider's back, so it is read from above - pale against the dark of
 * the shell and of the night, and not green against the grass.
 */
export function earthCube(): Geo {
  const DRY: Skin = { c: [0xc9ac7c, 0xb39266], rough: 1, vary: 0.12 };
  const DAMP: Skin = { c: [P.dirt, P.dirtDark], rough: 1, vary: 0.14 };
  const TURF: Skin = { c: [P.grassDark, P.grass], rough: 1, vary: 0.12 };
  const PEBBLE: Skin = { c: [P.stoneLight, P.stone], rough: 0.9, vary: 0.08 };
  return model([
    boulder(0.56, 0.3, 0.56, 5, 41, DAMP).translate(0, 0.15, 0),
    boulder(0.5, 0.26, 0.5, 5, 47, DRY).translate(0, 0.37, 0),
    boulder(0.13, 0.34, 0.5, 3, 43, TURF).translate(-0.27, 0.27, 0),
    boulder(0.15, 0.1, 0.13, 3, 51, PEBBLE).translate(0.1, 0.5, 0.09),
    boulder(0.1, 0.08, 0.11, 3, 53, PEBBLE).translate(-0.06, 0.5, -0.13),
  ]);
}
