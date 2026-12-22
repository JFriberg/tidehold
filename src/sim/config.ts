// Tunables and static definitions for the Tidehold simulation.
// The simulation is deliberately free of DOM / rendering code so it can run headless (see scripts/simtest.ts).

export const MAP = 128; // columns per side
export const MAXY = 40; // build ceiling (cells)
export const SEA = 3; // lowest terrain height that stays dry
export const WATER_HIGH = 2.55; // water surface by day
export const WATER_LOW = 2.12; // water surface at night (ebb)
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
// Three things come out of the island raw and are worked up in a workshop before anything can be
// made of them: logs into planks, flax into rope, ore (with brimstone) into iron.
// In the code `wood` is always planks and `iron` is always smelted iron.
// A fourth thing is made from two that were already worked: brimglass, the lit heart of every ward,
// cast from iron and brimstone at a lamp bench (`glass` in the code).
export type ResKind = 'wood' | 'stone' | 'iron' | 'rope' | 'brim' | 'glass' | 'earth' | 'logs' | 'ore' | 'flax';
/** What blueprints and weapons are paid for with. */
export const SPEND = ['wood', 'stone', 'iron', 'rope', 'brim', 'glass', 'earth'] as const;
export type SpendKind = (typeof SPEND)[number];
export const ALL_RES: readonly ResKind[] = ['wood', 'stone', 'iron', 'rope', 'brim', 'glass', 'earth', 'logs', 'ore', 'flax'];
export type Cost = Partial<Record<SpendKind, number>>;

export const RES_NAME: Record<ResKind, string> = {
  wood: 'planks', stone: 'stone', iron: 'iron', rope: 'rope', brim: 'brimstone', glass: 'brimglass', earth: 'earth', logs: 'logs', ore: 'ore', flax: 'flax',
};

export function costText(c: Cost): string {
  const parts: string[] = [];
  for (const k of SPEND) if (c[k]) parts.push(`${c[k]} ${RES_NAME[k]}`);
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
  /** Not a block: a load of earth that becomes ground when it is tipped out. */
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
}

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
}

const STRUCT = F_SOLID_P | F_SOLID_E | F_SUPPORT | F_STRUCT;
const DEVICE = F_SOLID_P | F_SOLID_E | F_DEVICE;

