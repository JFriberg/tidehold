// A hold written out to a file, and taken up again from one.
//
// The whole game - the land as it has been dug, every block and blueprint, the crew and what each is
// about, the raiders, the loose stones that are still rolling - is one graph of objects under `Game`.
// Saving walks that graph and writes it down as it stands; loading builds it again. Nothing is listed
// by hand, so nothing is forgotten when the game grows: a new field is simply there.
//
// The file: "TIDEHOLD", a format number, the graph as JSON, then the big arrays and the physics
// world as raw bytes - all of it gzipped where the platform can.

import RAPIER from '@dimforge/rapier3d-compat';
import { Game } from './game';
import { World } from './world';
import { Terrain } from './terrain';
import { Nav, MinHeap } from './nav';
import { Physics } from './physics';
import { RNG } from './rng';

/**
 * The shape of a saved game. It changes whenever the simulation keeps something new or keeps
 * something differently: a save from another shape is refused rather than half understood.
 */
export const SAVE_VERSION = 1;

const MAGIC = 'TIDEHOLD';
/** The most a save may unpack to (a guard against a file that is not what it says). */
const MOST_BYTES = 768 * 1024 * 1024;

/** What a save says about itself, readable without taking up the whole game. */
export interface SaveMeta {
  version: number;
  seed: number;
  goal: string;
  peaceful: boolean;
  sandbox: boolean;
  day: number;
  crew: number;
  /** When it was written, as the page that wrote it had the time (not used by the game). */
  when?: string;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyClass = { prototype: any };
/** Every class an object of the game can be. Named here, not by `constructor.name`: a built page renames its classes. */
const CLASSES: Record<string, AnyClass> = { Game, World, Terrain, Nav, MinHeap, Physics, RNG };
const CLASS_NAME = new Map<unknown, string>(Object.entries(CLASSES).map(([name, c]) => [c.prototype, name]));

const ARRAYS = {
  Int8Array, Uint8Array, Uint8ClampedArray, Int16Array, Uint16Array, Int32Array, Uint32Array, Float32Array, Float64Array,
} as const;
type ArrayName = keyof typeof ARRAYS;
type Typed = InstanceType<(typeof ARRAYS)[ArrayName]>;
const ARRAY_NAME = new Map<unknown, ArrayName>((Object.keys(ARRAYS) as ArrayName[]).map((n) => [ARRAYS[n].prototype, n]));

/**
 * Functions that hang on the game's objects. They are not written down: `Game.bind` makes them again.
 * Any other function found in the graph is a mistake worth hearing about at once.
 */
const BOUND = new Set(['Game.rand', 'Game.laneFn', 'World.onPileGone', 'World.onGoodsGone', 'World.onBuilt']);
/** Names that are never a field of anything saved (and that a file must not be able to set). */
const FORBIDDEN = new Set(['__proto__', 'constructor', 'prototype']);

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };

// ---- writing ---------------------------------------------------------------------------------------

class Writer {
  readonly blobs: Uint8Array[] = [];
  private readonly seen = new Map<object, number>();
  private next = 0;

  private blob(bytes: Uint8Array): number {
    this.blobs.push(bytes);
    return this.blobs.length - 1;
  }

