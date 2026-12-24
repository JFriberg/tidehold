// The crew: small islanders in wool coats. Every trade has its own headgear, colour and tool, so a
// figure can be told from the others by outline alone (the forager is the one with no hat at all). A figure is drawn from separate parts (body,
// two arms, two legs, what it holds) so the view can pose them; the RIG says where the joints are.
// The figure stands on y = 0 and faces +z; its right hand is on the -x side.
import type { Role } from '../sim/config';
import { type Geo, type Skin, ball, box, cone, cyl, ico, lathe, model, prism, taper, torus, tube } from './kit';
import { P, TRADE } from './palette';
import { logParts } from './goods';

/** How much larger than its model the crew is drawn: what they carry at its true size is made this much smaller in the model. */
const LOG_CARRY = 1.8;

export const RIG = {
  hipY: 0.3,
  hipX: 0.082,
  shoulderY: 0.585,
  shoulderX: 0.2,
  /** Shoulder to the middle of the hand. */
  armLen: 0.27,
  /** The mouth of the basket on a worker's back, where a load shows. */
  creel: [0, 0.6, -0.235] as const,
};

const COAT: Skin = { c: [0xcfc3a6, P.cream], rough: 1, smooth: true };
const SKIN: Skin = { c: P.skin, rough: 0.85, smooth: true };
const LEATHER: Skin = { c: P.leather, rough: 0.85, vary: 0.06 };
const LEATHER_D: Skin = { c: P.leatherDark, rough: 0.85, vary: 0.06 };
const STEEL: Skin = { c: P.steel, rough: 0.5, metal: 0.6, vary: 0.04 };
const IRON: Skin = { c: P.ironDark, rough: 0.5, metal: 0.55, vary: 0.05 };
const BRASS: Skin = { c: P.brass, rough: 0.55, metal: 0.5 };
const HANDLE: Skin = { c: P.woodLight, rough: 0.9, vary: 0.08 };
const X90 = Math.PI / 2;

const cloth = (hex: number, smooth = true): Skin => ({ c: hex, rough: 1, smooth, vary: smooth ? 0 : 0.06 });

/** Coat, head and face, shared by every trade. `coat` lets a trade wear another colour. */
function figure(coat: Skin, hair: number): Geo[] {
  const parts: Geo[] = [];
  parts.push(lathe([[0.205, 0.245], [0.19, 0.34], [0.172, 0.44], [0.18, 0.53], [0.15, 0.615], [0.08, 0.67]], 10, coat, 'bottom').scale(1, 1, 0.86));
  // Belt and buckle.
  parts.push(cyl(0.18, 0.181, 0.04, 10, LEATHER_D, true).scale(1, 1, 0.86).translate(0, 0.42, 0));
  parts.push(box(0.05, 0.05, 0.02, BRASS).translate(0, 0.42, 0.156));
  // Head.
  parts.push(ball(0.15, SKIN, 10, 8).scale(1, 0.95, 0.95).translate(0, 0.8, 0));
  for (const sx of [-1, 1]) parts.push(ball(0.021, { c: 0x1f1a17, rough: 0.4 }, 6, 4).translate(sx * 0.056, 0.815, 0.128));
  parts.push(ball(0.027, { c: P.skinDark, rough: 0.85 }, 6, 4).translate(0, 0.776, 0.142));
  // Hair: a cap set back on the head, so it shows behind and above the face.
  parts.push(ball(0.148, { c: hair, rough: 0.95 }, 10, 6).translate(0, 0.826, -0.052));
  return parts;
}

/** The wicker basket and its straps, on every worker's back. */
function creel(): Geo[] {
  const parts: Geo[] = [];
  const wicker: Skin = { c: [0x8a6a3c, P.wicker], rough: 1, smooth: false, vary: 0.12 };
  parts.push(lathe([[0.085, 0.33], [0.125, 0.6]], 8, wicker, 'bottom').scale(1, 1, 0.78).translate(0, 0, -0.235));
  parts.push(torus(0.125, 0.014, 8, 4, LEATHER_D).scale(1, 1, 0.78).translate(0, 0.6, -0.235));
  // Something dark inside, so an empty basket reads as hollow.
  parts.push(cyl(0.11, 0.11, 0.01, 8, { c: 0x2a2118, rough: 1 }).scale(1, 1, 0.78).translate(0, 0.565, -0.235));
  for (const sx of [-1, 1]) parts.push(box(0.03, 0.21, 0.012, LEATHER_D).rotateX(-0.25).translate(sx * 0.1, 0.56, 0.115));
  return parts;
}

function scarf(hex: number): Geo[] {
  return [
    torus(0.1, 0.042, 10, 6, cloth(hex)).scale(1, 0.8, 0.95).translate(0, 0.655, 0),
    box(0.07, 0.15, 0.03, cloth(hex, false)).rotateZ(0.12).translate(0.075, 0.565, 0.148),
  ];
}

