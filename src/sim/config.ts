// Tunables and static definitions for the Tidehold simulation.
// The simulation is deliberately free of DOM / rendering code so it can run headless (see scripts/simtest.ts).

export const MAP = 256; // columns per side (it was 128: the world is four times the size it was)
/** Levels of rock under the sea floor. The whole island stands on them, so that a mine can go down below the tide. */
export const DEEP = 12;
export const MAXY = 40 + DEEP; // build ceiling (cells)
export const SEA = 3 + DEEP; // lowest terrain height that stays dry
export const WATER_HIGH = SEA - 0.45; // water surface by day
export const WATER_LOW = SEA - 0.88; // water surface at night (ebb)
export const GRID_N = MAP * MAP * MAXY;
export const TICK = 1 / 60;

export const idx = (x: number, y: number, z: number): number => (y * MAP + z) * MAP + x;
export const colOf = (x: number, z: number): number => z * MAP + x;
export const cellX = (i: number): number => i % MAP;
export const cellZ = (i: number): number => ((i / MAP) | 0) % MAP;
export const cellY = (i: number): number => (i / (MAP * MAP)) | 0;

/** The four ways a flight of stairs can climb: +x, +z, -x, -z. */
export const DIR4X: readonly number[] = [1, 0, -1, 0];
export const DIR4Z: readonly number[] = [0, 1, 0, -1];

// ---- day cycle -------------------------------------------------------------------------------
export const DAY_LEN = 200; // seconds of daylight
export const NIGHT_LEN = 115; // seconds of night
export const DUSK_WARN = 40; // warning before nightfall
export const FINAL_NIGHT = 7; // surviving this night wins the game
export const FIRST_DAY_BONUS = 50; // extra daylight on day one

// ---- what the ground is made of ---------------------------------------------------------------
export const M_SAND = 0;
export const M_GRASS = 1;
export const M_ROCK = 2;
export const M_SEABED = 3;
export const M_DIRT = 4;
export const M_ORE = 5;
export const M_BRIM = 6;

// ---- materials --------------------------------------------------------------------------------------
// Four things come out of the island raw and are worked up before anything can be made of them:
// logs into planks, flax into rope, ore (with brimstone) into iron - each in a workshop - and gravel,
// the broken rock of the diggings, which is set into blocks of stone wherever ten of it are stored together.
// In the code `wood` is always planks, `stone` is always dressed blocks and `iron` is always smelted iron.
// A fifth thing is made from two that were already worked: brimglass, the lit heart of every ward,
// cast from iron and brimstone at a lamp bench (`glass` in the code).
// Soil is not a material at all: what is dug out of it is thrown aside.
//
// Some things are made to be used whole, and are stored like materials until they are: the weapons
// (a blade for a guard, a bow for an archer), which hang on weapon racks, and the lamps of the ward
// family, which are put together at the lamp bench and stand on a stockpile until they are set up.
export type ResKind =
  | 'wood' | 'stone' | 'iron' | 'rope' | 'brim' | 'glass' | 'gravel' | 'logs' | 'ore' | 'flax'
  | 'blade' | 'bow' | 'relay' | 'sear' | 'spark' | 'mend' | 'kindle';
/** What blueprints are built from: materials, and the lamps that are set up whole. */
export const SPEND = ['wood', 'stone', 'iron', 'rope', 'brim', 'glass', 'logs', 'relay', 'sear', 'spark', 'mend', 'kindle'] as const;
export type SpendKind = (typeof SPEND)[number];
export const ALL_RES: readonly ResKind[] = [
  'wood', 'stone', 'iron', 'rope', 'brim', 'glass', 'gravel', 'logs', 'ore', 'flax', 'blade', 'bow', 'relay', 'sear', 'spark', 'mend', 'kindle',
];
/**
 * Who gets a free stockpile first when more kinds want one than there are stockpiles: the order a new
 * hold needs them in. Planks come first (all but the first stockpiles are built from stored planks).
 */
export const STORE_ORDER: readonly ResKind[] = [
  'wood', 'gravel', 'stone', 'flax', 'logs', 'rope', 'ore', 'brim', 'iron', 'glass', 'relay', 'sear', 'spark', 'mend', 'kindle', 'blade', 'bow',
];
/**
 * What the crew are called: sixty-one small names (a prime number of them, so that any stride through
 * the list gives every one once). Each island gives them out in its own order; when all are out they
 * come round again with a number after them.
 */
export const CREW_NAMES: readonly string[] = [
  'Pip', 'Tansy', 'Bramble', 'Nettle', 'Pebble', 'Mossy', 'Wren', 'Fennel', 'Sprat', 'Limpet', 'Kelp', 'Tuft', 'Nib',
  'Crumb', 'Sorrel', 'Thistle', 'Puffin', 'Whelk', 'Cockle', 'Marram', 'Tarn', 'Flint', 'Clover', 'Dulse', 'Burr', 'Twig',
  'Acorn', 'Mallow', 'Teasel', 'Plover', 'Dunlin', 'Bodkin', 'Thimble', 'Button', 'Toggle', 'Hob', 'Nook', 'Peat', 'Bran',
  'Oat', 'Hazel', 'Rowan', 'Sedge', 'Sloe', 'Quill', 'Shrimp', 'Winkle', 'Minnow', 'Shingle', 'Bobbin', 'Tuppence',
  'Dumpling', 'Biscuit', 'Crumpet', 'Pickle', 'Noodle', 'Muffin', 'Conker', 'Sprig', 'Dab', 'Barnacle',
];
/** A sawhorse: how many logs may lie ready at it. The crew carries felled logs straight to it while it has planks to saw for. */
export const SAWHORSE = { ready: 3 };
export type Cost = Partial<Record<SpendKind, number>>;
/** The weapons: they hang on weapon racks, and nowhere else. */
export const WEAPONS: readonly ResKind[] = ['blade', 'bow'];
/** The lamps as they are stored, before they are set up. */
export const LAMP_ITEMS: readonly ResKind[] = ['relay', 'sear', 'spark', 'mend', 'kindle'];

export const RES_NAME: Record<ResKind, string> = {
  wood: 'planks', stone: 'stone', iron: 'iron', rope: 'rope', brim: 'brimstone', glass: 'brimglass', gravel: 'gravel', logs: 'logs', ore: 'ore', flax: 'flax',
  blade: 'blades', bow: 'bows', relay: 'relay lamps', sear: 'sear wards', spark: 'spark wards', mend: 'mend wards', kindle: 'kindling wards',
};
/** One of it, for the things that are counted singly. */
export const RES_ONE: Partial<Record<ResKind, string>> = {
  blade: 'blade', bow: 'bow', relay: 'relay lamp', sear: 'sear ward', spark: 'spark ward', mend: 'mend ward', kindle: 'kindling ward', wood: 'plank', logs: 'log',
};
export const resText = (kind: ResKind, n: number): string => `${n} ${n === 1 ? RES_ONE[kind] ?? RES_NAME[kind] : RES_NAME[kind]}`;

export function costText(c: Partial<Record<ResKind, number>>): string {
  const parts: string[] = [];
  for (const k of ALL_RES) if (c[k]) parts.push(resText(k, c[k]!));
  return parts.join(', ');
}

