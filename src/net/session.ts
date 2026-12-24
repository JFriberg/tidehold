// Sharing a hold: several players, one crew, one island.
//
// Every player runs the whole simulation. Nothing but orders travels between them: each order goes
// to the relay, which hands the orders of all players back to everyone in numbered turns, ten a
// second. Everyone carries the same orders out at the same tick, so every copy of the game stays
// the same game. Whoever joins late (or comes back after losing the line) is sent every order given
// so far and runs the game forward from its first morning.
//
// The relay knows nothing of the game: it numbers turns, passes on chat, cursors and marks, and
// compares the fingerprints the players send of their games now and then, to say so if they drift.

import { applyCommand, saneCommand, type CmdResult, type Command } from '../sim/commands';
import type { Game, GameOpts } from '../sim/game';

export const PROTOCOL = 1;
/** Ticks of the simulation in one turn at normal speed (the relay issues a turn every 100 ms). */
export const TICKS_PER_TURN = 6;
/** A fingerprint of the game is sent every so many turns. */
const HASH_EVERY = 50;
/** Further behind than this many turns, the game runs flat out and silently until it is level again. */
const FAR_BEHIND = 30;

/** The colours players are told apart by (the relay gives each player a number). */
export const PLAYER_COLORS = ['#f2b04a', '#6fb1d6', '#8fd38a', '#ee6f5c', '#c79af7', '#f59ac0', '#5fd0c6', '#dcd662', '#f29a58', '#bcc4d0'] as const;

export interface Player {
  id: number;
  name: string;
  color: number;
}

type Entry = [by: number, c: unknown];
interface Turn {
  n: number;
  c: Entry[];
}

/** What a game's set-up says, taken from what came over the wire: only what is known, and of the right kind. */
function readOpts(o: unknown): GameOpts {
  if (o === null || typeof o !== 'object') return {};
  const v = o as { peaceful?: unknown; sandbox?: unknown; goal?: unknown; choose?: unknown };
  const opts: GameOpts = v.sandbox === true ? { sandbox: true } : v.peaceful === true ? { peaceful: true } : v.goal === 'lights' ? { goal: 'lights' } : {};
  if (v.choose === true) opts.choose = true;
  return opts;
}

export interface NetHost {
  /** Who is here, who hosts, or which island is chosen has changed. */
  lobby(): void;
  /** The game begins (or, for one who joins late, began some time ago): raise the island and hand back its game. */
  begin(seed: number, opts: GameOpts): Game;
  /** Run one tick of the simulation. Quiet: without sounds, effects or lines in the feed. */
  tick(quiet: boolean): void;
  /** The speed changed, or the game was paused or set going again. `by` is 0 when it came with the history of a game joined late. */
  pace(speed: number, paused: boolean, by: number): void;
  /** Another player's order was carried out. */
  applied(by: number, cmd: Command, r: CmdResult): void;
  chat(from: number, name: string, text: string): void;
  mark(id: number, x: number, y: number, z: number): void;
  /** This game and another player's are no longer the same game. */
  desync(turn: number): void;
  /** The line to the relay is gone. */
  closed(why: string): void;
}

const NO_RESULT: CmdResult = { n: 0, refused: 0 };

/**
 * Where the relay answers, given the page's own address: next to the page, on the same server. At a site's root
 * that is /relay; with the game in a folder of a site (https://example.org/tidehold/) it is that folder's relay.
 */
export function relayAddress(page: string): string {
  const url = new URL('relay', page); // drops the page's own file name, query and #hold
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  return url.href;
}

export class NetSession {
  state: 'off' | 'connecting' | 'lobby' | 'playing' = 'off';
  you = 0;
  host = 0;
  room = '';
  players: Player[] = [];
  /** The island the host has chosen. */
  seed = 0;
  /** How the game was set up by the host when it began (the same for everyone). */
  opts: GameOpts = {};
  speed = 1;
  paused = false;
  desynced = false;
  /** Where the other players' cursors rest on the world, and when each was last heard of. */
  readonly cursors = new Map<number, { x: number; z: number; t: number }>();