function builder(): Geo[] {
  const c = TRADE.builder;
  const parts = [...figure(COAT, P.hair), ...creel(), ...scarf(c)];
  // Flat cap, pulled forward, with a short peak.
  const cap = [
    lathe([[0.15, 0.0], [0.178, 0.02], [0.172, 0.05], [0.1, 0.085], [0, 0.092]], 10, cloth(c)),
    box(0.2, 0.018, 0.1, cloth(c, false)).translate(0, 0.012, 0.17),
  ];
  for (const g of cap) parts.push(g.rotateX(0.16).translate(0, 0.885, 0.012));
  // Leather apron with a pocket.
  parts.push(box(0.21, 0.25, 0.022, LEATHER).translate(0, 0.44, 0.156));
  parts.push(box(0.1, 0.07, 0.012, LEATHER_D).translate(0, 0.39, 0.172));
  return parts;
}

function woodcutter(): Geo[] {
  const c = TRADE.woodcutter;
  const parts = [...figure(COAT, 0x7b4a26), ...creel(), ...scarf(c)];
  // Stocking cap that droops to one side, with a knitted cuff and a bobble.
  parts.push(lathe([[0.166, 0.87], [0.166, 0.93], [0.13, 0.99], [0.085, 1.025]], 10, cloth(c), 'none'));
  parts.push(tube([[0, 1.0, 0], [0.07, 1.07, -0.03], [0.17, 1.04, -0.06], [0.215, 0.93, -0.07]], (t) => 0.09 - t * 0.055, 7, cloth(c)));
  parts.push(torus(0.166, 0.03, 10, 5, cloth(P.cream)).translate(0, 0.875, 0));
  parts.push(ball(0.05, cloth(P.cream), 7, 5).translate(0.22, 0.9, -0.07));
  // A full red-brown beard.
  parts.push(ball(0.115, { c: 0x8a4f2a, rough: 1, smooth: true }, 8, 6).scale(1.05, 1.15, 0.7).translate(0, 0.715, 0.085));
  return parts;
}

function forager(): Geo[] {
  const c = TRADE.forager;
  const hair = 0x8f5a2e;
  const parts = [...figure(COAT, hair), ...creel(), ...scarf(c)];
  // Bare-headed, the only one: hair up in a bun, held by a broad band knotted at the side.
  parts.push(ball(0.082, { c: hair, rough: 0.95 }, 8, 6).translate(0, 0.985, -0.06));
  parts.push(torus(0.151, 0.03, 10, 5, cloth(c)).rotateX(-0.2).translate(0, 0.89, -0.012));
  parts.push(ball(0.036, cloth(c), 6, 4).translate(-0.152, 0.868, -0.03));
  parts.push(box(0.034, 0.13, 0.012, cloth(c, false)).rotateZ(-0.32).translate(-0.19, 0.8, -0.035));
  parts.push(box(0.03, 0.1, 0.012, cloth(c, false)).rotateZ(-0.08).rotateX(0.25).translate(-0.165, 0.8, -0.07));
  // A sprig of flax in the band.
  parts.push(box(0.008, 0.11, 0.008, { c: P.flaxDark, rough: 1 }).rotateZ(0.5).translate(0.13, 0.95, 0.03));
  parts.push(ico(0.026, 0, { c: P.flaxFlower, rough: 1 }).translate(0.158, 0.998, 0.03));
  // Short linen apron, and a seed pouch on the hip.
  parts.push(box(0.2, 0.17, 0.02, cloth(P.linen, false)).translate(0, 0.365, 0.158));
  parts.push(ball(0.052, { c: P.leather, rough: 0.85 }, 6, 5).scale(1, 1.15, 0.7).translate(0.125, 0.385, 0.14));
  return parts;
}

function crafter(): Geo[] {
  const c = TRADE.crafter;
  const parts = [...figure(COAT, P.hairGrey), ...creel(), ...scarf(c)];
  // A tall, flat-topped workshop cap with a pale band.
  parts.push(lathe([[0.16, 0.872], [0.152, 0.985], [0.168, 1.03], [0.15, 1.05], [0, 1.055]], 10, cloth(c), 'none'));
  parts.push(torus(0.161, 0.022, 10, 5, cloth(P.cream)).translate(0, 0.88, 0));
  // A long canvas apron with a bib, and a folding rule in its pocket.
  parts.push(box(0.235, 0.3, 0.022, cloth(P.canvas, false)).translate(0, 0.41, 0.156));
  parts.push(box(0.15, 0.13, 0.02, cloth(P.canvas, false)).translate(0, 0.585, 0.138));
  parts.push(box(0.022, 0.1, 0.014, { c: P.woodLight, rough: 0.9 }).rotateZ(0.12).translate(0.04, 0.635, 0.152));
  // Spectacles: two brass rings.
  for (const sx of [-1, 1]) parts.push(torus(0.03, 0.006, 8, 4, BRASS).rotateX(X90).translate(sx * 0.056, 0.815, 0.146));
  return parts;
}

function quarrier(): Geo[] {
  const c = TRADE.quarrier;
  const parts = [...figure(COAT, P.hairGrey), ...creel(), ...scarf(c)];
  // Broad slouch hat: the widest thing anyone on the rock wears.
  const hat = [
    lathe([[0.285, 0.0], [0.29, 0.016], [0.14, 0.04]], 12, cloth(c, false), 'bottom'),
    lathe([[0.15, 0.03], [0.14, 0.11], [0.09, 0.145], [0, 0.15]], 10, cloth(c)),
    cyl(0.152, 0.152, 0.03, 10, LEATHER_D, true).translate(0, 0.05, 0),
  ];
  for (const g of hat) parts.push(g.rotateX(-0.1).translate(0, 0.9, -0.01));
  // Moustache.
  parts.push(box(0.13, 0.034, 0.03, { c: P.hairGrey, rough: 1 }).translate(0, 0.752, 0.14));
  return parts;
}