  value(v: unknown, where: string): Json {
    switch (typeof v) {
      case 'number':
        if (Number.isFinite(v)) return Object.is(v, -0) ? { $: 'n', v: '-0' } : v;
        return { $: 'n', v: String(v) };
      case 'string':
      case 'boolean':
        return v;
      case 'undefined':
        return { $: 'u' };
      case 'function':
        throw new Error(`a function in the game at ${where}`);
      case 'object':
        break;
      default:
        throw new Error(`a ${typeof v} in the game at ${where}`);
    }
    if (v === null) return null;
    const o = v as object;
    // The physics: its world is written as the engine's own snapshot, and a body or a collider by its handle in it.
    if (o instanceof RAPIER.RigidBody) return { $: 'rb', h: o.handle };
    if (o instanceof RAPIER.Collider) return { $: 'co', h: o.handle };
    const was = this.seen.get(o);
    if (was !== undefined) return { $: 'r', i: was };
    const i = this.next++;
    this.seen.set(o, i);
    if (o instanceof RAPIER.World) return { $: 'w', i, b: this.blob(o.takeSnapshot()) };
    if (Array.isArray(o)) {
      const out: Json[] = new Array(o.length);
      // (Holes are written as what reading them gives: undefined.)
      for (let k = 0; k < o.length; k++) out[k] = this.value(o[k], where);
      return { $: 'a', i, v: out };
    }
    if (o instanceof Map) {
      const out: Json[] = [];
      for (const [k, val] of o) out.push([this.value(k, where), this.value(val, where)]);
      return { $: 'm', i, v: out };
    }
    if (o instanceof Set) {
      const out: Json[] = [];
      for (const val of o) out.push(this.value(val, where));
      return { $: 's', i, v: out };
    }
    const proto = Object.getPrototypeOf(o);
    const typed = ARRAY_NAME.get(proto);
    if (typed) {
      const a = o as Typed;
      return { $: 't', i, k: typed, b: this.blob(new Uint8Array(a.buffer, a.byteOffset, a.byteLength)) };
    }
    const cls = CLASS_NAME.get(proto);
    if (!cls && proto !== Object.prototype && proto !== null) throw new Error(`an object of an unknown kind in the game at ${where}`);
    const fields: { [k: string]: Json } = {};
    for (const key of Object.keys(o)) {
      const val = (o as Record<string, unknown>)[key];
      if (typeof val === 'function') {
        if (cls && BOUND.has(`${cls}.${key}`)) continue;
        throw new Error(`a function in the game at ${where}.${key}`);
      }
      if (FORBIDDEN.has(key)) throw new Error(`a field called ${key} in the game at ${where}`);
      fields[key] = this.value(val, cls ? `${cls}.${key}` : `${where}.${key}`);
    }
    return cls ? { $: 'c', i, k: cls, v: fields } : { $: 'o', i, v: fields };
  }
}

function u32(n: number): Uint8Array {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, n, true);
  return b;
}

function concat(parts: Uint8Array[]): Uint8Array {
  let n = 0;
  for (const p of parts) n += p.byteLength;
  const out = new Uint8Array(n);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.byteLength;
  }
  return out;
}

async function throughStream(bytes: Uint8Array, stream: { readable: ReadableStream<Uint8Array>; writable: WritableStream<BufferSource> }, most = Infinity): Promise<Uint8Array> {
  const writer = stream.writable.getWriter();
  // (Not awaited here: the reader below takes what comes out as it is written. A stream that fails
  // fails on both sides; the reading side is the one that reports it.)
  const wrote = writer.write(bytes as BufferSource).then(() => writer.close());
  wrote.catch(() => undefined);
  const reader = stream.readable.getReader();
  const parts: Uint8Array[] = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.byteLength;
    if (n > most) {
      reader.cancel().catch(() => undefined);
      throw new Error('too large');
    }
    parts.push(value);
  }
  await wrote;
  return concat(parts);
}

/** What the file says about its game. */
export function metaOf(g: Game, when?: string): SaveMeta {
  return { version: SAVE_VERSION, seed: g.seed, goal: g.goal, peaceful: g.peaceful, sandbox: g.sandbox, day: g.day, crew: g.crew, when };
}

/**
 * Write the game out. The bytes are the whole of it: `loadGame` gives back a game that goes on
 * exactly as this one would have.
 */
export async function saveGame(g: Game, when?: string): Promise<Uint8Array> {
  const w = new Writer();
  // Nothing that has happened is still waiting to be shown: a save is taken between two frames.
  const events = g.world.events.splice(0);
  let root: Json;
  try {
    root = w.value(g, 'Game');
  } finally {
    g.world.events.push(...events);
  }
  const json = new TextEncoder().encode(JSON.stringify({ meta: metaOf(g, when), root }));
  const parts: Uint8Array[] = [new TextEncoder().encode(MAGIC), u32(SAVE_VERSION), u32(json.byteLength), json, u32(w.blobs.length)];
  for (const b of w.blobs) parts.push(u32(b.byteLength), b);
  const raw = concat(parts);
  if (typeof CompressionStream === 'undefined') return raw;
  return throughStream(raw, new CompressionStream('gzip'));
}