export const BLOCKS: Record<number, BlockDef> = {
  [BT.Stone]: {
    type: BT.Stone, key: 'stone', name: 'Stone block',
    desc: 'Heavy and tough. Reaches 2 cells out from its support.',
    cost: { stone: 1 }, hp: 240, flags: STRUCT, span: 2, density: 2.4, breakCost: 14, stack: 1, drag: true, buildTime: 0.3,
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
    desc: 'Your crew walks through it; raiders have to break it. Two cells tall.',
    cost: { wood: 2 }, hp: 170, flags: F_SOLID_E | F_SUPPORT | F_STRUCT, span: 1, density: 0.8, breakCost: 9, stack: 2, drag: false, buildTime: 0.4,
  },
  [BT.Span]: {
    type: BT.Span, key: 'span', name: 'Bridge span',
    desc: 'A braced plank deck, roped to its footing. Reaches 6 cells out over open water: start on the shore and drag across the channel, and it is laid level with the ground you start on.',
    cost: { wood: 2, rope: 1 }, hp: 90, flags: STRUCT, span: 6, density: 0.6, breakCost: 5, stack: 1, drag: true, buildTime: 0.4,
  },
  [BT.Depot]: {
    type: BT.Depot, key: 'depot', name: 'Stockpile',
    desc: 'A pallet that holds 20 of one material - whatever is set down on it first. The camp at the beacon only holds 50 of each: without stockpiles the gatherers stop. Drag out a yard; the crew leaves aisles.',
    cost: { wood: 2 }, hp: 50, flags: DEVICE, span: 0, density: 0.7, breakCost: 3, stack: 1, drag: true, buildTime: 0.4,
  },
  [BT.Sawhorse]: {
    type: BT.Sawhorse, key: 'sawhorse', name: 'Sawhorse',
    desc: 'A crafter saws logs into planks here: two planks from every log. Nothing is built from raw logs.',
    cost: { wood: 4 }, hp: 50, flags: DEVICE, span: 0, density: 0.7, breakCost: 3, stack: 1, drag: false, buildTime: 0.5,
  },
  [BT.Loom]: {
    type: BT.Loom, key: 'loom', name: 'Loom',
    desc: 'A crafter works flax into rope here: bowstrings, and the springs of war machines.',
    cost: { wood: 6 }, hp: 50, flags: DEVICE, span: 0, density: 0.7, breakCost: 3, stack: 1, drag: false, buildTime: 0.6,
  },
  [BT.Furnace]: {
    type: BT.Furnace, key: 'furnace', name: 'Furnace',
    desc: 'A crafter smelts ore into iron here. Every charge of three ore burns one brimstone.',
    cost: { stone: 10 }, hp: 140, flags: DEVICE, span: 0, density: 2.2, breakCost: 6, stack: 1, drag: false, buildTime: 0.8,
  },
  [BT.Ballista]: {
    type: BT.Ballista, key: 'ballista', name: 'Ballista',
    desc: 'Fires a heavy bolt on its own, then takes a long time to wind back. Needs a clear line of fire - put it up high.',
    cost: { wood: 8, iron: 6, rope: 2 }, hp: 70, flags: DEVICE, span: 0, density: 0.9, breakCost: 5, stack: 1, drag: false, buildTime: 0.8,
  },
  [BT.Catapult]: {
    type: BT.Catapult, key: 'catapult', name: 'Catapult',
    desc: 'Hurls boulders in a high arc over your own walls. Slow, long range, cannot hit close targets.',
    cost: { wood: 10, stone: 6, iron: 8, rope: 3 }, hp: 80, flags: DEVICE, span: 0, density: 0.9, breakCost: 5, stack: 1, drag: false, buildTime: 0.8,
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
    desc: 'A crafter casts brimglass here, the lit heart of every ward: one iron and three brimstone each. It is only cast when a blueprint is waiting for it.',
    cost: { wood: 4, stone: 4 }, hp: 60, flags: DEVICE, span: 0, density: 1.2, breakCost: 3, stack: 1, drag: false, buildTime: 0.7,
  },
  [BT.Relay]: {
    type: BT.Relay, key: 'relay', name: 'Relay lamp',
    desc: 'Carries the beacon\'s light on. Wards only work in that light: within 14 cells of the beacon, or 8 of a lit relay or cairn. Relays light each other in a chain.',
    cost: { stone: 2, glass: 1 }, hp: 50, flags: DEVICE, span: 0, density: 1.6, breakCost: 3, stack: 1, drag: false, buildTime: 0.5,
  },
  [BT.Ward]: {
    type: BT.Ward, key: 'ward', name: 'Sear ward',
    desc: 'A brimglass lamp the sea-things cannot stand. Every raider its light falls on is seared and slowed. A wall in the way shades them from it. Needs the beacon\'s light.',
    cost: { stone: 3, glass: 1 }, hp: 60, flags: DEVICE, span: 0, density: 1.6, breakCost: 3, stack: 1, drag: false, buildTime: 0.6,
  },
  [BT.Spark]: {
    type: BT.Spark, key: 'spark', name: 'Spark ward',
    desc: 'Throws sparks that follow their mark. Six in a row and it runs hot, and must cool before it fires again. Needs the beacon\'s light.',
    cost: { stone: 2, iron: 2, glass: 2 }, hp: 60, flags: DEVICE, span: 0, density: 1.6, breakCost: 3, stack: 1, drag: false, buildTime: 0.7,
  },
  [BT.Mend]: {
    type: BT.Mend, key: 'mend', name: 'Mend ward',
    desc: 'Its warm light closes wounds: every one of the crew within 5 cells slowly heals. Needs the beacon\'s light.',
    cost: { stone: 2, rope: 1, glass: 1 }, hp: 50, flags: DEVICE, span: 0, density: 1.6, breakCost: 3, stack: 1, drag: false, buildTime: 0.6,
  },
  [BT.Kindler]: {
    type: BT.Kindler, key: 'kindler', name: 'Kindling ward',
    desc: 'Set it within 3 cells of a cold cairn light on one of the skerries and it wakes the old lamp, in about a minute. A lit cairn gives light for wards out there, and guides one more islander ashore every dawn.',
    cost: { stone: 4, glass: 3 }, hp: 60, flags: DEVICE, span: 0, density: 1.6, breakCost: 3, stack: 1, drag: false, buildTime: 0.8,
  },
  [BT.Earth]: {
    type: BT.Earth, key: 'earth', name: 'Earth',
    desc: 'Tip earth you have dug back out, and the ground rises one level.',
    cost: { earth: 1 }, hp: 10, flags: F_DEVICE, span: 0, density: 1.5, breakCost: 0, stack: 1, drag: true, buildTime: 0.35,
  },
};