function miner(): Geo[] {
  const c = TRADE.miner;
  const parts = [...figure(COAT, P.hair), ...creel(), ...scarf(c)];
  // Round hard hat with a rim and a lantern on its brow.
  const hard: Skin = { c, rough: 0.6, metal: 0.25, smooth: true };
  parts.push(lathe([[0.17, 0.885], [0.17, 0.93], [0.14, 0.995], [0.08, 1.03], [0, 1.04]], 10, hard, 'none'));
  parts.push(torus(0.172, 0.022, 10, 5, { c, rough: 0.6, metal: 0.25 }).translate(0, 0.885, 0));
  parts.push(box(0.085, 0.09, 0.05, IRON).translate(0, 0.965, 0.158));
  parts.push(box(0.06, 0.065, 0.02, { c: P.lamp, glow: 3.2, rough: 1 }).translate(0, 0.965, 0.186));
  return parts;
}

function halberdier(): Geo[] {
  const c = TRADE.halberdier;
  // A blue surcoat over everything, a steel helm with a nose bar, and a crest from brow to nape.
  const parts = [...figure({ c: [0x2f5a94, c], rough: 1, smooth: true }, P.hair)];
  parts.push(torus(0.1, 0.04, 10, 6, cloth(P.cream)).scale(1, 0.8, 0.95).translate(0, 0.655, 0));
  parts.push(lathe([[0.167, 0.88], [0.163, 0.94], [0.115, 1.02], [0.03, 1.065]], 10, { ...STEEL, smooth: true }));
  parts.push(torus(0.167, 0.016, 10, 4, STEEL).translate(0, 0.882, 0));
  parts.push(box(0.03, 0.13, 0.02, STEEL).translate(0, 0.845, 0.156));
  const crest: [number, number][] = [];
  for (let i = 0; i <= 6; i++) {
    const a = (i / 6) * Math.PI;
    crest.push([Math.cos(a) * 0.17, Math.sin(a) * 0.105]);
  }
  parts.push(prism(crest, 0.04, cloth(c, false)).rotateY(X90).translate(0, 0.985, -0.01));
  // Cream cross-belt.
  parts.push(box(0.05, 0.3, 0.02, cloth(P.cream, false)).rotateZ(0.6).translate(0, 0.5, 0.156));
  return parts;
}

function archer(): Geo[] {
  const c = TRADE.archer;
  const parts = [...figure(COAT, P.hair)];
  // Hood with a long point trailing behind, and a cape over the shoulders.
  parts.push(ball(0.17, cloth(c), 10, 7).translate(0, 0.815, -0.036));
  parts.push(tube([[0, 0.95, -0.06], [0, 1.0, -0.15], [0, 0.94, -0.26], [0, 0.83, -0.3]], (t) => 0.085 - t * 0.065, 7, cloth(c)));
  parts.push(lathe([[0.225, 0.45], [0.205, 0.55], [0.16, 0.63], [0.095, 0.685]], 10, cloth(c), 'none').scale(1, 1, 0.9));
  // Quiver across the back, fletchings showing.
  const quiver = [
    cyl(0.05, 0.042, 0.3, 7, LEATHER),
    ...[-1, 0, 1].map((i) => box(0.012, 0.09, 0.04, cloth(P.cream, false)).translate(i * 0.025, 0.18, (i & 1) * 0.02 - 0.01)),
  ];
  for (const g of quiver) parts.push(g.rotateZ(0.45).translate(-0.045, 0.56, -0.2));
  return parts;
}

/** Mail under a crimson surcoat, steel on the shoulders, and a closed helm: a barrel of steel with a slit to see through and a brass comb over the top. */
function knight(): Geo[] {
  const c = TRADE.knight;
  const mail: Skin = { c: [0x6a727b, 0x98a1a9], rough: 0.55, metal: 0.5, smooth: true };
  const parts = [...figure(mail, P.hair)];
  // The surcoat: a panel before and behind, the mail showing at the sides.
  parts.push(lathe([[0.213, 0.25], [0.198, 0.34], [0.18, 0.44], [0.188, 0.53], [0.158, 0.612]], 10, cloth(c), 'none').scale(0.8, 1, 0.9));
  // Steel on the shoulders.
  for (const sx of [-1, 1]) parts.push(ball(0.088, { ...STEEL, smooth: true }, 8, 5).scale(1, 0.68, 1).translate(sx * 0.196, 0.606, 0));
  // The helm, flat-topped and closed all round.
  parts.push(lathe([[0.158, 0.7], [0.174, 0.775], [0.174, 0.935], [0.15, 0.992], [0.06, 1.012], [0, 1.014]], 10, { ...STEEL, smooth: true }, 'none'));
  parts.push(torus(0.175, 0.012, 10, 4, BRASS).translate(0, 0.905, 0));
  // The sight: a dark slit, and a brass bar down the face that makes a cross of it.
  parts.push(box(0.21, 0.024, 0.03, { c: 0x16130f, rough: 1 }).translate(0, 0.842, 0.156));
  parts.push(box(0.026, 0.19, 0.022, BRASS).translate(0, 0.83, 0.172));
  const comb: [number, number][] = [];
  for (let i = 0; i <= 6; i++) {
    const a = (i / 6) * Math.PI;
    comb.push([Math.cos(a) * 0.15, Math.sin(a) * 0.06]);
  }
  parts.push(prism(comb, 0.024, BRASS).rotateY(X90).translate(0, 0.985, 0));
  return parts;
}