// ---- reading ---------------------------------------------------------------------------------------

/** A file that is not a save, or not one this game can take up. `message` is short and can be shown as it is. */
export class SaveError extends Error {}

class Reader {
  private readonly objs = new Map<number, unknown>();
  private phys: RAPIER.World | null = null;

  constructor(private readonly blobs: Uint8Array[]) {}

  private blob(n: unknown): Uint8Array {
    if (typeof n !== 'number' || !Number.isInteger(n) || n < 0 || n >= this.blobs.length) throw new SaveError('The save is damaged.');
    return this.blobs[n];
  }

  /** The physics world comes first: the bodies in the graph are looked up in it. */
  takeWorld(root: Json): void {
    const find = (v: Json): number => {
      if (v === null || typeof v !== 'object') return -1;
      if (Array.isArray(v)) {
        for (const x of v) {
          const r = find(x);
          if (r >= 0) return r;
        }
        return -1;
      }
      if (v.$ === 'w') return typeof v.b === 'number' ? v.b : -1;
      for (const k of Object.keys(v)) {
        const r = find(v[k]);
        if (r >= 0) return r;
      }
      return -1;
    };
    const b = find(root);
    if (b < 0) throw new SaveError('The save is damaged.');
    const world = RAPIER.World.restoreSnapshot(this.blob(b));
    if (!world) throw new SaveError('The save is damaged.');
    this.phys = world;
  }

  private fields(into: Record<string, unknown>, v: Json): void {
    if (v === null || typeof v !== 'object' || Array.isArray(v)) throw new SaveError('The save is damaged.');
    for (const key of Object.keys(v)) {
      if (FORBIDDEN.has(key)) throw new SaveError('The save is damaged.');
      into[key] = this.value(v[key]);
    }
  }

  value(v: Json): unknown {
    if (v === null || typeof v !== 'object') return v;
    if (Array.isArray(v)) throw new SaveError('The save is damaged.');
    const id = v.i;
    const keep = <T>(o: T): T => {
      if (typeof id !== 'number') throw new SaveError('The save is damaged.');
      this.objs.set(id, o);
      return o;
    };
    switch (v.$) {
      case 'u':
        return undefined;
      case 'n':
        return v.v === '-0' ? -0 : v.v === 'NaN' ? NaN : v.v === 'Infinity' ? Infinity : v.v === '-Infinity' ? -Infinity : 0;
      case 'r': {
        if (typeof id !== 'number' || !this.objs.has(id)) throw new SaveError('The save is damaged.');
        return this.objs.get(id);
      }
      case 'rb': {
        const b = typeof v.h === 'number' ? this.phys!.getRigidBody(v.h) : null;
        if (!b) throw new SaveError('The save is damaged.');
        return b;
      }
      case 'co': {
        const c = typeof v.h === 'number' ? this.phys!.getCollider(v.h) : null;
        if (!c) throw new SaveError('The save is damaged.');
        return c;
      }
      case 'w':
        return keep(this.phys);
      case 'a': {
        if (!Array.isArray(v.v)) throw new SaveError('The save is damaged.');
        const out = keep(new Array<unknown>(v.v.length));
        for (let k = 0; k < v.v.length; k++) out[k] = this.value(v.v[k]);
        return out;
      }
      case 'm': {
        if (!Array.isArray(v.v)) throw new SaveError('The save is damaged.');
        const out = keep(new Map<unknown, unknown>());
        for (const pair of v.v) {
          if (!Array.isArray(pair) || pair.length !== 2) throw new SaveError('The save is damaged.');
          out.set(this.value(pair[0]), this.value(pair[1]));
        }
        return out;
      }
      case 's': {
        if (!Array.isArray(v.v)) throw new SaveError('The save is damaged.');
        const out = keep(new Set<unknown>());
        for (const x of v.v) out.add(this.value(x));
        return out;
      }
      case 't': {
        const make = typeof v.k === 'string' && Object.prototype.hasOwnProperty.call(ARRAYS, v.k) ? ARRAYS[v.k as ArrayName] : null;
        if (!make) throw new SaveError('The save is damaged.');
        const bytes = this.blob(v.b);
        if (bytes.byteLength % make.BYTES_PER_ELEMENT) throw new SaveError('The save is damaged.');
        // (A copy of its own: the right alignment, and nothing shared with the file.)
        return keep(new make(bytes.slice().buffer));
      }
      case 'c': {
        const cls = typeof v.k === 'string' && Object.prototype.hasOwnProperty.call(CLASSES, v.k) ? CLASSES[v.k] : null;
        if (!cls) throw new SaveError('The save is damaged.');
        const out = keep(Object.create(cls.prototype) as Record<string, unknown>);
        this.fields(out, v.v);
        return out;
      }
      case 'o': {
        const out = keep({} as Record<string, unknown>);
        this.fields(out, v.v);
        return out;
      }
      default:
        throw new SaveError('The save is damaged.');
    }
  }
}