// ---- blocks ---------------------------------------------------------------------------------------
export enum BT {
  None = 0,
  Stone = 1,
  Wood = 2,
  Gate = 3,
  Depot = 4,
  Ballista = 5,
  Catapult = 6,
  Keg = 7,
  Spikes = 8,
  Brazier = 9,
  Stairs = 10,
  Sawhorse = 11,
  Loom = 12,
  Furnace = 13,
  Ward = 14,
  /** Not a block: spoil from the diggings, which becomes ground where it is tipped out. */
  Earth = 15,
  Span = 16,
  Bench = 17,
  Relay = 18,
  Spark = 19,
  Mend = 20,
  Kindler = 21,
  /** A stone block with one corner rounded off. */
  Corner = 22,
  /** A slender post: carries weight, but is walked past and shot past. */
  Pillar = 23,
  /** Stairs that turn a quarter as they climb. `dir` 0-3 is the way in, +4 = turns right (else left). */
  Winder = 24,
  /** One stone two cells long. `dir` even: it lies along x; odd: along z. */
  Long = 25,
  /** A rack for four weapons of one kind. */
  Rack = 26,
  // Shaped stone, Tidehold's own kit. Each is a block of stone as far as the rules go; `dir` 0-3 is
  // the side its face is turned to (an index into DIR4X / DIR4Z).
  /** A wall stone with a slit through it: shot through, not walked through. */
  Loop = 27,
  /** The same with slits to two sides that meet at a corner. */
  LoopL = 28,
  /** Slits to three sides. */
  LoopT = 29,
  /** Slits to all four sides. */
  LoopX = 30,
  /** A stone with a recess in its face. */
  Niche = 31,
  /** A stone whose face swells in a curve. */
  Bay = 32,
  /** The same two cells long. `dir` & 1: it lies along z; `dir` & 2: its curve faces the other way. */
  LongBay = 33,
  /** The rounded end of a wall. */
  RoundEnd = 34,
  /** Courses that step out as they rise, to carry an overhang. */
  Corbel = 35,
  /** The same round an outer corner. */
  CorbelL = 36,
  /** A slab on a curved haunch. */
  Ledge = 37,
  /** A saddle-backed stone to finish a wall. */
  Coping = 38,
  /** A four-sided cap for a post, a pier or a corner. */
  Cap = 39,
  /** A breast wall with a merlon: the top of a wall to fight from. */
  Parapet = 40,
  /** The same round an outer corner. */
  ParapetL = 41,
  /** The solid end of a parapet. */
  Pier = 42,
  /** A squat round post. */
  Bollard = 43,
}

/** Is this one of the shaped stones (drawn from the masonry kit, turned by `dir`)? */
export const isShaped = (t: BT): boolean => t >= BT.Loop && t <= BT.Bollard;
/** The shaped stones that look the same from every side: turning them changes nothing. */
export const ALL_ROUND: readonly BT[] = [BT.LoopX, BT.Cap, BT.Bollard];

export const F_SOLID_P = 1; // blocks the player's own units
export const F_SOLID_E = 2; // blocks enemies
export const F_SUPPORT = 4; // units can stand on top, blocks can rest on top
export const F_STRUCT = 8; // takes part in structural integrity, blocks line of sight
export const F_DEVICE = 16; // needs a support directly below, supports nothing
export const F_STAIR = 32; // a flight of steps: walked through from end to end. Which way it is walked is in the four bits above.
export const STAIR_SHIFT = 6; // two bits: the way one walks in at the foot
export const STAIR_OUT_SHIFT = 8; // two bits: the way one walks out at the top (the same, unless the flight turns)
export const F_THIN = 1024; // slender: carries weight, but arrows and sight pass it

/**
 * How a cell's stairs are walked, in one number: the way in at the foot in the low two bits, the way
 * out at the top in the next two (indices into DIR4X / DIR4Z). -1 = no stairs.
 */
export const stairIn = (code: number): number => code & 3;
export const stairOut = (code: number): number => (code >> 2) & 3;
export const stairCode = (dirIn: number, dirOut: number): number => (dirIn & 3) | ((dirOut & 3) << 2);
/** The stair code of a corner flight laid with this `dir` (0-3 the way in, +4 = it turns right). */
export const winderCode = (dir: number): number => stairCode(dir & 3, (dir & 4 ? (dir & 3) + 1 : (dir & 3) + 3) & 3);

/** How far up its stairs a point in a cell is: 0 at the foot, 1 at the top. (dx, dz) is measured from the middle of the cell. */
export function stairLift(code: number, dx: number, dz: number): number {
  if (code < 0) return 0;
  const i = code & 3, o = (code >> 2) & 3;
  const a = dx * DIR4X[i] + dz * DIR4Z[i];
  let t: number;
  if (o === i) t = 0.5 + a;
  else {
    // Corner stairs fan round the inner corner, where the way in and the way out meet: the height
    // follows how far round that corner one has come (a ratio, not an angle: the same on every machine),
    // eased at both ends so that the climb is about as even as on a straight flight.
    const u = 0.5 - (dx * DIR4X[o] + dz * DIR4Z[o]);
    const v = a + 0.5;
    t = u + v > 1e-6 ? v / (u + v) : 0.5;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    t = t * t * (3 - 2 * t);
  }
  return t < 0 ? 0 : t > 1 ? 1 : t;
}

export interface BlockDef {
  type: BT;
  key: string;
  name: string;
  desc: string;
  cost: Cost;
  hp: number;
  flags: number;
  /** How many cells sideways a block may hang out from something that reaches the ground. */
  span: number;
  density: number;
  /** Path cost (in cells walked) an attacker pays to break through one of these. */
  breakCost: number;
  /** Cells placed per click, stacked upward (a gate is two cells tall). */
  stack: number;
  /** May be dragged out as a wall / floor. */
  drag: boolean;
  buildTime: number;
  /** The edge of the cube of cells it fills, when that is more than one. Its place (x, y, z) is the lowest corner. */
  size?: number;
  /**
   * A piece of more than one cell that is not a cube: how many cells it is long, high and thick. Laid
   * with an even `dir` its length runs along x, with an odd one along z. Its place is the lowest corner.
   */
  dims?: readonly [number, number, number];
}

const STRUCT = F_SOLID_P | F_SOLID_E | F_SUPPORT | F_STRUCT;
const DEVICE = F_SOLID_P | F_SOLID_E | F_DEVICE;

