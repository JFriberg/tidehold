// Weapons and lamps as things that are kept: hanging on a weapon rack, standing on a stockpile,
// and lying loose where they fell. They are not heaps of a material; each is the thing itself -
// the halberd, the sword and shield, the crossbow and the bow of `folk.ts`, the lamps of `machines.ts` with no light in them - so a
// thing looks the same in a store, on a back, in a hand and where it is set up.
//
// The last part of the file answers, for any kind of thing a store can hold, what it looks like
// kept and what it looks like lying loose: the game asks here and need not know which is which.
import * as THREE from 'three';
import { BT, LAMP_BLOCK, WEAPONS, type ResKind } from '../sim/config';
import { type Geo, type Skin, box, model } from './kit';
import { TOOL, shield } from './folk';
import { type Mat, PILE_DECK, PILE_LEVELS, looseGoods, looseLevel, pileGoods, pileLevel } from './goods';
import { RACK, deviceObject } from './machines';

const X90 = Math.PI / 2;

// ---- on the weapon rack ---------------------------------------------------------------------------

/** How many weapons a rack shows: one for each it holds. */
export const RACK_PLACES = RACK.places.length;
/** The places are filled from the middle outwards, so one weapon alone hangs in the middle. */
const ORDER = [1, 2, 0, 3];
/** What hangs on the pegs hangs this far in front of the middle of the cell. */
const HANG_Z = RACK.z + 0.1;

/**
 * A knight's arms: the sword hanging by its guard across a fork of pegs, point down, and behind it
 * the round shield, face to the front. Four of them hang like scales, each shield over the next.
 */
function hungSword(x: number, sway: number, place: number): Geo[] {
  const s = 1.05;
  return [
    TOOL.knight().rotateX(X90).rotateY(X90).scale(s, s, s).rotateZ(sway).translate(x, RACK.pegY + 0.026 + 0.05 * s, HANG_Z + 0.02),
    shield().rotateY(-X90).scale(0.86, 0.86, 0.86).rotateZ(sway * 2).translate(x, 0.74, HANG_Z - 0.035 - place * 0.012),
  ];
}

/** One halberd standing on the foot board, leaning back against the rail: its head stands well above the rack. */
function stoodHalberd(x: number, sway: number): Geo {
  const s = 1.05;
  return TOOL.halberdier().rotateX(-X90).rotateY(X90).scale(s, s, s).rotateZ(sway).rotateX(-0.06).translate(x, 0.15 + 0.3 * s, HANG_Z + 0.03);
}

/** One crossbow hanging nose up, its bow over the pegs: turned edge-on, so four hang side by side and each is seen from above as the cross it is. */
function hungCrossbow(x: number, sway: number): Geo {
  const s = 1.0;
  return TOOL.arbalist().rotateX(-X90).rotateY(X90).scale(s, s, s).rotateX(sway * 2).translate(x, RACK.pegY + 0.03 - 0.3 * s, HANG_Z + 0.02);
}

/** One bow hanging by the crotch of limb and string over a peg, seen from the front as the curve it is. */
function hungBow(x: number, sway: number): Geo {
  const s = 1.05;
  return TOOL.archer().rotateX(X90).rotateY(X90).scale(s, s, s).rotateZ(sway).translate(x + RACK.fork + 0.016 - 0.07 * s, RACK.pegY + 0.045 - 0.3 * s, HANG_Z);
}

/** What hangs on a rack: `n` weapons of one kind, each in its own place, in the rack's own frame. */
export function rackArms(kind: ResKind, n: number): Geo {
  const parts: Geo[] = [];
  for (let i = 0; i < Math.max(1, Math.min(RACK_PLACES, n)); i++) {
    const x = RACK.places[ORDER[i]];
    // No two hang quite alike.
    const sway = ((ORDER[i] * 37) % 7) * 0.01 - 0.03;
    if (kind === 'bow') parts.push(hungBow(x, sway));
    else if (kind === 'halberd') parts.push(stoodHalberd(x, sway));
    else if (kind === 'crossbow') parts.push(hungCrossbow(x, sway));
    else parts.push(...hungSword(x, sway * 1.4, ORDER[i]));
  }
  return model(parts, { ground: null, dist: 0.12, strength: 0.45 });
}

/**
 * The strip of cloth tied to a rack's post. It is modelled white and takes its colour from the
 * game: the colour of the trade whose weapons the rack is kept for.
 */
export function rackFlag(): Geo {
  const cloth: Skin = { c: 0xffffff, rough: 1, vary: 0.04 };
  return model(
    [
      box(0.014, 0.24, 0.15, cloth).rotateZ(0.12).translate(0.455, 1.1, -0.1),
      box(0.02, 0.05, 0.16, cloth).translate(0.447, 1.235, -0.1),
      box(0.012, 0.1, 0.06, cloth).rotateZ(0.3).rotateX(0.3).translate(0.47, 0.95, -0.05),
    ],
    { ground: null, dist: 0.1, strength: 0.4 },
  );
}

