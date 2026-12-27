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
export const DAY_LEN = 480; // seconds of daylight: eight minutes
export const NIGHT_LEN = 115; // seconds of night
export const DUSK_WARN = 40; // warning before nightfall
/**
 * Survive the tide: a medal for every seventh night held - bronze, silver, gold. The game goes on
 * past the first two; the third is the last night of the tale.
 */
export const MEDALS: readonly number[] = [7, 14, 21];
export const MEDAL_NAMES: readonly string[] = ['Bronze', 'Silver', 'Gold'];
export const FINAL_NIGHT = MEDALS[MEDALS.length - 1]; // surviving this night wins the game
/** Capture the lights: the raids stop growing after this night - the game ends when the lights are lit, not when the sea runs out. */
export const RAID_CAP = 12;
/** How much tougher a raider is for every night gone: up to the bronze night, and after it. (Night 7: 1.42 times; night 21: 1.56.) */
export const RAID_HP = { early: 0.07, late: 0.01 };
/** What a game is played for: holding out through the nights, or lighting every light on the water. */
export type Goal = 'tide' | 'lights';

// ---- what the ground is made of ---------------------------------------------------------------
export const M_SAND = 0;
export const M_GRASS = 1;
export const M_ROCK = 2;
export const M_SEABED = 3;
export const M_DIRT = 4;
export const M_ORE = 5;
export const M_BRIM = 6;

// ---- materials --------------------------------------------------------------------------------------
// Five things come out of the island raw: logs, flax, and from the rock gravel, ore and brimglass (a
// glassy yellow mineral that burns: `brim` in the code). Logs are sawn into planks and flax is worked
// into rope, each in a workshop with a hand at it. Gravel is set into long stones wherever a stockpile
// is full of it. Ore is smelted into iron, with brimglass for the fire, in a furnace that works by
// itself and only has to be fed. In the code `wood` is always planks, `stone` is always dressed stone
// and `iron` is always smelted iron. Metal parts (`parts`) are filed from iron at a fitter's bench.
// Soil is not a material at all: what is dug out of it is thrown aside.
//
// What comes out of the ground is carried and stored by the load: a cube of rock, a cell of a lode, a
// cut stand of flax is one load in the hands, and a load is LOAD of the stuff where it is stored.
//
// Some things are made to be used whole, and are stored like materials until they are: the arms of
// the four fighting trades, which hang on weapon racks, and the lamps of the ward family, which stand
// on a stockpile until they are set up. All of them are made to order: a bench makes what the keeper
// has asked of it, and nothing else.
export type ResKind =
  | 'wood' | 'stone' | 'iron' | 'rope' | 'brim' | 'parts' | 'gravel' | 'logs' | 'ore' | 'flax'
  | 'halberd' | 'sword' | 'crossbow' | 'bow' | 'relay' | 'sear' | 'spark' | 'mend' | 'kindle';
/** What blueprints are built from: materials, and the lamps that are set up whole. */
export const SPEND = ['wood', 'stone', 'iron', 'rope', 'brim', 'parts', 'logs', 'relay', 'sear', 'spark', 'mend', 'kindle'] as const;
export type SpendKind = (typeof SPEND)[number];
export const ALL_RES: readonly ResKind[] = [
  'wood', 'stone', 'iron', 'rope', 'brim', 'parts', 'gravel', 'logs', 'ore', 'flax', 'halberd', 'sword', 'crossbow', 'bow', 'relay', 'sear', 'spark', 'mend', 'kindle',
];
/** What comes out of the ground by the load. */
export const BULK: readonly ResKind[] = ['gravel', 'ore', 'brim', 'flax'];
/** One load of it: what a cube of rock, a cell of a lode or a cut stand of flax comes to where it is stored. */
export const LOAD = 20;
/**
 * Who gets a free stockpile first when more kinds want one than there are stockpiles: the order a new
 * hold needs them in. Planks come first (all but the first stockpiles are built from stored planks).
 */