/** The build toolbar, left to right, group by group. Within the open group the pieces have the keys 1-9. */
export const BUILD_ORDER: BT[] = [
  BT.Stone, BT.Wood, BT.Corner, BT.Pillar, BT.Stairs, BT.Winder, BT.Gate, BT.Span,
  BT.Depot, BT.Sawhorse, BT.Loom, BT.Furnace, BT.Bench,
  BT.Ballista, BT.Catapult, BT.Keg, BT.Spikes, BT.Brazier,
  BT.Relay, BT.Ward, BT.Spark, BT.Mend, BT.Kindler,
];
/** Where the toolbar draws a divider: before these. */
export const BUILD_GROUP_START: BT[] = [BT.Depot, BT.Ballista, BT.Relay];
/** The four groups of the toolbar, in order. */
export const BUILD_GROUP_NAME = ['Masonry', 'Works', 'War', 'Wards'] as const;
/** The build pieces as the toolbar groups them: masonry, works, war, wards. */
export const BUILD_GROUPS: readonly (readonly BT[])[] = (() => {
  const out: BT[][] = [[]];
  for (const t of BUILD_ORDER) {
    if (BUILD_GROUP_START.includes(t)) out.push([]);
    out[out.length - 1].push(t);
  }
  return out;
})();
/** Which toolbar group a piece is in. */
export const groupOf = (type: BT): number => Math.max(0, BUILD_GROUPS.findIndex((g) => g.includes(type)));
/** The lamps that only work where light reaches (and the relay that carries it). */
export const LIT_BY_LIGHT: readonly BT[] = [BT.Relay, BT.Ward, BT.Spark, BT.Mend];

// ---- workshops ------------------------------------------------------------------------------------
export interface Recipe {
  /** What one charge takes out of the stores. */
  in: Partial<Record<ResKind, number>>;
  out: ResKind;
  n: number;
  /** Seconds of work per charge. */
  time: number;
}

export const RECIPES: Partial<Record<number, Recipe>> = {
  [BT.Sawhorse]: { in: { logs: 1 }, out: 'wood', n: 2, time: 2.2 },
  [BT.Loom]: { in: { flax: 1 }, out: 'rope', n: 1, time: 3.0 },
  [BT.Furnace]: { in: { ore: 3, brim: 1 }, out: 'iron', n: 3, time: 6.0 },
  [BT.Bench]: { in: { iron: 1, brim: 3 }, out: 'glass', n: 1, time: 5.0 },
};
/** The furnace stops when there is this much iron beyond what the blueprints ask for: brimstone is too scarce to burn for nothing. */
export const IRON_AHEAD = 8;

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
  worker: { hp: 42, speed: 2.6, radius: 0.27, height: 1.05, dmg: 3, blockDmg: 0, cd: 1.0, mass: 1 },
  scuttler: { hp: 30, speed: 2.7, radius: 0.3, height: 0.75, dmg: 6, blockDmg: 3, cd: 0.8, mass: 0.9 },
  breaker: { hp: 210, speed: 1.35, radius: 0.5, height: 1.5, dmg: 18, blockDmg: 36, cd: 1.4, mass: 4 },
  lobber: { hp: 80, speed: 1.6, radius: 0.36, height: 1.1, dmg: 20, blockDmg: 30, cd: 3.6, mass: 1.5 },
  maw: { hp: 1900, speed: 1.05, radius: 0.85, height: 2.6, dmg: 55, blockDmg: 95, cd: 1.7, mass: 14 },
};

export const GUARD = { hp: 130, dmg: 18, cd: 0.9, aggro: 7.5, leash: 12 };
export const ARCHER = { hp: 46, dmg: 12, cd: 1.5, range: 10.5 };

/** Getting up a level without stairs: seconds lost to one jump, and how much worse it is with a load. */
export const JUMP = { time: 0.45, loaded: 1.5, down: 0.12 };

export const CARRY_CAP = 3;
/** Earth is loose and light work: a basket takes more of it. A log is a shoulder-load: two at most. */
export const EARTH_CAP = 5;
export const LOG_CAP = 2;
export const carryCap = (kind: ResKind | null): number => (kind === 'earth' ? EARTH_CAP : kind === 'logs' ? LOG_CAP : CARRY_CAP);

export type NodeKind = 'tree' | 'rock' | 'ore' | 'flax' | 'brim';
// A log is two planks, so felling one takes a good while and two are a full load.
export const GATHER_TIME: Record<NodeKind, number> = { tree: 2.8, rock: 1.5, ore: 3.0, flax: 1.4, brim: 3.0 };
export const NODE_RES: Record<NodeKind, ResKind> = { tree: 'logs', rock: 'stone', ore: 'ore', flax: 'flax', brim: 'brim' };