/** A weapon or a few lying loose on the ground, as they fell: flat, and across each other. */
function looseArms(kind: ResKind, level: number): Geo {
  const n = [1, 2, 3][level];
  const parts: Geo[] = [];
  for (let i = 0; i < n; i++) {
    const turn = i * 2.4 + (kind === 'bow' ? 0.5 : 0.2);
    const d = i === 0 ? 0 : 0.1 + i * 0.04;
    // Laid flat: a blade on its flat, the bow with its curve along the ground, the crossbow on its belly.
    const g =
      kind === 'bow' ? TOOL.archer().rotateZ(X90).translate(0, 0.012, 0)
      : kind === 'halberd' ? TOOL.halberdier().rotateZ(X90).translate(0, 0.016, -0.3)
      : kind === 'crossbow' ? TOOL.arbalist().translate(0, 0.045, -0.15)
      : TOOL.knight().rotateZ(X90).translate(0, 0.016, -0.2);
    parts.push(g.rotateY(turn).translate(Math.cos(turn * 1.7) * d, i * 0.02, Math.sin(turn * 1.7) * d));
    // (With a sword lies its shield, face up.)
    if (kind === 'sword') parts.push(shield().rotateZ(X90).translate(Math.cos(turn * 1.7) * d + 0.16, i * 0.02 + 0.012, Math.sin(turn * 1.7) * d + 0.1));
  }
  return model(parts, { dist: 0.1, strength: 0.5 });
}

// ---- lamps with no light in them --------------------------------------------------------------------

/** The parts of a lamp that are light itself, and the stones packed round its foot where it stands: left out of a lamp that is stored. */
const LIT = new Set(['light', 'hot', 'fire', 'beams', 'flame', 'foot']);
const dark = new Map<number, Geo>();

/** A lamp as a thing to be stored and carried: its whole model in one piece, dark. Stands on the origin. */
export function darkLamp(type: BT): Geo {
  let g = dark.get(type);
  if (!g) {
    const o = deviceObject(type);
    o.updateMatrixWorld(true);
    const parts: Geo[] = [];
    o.traverse((c) => {
      const m = c as THREE.Mesh;
      if (m.isMesh && !LIT.has(m.name)) parts.push(m.geometry.clone().applyMatrix4(m.matrixWorld));
    });
    g = model(parts, false);
    dark.set(type, g);
  }
  return g.clone();
}

/** Where on a stockpile's deck each of its four lamps stands: one to a quarter. */
const QUARTER: readonly [number, number, number][] = [[-0.46, -0.46, 0.4], [0.46, 0.46, 2.3], [0.46, -0.46, 4.1], [-0.46, 0.46, 5.5]];

/** Lamps standing on a stockpile, in the stockpile's own frame: `n` of them, one to each quarter of the deck. */
function pileLamps(kind: ResKind, n: number): Geo {
  const type = LAMP_BLOCK[kind] ?? BT.Relay;
  const parts: Geo[] = [];
  for (let i = 0; i < Math.max(1, Math.min(4, n)); i++) {
    const [x, z, turn] = QUARTER[i];
    parts.push(darkLamp(type).rotateY(turn).translate(x, PILE_DECK, z));
  }
  return model(parts, { ground: PILE_DECK, dist: 0.3, strength: 0.5 });
}

/** A lamp or a few lying loose: tipped over on their sides. */
function looseLamps(kind: ResKind, level: number): Geo {
  const type = LAMP_BLOCK[kind] ?? BT.Relay;
  const n = [1, 2, 3][level];
  const parts: Geo[] = [];
  for (let i = 0; i < n; i++) {
    const g = darkLamp(type).rotateZ(X90 - 0.06);
    g.computeBoundingBox();
    const bb = g.boundingBox!;
    const turn = 0.7 + i * 2.2;
    parts.push(g.translate(-(bb.min.x + bb.max.x) / 2, -bb.min.y, 0).rotateY(turn).translate(i === 0 ? 0 : Math.cos(turn) * 0.18, i * 0.05, i === 0 ? 0 : Math.sin(turn + 1) * 0.3));
  }
  return model(parts, { dist: 0.2, strength: 0.5 });
}

// ---- any kind of thing ------------------------------------------------------------------------------

const isWeapon = (k: ResKind): boolean => WEAPONS.includes(k);
const isLamp = (k: ResKind): boolean => LAMP_BLOCK[k] !== undefined;
/** Is this one of the ten materials, drawn as a heap or a stack? */
export const isMat = (k: ResKind): k is Mat => !isWeapon(k) && !isLamp(k);

/** How much of a kind a store holds, as the number of the picture that shows it: 0 for none. */
export const keptLevel = (kind: ResKind, n: number): number => (isMat(kind) ? pileLevel(kind, n) : Math.max(0, Math.min(4, Math.ceil(n))));
/** How many such pictures a kind has. */
export const keptLevels = (kind: ResKind): number => (isMat(kind) ? PILE_LEVELS[kind] : 4);

/**
 * What a store shows of what it holds, in the store's own frame: a stack on a stockpile (origin
 * the middle of its 2 x 2 footprint), or weapons on a rack (origin the middle of its cell).
 */
export function keptGoods(kind: ResKind, level: number): Geo {
  if (isMat(kind)) return pileGoods(kind, level);
  return isWeapon(kind) ? rackArms(kind, level) : pileLamps(kind, level);
}

/** How much lies loose in one place, as a size 0 to 2. Weapons and lamps are few: each one counts. */
export const lyingLevel = (kind: ResKind, n: number): number => (isMat(kind) ? looseLevel(n) : n >= 3 ? 2 : n >= 2 ? 1 : 0);

/** A kind of thing lying loose on the ground, at one of three sizes. */
export function lyingGoods(kind: ResKind, level: number): Geo {
  const lv = Math.max(0, Math.min(2, level));
  if (isMat(kind)) return looseGoods(kind, lv);
  return isWeapon(kind) ? looseArms(kind, lv) : looseLamps(kind, lv);
}