  private ws: WebSocket | null = null;
  private game: Game | null = null;
  private queue: Turn[] = [];
  private head = 0;
  /** Ticks of the turn in hand that are still to run (-1: no turn in hand). */
  private ticksLeft = -1;
  private turnInHand = -1;
  private acc = 0;
  private readonly pending = new Map<number, (r: CmdResult) => void>();
  private nextQ = 1;
  private lastCursor = 0;
  /** How many turns there were to run when catching up began (0 when level). */
  private catchFrom = 0;
  /** Turns run since catching up began: more arrive meanwhile, so the bar is measured by what is done and what is left. */
  private caught = 0;

  constructor(private readonly cb: NetHost) {}

  get active(): boolean {
    return this.state === 'playing';
  }

  get isHost(): boolean {
    return this.you !== 0 && this.you === this.host;
  }

  nameOf(id: number): string {
    return this.players.find((p) => p.id === id)?.name ?? 'Someone';
  }

  colorOf(id: number): string {
    return PLAYER_COLORS[(((id - 1) % PLAYER_COLORS.length) + PLAYER_COLORS.length) % PLAYER_COLORS.length];
  }

  /** How many turns have arrived and not been run yet. */
  get behind(): number {
    return this.queue.length - this.head;
  }

  /** While running forward to where the others are: how far along (0-1). Null when level with them. */
  get catchingUp(): number | null {
    if (!this.catchFrom) return null;
    return this.caught / Math.max(1, this.caught + this.behind);
  }

  // ---- the line ---------------------------------------------------------------------------------

  connect(room: string, name: string): void {
    this.leave();
    this.state = 'connecting';
    this.room = room;
    const ws = new WebSocket(relayAddress(location.href));
    this.ws = ws;
    ws.onopen = () => ws.send(JSON.stringify({ t: 'join', room, name, v: PROTOCOL }));
    ws.onmessage = (e) => {
      if (this.ws !== ws || typeof e.data !== 'string') return;
      let m: Record<string, unknown>;
      try {
        m = JSON.parse(e.data) as Record<string, unknown>;
      } catch {
        return;
      }
      this.onMessage(m);
    };
    const gone = (code: number): void => {
      if (this.ws !== ws) return;
      this.ws = null;
      const was = this.state;
      this.state = 'off';
      this.cb.closed(code === 4000 ? this.lastError || 'refused' : was === 'connecting' ? 'unreachable' : 'lost');
    };
    ws.onclose = (e) => gone(e.code);
    // A line that fails gives an error, and in a browser a close after it: whichever comes first is taken.
    ws.onerror = () => {
      gone(0);
      try {
        ws.close();
      } catch {
        /* never opened */
      }
    };
  }

  private lastError = '';

  leave(): void {
    const ws = this.ws;
    this.ws = null;
    if (ws) {
      ws.onclose = null;
      ws.onerror = null;
      ws.onmessage = null;
      try {
        ws.close();
      } catch {
        /* already gone */
      }
    }
    this.state = 'off';
    this.you = this.host = 0;
    this.players = [];
    this.game = null;
    this.queue = [];
    this.head = 0;
    this.ticksLeft = -1;
    this.turnInHand = -1;
    this.acc = 0;
    this.pending.clear();
    this.cursors.clear();
    this.speed = 1;
    this.paused = false;
    this.desynced = false;
    this.catchFrom = 0;
    this.lastError = '';
  }