/** A quilted jack in olive, a padded cap with flaps over the ears, and a case of bolts slung on the back. */
function arbalist(): Geo[] {
  const c = TRADE.arbalist;
  const dark = 0x66662c;
  const parts = [...figure({ c: [dark, c], rough: 1, smooth: true }, P.hair)];
  // The quilting: cords round the body.
  for (const [y, rr] of [[0.3, 0.2], [0.365, 0.19], [0.49, 0.181], [0.555, 0.172]] as const) parts.push(torus(rr, 0.011, 10, 4, cloth(dark, false)).scale(1, 1, 0.86).translate(0, y, 0));
  // The cap: a padded roll round the brow, a low crown, and a flap over each ear.
  parts.push(ball(0.152, cloth(dark), 10, 6).scale(1, 0.62, 0.97).translate(0, 0.925, -0.02));
  parts.push(torus(0.156, 0.04, 10, 6, cloth(c)).scale(1, 0.75, 0.97).translate(0, 0.9, -0.012));
  for (const sx of [-1, 1]) parts.push(box(0.034, 0.16, 0.115, cloth(c, false), 0.012).translate(sx * 0.153, 0.8, -0.02));
  // The bolt case: a square box of hide, the butts of the bolts standing out of it.
  const kit = [
    box(0.135, 0.25, 0.085, LEATHER, 0.012),
    box(0.145, 0.03, 0.095, LEATHER_D).translate(0, 0.085, 0),
    ...[-1, 0, 1].map((i) => cyl(0.009, 0.009, 0.1, 5, HANDLE).translate(i * 0.036, 0.165, (i & 1) * 0.016 - 0.008)),
    ...[-1, 0, 1].map((i) => box(0.01, 0.05, 0.034, cloth(P.cream, false)).translate(i * 0.036, 0.19, (i & 1) * 0.016 - 0.008)),
  ];
  for (const g of kit) parts.push(g.rotateZ(-0.38).translate(0.05, 0.5, -0.215));
  // And a strap for it, across the chest.
  parts.push(box(0.045, 0.31, 0.02, LEATHER_D).rotateZ(-0.6).translate(0, 0.5, 0.156));
  return parts;
}

const BODY: Record<Role, () => Geo[]> = { builder, woodcutter, forager, quarrier, miner, crafter, halberdier, knight, arbalist, archer };

export function crewBody(role: Role): Geo {
  return model(BODY[role](), { dist: 0.22, strength: 0.7, ground: null });
}

/** An arm hanging from the shoulder (the origin). */
export function crewArm(): Geo {
  return model(
    [
      ball(0.066, COAT, 7, 5),
      cyl(0.056, 0.062, 0.2, 7, { ...COAT, smooth: true }).translate(0, -0.1, 0),
      cyl(0.065, 0.065, 0.035, 7, LEATHER_D).translate(0, -0.205, 0),
      ball(0.06, SKIN, 7, 5).translate(0, -0.27, 0),
    ],
    false,
  );
}

/** A leg hanging from the hip (the origin), boot at the bottom. */
export function crewLeg(): Geo {
  return model(
    [
      cyl(0.07, 0.06, 0.22, 7, { c: 0x4a4038, rough: 1, smooth: true }).translate(0, -0.1, 0),
      box(0.115, 0.09, 0.175, LEATHER_D, 0.02).translate(0, -0.255, 0.025),
    ],
    false,
  );
}

// ---- what a hand holds ----------------------------------------------------------------------------
// Modelled around the grip (the origin) with the working end out along +z; a blow lands on -y.

const shaft = (len: number, r = 0.017): Geo => cyl(r, r, len, 6, HANDLE).rotateX(X90).translate(0, 0, len / 2 - 0.07);