/** Seconds to dig one cell of ground, and what comes out of it. */
export const DIG_TIME: Record<number, number> = {
  [M_SAND]: 1.0, [M_GRASS]: 1.0, [M_DIRT]: 1.0, [M_SEABED]: 1.0, [M_ROCK]: 1.5, [M_ORE]: 2.4, [M_BRIM]: 2.4,
};
export const DUG_RES: Record<number, ResKind> = {
  [M_SAND]: 'earth', [M_GRASS]: 'earth', [M_DIRT]: 'earth', [M_SEABED]: 'earth', [M_ROCK]: 'stone', [M_ORE]: 'ore', [M_BRIM]: 'brim',
};
/** How deep one column may be marked for digging at a time (the dig tool marks 1 to this many levels at a stroke). */
export const DIG_DEPTH = 8;
/** How far the ground may be raised above where it lay when the island was new. */
export const FILL_RISE = 4;

export const MAX_WORKERS = 30;
export const ARRIVALS_PER_DAWN = 2;

export const KIT_COST: Record<'guard' | 'archer', Cost> = {
  guard: { iron: 3 },
  archer: { wood: 2, rope: 1 },
};

export const START_RES: Record<ResKind, number> = { wood: 30, stone: 30, iron: 8, rope: 6, brim: 6, glass: 0, earth: 0, logs: 8, ore: 0, flax: 0 };
export const START_WORKERS = 6;

// The ballista looses a quarter as often as it first did (every 9.6 s, was 2.4 s).
export const BALLISTA = { range: 15, minRange: 2.2, cd: 9.6, dmg: 46, speed: 30, knock: 9 };
export const CATAPULT = { range: 24, minRange: 8, cd: 6.5, dmg: 40, splash: 2.2, flight: 1.9 };
export const KEG = { radius: 3.3, dmg: 120, blockDmg: 460, trigger: 1.6 };
export const SPIKES = { dmg: 14, uses: 14 };
/** A ward sears every raider its light reaches, a few times a second, and slows all but the largest. */
export const WARD = { range: 6, dps: 9, slow: 0.65, tick: 0.5 };
/** The beacon's light, in which wards work: how far it reaches from the beacon, from a relay lamp and from a lit cairn. */
export const LIGHT = { beacon: 14, relay: 8, cairn: 9 };
/** A spark ward: sparks follow their mark; `burst` in a row and it must cool. */
export const SPARK = { range: 9, dmg: 13, cd: 0.75, speed: 13, burst: 6, cool: 7, life: 2.2 };
/** A mend ward heals the crew around it. */
export const MEND = { range: 5, hps: 3, tick: 0.5 };
/** A kindling ward wakes a cairn light within `range` cells in `time` seconds. */
export const KINDLE = { range: 3, time: 55 };
/** What a lit cairn is worth: islanders guided ashore each dawn. */
export const CAIRN_ARRIVALS = 1;
/**
 * A drowned light: a cairn the sea has taken. Each one sends `share` of every raid ashore. Within `gloom`
 * cells of it sea-things stand the daylight. It takes `slow` times as long to kindle as a cold cairn, and
 * while it is being kindled it calls `call` wardens out of the water every `every` seconds (at most `max` alive).
 */
export const DROWNED = { share: 0.2, gloom: 8, slow: 2, every: 18, call: 2, max: 7 };

// ---- stores ------------------------------------------------------------------------------------------
/** The camp at the beacon holds this much of every material; a stockpile pallet holds this much of one. */
export const CAMP_CAP = 50;
export const PILE_CAP = 20;
/** Goods with no store to go to lie loose on the ground, this much of one material to a cell, until they are carried in. */
export const LOOSE_CAP = 12;

// ---- tunnels -----------------------------------------------------------------------------------------
/** How long one drag of the tunnel tool may be, and how much rock must stay overhead for it to be a tunnel and not a cutting. */
export const TUNNEL = { max: 40, roof: 1 };

export const BEACON_HP = 700;
/** Share of a raider's block damage that lands on the beacon per blow. */
export const BEACON_DMG = 0.35;
/** How far a lobber throws: at the crew, at war machines, at the beacon. */
export const LOBBER = { crew: 11, machine: 13, beacon: 10.5 };
export const MAX_DEBRIS = 240;
export const GRAVITY = 22;