export const STORE_ORDER: readonly ResKind[] = [
  'wood', 'gravel', 'stone', 'flax', 'logs', 'rope', 'ore', 'brim', 'parts', 'iron', 'relay', 'sear', 'spark', 'mend', 'kindle', 'halberd', 'sword', 'crossbow', 'bow',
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
/** The arms of the four fighting trades: they hang on weapon racks, and nowhere else. */
export const WEAPONS: readonly ResKind[] = ['halberd', 'sword', 'crossbow', 'bow'];
/** The lamps as they are stored, before they are set up. */
export const LAMP_ITEMS: readonly ResKind[] = ['relay', 'sear', 'spark', 'mend', 'kindle'];

export const RES_NAME: Record<ResKind, string> = {
  wood: 'planks', stone: 'stone', iron: 'iron', rope: 'rope', brim: 'brimglass', parts: 'metal parts', gravel: 'gravel', logs: 'logs', ore: 'ore', flax: 'flax',
  halberd: 'halberds', sword: 'swords and shields', crossbow: 'crossbows', bow: 'bows',
  relay: 'relay lamps', sear: 'sear wards', spark: 'spark wards', mend: 'mend wards', kindle: 'kindling wards',
};
/** One of it, for the things that are counted singly. */
export const RES_ONE: Partial<Record<ResKind, string>> = {
  halberd: 'halberd', sword: 'sword and shield', crossbow: 'crossbow', bow: 'bow', parts: 'metal part',
  relay: 'relay lamp', sear: 'sear ward', spark: 'spark ward', mend: 'mend ward', kindle: 'kindling ward', wood: 'plank', logs: 'log',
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
  /** The armourer's bench: arms for halberdiers, knights and arbalists. */
  Armoury = 44,
  /** The bowyer's bench: bows, each with its quiver. */
  Bowyer = 45,
  /** The fitter's bench: metal parts, for crossbows and war machines. */
  Fitter = 46,
  /** A plank door, one cell wide and two high. `dir` even: it closes a way that runs along z; odd: along x. */
  Door = 47,
  /** A gate all of iron, two cells wide and two high. */
  IronGate = 48,
  /**
   * A flight and a block in one stone, two cells long: the steps in the first cell, a whole block
   * behind them. `dir` 0-3 is the way it climbs. The next one stands on its block, so a staircase of
   * them carries itself.
   */
  StairStone = 49,
  /** A flight with a cheek wall down one side. `dir` 0-3 is the way it climbs, +4 = the wall is on the other side. */
  SideStairs = 50,
  /** A flight of timber. */
  WoodStairs = 51,
  // More shaped stone (Tidehold's own kit, as above).
  /** A parapet round an inner corner. */
  ParapetV = 52,
  /** A tooth for a wall top, under a flat cap. */
  Merlon = 53,
  /** The same under a pitched cap. */
  MerlonGable = 54,
  /** The same under a pointed cap. */
  MerlonSpire = 55,
  /** The same with a slit to shoot through. */
  MerlonSlit = 56,
  /** A pillar whose head spreads four ways to carry a floor. */
  CrownPillar = 57,
  /** A stout pier with a head that steps out four ways. */
  CrownPier = 58,
  /** A stone with a channel cut across its top. */
  Channel = 59,
  /** The same, the channel turning a corner. */
  ChannelL = 60,
  /** Three channels meeting. */
  ChannelT = 61,
  /** Four channels meeting. */
  ChannelX = 62,
  /** A channel that ends in the stone. */
  ChannelEnd = 63,
  // Carpentry: Tidehold's timber kit. Drawn and turned like the shaped stones.
  /** A slender timber post: carries weight, walked past. The prop for a mine roof. */
  Post = 64,
  /** A squared beam on braces: reaches far. */
  Beam = 65,
  /** A wall panel: a timber frame filled with daub. */
  Frame = 66,
  /** A framed wall with a window in it. */
  Window = 67,
  /** A wall of pointed stakes. */
  Palisade = 68,
  /** A rail fence. */
  Fence = 69,
  /** The same round a corner. */
  FenceL = 70,
  /** A roof slope of shingles: `dir` is the side its eave is on. */
  Roof = 71,
  /** The ridge where two slopes meet. */
  Ridge = 72,
  /** A roof slope round an outer corner. */
  RoofL = 73,
  /** The head of a post: a short beam on two braces, for beams to run between. */
  Brace = 74,
  /** Four slopes that meet in a point: the peak of a hipped roof, or a turret's cap. */
  RoofCap = 75,
}

/** Is this one of the shaped pieces (drawn from the masonry and carpentry kits, turned by `dir`)? */
export const isShaped = (t: BT): boolean => (t >= BT.Loop && t <= BT.Bollard) || (t >= BT.ParapetV && t <= BT.RoofCap);
/** Is it made of timber? */
export const isTimber = (t: BT): boolean => t === BT.Wood || t === BT.WoodStairs || (t >= BT.Post && t <= BT.RoofCap);
/** The shaped pieces that look the same from every side: turning them changes nothing. */
export const ALL_ROUND: readonly BT[] = [BT.LoopX, BT.Cap, BT.Bollard, BT.Merlon, BT.MerlonSpire, BT.CrownPillar, BT.CrownPier, BT.ChannelX, BT.Post, BT.RoofCap];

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
    desc: 'Heavy and tough. Reaches 2 cells out.',
    cost: { stone: 1 }, hp: 240, flags: STRUCT, span: 2, density: 2.4, breakCost: 14, stack: 1, drag: true, buildTime: 0.3,
  },
  [BT.Long]: {
    type: BT.Long, key: 'long', name: 'Long stone',
    desc: 'One stone two cells long: it ties a wall together.',
    cost: { stone: 1 }, hp: 480, flags: STRUCT, span: 2, density: 2.4, breakCost: 14, stack: 1, drag: true, buildTime: 0.45, dims: [2, 1, 1],
  },
  [BT.Wood]: {
    type: BT.Wood, key: 'wood', name: 'Timber block',
    desc: 'Lighter than stone, but reaches 3 cells out.',
    cost: { wood: 1 }, hp: 100, flags: STRUCT, span: 3, density: 0.7, breakCost: 6, stack: 1, drag: true, buildTime: 0.25,
  },
  [BT.Corner]: {
    type: BT.Corner, key: 'corner', name: 'Rounded stone',
    desc: 'One corner rounded: for towers and wall ends.',
    cost: { stone: 1 }, hp: 240, flags: STRUCT, span: 2, density: 2.4, breakCost: 14, stack: 1, drag: true, buildTime: 0.3,
  },
  [BT.Pillar]: {
    type: BT.Pillar, key: 'pillar', name: 'Pillar',
    desc: 'A slender post. It carries a floor; crew and arrows pass it.',
    cost: { stone: 1 }, hp: 200, flags: F_SUPPORT | F_STRUCT | F_THIN, span: 1, density: 2.4, breakCost: 0, stack: 1, drag: true, buildTime: 0.3,
  },
  [BT.Winder]: {
    type: BT.Winder, key: 'winder', name: 'Corner stairs',
    desc: 'A flight that turns a quarter: winds up a tower.',
    cost: { stone: 1 }, hp: 160, flags: F_DEVICE | F_STAIR, span: 0, density: 2.2, breakCost: 0, stack: 1, drag: false, buildTime: 0.3,
  },
  [BT.Stairs]: {
    type: BT.Stairs, key: 'stairs', name: 'Stone stairs',
    desc: 'Walked at full pace. Drag from bottom to top.',
    cost: { stone: 1 }, hp: 160, flags: F_DEVICE | F_STAIR, span: 0, density: 2.2, breakCost: 0, stack: 1, drag: true, buildTime: 0.3,
  },
  [BT.StairStone]: {
    type: BT.StairStone, key: 'stairstone', name: 'Stair stone',
    desc: 'A flight and a block in one. Each stands on the one before.',
    cost: { stone: 1 }, hp: 320, flags: F_STRUCT | F_STAIR, span: 1, density: 2.3, breakCost: 0, stack: 1, drag: true, buildTime: 0.4, dims: [2, 1, 1],
  },
  [BT.SideStairs]: {
    type: BT.SideStairs, key: 'sidestairs', name: 'Walled stairs',
    desc: 'A flight with a cheek wall down one side. Shift+Z swaps the side.',
    cost: { stone: 1 }, hp: 180, flags: F_DEVICE | F_STAIR, span: 0, density: 2.3, breakCost: 0, stack: 1, drag: true, buildTime: 0.35,
  },
  [BT.WoodStairs]: {
    type: BT.WoodStairs, key: 'woodstairs', name: 'Wooden stairs',
    desc: 'A flight of timber. Light and quick to set.',
    cost: { wood: 1 }, hp: 80, flags: F_DEVICE | F_STAIR, span: 0, density: 0.7, breakCost: 0, stack: 1, drag: true, buildTime: 0.25,
  },
  [BT.ParapetV]: {
    type: BT.ParapetV, key: 'parapetv', name: 'Inner parapet',
    desc: 'A parapet round an inner corner.',
    cost: { stone: 1 }, hp: 200, flags: STRUCT | F_THIN, span: 2, density: 2.4, breakCost: 13, stack: 1, drag: true, buildTime: 0.3,
  },
  [BT.Merlon]: {
    type: BT.Merlon, key: 'merlon', name: 'Merlon',
    desc: 'A tooth for a wall top: cover to stand behind.',
    cost: { stone: 1 }, hp: 240, flags: STRUCT, span: 2, density: 2.4, breakCost: 14, stack: 1, drag: true, buildTime: 0.3,
  },
  [BT.MerlonGable]: {
    type: BT.MerlonGable, key: 'merlongable', name: 'Gabled merlon',
    desc: 'A merlon under a pitched cap. Z turns the ridge.',
    cost: { stone: 1 }, hp: 240, flags: STRUCT, span: 2, density: 2.4, breakCost: 14, stack: 1, drag: true, buildTime: 0.3,
  },
  [BT.MerlonSpire]: {
    type: BT.MerlonSpire, key: 'merlonspire', name: 'Pointed merlon',
    desc: 'A merlon under a pointed cap.',
    cost: { stone: 1 }, hp: 240, flags: STRUCT, span: 2, density: 2.4, breakCost: 14, stack: 1, drag: true, buildTime: 0.3,
  },
  [BT.MerlonSlit]: {
    type: BT.MerlonSlit, key: 'merlonslit', name: 'Slit merlon',
    desc: 'A merlon with a slit: shot through, not walked through.',
    cost: { stone: 1 }, hp: 210, flags: STRUCT | F_THIN, span: 2, density: 2.4, breakCost: 13, stack: 1, drag: true, buildTime: 0.35,
  },
  [BT.CrownPillar]: {
    type: BT.CrownPillar, key: 'crownpillar', name: 'Crown pillar',
    desc: 'A pillar with a spreading head. Walked past; carries 2 cells out.',
    cost: { stone: 1 }, hp: 200, flags: F_SUPPORT | F_STRUCT | F_THIN, span: 2, density: 2.4, breakCost: 0, stack: 1, drag: true, buildTime: 0.35,
  },
  [BT.CrownPier]: {
    type: BT.CrownPier, key: 'crownpier', name: 'Crown pier',
    desc: 'A stout pier whose head steps out four ways. Carries 3 cells out.',
    cost: { stone: 1 }, hp: 240, flags: STRUCT, span: 3, density: 2.4, breakCost: 14, stack: 1, drag: true, buildTime: 0.35,
  },
  [BT.Channel]: {
    type: BT.Channel, key: 'channel', name: 'Channel stone',
    desc: 'A stone with a channel across its top. Lay a row for a gutter or a pattern.',
    cost: { stone: 1 }, hp: 230, flags: STRUCT, span: 2, density: 2.4, breakCost: 14, stack: 1, drag: true, buildTime: 0.3,
  },
  [BT.ChannelL]: {
    type: BT.ChannelL, key: 'channell', name: 'Channel corner',
    desc: 'The channel turns a corner.',
    cost: { stone: 1 }, hp: 230, flags: STRUCT, span: 2, density: 2.4, breakCost: 14, stack: 1, drag: true, buildTime: 0.3,
  },
  [BT.ChannelT]: {
    type: BT.ChannelT, key: 'channelt', name: 'Channel tee',
    desc: 'Three channels meet.',
    cost: { stone: 1 }, hp: 230, flags: STRUCT, span: 2, density: 2.4, breakCost: 14, stack: 1, drag: true, buildTime: 0.3,
  },
  [BT.ChannelX]: {
    type: BT.ChannelX, key: 'channelx', name: 'Channel cross',
    desc: 'Four channels meet.',
    cost: { stone: 1 }, hp: 230, flags: STRUCT, span: 2, density: 2.4, breakCost: 14, stack: 1, drag: true, buildTime: 0.3,
  },
  [BT.ChannelEnd]: {
    type: BT.ChannelEnd, key: 'channelend', name: 'Channel end',
    desc: 'The channel stops in the stone.',
    cost: { stone: 1 }, hp: 230, flags: STRUCT, span: 2, density: 2.4, breakCost: 14, stack: 1, drag: true, buildTime: 0.3,
  },
  [BT.Post]: {
    type: BT.Post, key: 'post', name: 'Post',
    desc: 'A timber post. Walked past. Props a mine roof.',
    cost: { wood: 1 }, hp: 90, flags: F_SUPPORT | F_STRUCT | F_THIN, span: 1, density: 0.7, breakCost: 0, stack: 1, drag: true, buildTime: 0.25,
  },
  [BT.Beam]: {
    type: BT.Beam, key: 'beam', name: 'Beam',
    desc: 'A squared beam. Walked under. Reaches 4 cells from a post.',
    cost: { wood: 1 }, hp: 90, flags: F_SUPPORT | F_STRUCT | F_THIN, span: 4, density: 0.6, breakCost: 0, stack: 1, drag: true, buildTime: 0.25,
  },
  [BT.Brace]: {
    type: BT.Brace, key: 'brace', name: 'Braced post',
    desc: 'A post with a braced head: beams run from it.',
    cost: { wood: 1 }, hp: 100, flags: F_SUPPORT | F_STRUCT | F_THIN, span: 1, density: 0.7, breakCost: 0, stack: 1, drag: true, buildTime: 0.25,
  },
  [BT.Frame]: {
    type: BT.Frame, key: 'frame', name: 'Framed wall',
    desc: 'A timber frame filled with daub: a house wall.',
    cost: { wood: 1 }, hp: 110, flags: STRUCT, span: 2, density: 0.8, breakCost: 6, stack: 1, drag: true, buildTime: 0.25,
  },
  [BT.Window]: {
    type: BT.Window, key: 'window', name: 'Window',
    desc: 'A framed wall with a window: shot through, not walked through.',
    cost: { wood: 1 }, hp: 80, flags: STRUCT | F_THIN, span: 2, density: 0.7, breakCost: 5, stack: 1, drag: true, buildTime: 0.3,
  },
  [BT.Palisade]: {
    type: BT.Palisade, key: 'palisade', name: 'Palisade',
    desc: 'A wall of pointed stakes. Cheap and quick.',
    cost: { wood: 1 }, hp: 130, flags: STRUCT, span: 1, density: 0.7, breakCost: 7, stack: 1, drag: true, buildTime: 0.25,
  },
  [BT.Fence]: {
    type: BT.Fence, key: 'fence', name: 'Fence',
    desc: 'A rail fence. Nothing walks through; arrows fly past.',
    cost: { wood: 1 }, hp: 45, flags: F_SOLID_P | F_SOLID_E | F_STRUCT | F_THIN, span: 1, density: 0.5, breakCost: 2, stack: 1, drag: true, buildTime: 0.2,
  },
  [BT.FenceL]: {
    type: BT.FenceL, key: 'fencel', name: 'Fence corner',
    desc: 'A fence round a corner.',
    cost: { wood: 1 }, hp: 45, flags: F_SOLID_P | F_SOLID_E | F_STRUCT | F_THIN, span: 1, density: 0.5, breakCost: 2, stack: 1, drag: true, buildTime: 0.2,
  },
  [BT.Roof]: {
    type: BT.Roof, key: 'roof', name: 'Roof',
    desc: 'A slope of shingles. Each course rests on the one below, 3 up.',
    cost: { wood: 1 }, hp: 60, flags: F_SOLID_P | F_SOLID_E | F_STRUCT, span: 3, density: 0.5, breakCost: 4, stack: 1, drag: true, buildTime: 0.25,
  },
  [BT.Ridge]: {
    type: BT.Ridge, key: 'ridge', name: 'Roof ridge',
    desc: 'The ridge where two slopes meet.',
    cost: { wood: 1 }, hp: 60, flags: F_SOLID_P | F_SOLID_E | F_STRUCT, span: 3, density: 0.5, breakCost: 4, stack: 1, drag: true, buildTime: 0.25,
  },
  [BT.RoofL]: {
    type: BT.RoofL, key: 'roofl', name: 'Roof corner',
    desc: 'A roof slope round an outer corner.',
    cost: { wood: 1 }, hp: 60, flags: F_SOLID_P | F_SOLID_E | F_STRUCT, span: 3, density: 0.5, breakCost: 4, stack: 1, drag: true, buildTime: 0.25,
  },
  [BT.RoofCap]: {
    type: BT.RoofCap, key: 'roofcap', name: 'Roof peak',
    desc: 'Four slopes to a point: a peak, or a turret cap.',
    cost: { wood: 1 }, hp: 60, flags: F_SOLID_P | F_SOLID_E | F_STRUCT, span: 3, density: 0.5, breakCost: 4, stack: 1, drag: true, buildTime: 0.25,
  },
  [BT.Door]: {
    type: BT.Door, key: 'door', name: 'Door',
    desc: 'One wide, two high. The crew walks through; raiders must break it.',
    cost: { wood: 3 }, hp: 130, flags: F_SOLID_E | F_SUPPORT | F_STRUCT, span: 1, density: 0.8, breakCost: 6, stack: 1, drag: false, buildTime: 0.6, dims: [1, 2, 1],
  },
  [BT.Gate]: {
    type: BT.Gate, key: 'gate', name: 'Gate',
    desc: 'Two wide, two high, bound with iron. Raiders must break it.',
    cost: { wood: 8, iron: 2 }, hp: 420, flags: F_SOLID_E | F_SUPPORT | F_STRUCT, span: 1, density: 0.8, breakCost: 12, stack: 1, drag: false, buildTime: 0.9, dims: [2, 2, 1],
  },
  [BT.IronGate]: {
    type: BT.IronGate, key: 'irongate', name: 'Reinforced gate',
    desc: 'Two wide, two high, all iron. Very hard to break.',
    cost: { iron: 10 }, hp: 1100, flags: F_SOLID_E | F_SUPPORT | F_STRUCT, span: 1, density: 3.2, breakCost: 26, stack: 1, drag: false, buildTime: 1.2, dims: [2, 2, 1],
  },
  [BT.Span]: {
    type: BT.Span, key: 'span', name: 'Bridge span',
    desc: 'A deck hung on ropes from posts. Raise a post on each bank.',
    cost: { wood: 2, rope: 1 }, hp: 90, flags: STRUCT, span: 1, density: 0.6, breakCost: 5, stack: 1, drag: true, buildTime: 0.4,
  },
  [BT.Depot]: {
    type: BT.Depot, key: 'depot', name: 'Stockpile',
    desc: 'Holds one kind of thing. Only what is stored is built with.',
    cost: { wood: 2 }, hp: 80, flags: DEVICE, span: 0, density: 0.7, breakCost: 3, stack: 1, drag: true, buildTime: 0.5, size: 2,
  },
  [BT.Loop]: {
    type: BT.Loop, key: 'loop', name: 'Loop stone',
    desc: 'A slit to shoot through. Nothing walks through.',
    cost: { stone: 1 }, hp: 200, flags: STRUCT | F_THIN, span: 2, density: 2.4, breakCost: 13, stack: 1, drag: true, buildTime: 0.35,
  },
  [BT.LoopL]: {
    type: BT.LoopL, key: 'loopl', name: 'Corner loop',
    desc: 'Slits to two sides, for a wall corner.',
    cost: { stone: 1 }, hp: 190, flags: STRUCT | F_THIN, span: 2, density: 2.4, breakCost: 13, stack: 1, drag: true, buildTime: 0.35,
  },
  [BT.LoopT]: {
    type: BT.LoopT, key: 'loopt', name: 'Tee loop',
    desc: 'Slits to three sides, where walls meet.',
    cost: { stone: 1 }, hp: 180, flags: STRUCT | F_THIN, span: 2, density: 2.4, breakCost: 12, stack: 1, drag: true, buildTime: 0.35,
  },
  [BT.LoopX]: {
    type: BT.LoopX, key: 'loopx', name: 'Cross loop',
    desc: 'Slits to all four sides.',
    cost: { stone: 1 }, hp: 170, flags: STRUCT | F_THIN, span: 2, density: 2.4, breakCost: 12, stack: 1, drag: true, buildTime: 0.35,
  },
  [BT.Niche]: {
    type: BT.Niche, key: 'niche', name: 'Niche stone',
    desc: 'A pointed recess in its face. For looks.',
    cost: { stone: 1 }, hp: 230, flags: STRUCT, span: 2, density: 2.4, breakCost: 14, stack: 1, drag: true, buildTime: 0.35,
  },
  [BT.Bay]: {
    type: BT.Bay, key: 'bay', name: 'Bay stone',
    desc: 'A curved face: makes a tower rounder.',
    cost: { stone: 1 }, hp: 240, flags: STRUCT, span: 2, density: 2.4, breakCost: 14, stack: 1, drag: true, buildTime: 0.3,
  },
  [BT.LongBay]: {
    type: BT.LongBay, key: 'longbay', name: 'Long bay stone',
    desc: 'A bay stone two cells long.',
    cost: { stone: 1 }, hp: 480, flags: STRUCT, span: 2, density: 2.4, breakCost: 14, stack: 1, drag: true, buildTime: 0.45, dims: [2, 1, 1],
  },
  [BT.RoundEnd]: {
    type: BT.RoundEnd, key: 'roundend', name: 'Round end',
    desc: 'The end of a wall, rounded off.',
    cost: { stone: 1 }, hp: 240, flags: STRUCT, span: 2, density: 2.4, breakCost: 14, stack: 1, drag: true, buildTime: 0.3,
  },
  [BT.Corbel]: {
    type: BT.Corbel, key: 'corbel', name: 'Corbel',
    desc: 'Steps out as it rises. Reaches 3 cells out.',
    cost: { stone: 1 }, hp: 240, flags: STRUCT, span: 3, density: 2.4, breakCost: 14, stack: 1, drag: true, buildTime: 0.35,
  },
  [BT.CorbelL]: {
    type: BT.CorbelL, key: 'corbell', name: 'Corner corbel',
    desc: 'A corbel for an outer corner. Reaches 3 cells out.',
    cost: { stone: 1 }, hp: 240, flags: STRUCT, span: 3, density: 2.4, breakCost: 14, stack: 1, drag: true, buildTime: 0.35,
  },
  [BT.Ledge]: {
    type: BT.Ledge, key: 'ledge', name: 'Ledge',
    desc: 'A slab on a haunch: carries a wall-walk. Reaches 3 cells out.',
    cost: { stone: 1 }, hp: 220, flags: STRUCT, span: 3, density: 2.4, breakCost: 13, stack: 1, drag: true, buildTime: 0.35,
  },
  [BT.Coping]: {
    type: BT.Coping, key: 'coping', name: 'Coping',
    desc: 'A saddle-backed top for a wall.',
    cost: { stone: 1 }, hp: 240, flags: STRUCT, span: 2, density: 2.4, breakCost: 14, stack: 1, drag: true, buildTime: 0.3,
  },
  [BT.Cap]: {
    type: BT.Cap, key: 'cap', name: 'Cap stone',
    desc: 'A four-sided cap for a post or pier.',
    cost: { stone: 1 }, hp: 240, flags: STRUCT, span: 2, density: 2.4, breakCost: 14, stack: 1, drag: true, buildTime: 0.3,
  },
  [BT.Parapet]: {
    type: BT.Parapet, key: 'parapet', name: 'Parapet',
    desc: 'A breast wall with a merlon: cover on a wall top.',
    cost: { stone: 1 }, hp: 200, flags: STRUCT | F_THIN, span: 2, density: 2.4, breakCost: 13, stack: 1, drag: true, buildTime: 0.3,
  },
  [BT.ParapetL]: {
    type: BT.ParapetL, key: 'parapetl', name: 'Corner parapet',
    desc: 'A parapet round an outer corner.',
    cost: { stone: 1 }, hp: 200, flags: STRUCT | F_THIN, span: 2, density: 2.4, breakCost: 13, stack: 1, drag: true, buildTime: 0.3,
  },
  [BT.Pier]: {
    type: BT.Pier, key: 'pier', name: 'Parapet pier',
    desc: 'The solid end of a parapet.',
    cost: { stone: 1 }, hp: 240, flags: STRUCT, span: 2, density: 2.4, breakCost: 14, stack: 1, drag: true, buildTime: 0.3,
  },
  [BT.Bollard]: {
    type: BT.Bollard, key: 'bollard', name: 'Bollard',
    desc: 'A squat post. Arrows fly past; a rope ties to it.',
    cost: { stone: 1 }, hp: 220, flags: STRUCT | F_THIN, span: 1, density: 2.4, breakCost: 12, stack: 1, drag: true, buildTime: 0.3,
  },
  [BT.Rack]: {
    type: BT.Rack, key: 'rack', name: 'Weapon rack',
    desc: 'Holds four of one kind of arms. Fighters fetch theirs here.',
    cost: { wood: 3 }, hp: 50, flags: DEVICE, span: 0, density: 0.7, breakCost: 3, stack: 1, drag: false, buildTime: 0.5, dims: [2, 1, 1],
  },
  [BT.Sawhorse]: {
    type: BT.Sawhorse, key: 'sawhorse', name: 'Sawhorse',
    desc: 'Saws a log into two planks. The first thing a hold needs.',
    cost: { logs: 1 }, hp: 50, flags: DEVICE, span: 0, density: 0.7, breakCost: 3, stack: 1, drag: false, buildTime: 0.5, dims: [2, 1, 1],
  },
  [BT.Loom]: {
    type: BT.Loom, key: 'loom', name: 'Loom',
    desc: 'Works flax into rope: four from a load.',
    cost: { wood: 6 }, hp: 50, flags: DEVICE, span: 0, density: 0.7, breakCost: 3, stack: 1, drag: false, buildTime: 0.6, dims: [2, 1, 1],
  },
  [BT.Furnace]: {
    type: BT.Furnace, key: 'furnace', name: 'Furnace',
    desc: '10 ore and 10 brimglass make a bar of iron. Smelts by itself.',
    cost: { stone: 8 }, hp: 140, flags: DEVICE, span: 0, density: 2.2, breakCost: 6, stack: 1, drag: false, buildTime: 0.8, size: 2,
  },
  [BT.Ballista]: {
    type: BT.Ballista, key: 'ballista', name: 'Ballista',
    desc: 'Fires a heavy bolt by itself, then winds back slowly. Put it high.',
    cost: { wood: 8, rope: 2, parts: 1 }, hp: 70, flags: DEVICE, span: 0, density: 0.9, breakCost: 5, stack: 1, drag: false, buildTime: 0.8, size: 2,
  },
  [BT.Catapult]: {
    type: BT.Catapult, key: 'catapult', name: 'Catapult',
    desc: 'Hurls boulders over your walls. Slow, long range.',
    cost: { wood: 10, stone: 4, rope: 3, parts: 2 }, hp: 80, flags: DEVICE, span: 0, density: 0.9, breakCost: 5, stack: 1, drag: false, buildTime: 0.8, size: 2,
  },
  [BT.Keg]: {
    type: BT.Keg, key: 'keg', name: 'Powder keg',
    desc: 'Blasts raiders, blocks and ground alike. Keep it off your walls.',
    cost: { wood: 3, brim: 20 }, hp: 14, flags: DEVICE, span: 0, density: 0.8, breakCost: 1, stack: 1, drag: false, buildTime: 0.4,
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
    desc: 'Makes relay lamps and wards, to order.',
    cost: { wood: 4, stone: 2 }, hp: 60, flags: DEVICE, span: 0, density: 1.2, breakCost: 3, stack: 1, drag: false, buildTime: 0.7, dims: [2, 1, 1],
  },
  [BT.Armoury]: {
    type: BT.Armoury, key: 'armoury', name: 'Armourer\'s bench',
    desc: 'Makes halberds, swords and crossbows, to order.',
    cost: { wood: 4, stone: 2 }, hp: 60, flags: DEVICE, span: 0, density: 1.2, breakCost: 3, stack: 1, drag: false, buildTime: 0.7, dims: [2, 1, 1],
  },
  [BT.Bowyer]: {
    type: BT.Bowyer, key: 'bowyer', name: 'Bowyer\'s bench',
    desc: 'Makes bows, to order.',
    cost: { wood: 5 }, hp: 50, flags: DEVICE, span: 0, density: 0.8, breakCost: 3, stack: 1, drag: false, buildTime: 0.6, dims: [2, 1, 1],
  },
  [BT.Fitter]: {
    type: BT.Fitter, key: 'fitter', name: 'Fitter\'s bench',
    desc: 'Files iron into metal parts, to order.',
    cost: { wood: 3, stone: 3 }, hp: 60, flags: DEVICE, span: 0, density: 1.2, breakCost: 3, stack: 1, drag: false, buildTime: 0.7, dims: [2, 1, 1],
  },
  [BT.Relay]: {
    type: BT.Relay, key: 'relay', name: 'Relay lamp',
    desc: 'Carries the light on. Wards work only in light.',
    cost: { relay: 1 }, hp: 50, flags: DEVICE, span: 0, density: 1.6, breakCost: 3, stack: 1, drag: false, buildTime: 0.5,
  },
  [BT.Ward]: {
    type: BT.Ward, key: 'ward', name: 'Sear ward',
    desc: 'Sears and slows every raider in its light. Needs light.',
    cost: { sear: 1 }, hp: 60, flags: DEVICE, span: 0, density: 1.6, breakCost: 3, stack: 1, drag: false, buildTime: 0.6,
  },
  [BT.Spark]: {
    type: BT.Spark, key: 'spark', name: 'Spark ward',
    desc: 'Throws seeking sparks. Six, then it must cool. Needs light.',
    cost: { spark: 1 }, hp: 60, flags: DEVICE, span: 0, density: 1.6, breakCost: 3, stack: 1, drag: false, buildTime: 0.7,
  },
  [BT.Mend]: {
    type: BT.Mend, key: 'mend', name: 'Mend ward',
    desc: 'Heals the crew within 5 cells. Needs light.',
    cost: { mend: 1 }, hp: 50, flags: DEVICE, span: 0, density: 1.6, breakCost: 3, stack: 1, drag: false, buildTime: 0.6,
  },
  [BT.Kindler]: {
    type: BT.Kindler, key: 'kindler', name: 'Kindling ward',
    desc: 'Wakes a cairn light within 3 cells.',
    cost: { kindle: 1 }, hp: 60, flags: DEVICE, span: 0, density: 1.6, breakCost: 3, stack: 1, drag: false, buildTime: 0.8,
  },
  [BT.Earth]: {
    type: BT.Earth, key: 'earth', name: 'Fill',
    desc: 'Raises the ground one level. Costs only the work.',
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
export const TURNS_FLAT: readonly BT[] = [BT.Long, BT.Door, BT.Gate, BT.IronGate, BT.Sawhorse, BT.Rack, BT.Loom, BT.Furnace, BT.Bench, BT.Armoury, BT.Bowyer, BT.Fitter];
/** Of those, the ones with a front: turned, they face one of four ways (a stone, a door or a gate is the same from both sides). */
export const FACES: readonly BT[] = [BT.Sawhorse, BT.Rack, BT.Loom, BT.Furnace, BT.Bench, BT.Armoury, BT.Bowyer, BT.Fitter];
/** The ways through a wall: the crew walks through them, raiders have to break them. */
export const GATES: readonly BT[] = [BT.Door, BT.Gate, BT.IronGate];
export const isGate = (t: BT): boolean => t === BT.Door || t === BT.Gate || t === BT.IronGate;
export const isFence = (t: BT): boolean => t === BT.Fence || t === BT.FenceL;
/**
 * The sides a fence joins, as bits over +x, +z, -x, -z (the order of DIR4X / DIR4Z). A fence takes
 * its shape from the fences beside it: with two or more it runs to each of them - straight on, round
 * a corner, three ways, four. With one it runs straight on from that one (a corner piece: from it
 * and round the corner it was laid with); with none it stands as it was laid.
 * `fence` says whether a fence stands in a cell.
 */
export function fenceSides(type: BT, dir: number, x: number, y: number, z: number, fence: (x: number, y: number, z: number) => boolean): number {
  let near = 0, n = 0;
  for (let s = 0; s < 4; s++) {
    if (!fence(x + DIR4X[s], y, z + DIR4Z[s])) continue;
    near |= 1 << s;
    n++;
  }
  if (n >= 2) return near;
  const d = dir & 3;
  if (type === BT.FenceL) {
    // (As laid, its two rails run to the side it faces and to the one a quarter turn before it.)
    const a = (d + 3) & 3;
    if (n === 0) return (1 << a) | (1 << d);
    const s = 31 - Math.clz32(near);
    return near | (1 << ((a ^ s) & 1 ? a : d));
  }
  if (n === 1) return near & 5 ? 5 : 10;
  return d & 1 ? 5 : 10;
}
/**
 * How a fence that joins these sides is drawn: [which shape - 0 straight, 1 corner, 2 three ways,
 * 3 four ways -, quarter turns]. The shapes run along x, to +x and +z, to +x, +z and -x; a quarter
 * turn takes each side on to the next.
 */
export function fenceForm(sides: number): readonly [number, number] {
  switch (sides & 15) {
    case 15: return [3, 0];
    case 5: return [0, 0];
    case 10: return [0, 1];
    case 3: return [1, 0];
    case 6: return [1, 1];
    case 12: return [1, 2];
    case 9: return [1, 3];
    case 7: return [2, 0]; // all but -z
    case 14: return [2, 1]; // all but +x
    case 13: return [2, 2]; // all but +z
    case 11: return [2, 3]; // all but -x
    default: return [0, sides & 10 ? 1 : 0];
  }
}
/** The benches: each makes what has been asked of it (its orders), and nothing else. */
export const BENCHES: readonly BT[] = [BT.Bench, BT.Armoury, BT.Bowyer, BT.Fitter];
export const isBench = (t: BT): boolean => t === BT.Bench || t === BT.Armoury || t === BT.Bowyer || t === BT.Fitter;
/** A straight flight in one cell: of stone, of stone with a cheek wall, or of timber. */
/** Roof pieces rest on the course below them: a step up and to the side, as well as on what is under or beside them. */
/** How far above their feet the crew set a roof piece: they work from the floor of the house. (Everything else: two.) */
export const ROOF_REACH = 5;
export const isRoof = (t: BT): boolean => t === BT.Roof || t === BT.Ridge || t === BT.RoofL || t === BT.RoofCap;
export const isFlight = (t: BT): boolean => t === BT.Stairs || t === BT.SideStairs || t === BT.WoodStairs;
/** Every piece with steps in it. */
export const isStairs = (t: BT): boolean => isFlight(t) || t === BT.StairStone || t === BT.Winder;
/**
 * A stair stone's two cells, as steps along the way it climbs from its place (the lowest corner):
 * [where the flight is, where the block is]. It climbs towards its block.
 */
export const stairStoneCells = (dir: number): readonly [number, number] => ((dir & 3) < 2 ? [0, 1] : [1, 0]);
/** The lamps the crew can take up and set down somewhere else. */
export const MOVABLE: readonly BT[] = [BT.Relay, BT.Ward, BT.Spark, BT.Mend, BT.Kindler];

/** The tools that mark out work: an area to gather in, ground to dig, a mine, a fill, ground to level. */
export type WorkTool = 'area' | 'dig' | 'mine' | 'fill' | 'level';
export const WORK_TOOLS: readonly WorkTool[] = ['area', 'dig', 'mine', 'fill', 'level'];
/**
 * What can be built or marked out, in nine sections: one to each of the keys 1-9. A key (or a click
 * on its button) takes up the thing of its section that was used last; pressed again it goes on to
 * the section's next, and a hold on the button opens the whole section to choose from. The first
 * eight hold pieces to build; the ninth holds the tools that mark out work. (Tidehold's own grouping.)
 */
export const BUILD_CATS: readonly { name: string; tip: string; pieces: readonly BT[]; work?: readonly WorkTool[] }[] = [
  { name: 'Stone', tip: 'Stone blocks, one cell or two long', pieces: [BT.Stone, BT.Long] },
  { name: 'Timber', tip: 'Timber: walls, posts, fences, roofs', pieces: [BT.Wood, BT.Post, BT.Brace, BT.Beam, BT.Frame, BT.Window, BT.Palisade, BT.Fence, BT.FenceL, BT.Roof, BT.RoofL, BT.Ridge, BT.RoofCap] },
  {
    name: 'Masonry', tip: 'Shaped stone: posts, loops, parapets, copings and the stones that carry an overhang',
    pieces: [
      BT.Pillar, BT.CrownPillar, BT.CrownPier, BT.Bollard, BT.Loop, BT.LoopL, BT.LoopT, BT.LoopX, BT.Niche,
      BT.Parapet, BT.ParapetL, BT.ParapetV, BT.Pier, BT.Merlon, BT.MerlonGable, BT.MerlonSpire, BT.MerlonSlit, BT.Coping, BT.Cap,
      BT.Corbel, BT.CorbelL, BT.Ledge, BT.Channel, BT.ChannelL, BT.ChannelT, BT.ChannelX, BT.ChannelEnd,
      BT.Corner, BT.Bay, BT.LongBay, BT.RoundEnd,
    ],
  },
  { name: 'Stairs', tip: 'Stairs: straight, with a block, walled, turning, of timber', pieces: [BT.Stairs, BT.StairStone, BT.SideStairs, BT.Winder, BT.WoodStairs] },
  { name: 'Ways', tip: 'Doors, gates and bridges', pieces: [BT.Door, BT.Gate, BT.IronGate, BT.Span] },
  { name: 'Works', tip: 'Stores and workshops: the sawhorse first', pieces: [BT.Depot, BT.Rack, BT.Sawhorse, BT.Loom, BT.Furnace, BT.Bench, BT.Armoury, BT.Bowyer, BT.Fitter] },
  { name: 'War', tip: 'Engines and traps', pieces: [BT.Ballista, BT.Catapult, BT.Keg, BT.Spikes, BT.Brazier] },
  { name: 'Lamps', tip: 'Lamps that work in the light of the beacon', pieces: [BT.Relay, BT.Ward, BT.Spark, BT.Mend, BT.Kindler] },
  { name: 'Work', tip: 'Mark out work: where to gather, dig, mine, fill and level', pieces: [BT.Earth], work: WORK_TOOLS },
];
/** Everything that can be built, in the palette's order. */
export const BUILD_ORDER: BT[] = BUILD_CATS.flatMap((c) => (c.work ? [] : [...c.pieces]));
/** Which of the palette's kinds a piece is in. */
export const catOf = (type: BT): number => Math.max(0, BUILD_CATS.findIndex((c) => c.pieces.includes(type)));
/** The pieces on the keys 1-9 when a hold is new: the first of each section - but of the works the sawhorse, which every hold begins with. */
export const QUICK_START: readonly BT[] = BUILD_CATS.map((c) => (c.pieces.includes(BT.Sawhorse) ? BT.Sawhorse : c.pieces[0]));
/** The section the works are in (a new hold opens with its sawhorse in hand). */
export const WORKS_CAT = BUILD_CATS.findIndex((c) => c.pieces.includes(BT.Sawhorse));
/** The section that holds the tools for marking out work. */
export const WORK_CAT = BUILD_CATS.findIndex((c) => !!c.work);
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
 * What each workshop makes. A sawhorse and a loom have one staple each, and a hand works at it for as
 * long as there is something to work and somewhere to keep what comes of it. A bench makes to order:
 * each of these is something the keeper can ask of it.
 */
export const RECIPES: Partial<Record<number, readonly Recipe[]>> = {
  [BT.Sawhorse]: [{ in: { logs: 1 }, out: 'wood', n: 2, time: 2.6 }],
  [BT.Loom]: [{ in: { flax: 5 }, out: 'rope', n: 1, time: 2.6 }],
  [BT.Bench]: [
    { in: { iron: 1, brim: 5 }, out: 'relay', n: 1, time: 4.0 },
    { in: { iron: 1, brim: 5 }, out: 'sear', n: 1, time: 4.5 },
    { in: { iron: 1, brim: 40 }, out: 'spark', n: 1, time: 5.0 },
    { in: { iron: 1, brim: 40 }, out: 'mend', n: 1, time: 5.0 },
    { in: { iron: 1, brim: 80 }, out: 'kindle', n: 1, time: 6.0 },
  ],
  [BT.Armoury]: [
    { in: { wood: 1, iron: 1 }, out: 'halberd', n: 1, time: 4.5 },
    { in: { iron: 5 }, out: 'sword', n: 1, time: 6.5 },
    { in: { iron: 2, rope: 1, parts: 2 }, out: 'crossbow', n: 1, time: 6.0 },
  ],
  [BT.Bowyer]: [{ in: { wood: 2, rope: 1 }, out: 'bow', n: 1, time: 4.0 }],
  [BT.Fitter]: [{ in: { iron: 1 }, out: 'parts', n: 1, time: 4.0 }],
};
/** The recipe that makes a thing, and the workshop it is made at (undefined for what comes out of the ground, and for iron: see FURNACE). */
export function recipeFor(kind: ResKind): { shop: BT; r: Recipe } | undefined {
  for (const key of Object.keys(RECIPES)) {
    const r = RECIPES[Number(key)]!.find((q) => q.out === kind);
    if (r) return { shop: Number(key) as BT, r };
  }
  return undefined;
}
/** The most a bench can be asked for at one time. */
export const ORDERS_MOST = 8;
/**
 * A furnace smelts by itself: `ore` and `brim` make one bar of iron every `time` seconds, set down on
 * the plate in front of it. It holds `holds` of each of the two (the crew keeps it fed, a load at a
 * time) and `plate` bars; with the plate full it waits.
 */
export const FURNACE = { ore: 10, brim: 10, time: 30, holds: 80, plate: 8 };
/** Which stored lamp each lamp of the ward family is set up from. */
export const LAMP_ITEM: Partial<Record<number, SpendKind>> = { [BT.Relay]: 'relay', [BT.Ward]: 'sear', [BT.Spark]: 'spark', [BT.Mend]: 'mend', [BT.Kindler]: 'kindle' };
/** And the other way round: what a stored lamp becomes when it is set up. */
export const LAMP_BLOCK: Partial<Record<ResKind, BT>> = { relay: BT.Relay, sear: BT.Ward, spark: BT.Spark, mend: BT.Mend, kindle: BT.Kindler };

// ---- units -----------------------------------------------------------------------------------------
export type UnitKind = 'worker' | 'scuttler' | 'breaker' | 'lobber' | 'maw';
export type Role = 'builder' | 'woodcutter' | 'forager' | 'quarrier' | 'miner' | 'crafter' | 'halberdier' | 'knight' | 'arbalist' | 'archer';
export const ROLES: Role[] = ['builder', 'woodcutter', 'forager', 'quarrier', 'miner', 'crafter', 'halberdier', 'knight', 'arbalist', 'archer'];
/** The four fighting trades. Two fight hand to hand: the halberdier at a pole's length, the knight behind a shield. Two shoot: the arbalist seldom and hard, the archer often. */
export const FIGHTERS = ['halberdier', 'knight', 'arbalist', 'archer'] as const;
export type Fighter = (typeof FIGHTERS)[number];
export const isFighter = (r: Role): r is Fighter => r === 'halberdier' || r === 'knight' || r === 'arbalist' || r === 'archer';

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

/**
 * What each fighting trade is worth. `range` 0: it fights hand to hand, strikes what is within `reach`
 * of it, goes for whatever comes within `aggro` and follows no farther than `leash` from its post.
 * `ward` is the share of every blow that its shield and plate turn. A shot flies at `speed`; a blow or
 * a shot knocks its mark back by `knock`.
 */
export interface FightDef { hp: number; dmg: number; cd: number; range: number; reach: number; aggro: number; leash: number; ward: number; speed: number; knock: number }
export const FIGHT: Record<Fighter, FightDef> = {
  halberdier: { hp: 110, dmg: 22, cd: 1.15, range: 0, reach: 1.95, aggro: 8, leash: 12, ward: 0, speed: 0, knock: 3.2 },
  knight: { hp: 170, dmg: 17, cd: 0.85, range: 0, reach: 1.25, aggro: 7.5, leash: 12, ward: 0.35, speed: 0, knock: 2.5 },
  arbalist: { hp: 52, dmg: 38, cd: 3.2, range: 13, reach: 0, aggro: 0, leash: 0, ward: 0, speed: 30, knock: 4.5 },
  archer: { hp: 46, dmg: 12, cd: 1.5, range: 10.5, reach: 0, aggro: 0, leash: 0, ward: 0, speed: 21, knock: 2.2 },
};
/** What each wears once its arms are in hand (0 is a worker's clothes): it shows who is who at a glance. */
export const GARB_OF: Record<Fighter, number> = { halberdier: 1, archer: 2, knight: 3, arbalist: 4 };

/** Getting up a level without stairs: seconds lost to one jump, and how much worse it is with a load. */
export const JUMP = { time: 0.45, loaded: 1.5, down: 0.12 };

/** What one of the crew carries at a time: three of anything worked... */
export const CARRY_CAP = 3;
/** ...one load of what comes out of the ground, a single log (which is two cells long), one lamp or one set of arms. */
export const BASKET: Partial<Record<ResKind, number>> = {
  gravel: LOAD, ore: LOAD, brim: LOAD, flax: LOAD, logs: 1, halberd: 1, sword: 1, crossbow: 1, bow: 1, relay: 1, sear: 1, spark: 1, mend: 1, kindle: 1,
};
export const carryCap = (kind: ResKind | null): number => (kind && BASKET[kind]) || CARRY_CAP;
/**
 * Whoever carries something walks slower: at `pace` of their speed with an ordinary load, at `heavy`
 * with a log, with stone, or with a lamp on their back.
 */
export const LOADED = { pace: 0.86, heavy: 0.72 };
export const HEAVY: readonly ResKind[] = ['logs', 'stone', 'gravel', 'ore', 'brim', 'iron', 'sword', 'relay', 'sear', 'spark', 'mend', 'kindle'];
/** How fast someone walks with this in their hands, as a share of their own speed. */
export const loadPace = (kind: ResKind | null, n: number, lamp: boolean): number =>
  lamp ? LOADED.heavy : n > 0 && kind ? (HEAVY.includes(kind) ? LOADED.heavy : LOADED.pace) : 1;

export type NodeKind = 'tree' | 'rock' | 'ore' | 'flax' | 'brim';
/** Seconds for one stroke of work at a tree, and to get one load out of a boulder, an outcrop, a stand of flax, a vent. */
export const GATHER_TIME: Record<NodeKind, number> = { tree: 2.2, rock: 2.4, ore: 3.2, flax: 1.8, brim: 3.2 };
export const NODE_RES: Record<NodeKind, ResKind> = { tree: 'logs', rock: 'gravel', ore: 'ore', flax: 'flax', brim: 'brim' };
/** What the crew gathers from the land in a gather area: any mix of these, as the keeper chooses. */
export const GATHERED: readonly ResKind[] = ['logs', 'flax', 'gravel', 'ore', 'brim'];
/** What each of them is got from: a tree, a stand of flax, a boulder, an outcrop of ore, a brimglass vent. */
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
/** What one stroke brings in: a load. A tree gives nothing until it falls: then it lies there as logs. */
export const NODE_YIELD: Record<NodeKind, number> = { tree: 0, rock: LOAD, ore: LOAD, flax: LOAD, brim: LOAD };
/** How many loads there are in a boulder, an outcrop, a stand of flax, a vent: [least, most]. */
export const NODE_LOADS: Record<Exclude<NodeKind, 'tree'>, readonly [number, number]> = { rock: [12, 20], ore: [5, 8], flax: [1, 2], brim: [5, 8] };
/** A tree comes down after this many strokes of the axe, and falls apart into this many logs. */
export const TREE = { chops: 3, logs: 3 };
/**
 * How long until a felled tree's place bears a sapling again, and until a cut stand of flax is back:
 * seconds, as [least, spread] - not days, so that a longer day does not change them. A wood is slow to
 * come back (three quarters of an hour and more: twice what it was); flax is up again in a minute or two.
 */
export const REGROW: Record<'tree' | 'flax', readonly [number, number]> = { tree: [2835, 1575], flax: [63, 63] };
/**
 * A boulder or an outcrop whose ground is dug away falls into the hole, and may break: `split` is the
 * chance after a drop of one cell (every cell more makes it likelier), into `pieces` at most, and
 * never anything worth less than `least`.
 */
export const ROCKFALL = { r: 0.44, split: 0.55, deeper: 0.2, pieces: 3, least: 2 * LOAD };
/** The Level tool digs a column down, or fills it up, by this much at most. */
export const LEVEL_MAX = 6;

/** Seconds to dig one cell of ground, and what comes out of it. */
export const DIG_TIME: Record<number, number> = {
  [M_SAND]: 1.0, [M_GRASS]: 1.0, [M_DIRT]: 1.0, [M_SEABED]: 1.0, [M_ROCK]: 1.5, [M_ORE]: 2.4, [M_BRIM]: 2.4,
};
/** What a cell of ground gives: rock breaks into gravel, a lode gives its ore, a pocket its brimglass. Soil gives nothing worth keeping. */
export const DUG_RES: Record<number, ResKind | null> = {
  [M_SAND]: null, [M_GRASS]: null, [M_DIRT]: null, [M_SEABED]: null, [M_ROCK]: 'gravel', [M_ORE]: 'ore', [M_BRIM]: 'brim',
};
/** How much: one load from every cell that gives anything. */
export const dugYield = (): number => LOAD;
/**
 * A pit ladder. A dig that could not be walked out of gets ladders planned at its edge when it is
 * marked: one for every `every` cells of edge, `max` at most, the first on the side nearest the
 * beacon. The diggers lengthen it as they go down; it costs nothing but that. It is climbed at `pace`
 * seconds a cell, reaches `most` cells, and a path counts it as `cost` cells and as many again as it is high.
 * Whether a dig can be walked out of is judged from its floor as it will lie when it is done: ground
 * followed outward from there over `open` columns without being shut in is open country.
 */
export const LADDER = { most: 14, pace: 0.4, cost: 1.5, every: 14, max: 4, open: 1200 };
/** How far down a dig may be marked at a stroke, counted from the highest ground in what was marked. */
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

/** The arms each fighting trade needs in hand. They are taken from a weapon rack, and hung back there. */
export const WEAPON_OF: Record<Fighter, ResKind> = { halberdier: 'halberd', knight: 'sword', arbalist: 'crossbow', archer: 'bow' };

/**
 * What comes out of the sea cannot climb: it steps or jumps up one cube and no more, and it lets itself
 * drop no farther than `drop` cubes (a drop hurts it as it hurts anyone). Where the ground itself stops
 * it - a moat, a cut bank - and there is no other way, it fills its way through: a causeway, cube by
 * cube. Each cube is taken out of bare ground it can walk to and back from (`dig` seconds) and set
 * down where the next step has to be (`place`); only `hands` of them carry at a time, and no column is
 * raised more than `rise`. `cube`: what one cube weighs against a step when the way through is worked
 * out. `pad`: how far round the stuck ones it is looked for, in cells; `expand`: the most places it
 * looks at; `fetch`: how many places a raider looks at for a cube to take. Where the ground near gives
 * none at all (down at the tide line, on bedrock) it scrapes one together where it stands, which
 * takes `scrape` seconds: slow, but nothing holds it for good.
 */
export const SIEGE = { drop: 6, rise: 16, dig: 3, place: 1.5, scrape: 9, hands: 3, cube: 40, pad: 36, expand: 90000, fetch: 900 };

/** Three hands to begin with, always: the lamp brings the rest, a soul each morning. */
export const START_WORKERS = 3;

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
 * two high - four loads of what comes out of the ground, four logs or long stones, twelve of anything
 * worked. Lamps stand four to a stockpile. Arms hang four to a weapon rack, and only there.
 */
export const PILE_CAPS: Record<ResKind, number> = {
  logs: 4, wood: 12, gravel: 4 * LOAD, stone: 4, ore: 4 * LOAD, brim: 4 * LOAD, flax: 4 * LOAD, iron: 12, rope: 12, parts: 12,
  halberd: 4, sword: 4, crossbow: 4, bow: 4, relay: 4, sear: 4, spark: 4, mend: 4, kindle: 4,
};
/** Is this something that is kept in stores: a stockpile, or a weapon rack? */
export const isStore = (type: BT): boolean => type === BT.Depot || type === BT.Rack;
/** Gravel is set into stone wherever this much of it lies in one store - a stockpile full: `per` gravel make `makes` long stones. */
export const GRAVEL = { per: 4 * LOAD, makes: 4 };

/**
 * The kinds whose gathering or making the player can cap, in the order the stores view lists them.
 * Gravel has no cap of its own: it is stone on its way, and counts towards the cap on stone. What a
 * bench makes has none either: it makes what it is asked for.
 */
export const LIMITED: readonly ResKind[] = ['logs', 'wood', 'stone', 'ore', 'brim', 'flax', 'rope'];
/** How much of each is enough to begin with: about what a first yard has room for. */
export const START_LIMITS: Partial<Record<ResKind, number>> = { logs: 4, wood: 48, stone: 28, ore: 160, brim: 240, flax: 80, rope: 12 };
/** The most a cap can be set to. */
export const LIMIT_MAX = 2000;
/** Goods with no store to go to lie loose on the ground, this much of one material to a cell, until they are carried in. */
export const LOOSE_CAP = 12;
/** ...and of what comes by the load, four loads to a cell. */
export const looseCap = (kind: ResKind): number => (BULK.includes(kind) ? 4 * LOAD : LOOSE_CAP);

// ---- mines -------------------------------------------------------------------------------------------
/**
 * The mine tool: how long one drift may be, how much rock must stay overhead for it to be a drift and not
 * a cutting, the longest side of a gallery, and the most cells one stroke may mark.
 */
export const MINE = { max: 40, roof: 1, room: 16, cells: 600, span: 2, creak: 20, hurt: 30 };
/**
 * Roofs. The rock over a mined-out cell holds as long as there is something to hold it within `span`
 * cells: rock left standing at the level of the hollow's top, or a prop - anything solid built up to
 * the roof (a post, a pillar, a stone). A drift always holds; so does a room four cells wide. Wider,
 * and the middle needs pillars of rock or props. A gallery leaves such pillars standing by itself.
 * A roof with nothing to hold it creaks and sheds dust for `creak` seconds - time to set a prop - and
 * then comes down: the hollow fills, the ground on top sinks into it, and whoever stood under it is
 * hurt by `hurt` and thrown clear.
 */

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
 * The crew get in each other\'s way. Two of them closer than `dist`, coming together faster than `speed`,
 * both go down. They keep `lane` to the right of their way to pass each other. Past whoever stands in
 * the same cell they step out at `pace`, a careful walk, if that leaves `edge` between the two. Where
 * somebody stands in the way farther on they look for a way round after `look` seconds - one at most
 * `round` cells longer - and with none to be had they wait `wait` seconds in all and then go regardless.
 * They are let be for `spare` seconds after getting back up.
 *
 * On a brink - the rim of a pit, a ledge, a wall top: any place with a drop of two cubes or more beside
 * it - nobody runs anybody down. They walk there at the careful pace, wait `hold` seconds for the way
 * to clear before squeezing past, and two who do meet pull up and let each other by instead of going
 * over the edge together. A way along a brink also counts `brink` longer per cell, so that a way with
 * ground on both sides is taken where there is one.
 */
export const BUMP = { dist: 0.3, speed: 1.2, lane: 0.26, pace: 1.1, edge: 0.15, look: 0.3, round: 5, wait: 1.0, spare: 2.5, hold: 4, brink: 0.9 };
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
export const BEACON_DMG = 0.25;
/** The beacon mends itself in daylight, this much a second, once nothing that came out of the sea is left ashore. */
export const BEACON_MEND = 1.5;
/** By day, with the shore clear, the crew's wounds mend: a hand that was all but dead is whole again in this many seconds (three quarters of a day's light). */
export const CREW_MEND = 360;
/** How far a lobber throws: at the crew, at war machines, at the beacon. */
export const LOBBER = { crew: 11, machine: 13, beacon: 10.5 };
/** Rubble that flies and is gone again. */
export const MAX_DEBRIS = 240;
/**
 * Loose pieces where something is built. One that reaches more than `slack` into a piece just built
 * is set down beside it: on the nearest open ground within `reach` cells (or, failing that, `far`),
 * at its own level or up to `drop` below it - and never in a doorway, the `way` cells straight before
 * a gate or a door and behind it. A block is set down a little
 * askew, by `turn` to `turn + more` (radians) either way, so that it is still seen to lie loose.
 * (`deep`: how far in one must lie to be set aside when a hold is taken up from a save.)
 */
export const SITE = { slack: 0.08, deep: 0.15, reach: 3, far: 6, drop: 4, way: 2, turn: 0.1, more: 0.15 };
/**
 * A gate or a door that is broken down bursts in with the blow. Its timbers come down on the far side,
 * along the way through it: the lowest `out` cells beyond the gate, those of each level above one cell
 * farther (as far as the way is open), still moving on at `speed` - too slow to hurt whoever stands
 * there. They lie apart, and the gateway is seen to stand open.
 */
export const GATE_FLING = { out: 1, speed: 2.6 };
/** Fallen blocks and logs, which stay until they are carried off: beyond this many the oldest are swept into heaps. */
export const MAX_KEPT = 360;
export const GRAVITY = 22;