export const BLOCKS: Record<number, BlockDef> = {
  [BT.Stone]: {
    type: BT.Stone, key: 'stone', name: 'Stone block',
    desc: 'Heavy and tough. Reaches 2 cells out from its support.',
    cost: { stone: 1 }, hp: 240, flags: STRUCT, span: 2, density: 2.4, breakCost: 14, stack: 1, drag: true, buildTime: 0.3,
  },
  [BT.Long]: {
    type: BT.Long, key: 'long', name: 'Long stone',
    desc: 'One stone two cells long, set in one go: it ties a wall together, and laid across two posts it closes the gap between them. As strong as two blocks, and costs two. R turns it.',
    cost: { stone: 2 }, hp: 480, flags: STRUCT, span: 2, density: 2.4, breakCost: 14, stack: 1, drag: true, buildTime: 0.45, dims: [2, 1, 1],
  },
  [BT.Wood]: {
    type: BT.Wood, key: 'wood', name: 'Timber block',
    desc: 'Framed in planks. Weaker than stone, but reaches 3 cells out - good for floors and walkways.',
    cost: { wood: 1 }, hp: 100, flags: STRUCT, span: 3, density: 0.7, breakCost: 6, stack: 1, drag: true, buildTime: 0.25,
  },
  [BT.Corner]: {
    type: BT.Corner, key: 'corner', name: 'Rounded stone',
    desc: 'A stone block with one corner rounded off, for the corners of towers and the ends of walls. As strong as any other stone. R / F turn it.',
    cost: { stone: 1 }, hp: 240, flags: STRUCT, span: 2, density: 2.4, breakCost: 14, stack: 1, drag: true, buildTime: 0.3,
  },
  [BT.Pillar]: {
    type: BT.Pillar, key: 'pillar', name: 'Pillar',
    desc: 'A slender stone post. It carries what is built on it, but the crew walks past it and arrows fly between: stand a floor or a wall-walk on a row of them. Raiders walk past it too.',
    cost: { stone: 1 }, hp: 200, flags: F_SUPPORT | F_STRUCT | F_THIN, span: 1, density: 2.4, breakCost: 0, stack: 1, drag: true, buildTime: 0.3,
  },
  [BT.Winder]: {
    type: BT.Winder, key: 'winder', name: 'Corner stairs',
    desc: 'A flight that turns a quarter as it climbs, so that stairs can wind up round a tower. R turns it, F swaps the hand it turns to. Like all stairs it needs something under it.',
    cost: { stone: 1 }, hp: 160, flags: F_DEVICE | F_STAIR, span: 0, density: 2.2, breakCost: 0, stack: 1, drag: false, buildTime: 0.3,
  },
  [BT.Stairs]: {
    type: BT.Stairs, key: 'stairs', name: 'Stone stairs',
    desc: 'The crew walks up and down stairs at full pace. Without them every level is a jump, one block at a time, and slower with a load. Drag from the bottom step to the top: the flight is filled in underneath.',
    cost: { stone: 1 }, hp: 160, flags: F_DEVICE | F_STAIR, span: 0, density: 2.2, breakCost: 0, stack: 1, drag: true, buildTime: 0.3,
  },
  [BT.Gate]: {
    type: BT.Gate, key: 'gate', name: 'Gate',
    desc: 'A double gate, two cells wide and two high, in one piece. Your crew walks through it; raiders have to break it. A wall can run on over the top of it. R turns it.',
    cost: { wood: 8 }, hp: 340, flags: F_SOLID_E | F_SUPPORT | F_STRUCT, span: 1, density: 0.8, breakCost: 12, stack: 1, drag: false, buildTime: 0.9, dims: [2, 2, 1],
  },
  [BT.Span]: {
    type: BT.Span, key: 'span', name: 'Bridge span',
    desc: 'A plank deck hung on ropes. On its own it juts one cell from its footing; further out it must hang from a post - a wall or a pillar whose head stands higher than the deck. A post carries deck twice as far as its head stands above it, so raise posts on both banks, and on a pier in between for a long crossing. Drag from the shore across the channel: it is laid level with the ground you start on.',
    cost: { wood: 2, rope: 1 }, hp: 90, flags: STRUCT, span: 1, density: 0.6, breakCost: 5, stack: 1, drag: true, buildTime: 0.4,
  },
  [BT.Depot]: {
    type: BT.Depot, key: 'depot', name: 'Stockpile',
    desc: 'A stack two cells square and two high, for one kind of thing - whatever is set down on it first: 4 logs, 12 planks, 10 gravel (which is set into 4 blocks of stone as soon as it is all there), 4 lamps of one kind, or 10 of anything else. Everything the crew builds with is taken from a stockpile, and only from there. It takes two planks - what one log gives - and the first ones are made from planks lying by the sawhorse. Drag out a yard; aisles are left between the stacks.',
    cost: { wood: 2 }, hp: 80, flags: DEVICE, span: 0, density: 0.7, breakCost: 3, stack: 1, drag: true, buildTime: 0.5, size: 2,
  },
  [BT.Loop]: {
    type: BT.Loop, key: 'loop', name: 'Loop stone',
    desc: 'A wall stone with a slit through it, wide inside and narrow outside. Archers and wards shoot through it; nothing walks through it. Z turns the slit.',
    cost: { stone: 1 }, hp: 200, flags: STRUCT | F_THIN, span: 2, density: 2.4, breakCost: 13, stack: 1, drag: true, buildTime: 0.35,
  },
  [BT.LoopL]: {
    type: BT.LoopL, key: 'loopl', name: 'Corner loop',
    desc: 'A loop stone for the corner of a wall: slits to two sides, meeting in the middle. Shot through, not walked through. Z turns it.',
    cost: { stone: 1 }, hp: 190, flags: STRUCT | F_THIN, span: 2, density: 2.4, breakCost: 13, stack: 1, drag: true, buildTime: 0.35,
  },
  [BT.LoopT]: {
    type: BT.LoopT, key: 'loopt', name: 'Tee loop',
    desc: 'A loop stone with slits to three sides, for where one wall meets another. Shot through, not walked through. Z turns it.',
    cost: { stone: 1 }, hp: 180, flags: STRUCT | F_THIN, span: 2, density: 2.4, breakCost: 12, stack: 1, drag: true, buildTime: 0.35,
  },
  [BT.LoopX]: {
    type: BT.LoopX, key: 'loopx', name: 'Cross loop',
    desc: 'A loop stone with slits to all four sides: a post to shoot from every way. Shot through, not walked through.',
    cost: { stone: 1 }, hp: 170, flags: STRUCT | F_THIN, span: 2, density: 2.4, breakCost: 12, stack: 1, drag: true, buildTime: 0.35,
  },
  [BT.Niche]: {
    type: BT.Niche, key: 'niche', name: 'Niche stone',
    desc: 'A stone with a pointed recess in its face. As strong as any other stone, and something for the eye in a long wall. Z turns the recess.',
    cost: { stone: 1 }, hp: 230, flags: STRUCT, span: 2, density: 2.4, breakCost: 14, stack: 1, drag: true, buildTime: 0.35,
  },
  [BT.Bay]: {
    type: BT.Bay, key: 'bay', name: 'Bay stone',
    desc: 'A stone whose face swells out in a curve: a row of them, or one between two rounded stones, makes a tower rounder. Z turns the curve.',
    cost: { stone: 1 }, hp: 240, flags: STRUCT, span: 2, density: 2.4, breakCost: 14, stack: 1, drag: true, buildTime: 0.3,
  },
  [BT.LongBay]: {
    type: BT.LongBay, key: 'longbay', name: 'Long bay stone',
    desc: 'A bay stone two cells long, set in one go: one shallow curve over both cells. As strong as two blocks, and costs two. Z turns it.',
    cost: { stone: 2 }, hp: 480, flags: STRUCT, span: 2, density: 2.4, breakCost: 14, stack: 1, drag: true, buildTime: 0.45, dims: [2, 1, 1],
  },
  [BT.RoundEnd]: {
    type: BT.RoundEnd, key: 'roundend', name: 'Round end',
    desc: 'The end of a wall, rounded off in a half circle. As strong as any other stone. Z turns it.',
    cost: { stone: 1 }, hp: 240, flags: STRUCT, span: 2, density: 2.4, breakCost: 14, stack: 1, drag: true, buildTime: 0.3,
  },
  [BT.Corbel]: {
    type: BT.Corbel, key: 'corbel', name: 'Corbel',
    desc: 'Three courses that step out as they rise. It carries what is built out over it: a corbel reaches 3 cells out from its support, where plain stone reaches 2. Z turns it.',
    cost: { stone: 1 }, hp: 240, flags: STRUCT, span: 3, density: 2.4, breakCost: 14, stack: 1, drag: true, buildTime: 0.35,
  },
  [BT.CorbelL]: {
    type: BT.CorbelL, key: 'corbell', name: 'Corner corbel',
    desc: 'A corbel for an outer corner: it steps out two ways. Reaches 3 cells out from its support. Z turns it.',
    cost: { stone: 1 }, hp: 240, flags: STRUCT, span: 3, density: 2.4, breakCost: 14, stack: 1, drag: true, buildTime: 0.35,
  },
  [BT.Ledge]: {
    type: BT.Ledge, key: 'ledge', name: 'Ledge',
    desc: 'A slab on a curved haunch, to carry a wall-walk or a floor out from a wall. Reaches 3 cells out from its support. Z turns it.',
    cost: { stone: 1 }, hp: 220, flags: STRUCT, span: 3, density: 2.4, breakCost: 13, stack: 1, drag: true, buildTime: 0.35,
  },
  [BT.Coping]: {
    type: BT.Coping, key: 'coping', name: 'Coping',
    desc: 'A saddle-backed stone to finish the top of a wall: rain runs off it, and nothing sets a ladder on it. Z turns the ridge.',
    cost: { stone: 1 }, hp: 240, flags: STRUCT, span: 2, density: 2.4, breakCost: 14, stack: 1, drag: true, buildTime: 0.3,
  },
  [BT.Cap]: {
    type: BT.Cap, key: 'cap', name: 'Cap stone',
    desc: 'A four-sided cap: the top of a post or a pier, or the corner where two copings meet.',
    cost: { stone: 1 }, hp: 240, flags: STRUCT, span: 2, density: 2.4, breakCost: 14, stack: 1, drag: true, buildTime: 0.3,
  },
  [BT.Parapet]: {
    type: BT.Parapet, key: 'parapet', name: 'Parapet',
    desc: 'A breast wall with a merlon, for the top of a wall: those behind it shoot through the gaps, and what comes up the wall does not get past it. Z turns its face outwards.',
    cost: { stone: 1 }, hp: 200, flags: STRUCT | F_THIN, span: 2, density: 2.4, breakCost: 13, stack: 1, drag: true, buildTime: 0.3,
  },
  [BT.ParapetL]: {
    type: BT.ParapetL, key: 'parapetl', name: 'Corner parapet',
    desc: 'A parapet round an outer corner, with its merlon on the corner. Shot past, not climbed past. Z turns it.',
    cost: { stone: 1 }, hp: 200, flags: STRUCT | F_THIN, span: 2, density: 2.4, breakCost: 13, stack: 1, drag: true, buildTime: 0.3,
  },
  [BT.Pier]: {
    type: BT.Pier, key: 'pier', name: 'Parapet pier',
    desc: 'The solid end of a parapet: a full merlon with a capped head, for where a parapet stops at a stair, a gate or a tower. Z turns it.',
    cost: { stone: 1 }, hp: 240, flags: STRUCT, span: 2, density: 2.4, breakCost: 14, stack: 1, drag: true, buildTime: 0.3,
  },
  [BT.Bollard]: {
    type: BT.Bollard, key: 'bollard', name: 'Bollard',
    desc: 'A squat round post on a square foot. Nothing walks through it, but arrows fly past - and a rope is made fast to it as to any post.',
    cost: { stone: 1 }, hp: 220, flags: STRUCT | F_THIN, span: 1, density: 2.4, breakCost: 12, stack: 1, drag: true, buildTime: 0.3,
  },
  [BT.Rack]: {
    type: BT.Rack, key: 'rack', name: 'Weapon rack',
    desc: 'Holds four weapons of one kind: blades, forged at a furnace, or bows, made at a sawhorse. A guard takes a blade from the nearest rack and an archer a bow, and each hangs it back when turned to other work. Without a weapon they do not fight. Two cells long; Z turns it.',
    cost: { wood: 3 }, hp: 50, flags: DEVICE, span: 0, density: 0.7, breakCost: 3, stack: 1, drag: false, buildTime: 0.5, dims: [2, 1, 1],
  },
  [BT.Sawhorse]: {
    type: BT.Sawhorse, key: 'sawhorse', name: 'Sawhorse',
    desc: 'Two trestles and a saw, two cells long, knocked together from a single log. The first thing a hold needs: the crew brings a felled log straight to it. Logs are sawn into planks here, two planks from every log - from a stockpile, or from where they fell while there is none. Nothing else is built from raw logs. Z turns it.',
    cost: { logs: 1 }, hp: 50, flags: DEVICE, span: 0, density: 0.7, breakCost: 3, stack: 1, drag: false, buildTime: 0.5, dims: [2, 1, 1],
  },
  [BT.Loom]: {
    type: BT.Loom, key: 'loom', name: 'Loom',
    desc: 'A frame two cells long. Flax is worked into rope here: bowstrings, bridge ropes, and the springs of war machines. Z turns it.',
    cost: { wood: 6 }, hp: 50, flags: DEVICE, span: 0, density: 0.7, breakCost: 3, stack: 1, drag: false, buildTime: 0.6, dims: [2, 1, 1],
  },
  [BT.Furnace]: {
    type: BT.Furnace, key: 'furnace', name: 'Furnace',
    desc: 'A stone furnace two cells square and two high. Ore is smelted into iron here; every charge of three ore burns one brimstone.',
    cost: { stone: 10 }, hp: 140, flags: DEVICE, span: 0, density: 2.2, breakCost: 6, stack: 1, drag: false, buildTime: 0.8, size: 2,
  },
  [BT.Ballista]: {
    type: BT.Ballista, key: 'ballista', name: 'Ballista',
    desc: 'A great crossbow on a carriage two cells square and two high. Fires a heavy bolt on its own, then takes a very long time to wind back. Needs a clear line of fire - put it up high.',
    cost: { wood: 8, iron: 6, rope: 2 }, hp: 70, flags: DEVICE, span: 0, density: 0.9, breakCost: 5, stack: 1, drag: false, buildTime: 0.8, size: 2,
  },
  [BT.Catapult]: {
    type: BT.Catapult, key: 'catapult', name: 'Catapult',
    desc: 'An engine two cells square and two high. Hurls boulders in a high arc over your own walls. Slow, long range, cannot hit close targets.',
    cost: { wood: 10, stone: 6, iron: 8, rope: 3 }, hp: 80, flags: DEVICE, span: 0, density: 0.9, breakCost: 5, stack: 1, drag: false, buildTime: 0.8, size: 2,
  },
  [BT.Keg]: {
    type: BT.Keg, key: 'keg', name: 'Powder keg',
    desc: 'Packed with brimstone. Goes off when a raider comes close and blasts units, blocks and ground alike - keep it away from your own walls.',
    cost: { wood: 3, brim: 2 }, hp: 14, flags: DEVICE, span: 0, density: 0.8, breakCost: 1, stack: 1, drag: false, buildTime: 0.4,
  },
  [BT.Spikes]: {
    type: BT.Spikes, key: 'spikes', name: 'Spikes',
    desc: 'Floor trap. Hurts every raider that steps on it, and wears out.',
    cost: { wood: 2, iron: 1 }, hp: 14, flags: F_DEVICE, span: 0, density: 0.8, breakCost: 0, stack: 1, drag: true, buildTime: 0.3,
  },
  [BT.Brazier]: {
    type: BT.Brazier, key: 'brazier', name: 'Brazier',
    desc: 'Lights the dark. Archers near a lit brazier see farther at night.',
    cost: { wood: 2, iron: 1 }, hp: 30, flags: DEVICE, span: 0, density: 0.9, breakCost: 3, stack: 1, drag: false, buildTime: 0.3,
  },
  [BT.Bench]: {
    type: BT.Bench, key: 'bench', name: 'Lamp bench',
    desc: 'A bench two cells long. Brimglass is cast here, the lit heart of every ward: one iron and three brimstone each. It is only cast when a blueprint is waiting for it.',
    cost: { wood: 4, stone: 4 }, hp: 60, flags: DEVICE, span: 0, density: 1.2, breakCost: 3, stack: 1, drag: false, buildTime: 0.7, dims: [2, 1, 1],
  },
  [BT.Relay]: {
    type: BT.Relay, key: 'relay', name: 'Relay lamp',
    desc: 'Carries the beacon\'s light on. Wards only work in that light: within 14 cells of the beacon, or 8 of a lit relay or cairn. Relays light each other in a chain; a thread of light shows where each takes its light from and what it feeds.',
    cost: { relay: 1 }, hp: 50, flags: DEVICE, span: 0, density: 1.6, breakCost: 3, stack: 1, drag: false, buildTime: 0.5,
  },
  [BT.Ward]: {
    type: BT.Ward, key: 'ward', name: 'Sear ward',
    desc: 'A brimglass lamp the sea-things cannot stand. Every raider its light falls on is seared and slowed. A wall in the way shades them from it. Needs the beacon\'s light.',
    cost: { sear: 1 }, hp: 60, flags: DEVICE, span: 0, density: 1.6, breakCost: 3, stack: 1, drag: false, buildTime: 0.6,
  },
  [BT.Spark]: {
    type: BT.Spark, key: 'spark', name: 'Spark ward',
    desc: 'Throws sparks that follow their mark. Six in a row and it runs hot, and must cool before it fires again. Needs the beacon\'s light.',
    cost: { spark: 1 }, hp: 60, flags: DEVICE, span: 0, density: 1.6, breakCost: 3, stack: 1, drag: false, buildTime: 0.7,
  },
  [BT.Mend]: {
    type: BT.Mend, key: 'mend', name: 'Mend ward',
    desc: 'Its warm light closes wounds: every one of the crew within 5 cells slowly heals. Needs the beacon\'s light.',
    cost: { mend: 1 }, hp: 50, flags: DEVICE, span: 0, density: 1.6, breakCost: 3, stack: 1, drag: false, buildTime: 0.6,
  },
  [BT.Kindler]: {
    type: BT.Kindler, key: 'kindler', name: 'Kindling ward',
    desc: 'Set it within 3 cells of a cold cairn light on one of the skerries and it wakes the old lamp, in about a minute. A lit cairn gives light for wards out there, and guides one more islander ashore every dawn.',
    cost: { kindle: 1 }, hp: 60, flags: DEVICE, span: 0, density: 1.6, breakCost: 3, stack: 1, drag: false, buildTime: 0.8,
  },
  [BT.Earth]: {
    type: BT.Earth, key: 'earth', name: 'Fill',
    desc: 'Raise the ground one level with spoil from the diggings. It costs nothing but the work.',
    cost: {}, hp: 10, flags: F_DEVICE, span: 0, density: 1.5, breakCost: 0, stack: 1, drag: true, buildTime: 0.9,
  },
};