export const TOOL: Record<Role, () => Geo> = {
  // Wooden mallet for setting blocks.
  builder: () =>
    model(
      [
        shaft(0.34),
        cyl(0.062, 0.062, 0.16, 8, { c: P.wood, rough: 0.9, vary: 0.08 }).translate(0, 0, 0.27),
        ...[-0.055, 0.055].map((y) => cyl(0.066, 0.066, 0.025, 8, IRON).translate(0, y, 0.27)),
      ],
      false,
    ),
  // Felling axe.
  woodcutter: () =>
    model(
      [
        shaft(0.44),
        prism([[0.25, 0.035], [0.33, 0.035], [0.385, -0.15], [0.22, -0.15], [0.27, -0.04]].map(([z, y]) => [-z, y] as [number, number]).reverse(), 0.026, STEEL).rotateY(X90),
      ],
      false,
    ),
  // Sickle: a short handle and a blade that hooks round and down.
  forager: () =>
    model(
      [
        cyl(0.019, 0.019, 0.17, 6, HANDLE).rotateX(X90).translate(0, 0, 0.015),
        tube([[0, 0.0, 0.1], [0, 0.085, 0.2], [0, 0.105, 0.32], [0, 0.04, 0.43], [0, -0.07, 0.45], [0, -0.16, 0.39]], (t) => 0.022 - t * 0.016, 5, STEEL).scale(0.34, 1, 1),
      ],
      false,
    ),
  // Hand saw: a broad blade tapering to the toe, teeth on the lower edge.
  crafter: () =>
    model(
      [
        box(0.032, 0.11, 0.075, HANDLE, 0.008).translate(0, -0.005, 0.01),
        prism([[0.05, 0.05], [0.46, 0.012], [0.46, -0.025], [0.05, -0.085]].map(([z, y]) => [-z, y] as [number, number]).reverse(), 0.01, STEEL).rotateY(X90),
        prism([[0.05, -0.075], [0.46, -0.018], [0.46, -0.032], [0.05, -0.092]].map(([z, y]) => [-z, y] as [number, number]).reverse(), 0.014, IRON).rotateY(X90),
      ],
      false,
    ),
  // Long sledgehammer.
  quarrier: () => model([shaft(0.5, 0.019), box(0.1, 0.19, 0.1, IRON, 0.018).translate(0, 0, 0.4)], false),
  // Pickaxe with a curved double point.
  miner: () =>
    model(
      [
        shaft(0.46),
        tube([[0, 0.2, 0.3], [0, 0.1, 0.36], [0, 0, 0.375], [0, -0.1, 0.36], [0, -0.2, 0.3]], (t) => 0.008 + 0.026 * Math.sin(t * Math.PI), 5, IRON),
      ],
      false,
    ),
  // Halberd: a long shaft with an axe blade under a spike, and a hook behind.
  halberdier: () =>
    model(
      [
        cyl(0.016, 0.016, 1.0, 6, HANDLE).rotateX(X90).translate(0, 0, 0.2),
        cyl(0.023, 0.023, 0.09, 6, IRON).rotateX(X90).translate(0, 0, 0.6),
        prism([[0.52, 0.016], [0.66, 0.016], [0.7, -0.17], [0.5, -0.17], [0.56, -0.05]].map(([z, y]) => [-z, y] as [number, number]).reverse(), 0.02, STEEL).rotateY(X90),
        prism([[0.55, 0.0], [0.64, 0.0], [0.62, 0.1], [0.58, 0.075]].map(([z, y]) => [-z, y] as [number, number]).reverse(), 0.016, STEEL).rotateY(X90),
        cone(0.024, 0.22, 5, STEEL).rotateX(X90).translate(0, 0, 0.8),
      ],
      false,
    ),
  // Crossbow, held by the stock behind the lock: the bow across the nose, a stirrup in front of it, a bolt in the groove.
  arbalist: () =>
    model(
      [
        box(0.04, 0.05, 0.46, HANDLE, 0.008).translate(0, 0, 0.14),
        box(0.034, 0.075, 0.13, HANDLE, 0.008).translate(0, -0.02, -0.06),
        tube([[-0.25, 0.006, 0.26], [-0.14, 0.006, 0.325], [0, 0.006, 0.35], [0.14, 0.006, 0.325], [0.25, 0.006, 0.26]], (t) => 0.008 + 0.01 * Math.sin(t * Math.PI), 5, STEEL),
        tube([[-0.25, 0.012, 0.26], [0, 0.03, 0.1], [0.25, 0.012, 0.26]], 0.0045, 3, { c: P.cream, rough: 1 }, 1),
        torus(0.036, 0.008, 8, 4, IRON).rotateX(X90).translate(0, 0, 0.395),
        box(0.03, 0.03, 0.05, IRON).translate(0, 0.03, 0.1),
        cyl(0.007, 0.007, 0.3, 5, HANDLE).rotateX(X90).translate(0, 0.036, 0.25),
        cone(0.014, 0.04, 4, STEEL).rotateX(X90).translate(0, 0.036, 0.415),
      ],
      false,
    ),
  // Short sword.
  knight: () =>
    model(
      [
        cyl(0.018, 0.018, 0.1, 6, LEATHER_D).rotateX(X90).translate(0, 0, -0.01),
        ball(0.026, BRASS, 6, 4).translate(0, 0, -0.07),
        box(0.028, 0.15, 0.028, BRASS).translate(0, 0, 0.05),
        taper(box(0.014, 0.4, 0.056, STEEL), 0.4, 0.15).rotateX(X90).translate(0, 0, 0.265),
      ],
      false,
    ),
  // Bow, held at its middle: tips along z, belly on -y, string on +y.
  archer: () =>
    model(
      [
        tube([[0, 0.07, -0.3], [0, -0.025, -0.17], [0, -0.06, 0], [0, -0.025, 0.17], [0, 0.07, 0.3]], (t) => 0.009 + 0.011 * Math.sin(t * Math.PI), 5, HANDLE),
        cyl(0.024, 0.024, 0.09, 6, LEATHER_D).rotateX(X90).translate(0, -0.06, 0),
        tube([[0, 0.07, -0.3], [0, 0.07, 0.3]], 0.0045, 3, { c: P.cream, rough: 1 }, 1),
      ],
      false,
    ),
};