async function unpack(file: Uint8Array): Promise<{ doc: { meta: SaveMeta; root: Json }; blobs: Uint8Array[] }> {
  let raw = file;
  if (file.byteLength > 2 && file[0] === 0x1f && file[1] === 0x8b) {
    if (typeof DecompressionStream === 'undefined') throw new SaveError('This browser cannot open a packed save.');
    try {
      raw = await throughStream(file, new DecompressionStream('gzip'), MOST_BYTES);
    } catch {
      throw new SaveError('The save is damaged.');
    }
  }
  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  if (raw.byteLength < 20 || new TextDecoder().decode(raw.subarray(0, 8)) !== MAGIC) throw new SaveError('Not a Tidehold save.');
  if (view.getUint32(8, true) !== SAVE_VERSION) throw new SaveError('This save is from another version of the game.');
  let at = 12;
  const take = (n: number): Uint8Array => {
    if (n < 0 || at + n > raw.byteLength) throw new SaveError('The save is damaged.');
    at += n;
    return raw.subarray(at - n, at);
  };
  const len = (): number => {
    const n = view.getUint32(take(4).byteOffset - raw.byteOffset, true);
    return n;
  };
  let doc: { meta: SaveMeta; root: Json };
  try {
    doc = JSON.parse(new TextDecoder().decode(take(len())));
  } catch (e) {
    if (e instanceof SaveError) throw e;
    throw new SaveError('The save is damaged.');
  }
  const count = len();
  if (count > 4096) throw new SaveError('The save is damaged.');
  const blobs: Uint8Array[] = [];
  for (let i = 0; i < count; i++) blobs.push(take(len()));
  if (!doc || typeof doc !== 'object' || !doc.meta || typeof doc.meta !== 'object') throw new SaveError('The save is damaged.');
  return { doc, blobs };
}

/** What a save file says about its game, without taking the game up. Throws a `SaveError` if it is not a save. */
export async function readMeta(file: Uint8Array): Promise<SaveMeta> {
  return (await unpack(file)).doc.meta;
}

/**
 * Take a game up from a save. `RAPIER.init()` must have run. Throws a `SaveError`, with a short
 * message, for anything that is not a save of this version.
 */
export async function loadGame(file: Uint8Array): Promise<Game> {
  const { doc, blobs } = await unpack(file);
  const r = new Reader(blobs);
  let g: unknown;
  try {
    r.takeWorld(doc.root);
    g = r.value(doc.root);
  } catch (e) {
    if (e instanceof SaveError) throw e;
    throw new SaveError('The save is damaged.');
  }
  if (!(g instanceof Game) || !(g.world instanceof World) || !(g.phys instanceof Physics) || !(g.nav instanceof Nav) || !(g.terrain instanceof Terrain) || !(g.rng instanceof RNG)) {
    throw new SaveError('The save is damaged.');
  }
  g.bind();
  // (A hold saved before loose pieces were set aside when something was built where they lay.)
  g.tidyLoose();
  g.world.events.length = 0;
  return g;
}