/** The edge of the cube of cells a piece fills: 2 for a stockpile, 1 for everything else. */
export const sizeOf = (type: BT): number => BLOCKS[type]?.size ?? 1;

export type Extent = readonly [number, number, number];
const ONE_CELL: Extent = [1, 1, 1];
const EXTENTS: Partial<Record<number, readonly [Extent, Extent]>> = {};
/**
 * How many cells a piece fills along x, upwards and along z when it is laid with this `dir`:
 * one cell for most, the cube of a stockpile, two by two by one for a gate (turned a quarter when
 * `dir` is odd). Its place is always the lowest corner of that box.
 */
export function extent(type: BT, dir = 0): Extent {
  let e = EXTENTS[type];
  if (!e) {
    const def = BLOCKS[type];
    if (!def) return ONE_CELL;
    if (def.dims) e = [def.dims, [def.dims[2], def.dims[1], def.dims[0]]];
    else {
      const n = def.size ?? 1;
      const cube: Extent = n === 1 ? ONE_CELL : [n, n, n];
      e = [cube, cube];
    }
    EXTENTS[type] = e;
  }
  return e[dir & 1];
}
/** Does a piece fill more than one cell? */
export const isWide = (type: BT): boolean => {
  const e = extent(type);
  return e[0] * e[1] * e[2] > 1;
};
/** The pieces that are turned by hand with R before they are set (a quarter at a time): the way they lie matters. */
export const TURNS_FLAT: readonly BT[] = [BT.Long, BT.Gate, BT.Sawhorse, BT.Rack, BT.Loom, BT.Bench];
/** The lamps the crew can take up and set down somewhere else. */
export const MOVABLE: readonly BT[] = [BT.Relay, BT.Ward, BT.Spark, BT.Mend, BT.Kindler];