/** The knight's round shield. Its back is at the origin and it faces +x. */
export function shield(): Geo {
  const c = TRADE.knight;
  return model(
    [
      lathe([[0, 0.05], [0.1, 0.04], [0.19, 0.012], [0.19, -0.012], [0, -0.012]], 12, { c, rough: 0.8, smooth: false, vary: 0.05 }, 'none').rotateZ(-X90),
      torus(0.19, 0.016, 12, 4, STEEL).rotateZ(-X90).translate(0.012, 0, 0),
      lathe([[0.115, 0.036], [0.125, 0.04], [0.135, 0.034]], 12, cloth(P.cream, false), 'none').rotateZ(-X90).translate(0.004, 0, 0),
      ball(0.05, BRASS, 8, 5).scale(0.7, 1, 1).translate(0.045, 0, 0),
    ],
    false,
  );
}

// ---- what a basket holds --------------------------------------------------------------------------
// Sitting on the basket's mouth (the origin). The view scales the height by how much is carried.

export const LOAD = {
  // One whole log, as it comes from the tree: 0.8 thick and two cells long, the same log that lies in a
  // stockpile. The figure is drawn larger than its model, so the log is made that much smaller here
  // and comes out at its true size. It rides on the left shoulder, on a folded pad, with its length
  // along the way the figure walks and a turn of rope holding it to the basket; the left arm goes up
  // to steady it. Beside the head, not over it: it passes under a ceiling two cells up.
  logs: (): Geo => {
    const k = 1 / LOG_CARRY;
    const cord: Skin = { c: P.rope, rough: 1 };
    const parts: Geo[] = [];
    // (The origin is the mouth of the basket; the shoulder is in front of it and to the side.)
    const lx = 0.375, ly = 0.262, lz = 0.2;
    for (const g of logParts(977)) parts.push(g.rotateX(X90).rotateZ(0.5).scale(k, k, k).translate(lx, ly, lz));
    // The pad it lies on, and the rope: once round the log, and down to the rim of the basket.
    parts.push(box(0.2, 0.03, 0.24, { c: P.leatherDark, rough: 0.9, vary: 0.06 }, 0.01).rotateZ(-0.25).translate(lx - 0.1, ly - 0.225, lz));
    parts.push(torus(0.228, 0.013, 12, 4, cord).translate(lx, ly, lz - 0.2));
    parts.push(tube([[lx - 0.2, ly - 0.1, lz - 0.2], [0.12, 0.06, 0.02], [0.1, 0.0, 0.0]], 0.011, 4, cord, 4));
    return model(parts, { ground: null, dist: 0.2, strength: 0.5 });
  },
  // Sawn planks, standing on end: pale, flat and square where logs are dark and round.
  wood: (): Geo => {
    const parts: Geo[] = [];
    const boards: [number, number, number, number][] = [[-0.045, -0.03, 0.3, 0.05], [0.0, 0.0, 0.34, -0.03], [0.045, 0.03, 0.27, 0.08], [0.01, 0.055, 0.22, -0.1]];
    for (const [x, z, h, lean] of boards) {
      parts.push(box(0.105, h, 0.026, { c: [P.woodLight, P.endGrain], rough: 0.9, vary: 0.1 }).translate(0, h / 2 - 0.08, 0).rotateZ(lean).translate(x, 0, z));
    }
    return model(parts, false);
  },
  // Dressed stone: two squared pale blocks, one on the other. Gravel is the broken rock; this is
  // what the mason has made of it.
  stone: (): Geo => {
    const dressed: Skin = { c: [P.stone, P.stoneLight], rough: 0.96, vary: 0.06 };
    return model(
      [
        box(0.17, 0.085, 0.13, dressed, 0.012).rotateY(0.12).translate(0, -0.005, 0),
        box(0.13, 0.075, 0.115, dressed, 0.012).rotateY(-0.5).translate(0.01, 0.075, 0.005),
      ],
      { ground: null, dist: 0.08, strength: 0.5 },
    );
  },
  // Raw ore: rust-red lumps with a glint.
  ore: (): Geo =>
    model(
      [
        ico(0.068, 0, { c: P.ore, rough: 0.7, metal: 0.3, vary: 0.16 }).scale(1.15, 0.8, 1).translate(-0.03, 0.0, 0.0),
        ico(0.058, 0, { c: P.ore, rough: 0.7, metal: 0.3, vary: 0.16 }).translate(0.05, 0.01, 0.01),
        ico(0.03, 0, { c: P.oreGlint, rough: 0.4, metal: 0.6, glow: 0.5 }).translate(0.0, 0.06, 0.0),
        ico(0.022, 0, { c: P.oreGlint, rough: 0.4, metal: 0.6, glow: 0.5 }).translate(-0.06, 0.045, 0.03),
      ],
      false,
    ),
  // Smelted iron: three short bars.
  iron: (): Geo => {
    const bar = (): Geo => taper(box(0.15, 0.045, 0.062, { c: P.iron, rough: 0.5, metal: 0.6, vary: 0.05 }, 0.006), 0.8);
    return model([bar().translate(0, -0.02, -0.036), bar().translate(0, -0.02, 0.036), bar().rotateY(0.25).translate(0, 0.028, 0)], false);
  },
  // A coil of rope.
  rope: (): Geo =>
    model(
      [0, 1, 2].map((i) => torus(0.082 - i * 0.004, 0.022, 9, 5, { c: i === 1 ? P.linen : P.rope, rough: 1 }).translate(0, -0.03 + i * 0.038, 0)),
      false,
    ),
  // Brimglass: yellow crystals, bright even in a basket.
  brim: (): Geo =>
    model(
      [
        ico(0.066, 0, { c: P.brim, rough: 0.6, vary: 0.14, glow: 0.25 }).scale(1.1, 0.85, 1).translate(-0.03, 0.0, 0.01),
        ico(0.056, 0, { c: P.brimLight, rough: 0.6, vary: 0.12, glow: 0.3 }).translate(0.05, 0.005, -0.02),
        ico(0.05, 0, { c: P.brim, rough: 0.6, vary: 0.14, glow: 0.25 }).scale(0.8, 1.3, 0.8).translate(0.0, 0.07, 0.01),
        ico(0.03, 0, { c: P.brimDark, rough: 0.7 }).translate(-0.065, 0.05, -0.03),
      ],
      false,
    ),
  // Metal parts: a toothed wheel, a strap and a pin or two - the fitter's work, on its way to a machine.
  parts: (): Geo => {
    const iron: Skin = { c: P.ironDark, rough: 0.5, metal: 0.6, vary: 0.05 };
    const wheel: Geo[] = [torus(0.062, 0.016, 10, 4, IRON).scale(1, 0.8, 1), cyl(0.02, 0.02, 0.03, 6, iron)];
    for (let k = 0; k < 8; k++) wheel.push(box(0.022, 0.024, 0.018, IRON).translate(0.08, 0, 0).rotateY((k / 8) * Math.PI * 2));
    for (const turn of [0, X90]) wheel.push(box(0.12, 0.014, 0.014, iron).rotateY(turn));
    return model(
      [
        ...wheel.map((g) => g.rotateX(1.1).rotateY(0.4).translate(-0.01, 0.03, 0)),
        box(0.03, 0.012, 0.15, iron).rotateY(0.9).rotateZ(0.5).translate(0.06, 0.0, -0.02),
        cyl(0.01, 0.01, 0.12, 5, STEEL).rotateZ(1.2).translate(-0.05, -0.02, 0.04),
      ],
      false,
    );
  },
  // Gravel: a basket heaped with broken rock - dark, sharp and many, nothing in it square.
  gravel: (): Geo => {
    const bits: Geo[] = [ball(0.112, { c: [P.rockDark, P.rock], rough: 1, smooth: false, vary: 0.14 }, 7, 4).scale(1, 0.56, 0.86).translate(0, -0.025, 0)];
    const spots: [number, number, number, number][] = [[0.05, 0.035, 0.02, 0.036], [-0.045, 0.04, -0.02, 0.032], [0.0, 0.062, -0.03, 0.03], [-0.01, 0.05, 0.045, 0.028], [0.07, 0.01, -0.035, 0.026], [-0.075, 0.012, 0.03, 0.026]];
    spots.forEach(([x, y, z, r], i) => bits.push(ico(r, 0, { c: i % 2 ? P.rock : P.rockLight, rough: 1, vary: 0.16 }).scale(1.25, 0.8, 1).rotateY(i * 1.3).translate(x, y, z)));
    return model(bits, false);
  },
  // A sheaf of flax, tied, flowers still on it.
  flax: (): Geo => {
    const parts: Geo[] = [];
    const n = 9;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      const r = i % 3 === 0 ? 0.012 : 0.034;
      const top = 0.3 + ((i * 7) % 5) * 0.012;
      const lx = Math.cos(a) * 0.035, lz = Math.sin(a) * 0.035;
      parts.push(tube([[Math.cos(a) * r, -0.08, Math.sin(a) * r], [Math.cos(a) * r + lx, top, Math.sin(a) * r + lz]], 0.007, 3, { c: [P.flaxDark, P.flax], rough: 1 }, 1));
      if (i % 2 === 0) parts.push(ico(0.02, 0, { c: P.flaxFlower, rough: 1 }).translate(Math.cos(a) * r + lx, top + 0.012, Math.sin(a) * r + lz));
    }
    parts.push(cyl(0.05, 0.05, 0.03, 7, { c: P.rope, rough: 1 }, true).translate(0, 0.06, 0));
    return model(parts, false);
  },
  // A halberd on its way to a rack or to the one who will bear it: standing in the basket, head up.
  halberd: (): Geo => model([TOOL.halberdier().rotateX(-X90).rotateZ(0.08).translate(0.02, 0.24, 0)], false),
  // A knight's arms: the sword point down in the basket, hilt up, and the shield hung on the back of it.
  sword: (): Geo =>
    model(
      [
        TOOL.knight().rotateX(X90).rotateZ(0.14).translate(0.03, 0.3, 0.02),
        box(0.07, 0.2, 0.03, LEATHER_D, 0.008).translate(0.055, -0.02, 0.02),
        shield().rotateY(X90).scale(0.9, 0.9, 0.9).translate(-0.02, 0.06, -0.11),
      ],
      false,
    ),
  // A crossbow, nose down in the basket, the bow across its mouth.
  crossbow: (): Geo => model([TOOL.arbalist().rotateX(X90).translate(0, 0.33, 0.0)], false),
  // A bow, unstrung from nobody's shoulder yet: standing in the basket, its curve to the back.
  bow: (): Geo => model([TOOL.archer().rotateX(X90).rotateZ(-0.1).translate(0, 0.24, 0.02)], false),
  // The parts of a machine, crated up.
  kit: (): Geo =>
    model(
      [
        box(0.22, 0.2, 0.2, { c: P.woodLight, rough: 0.9, vary: 0.1 }, 0.012).translate(0, 0.05, 0),
        box(0.228, 0.035, 0.208, { c: P.woodDark, rough: 0.9 }).translate(0, 0.11, 0),
        box(0.228, 0.035, 0.208, { c: P.woodDark, rough: 0.9 }).translate(0, -0.01, 0),
        cone(0.03, 0.09, 5, STEEL).rotateZ(0.5).translate(0.04, 0.19, 0),
      ],
      false,
    ),
};