  private post(m: Record<string, unknown>): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m));
  }

  private onMessage(m: Record<string, unknown>): void {
    switch (m.t) {
      case 'welcome': {
        this.you = m.you as number;
        this.host = m.host as number;
        this.room = m.room as string;
        this.players = m.players as Player[];
        this.seed = (m.seed as number) || 0;
        this.state = 'lobby';
        this.cb.lobby();
        if (m.started) {
          // The game is under way: every turn so far is to be run, the ones with orders in them as they were given.
          const log = new Map<number, Entry[]>();
          for (const [n, c] of (m.log as [number, Entry[]][]) ?? []) log.set(n, c);
          const last = m.turn as number;
          this.opts = readOpts(m.opts);
          this.start(this.seed);
          for (let n = 0; n <= last; n++) this.queue.push({ n, c: log.get(n) ?? [] });
          this.catchFrom = this.behind > FAR_BEHIND ? this.behind : 0;
          this.caught = 0;
        }
        break;
      }
      case 'players':
        this.host = m.host as number;
        this.players = m.players as Player[];
        for (const id of [...this.cursors.keys()]) if (!this.players.some((p) => p.id === id)) this.cursors.delete(id);
        this.cb.lobby();
        break;
      case 'lobby':
        this.seed = (m.seed as number) || 0;
        this.cb.lobby();
        break;
      case 'started':
        if (this.state !== 'lobby') break;
        this.seed = m.seed as number;
        this.opts = readOpts(m.opts);
        this.start(this.seed);
        break;
      case 'turn':
        if (this.state !== 'playing') break;
        this.queue.push({ n: m.n as number, c: (m.c as Entry[] | undefined) ?? [] });
        if (!this.catchFrom && this.behind > FAR_BEHIND) {
          this.catchFrom = this.behind;
          this.caught = 0;
        }
        break;
      case 'chat':
        this.cb.chat(m.from as number, String(m.name ?? ''), String(m.text ?? ''));
        break;
      case 'cursor':
        this.cursors.set(m.id as number, { x: m.x as number, z: m.z as number, t: performance.now() });
        break;
      case 'mark':
        this.cb.mark(m.id as number, m.x as number, m.y as number, m.z as number);
        break;
      case 'desync':
        if (!this.desynced) {
          this.desynced = true;
          this.cb.desync(m.turn as number);
        }
        break;
      case 'error':
        this.lastError = String(m.code ?? 'refused');
        break;
    }
  }

  private start(seed: number): void {
    this.queue = [];
    this.head = 0;
    this.ticksLeft = -1;
    this.turnInHand = -1;
    this.acc = 0;
    this.speed = 1;
    this.paused = false;
    this.desynced = false;
    this.pending.clear();
    this.state = 'playing';
    this.game = this.cb.begin(seed, this.opts);
  }

  // ---- what a player sends ----------------------------------------------------------------------

  /** The host chooses the island (before the game begins). */
  chooseIsland(seed: number): void {
    if (this.state === 'lobby' && this.isHost) this.post({ t: 'lobby', seed });
  }

  /** The host begins the game for everyone, set up as the host chose. */
  begin(seed: number, opts: GameOpts = {}): void {
    if (this.state === 'lobby' && this.isHost) this.post({ t: 'start', seed, opts: readOpts(opts) });
  }

  /** Give an order. It comes back with the next turn, and is carried out then, by everyone. */
  send(cmd: Command, done?: (r: CmdResult) => void): void {
    if (this.state !== 'playing') {
      done?.(NO_RESULT);
      return;
    }
    const q = this.nextQ++;
    if (done) this.pending.set(q, done);
    this.post({ t: 'cmd', c: { q, c: cmd } });
  }

  say(text: string): void {
    this.post({ t: 'chat', text: text.slice(0, 200) });
  }

  /** Where this player's cursor rests on the world (sent at most ten times a second). */
  cursor(x: number, z: number): void {
    const now = performance.now();
    if (now - this.lastCursor < 100) return;
    this.lastCursor = now;
    this.post({ t: 'cursor', x: Math.round(x * 10) / 10, z: Math.round(z * 10) / 10 });
  }

  mark(x: number, y: number, z: number): void {
    this.post({ t: 'mark', x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10, z: Math.round(z * 10) / 10, k: 'look' });
  }

  // ---- running the turns ------------------------------------------------------------------------

  /** Take up the next turn: carry out its orders, and count out its ticks. */
  private takeTurn(): boolean {
    if (this.head >= this.queue.length) return false;
    const t = this.queue[this.head++];
    if (this.head > 512) {
      this.queue.splice(0, this.head);
      this.head = 0;
    }
    const g = this.game!;
    const old = this.catchFrom > 0;
    if (old) this.caught++;
    for (const [by, env] of t.c) {
      const e = env as { q?: unknown; c?: unknown } | null;
      const cmd = e?.c;
      let r = NO_RESULT;
      // An order that makes no sense is passed over by everyone alike, so the games stay the same.
      if (saneCommand(cmd)) {
        if (cmd.k === 'speed' || cmd.k === 'pause') {
          if (cmd.k === 'speed') {
            this.speed = cmd.s;
            this.paused = false;
          } else this.paused = cmd.on;
          this.cb.pace(this.speed, this.paused, old ? 0 : by);
        } else {
          r = applyCommand(g, cmd);
          if (by !== this.you && !old) this.cb.applied(by, cmd, r);
        }
      }
      // Whoever gave the order hears how it went, whatever became of it.
      if (by === this.you && typeof e?.q === 'number') {
        const done = this.pending.get(e.q);
        this.pending.delete(e.q);
        done?.(r);
      }
    }
    this.turnInHand = t.n;
    this.ticksLeft = this.paused ? 0 : TICKS_PER_TURN * this.speed;
    return true;
  }

  private endTurn(): void {
    const n = this.turnInHand;
    this.ticksLeft = -1;
    // The relay compares fingerprints as text.
    if (n >= 0 && n % HASH_EVERY === 0 && this.game) this.post({ t: 'hash', turn: n, h: String(this.game.checksum()) });
  }

  /**
   * Run what the frame has time for. Level with the others the game runs at its own pace, a turn
   * behind the relay so that a late turn does not show as a stutter; behind them it runs faster,
   * and far behind it runs flat out and silently. Returns how many ticks were run.
   */
  run(dt: number): number {
    if (this.state !== 'playing' || !this.game) return 0;
    const t0 = performance.now();
    const far = this.catchFrom > 0;
    const budget = far ? 30 : 10;
    let ran = 0;
    // The pace: real time, hurried a little for every turn waiting beyond the one that is meant to wait.
    const waiting = this.behind;
    this.acc += (dt * 60 * this.speed) * (waiting > 2 ? 1 + (waiting - 2) * 0.35 : 1);
    if (this.acc > 40) this.acc = 40;
    for (;;) {
      if (this.ticksLeft < 0 && !this.takeTurn()) break;
      if (this.ticksLeft === 0) {
        this.endTurn();
        continue;
      }
      if (!far && this.acc < 1) break;
      this.cb.tick(far);
      this.ticksLeft--;
      this.acc -= 1;
      ran++;
      if ((ran & 3) === 0 && performance.now() - t0 > budget) break;
    }
    if (this.behind === 0 && this.ticksLeft < 0 && this.acc > 2) this.acc = 2;
    if (far && this.behind <= 2) this.catchFrom = 0;
    return ran;
  }

  /** Run every turn that has arrived, however long it takes (for testing, where frames do not come in real time). */
  drain(): number {
    if (this.state !== 'playing' || !this.game) return 0;
    let ran = 0;
    for (;;) {
      if (this.ticksLeft < 0 && !this.takeTurn()) break;
      if (this.ticksLeft === 0) {
        this.endTurn();
        continue;
      }
      this.cb.tick(true);
      this.ticksLeft--;
      ran++;
    }
    this.catchFrom = 0;
    this.acc = 0;
    return ran;
  }

  /** The last turn whose ticks have all been run. */
  get turn(): number {
    return this.ticksLeft < 0 ? this.turnInHand : this.turnInHand - 1;
  }
}