/**
 * What can be built, in nine sections: one to each of the keys 1-9. A key (or a click on its button)
 * takes up the piece of its section that was built with last; pressed again it goes on to the
 * section's next piece, and a hold on the button opens the whole section to choose from.
 * (Tidehold's own grouping.)
 */
export const BUILD_CATS: readonly { name: string; tip: string; pieces: readonly BT[] }[] = [
  { name: 'Walls', tip: 'Stone and timber for walls, floors and posts', pieces: [BT.Stone, BT.Long, BT.Wood, BT.Pillar, BT.Bollard] },
  { name: 'Round', tip: 'Stone cut to a curve, for towers and the ends of walls', pieces: [BT.Corner, BT.Bay, BT.LongBay, BT.RoundEnd] },
  { name: 'Loops', tip: 'Stone with openings: shot through, not walked through', pieces: [BT.Loop, BT.LoopL, BT.LoopT, BT.LoopX, BT.Niche] },
  { name: 'Tops', tip: 'What finishes a wall: parapets, copings, and stones that carry an overhang', pieces: [BT.Parapet, BT.ParapetL, BT.Pier, BT.Coping, BT.Cap, BT.Corbel, BT.CorbelL, BT.Ledge] },
  { name: 'Ways', tip: 'Stairs, gates and bridges', pieces: [BT.Stairs, BT.Winder, BT.Gate, BT.Span] },
  { name: 'Stores', tip: 'Stockpiles for materials, and racks for weapons', pieces: [BT.Depot, BT.Rack] },
  { name: 'Works', tip: 'Workshops: the sawhorse first, then loom, furnace and bench', pieces: [BT.Sawhorse, BT.Loom, BT.Furnace, BT.Bench] },
  { name: 'War', tip: 'Engines and traps', pieces: [BT.Ballista, BT.Catapult, BT.Keg, BT.Spikes, BT.Brazier] },
  { name: 'Wards', tip: 'Lamps that work in the light of the beacon', pieces: [BT.Relay, BT.Ward, BT.Spark, BT.Mend, BT.Kindler] },
];
/** Everything that can be built, in the palette's order. */
export const BUILD_ORDER: BT[] = BUILD_CATS.flatMap((c) => [...c.pieces]);
/** Which of the palette's kinds a piece is in. */
export const catOf = (type: BT): number => Math.max(0, BUILD_CATS.findIndex((c) => c.pieces.includes(type)));
/** The pieces on the keys 1-9 when a hold is new: the first of each section. */
export const QUICK_START: readonly BT[] = BUILD_CATS.map((c) => c.pieces[0]);
/** The lamps that only work where light reaches (and the relay that carries it). */
export const LIT_BY_LIGHT: readonly BT[] = [BT.Relay, BT.Ward, BT.Spark, BT.Mend];