// ---- at rest -----------------------------------------------------------------------------------------
// What a hand with nothing to do pulls out: a stool, and something to pass the time with. All in the
// figure's own units (the crew is drawn larger than its model).

/** How high the stool's seat is, and how far a figure sinks to sit on it. */
export const SEAT = { top: 0.19, drop: 0.1 };

/** A three-legged stool, its seat worn pale: it stands on the origin. */
export function stool(): Geo {
  const seat: Skin = { c: [P.woodLight, P.endGrain], vary: 0.08, rough: 0.85 };
  const leg: Skin = { c: P.woodDark, vary: 0.08, rough: 0.9 };
  const parts: Geo[] = [];
  parts.push(cyl(0.108, 0.1, 0.034, 9, seat).translate(0, SEAT.top - 0.017, 0));
  for (let i = 0; i < 3; i++) {
    // Each leg is let into the seat and splays out to the ground.
    const g = cyl(0.014, 0.019, 0.185, 5, leg).rotateZ(0.3).translate(0.068, 0.086, 0);
    parts.push(g.rotateY((i / 3) * Math.PI * 2 + 0.5));
  }
  // A rung between two of the legs, for the heels.
  parts.push(box(0.012, 0.012, 0.12, leg).translate(-0.065, 0.06, 0.0).rotateY(0.5 + Math.PI / 3));
  return model(parts, { ground: null, dist: 0.2, strength: 0.5 });
}