// ---- workshops ------------------------------------------------------------------------------------
export interface Recipe {
  /** What one charge is made from: it is carried to the workshop from the stockpiles. */
  in: Partial<Record<ResKind, number>>;
  out: ResKind;
  n: number;
  /** Seconds of work per charge. */
  time: number;
}

/**
 * What each workshop makes, the first being its staple. The rest is made to order: a bow or a blade
 * when a fighter is waiting for one, brimglass and lamps when a blueprint is.
 */
export const RECIPES: Partial<Record<number, readonly Recipe[]>> = {
  [BT.Sawhorse]: [
    { in: { logs: 1 }, out: 'wood', n: 2, time: 2.6 },
    { in: { wood: 2, rope: 1 }, out: 'bow', n: 1, time: 4.0 },
  ],
  [BT.Loom]: [{ in: { flax: 1 }, out: 'rope', n: 1, time: 3.0 }],
  [BT.Furnace]: [
    { in: { ore: 3, brim: 1 }, out: 'iron', n: 3, time: 6.0 },
    { in: { iron: 3 }, out: 'blade', n: 1, time: 5.0 },
  ],
  [BT.Bench]: [
    { in: { iron: 1, brim: 3 }, out: 'glass', n: 1, time: 5.0 },
    { in: { stone: 2, glass: 1 }, out: 'relay', n: 1, time: 4.0 },
    { in: { stone: 3, glass: 1 }, out: 'sear', n: 1, time: 4.5 },
    { in: { stone: 2, iron: 2, glass: 2 }, out: 'spark', n: 1, time: 5.0 },
    { in: { stone: 2, rope: 1, glass: 1 }, out: 'mend', n: 1, time: 4.5 },
    { in: { stone: 4, glass: 3 }, out: 'kindle', n: 1, time: 6.0 },
  ],
};
/** The recipe that makes a thing, and the workshop it is made at (undefined for what comes out of the ground). */
export function recipeFor(kind: ResKind): { shop: BT; r: Recipe } | undefined {
  for (const key of Object.keys(RECIPES)) {
    const r = RECIPES[Number(key)]!.find((q) => q.out === kind);
    if (r) return { shop: Number(key) as BT, r };
  }
  return undefined;
}
/** Which stored lamp each lamp of the ward family is set up from. */
export const LAMP_ITEM: Partial<Record<number, SpendKind>> = { [BT.Relay]: 'relay', [BT.Ward]: 'sear', [BT.Spark]: 'spark', [BT.Mend]: 'mend', [BT.Kindler]: 'kindle' };
/** And the other way round: what a stored lamp becomes when it is set up. */
export const LAMP_BLOCK: Partial<Record<ResKind, BT>> = { relay: BT.Relay, sear: BT.Ward, spark: BT.Spark, mend: BT.Mend, kindle: BT.Kindler };
/** The furnace stops when there is this much iron beyond what the blueprints ask for. */
export const IRON_AHEAD = 24;

// ---- units -----------------------------------------------------------------------------------------
export type UnitKind = 'worker' | 'scuttler' | 'breaker' | 'lobber' | 'maw';
export type Role = 'builder' | 'woodcutter' | 'forager' | 'quarrier' | 'miner' | 'crafter' | 'guard' | 'archer';
export const ROLES: Role[] = ['builder', 'woodcutter', 'forager', 'quarrier', 'miner', 'crafter', 'guard', 'archer'];

export interface UnitDef {
  hp: number;
  speed: number;
  radius: number;
  height: number;
  dmg: number; // against units
  blockDmg: number; // against blocks and the beacon
  cd: number; // seconds between attacks
  mass: number;
}

export const UNITS: Record<UnitKind, UnitDef> = {
  // The crew stand close on two cells tall and fill most of a cell; what comes out of the sea is sized to them.
  worker: { hp: 42, speed: 2.6, radius: 0.36, height: 1.9, dmg: 3, blockDmg: 0, cd: 1.0, mass: 1 },
  scuttler: { hp: 30, speed: 2.7, radius: 0.42, height: 1.05, dmg: 6, blockDmg: 3, cd: 0.8, mass: 0.9 },
  breaker: { hp: 210, speed: 1.35, radius: 0.68, height: 2.1, dmg: 18, blockDmg: 36, cd: 1.4, mass: 4 },
  lobber: { hp: 80, speed: 1.6, radius: 0.5, height: 1.55, dmg: 20, blockDmg: 30, cd: 3.6, mass: 1.5 },
  maw: { hp: 1900, speed: 1.05, radius: 1.05, height: 3.25, dmg: 55, blockDmg: 95, cd: 1.7, mass: 14 },
};
/** How much larger each kind is drawn than its model was made: the models were made for a crew one cell tall. */
export const DRAWN: Record<UnitKind, number> = { worker: 1.8, scuttler: 1.4, breaker: 1.4, lobber: 1.4, maw: 1.25 };

export const GUARD = { hp: 130, dmg: 18, cd: 0.9, aggro: 7.5, leash: 12 };
export const ARCHER = { hp: 46, dmg: 12, cd: 1.5, range: 10.5 };

/** Getting up a level without stairs: seconds lost to one jump, and how much worse it is with a load. */
export const JUMP = { time: 0.45, loaded: 1.5, down: 0.12 };

/** What one of the crew carries at a time: three of anything worked... */
export const CARRY_CAP = 3;
/** ...a basket of what comes out of the ground, a single log (which is two cells long), one lamp or one weapon. */
export const BASKET: Partial<Record<ResKind, number>> = { gravel: 10, ore: 5, brim: 5, logs: 1, blade: 1, bow: 1, relay: 1, sear: 1, spark: 1, mend: 1, kindle: 1 };
export const carryCap = (kind: ResKind | null): number => (kind && BASKET[kind]) || CARRY_CAP;
/**
 * Whoever carries something walks slower: at `pace` of their speed with an ordinary load, at `heavy`
 * with a log, with stone, or with a lamp on their back.
 */
export const LOADED = { pace: 0.86, heavy: 0.72 };
export const HEAVY: readonly ResKind[] = ['logs', 'stone', 'gravel', 'relay', 'sear', 'spark', 'mend', 'kindle'];
/** How fast someone walks with this in their hands, as a share of their own speed. */
export const loadPace = (kind: ResKind | null, n: number, lamp: boolean): number =>
  lamp ? LOADED.heavy : n > 0 && kind ? (HEAVY.includes(kind) ? LOADED.heavy : LOADED.pace) : 1;

export type NodeKind = 'tree' | 'rock' | 'ore' | 'flax' | 'brim';
/** Seconds for one stroke of work at a tree, a boulder, an outcrop, a stand of flax, a vent. */
export const GATHER_TIME: Record<NodeKind, number> = { tree: 2.2, rock: 1.5, ore: 3.0, flax: 1.4, brim: 3.0 };
export const NODE_RES: Record<NodeKind, ResKind> = { tree: 'logs', rock: 'gravel', ore: 'ore', flax: 'flax', brim: 'brim' };
/** What the crew gathers from the land in a gather area: any mix of these, as the keeper chooses. */
export const GATHERED: readonly ResKind[] = ['logs', 'flax', 'gravel', 'ore', 'brim'];
/** What each of them is got from: a tree, a stand of flax, a boulder, an outcrop of ore, a brimstone vent. */
export const GATHER_NODE: readonly NodeKind[] = ['tree', 'flax', 'rock', 'ore', 'brim'];
/** Every one of them at once, as a set of bits (bit i is GATHERED[i]). */
export const GATHER_ALL = (1 << GATHERED.length) - 1;
/**
 * Work. The crew does not go looking for work: the keeper marks out where it is - areas to gather in,
 * ground to dig, mines, fills, ground to level - and says how many hands each may have at most. The
 * game divides the crew over all of it as evenly as it can, every `every` seconds. A hand stays `stick`
 * seconds at a job before it may be sent to another (unless its own work has run out). A new area gets
 * `hands` to begin with; `most` areas may be open at once. In an area where more than one material is
 * marked, its hands spread over them: each hand already at a material makes that material count as
 * `spread` cells further off for the next one who chooses.
 */
export const WORK = { hands: 2, every: 1, stick: 8, most: 40, edge: 96, spread: 40 };
export type AreaKind = 'gather' | 'dig' | 'mine' | 'fill' | 'level';
export const AREA_KINDS: readonly AreaKind[] = ['gather', 'dig', 'mine', 'fill', 'level'];
/** The jobs that are not areas: none, building and carrying, the workshops. Area ids begin at AREA0. */
export const JOB_IDLE = 0, JOB_BUILD = 1, JOB_CRAFT = 2, AREA0 = 10;
/** What one stroke brings in. A tree gives nothing until it falls: then it lies there as logs. */
export const NODE_YIELD: Record<NodeKind, number> = { tree: 0, rock: 3, ore: 2, flax: 1, brim: 2 };
/** A tree comes down after this many strokes of the axe, and falls apart into this many logs. */
export const TREE = { chops: 3, logs: 3 };
/**
 * How long until a felled tree's place bears a sapling again, and until a cut stand of flax is back:
 * days, as [least, spread]. A wood is slow to come back; flax is up again the same day.
 */
export const REGROW: Record<'tree' | 'flax', readonly [number, number]> = { tree: [4.5, 2.5], flax: [0.2, 0.2] };
/**
 * A boulder or an outcrop whose ground is dug away falls into the hole, and may break: `split` is the
 * chance after a drop of one cell (every cell more makes it likelier), into `pieces` at most, and
 * never anything worth less than `least`.
 */
export const ROCKFALL = { r: 0.44, split: 0.55, deeper: 0.2, pieces: 3, least: 4 };
/** The Level tool digs a column down, or fills it up, by this much at most. */
export const LEVEL_MAX = 6;

/** Seconds to dig one cell of ground, and what comes out of it. */
export const DIG_TIME: Record<number, number> = {
  [M_SAND]: 1.0, [M_GRASS]: 1.0, [M_DIRT]: 1.0, [M_SEABED]: 1.0, [M_ROCK]: 1.5, [M_ORE]: 2.4, [M_BRIM]: 2.4,
};
/** What a cell of ground gives: rock breaks into gravel, a lode gives its ore, a pocket its brimstone. Soil gives nothing worth keeping. */
export const DUG_RES: Record<number, ResKind | null> = {
  [M_SAND]: null, [M_GRASS]: null, [M_DIRT]: null, [M_SEABED]: null, [M_ROCK]: 'gravel', [M_ORE]: 'ore', [M_BRIM]: 'brim',
};
/**
 * How much: `min` to `max` from every cell, and one more for every `per` levels the cell lay below the
 * ground as it first was (`extra` at most). The deep rock is the rich rock.
 */
export const YIELD = { min: 2, max: 4, per: 4, extra: 4 };
/** `roll` is a number in [0, 1) that belongs to the cell (so that every player's game gives the same). */
export const dugYield = (depth: number, roll: number): number =>
  YIELD.min + Math.min(YIELD.max - YIELD.min, Math.floor(roll * (YIELD.max - YIELD.min + 1))) + Math.min(YIELD.extra, Math.floor(Math.max(0, depth) / YIELD.per));
/** How deep one column may be marked for digging at a time (the dig tool marks 1 to this many levels at a stroke). */
export const DIG_DEPTH = 12;
/**
 * A dig goes down a layer at a time: no cube is dug that would leave its column more than this far
 * below the highest ground still to be dug in the same area. So nobody digs a shaft and stands at the
 * bottom of it, and when the highest layer is gone the next one opens.
 */
export const DIG_SPREAD = 2;
/** How far the ground may be raised above where it lay when the island was new. */
export const FILL_RISE = 4;

export const MAX_WORKERS = 30;

/** The weapon each fighting trade needs in hand. It is taken from a weapon rack, and hung back there. */
export const WEAPON_OF: Record<'guard' | 'archer', ResKind> = { guard: 'blade', archer: 'bow' };

/** Eight hands to begin with (it was six): every load is carried now, and that takes more of them. */
export const START_WORKERS = 8;

// The ballista is slow to wind: a bolt every 14.4 s (it was 9.6 s, and 2.4 s before that).
export const BALLISTA = { range: 15, minRange: 2.2, cd: 14.4, dmg: 46, speed: 30, knock: 9 };
export const CATAPULT = { range: 24, minRange: 8, cd: 6.5, dmg: 40, splash: 2.2, flight: 1.9 };
export const KEG = { radius: 3.3, dmg: 120, blockDmg: 460, trigger: 1.6 };
export const SPIKES = { dmg: 14, uses: 14 };
/** A ward sears every raider its light reaches, several times a second, and slows all but the largest. */
export const WARD = { range: 6, dps: 11, slow: 0.65, tick: 0.3 };
/** The beacon's light, in which wards work: how far it reaches from the beacon, from a relay lamp and from a lit cairn. */
export const LIGHT = { beacon: 14, relay: 8, cairn: 9 };
/** A spark ward: sparks follow their mark; `burst` in a row and it must cool. */
export const SPARK = { range: 9, dmg: 13, cd: 0.45, speed: 15, burst: 6, cool: 5, life: 2.2 };
/** A mend ward heals the crew around it. */
export const MEND = { range: 5, hps: 4, tick: 0.3 };
/** A kindling ward wakes a cairn light within `range` cells in `time` seconds. */
export const KINDLE = { range: 3, time: 45 };
/**
 * A drowned light: a cairn the sea has taken. Each one sends `share` of every raid ashore (one raider in
 * ten: there are four of them, on the skerries across the widest water). Within `gloom`
 * cells of it sea-things stand the daylight. It takes `slow` times as long to kindle as a cold cairn, and
 * while it is being kindled it calls `call` wardens out of the water every `every` seconds (at most `max` alive).
 */