/** A short pipe with a glowing bowl: the bowl stands on the origin, the stem runs back along -z to the mouth. */
export function pipe(): Geo {
  const briar: Skin = { c: 0x5c3a25, rough: 0.55 };
  const parts: Geo[] = [];
  parts.push(cyl(0.021, 0.016, 0.042, 7, briar).translate(0, 0.021, 0));
  parts.push(cyl(0.014, 0.014, 0.004, 7, { c: 0xff8a3c, rough: 1, glow: 1.6 }).translate(0, 0.043, 0));
  parts.push(box(0.009, 0.009, 0.085, { c: 0x2b2019, rough: 0.6 }).rotateX(0.12).translate(0, 0.012, -0.05));
  return model(parts, false);
}

/** A mouth organ: a tin cover over a wooden comb. It lies along x, the holes towards -z (the mouth). */
export function mouthOrgan(): Geo {
  const parts: Geo[] = [];
  parts.push(box(0.11, 0.012, 0.032, { c: P.woodDark, rough: 0.8 }));
  for (const y of [-0.0085, 0.0085]) parts.push(box(0.114, 0.006, 0.036, { c: P.steel, rough: 0.3, metal: 0.8 }).translate(0, y, 0.002));
  return model(parts, false);
}

/**
 * A little horse, half whittled out of a billet of pale wood: it stands on the origin, facing +z.
 * Blocky on purpose - the knife has not got to the fine work yet.
 */
export function whittledHorse(): Geo {
  const wood: Skin = { c: [P.endGrain, P.woodLight], vary: 0.06, rough: 0.9, smooth: false };
  const parts: Geo[] = [];
  parts.push(box(0.03, 0.03, 0.062, wood, 0.004).translate(0, 0.052, 0));
  for (const z of [-0.022, 0.022]) for (const x of [-0.009, 0.009]) parts.push(box(0.009, 0.04, 0.01, wood).translate(x, 0.02, z));
  parts.push(box(0.02, 0.046, 0.02, wood, 0.003).rotateX(0.5).translate(0, 0.082, 0.034));
  parts.push(box(0.018, 0.02, 0.034, wood, 0.003).rotateX(0.35).translate(0, 0.104, 0.052));
  for (const x of [-0.006, 0.006]) parts.push(box(0.005, 0.012, 0.006, wood).translate(x, 0.118, 0.04));
  parts.push(box(0.008, 0.03, 0.008, wood).rotateX(-0.5).translate(0, 0.052, -0.038));
  return model(parts, false);
}

/** The knife it is whittled with: the handle on the origin, the blade up along +y. */
export function whittlingKnife(): Geo {
  const parts: Geo[] = [];
  parts.push(box(0.013, 0.04, 0.016, { c: P.woodDark, rough: 0.8 }, 0.003).translate(0, 0, 0));
  parts.push(box(0.005, 0.05, 0.013, { c: P.steel, rough: 0.3, metal: 0.85 }).translate(0, 0.045, 0.001));
  return model(parts, false);
}