export const DROWNED = { share: 0.1, gloom: 8, slow: 2, every: 18, call: 2, max: 7, leash: 3 };
/**
 * A drowned light is never left alone: these stand guard by it from the first day. They keep to its gloom,
 * where the daylight does not touch them, go for any of the crew who come into it (by night `DROWNED.leash`
 * cells further), and whoever was lost of them comes out of the water again at dusk.
 */
export const CAIRN_GUARD: UnitKind[] = ['scuttler', 'scuttler', 'breaker'];
/**
 * Souls and the light. The crew are souls the beacon's lamp has made. It makes one new soul every morning,
 * and one more for every cairn light that burns for the hold. One of the crew who dies is made again, by
 * itself, over `days` full days, and is ready on the morning after them. A soul that is ready dances round
 * the lamp as a small spirit of light until a click on the beacon calls it out to work (the rock feeds
 * `MAX_WORKERS` hands and no more).
 */
export const SOULS = { perDawn: 1, perCairn: 1, days: 2 };

// ---- stores ------------------------------------------------------------------------------------------
/**
 * A stockpile holds one kind of thing, and this much of it: what fits in a stack two cells square and
 * two high. Lamps stand four to a stockpile. The weapons hang four to a weapon rack, and only there.
 */
export const PILE_CAPS: Record<ResKind, number> = {
  logs: 4, wood: 12, gravel: 10, stone: 4, ore: 10, brim: 10, iron: 10, rope: 10, flax: 10, glass: 10,
  blade: 4, bow: 4, relay: 4, sear: 4, spark: 4, mend: 4, kindle: 4,
};
/** Is this something that is kept in stores: a stockpile, or a weapon rack? */
export const isStore = (type: BT): boolean => type === BT.Depot || type === BT.Rack;
/** Gravel is set into stone wherever this much of it lies in one store: `per` gravel make `makes` blocks. */
export const GRAVEL = { per: 10, makes: 4 };

/**
 * The kinds whose gathering or making the player can cap, in the order the stores view lists them.
 * Gravel has no cap of its own: it is stone on its way, and counts towards the cap on stone.
 */
export const LIMITED: readonly ResKind[] = ['logs', 'wood', 'stone', 'ore', 'iron', 'brim', 'flax', 'rope', 'blade', 'bow'];
/**
 * How much of each is enough to begin with: what the first yard has room for, and the weapons the
 * crew came with. For a weapon the number counts those in hands too, and it is also an order: the
 * workshops make blades and bows until there are that many.
 */
export const START_LIMITS: Partial<Record<ResKind, number>> = { logs: 4, wood: 48, stone: 28, ore: 10, iron: 10, brim: 10, flax: 10, rope: 10, blade: 3, bow: 3 };
/** The most a cap can be set to. */
export const LIMIT_MAX = 500;
/** Goods with no store to go to lie loose on the ground, this much of one material to a cell, until they are carried in. */
export const LOOSE_CAP = 12;

// ---- mines -------------------------------------------------------------------------------------------
/**
 * The mine tool: how long one drift may be, how much rock must stay overhead for it to be a drift and not
 * a cutting, the longest side of a gallery, and the most cells one stroke may mark.
 */
export const MINE = { max: 40, roof: 1, room: 16, cells: 600 };

// ---- bodies ------------------------------------------------------------------------------------------
/**
 * A log is a body of its own once the tree is down: this thick and two cells long (`half` is half its
 * length), until someone carries it off. One that comes at a standing tree faster than `fell` (over the
 * ground) brings that tree down as well; faster than `hurt`, it knocks down whoever is in its way.
 *
 * A log is round, and would roll a long way on its own. What stops it is the ground it rolls over -
 * turf, stones, its own bark and branch stubs: `roll` is how fast a rolling log loses speed (cells per
 * second, every second), so that one set rolling at walking pace has stopped within a cell and one off
 * a falling trunk within a few. It counts for a log that is lying (its length within `lie` of level, as
 * the sine of the angle) and has something under it: it is within `near` of the ground or of whatever
 * is built there, or it is neither rising nor falling faster than `air`. A log that goes over a ledge
 * keeps `ledge` of its speed across the ground for every second it is in the air (the heather and
 * the scree it comes down through), so that it does not run from step to step down a whole hillside.
 * A log does not stay standing on end like a stump: one that stands straighter than `upright` (the
 * sine of its angle to the ground) and has come to a stop is given a `shove` (a turn, in radians a
 * second) the way it leans, again and again for up to `topple` seconds. One that still stands after
 * that is held up by something - wedged between trunks, say - and grinds on the ground it stands on
 * instead: it loses `stand` of its speed and of its turning every second, or it would creep about for
 * ever and nobody could pick it up. So does one that leans on something at a slant.
 */
export const LOG = { r: 0.4, half: 1, fell: 2.4, hurt: 3.4, roll: 6, lie: 0.5, air: 1.2, near: 0.2, ledge: 0.12, stand: 3, upright: 0.88, shove: 1.9, topple: 4 };
/** The trunk of a standing tree, as the logs and tumbling bodies meet it: its radius, and its height - the three logs it comes down as. */
export const TREE_BODY = { r: 0.39, h: 6 };
/**
 * The crew get in each other's way. Two of them closer than `dist`, coming together faster than `speed`,
 * both go down. They keep `lane` to the right of their way to pass each other. Past whoever stands in
 * the same cell they step out at `pace`, a careful walk, if that leaves `edge` between the two. Where
 * somebody stands in the way farther on they look for a way round after `look` seconds - one at most
 * `round` cells longer - and with none to be had they wait `wait` seconds in all and then go regardless.
 * They are let be for `spare` seconds after getting back up.
 */
export const BUMP = { dist: 0.3, speed: 1.2, lane: 0.26, pace: 1.1, edge: 0.15, look: 0.3, round: 5, wait: 1.0, spare: 2.5 };
/** A fall hurts everyone but the maw: this much for every cell fallen beyond `free`. */
export const FALL = { free: 1.5, dmg: 9 };

/**
 * Rope bridges. A deck hangs from posts: walls or pillars whose heads stand higher than the deck, in
 * columns that are held up without the help of ropes. A post whose head stands `k` cells above the
 * deck carries deck within `reach * k` cells of it (counted along the grid); more than `most` adds nothing.
 */
export const ROPE = { reach: 2, most: 8 };
export const BEACON_HP = 700;
/** The lighthouse: this many cells square at the foot, this tall, with its lamp this far up. */
export const BEACON = { size: 4, half: 2, tall: 11.6, lamp: 9.5 };
/** Share of a raider's block damage that lands on the beacon per blow. */
export const BEACON_DMG = 0.35;
/** The beacon mends itself in daylight, this much a second, once nothing that came out of the sea is left ashore. */
export const BEACON_MEND = 1.5;
/** How far a lobber throws: at the crew, at war machines, at the beacon. */
export const LOBBER = { crew: 11, machine: 13, beacon: 10.5 };
/** Rubble that flies and is gone again. */
export const MAX_DEBRIS = 240;
/** Fallen blocks and logs, which stay until they are carried off: beyond this many the oldest are swept into heaps. */
export const MAX_KEPT = 360;
export const GRAVITY = 22;
