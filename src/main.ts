import './ui/styles.css';
import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { SaveError, loadGame, saveGame } from './sim/save';
import { CHUNKS } from './sim/terrain';
import { BT, FINAL_NIGHT, MAP, isTimber, MEDAL_NAMES, M_BRIM, M_ORE, M_ROCK, RES_NAME, TICK, type ResKind } from './sim/config';
import { Game, PK_SPARK, type GameOpts } from './sim/game';
import { applyCommand, type CmdResult, type Command } from './sim/commands';
import { NetSession } from './net/session';
import type { Ev } from './sim/world';
import type { Unit } from './sim/units';
import { AudioEngine, ORGAN_BEATS, ORGAN_LEN, type SfxName } from './audio/audio';
import { CameraRig } from './render/camera';
import { Effects, Overlay } from './render/fx';
import { setArtFrame } from './art/kit';
import { PAL } from './art/palette';
import { Stage, type Quality } from './render/stage';
import { TerrainView } from './render/terrainView';
import { PASTIMES, UnitsView } from './render/unitsView';
import { WorldView } from './render/worldView';
import { Controls } from './ui/controls';
import { Hud, type RingItem } from './ui/hud';
import { Minimap } from './ui/minimap';

const $ = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;
const clamp = (v: number, a: number, b: number): number => Math.max(a, Math.min(b, v));

const store = {
  get(key: string, fallback: string): string {
    try {
      return localStorage.getItem(`tidehold.${key}`) ?? fallback;
    } catch {
      return fallback;
    }
  },
  set(key: string, value: string): void {
    try {
      localStorage.setItem(`tidehold.${key}`, value);
    } catch {
      /* private mode: settings just do not persist */
    }
  },
};

interface Session {
  game: Game;
  terrain: TerrainView;
  world: WorldView;
  units: UnitsView;
}

type Mode = 'title' | 'playing' | 'ended';

async function boot(): Promise<void> {
  await RAPIER.init();

  const stage = new Stage($<HTMLCanvasElement>('scene'));
  const overlay = new Overlay($<HTMLCanvasElement>('overlay'));
  const effects = new Effects();
  stage.scene.add(effects.soft.points, effects.glow.points);
  const audio = new AudioEngine();

  let quality = store.get('quality', 'high') as Quality;
  if (quality !== 'low' && quality !== 'medium' && quality !== 'high') quality = 'high';
  stage.setQuality(quality);
  $<HTMLSelectElement>('quality').value = quality;
  $<HTMLSelectElement>('quality2').value = quality;

  let seed = Number(store.get('seed', '')) || 1 + Math.floor(Math.random() * 99999);
  // The kind of game: the nights and their medals, every light on the water, or building only.
  const modeBox = $<HTMLSelectElement>('mode');
  type GameMode = 'tide' | 'lights' | 'build' | 'sandbox';
  const asMode = (v: string): GameMode => (v === 'build' || v === 'sandbox' || v === 'lights' ? v : 'tide');
  modeBox.value = asMode(store.get('mode', 'tide'));
  modeBox.addEventListener('change', () => store.set('mode', modeBox.value));
  const gameMode = (): GameMode => asMode(modeBox.value);
  /** How a game is set up for the mode the title screen says. */
  const modeOpts = (): GameOpts => {
    const m = gameMode();
    return m === 'sandbox' ? { sandbox: true } : m === 'build' ? { peaceful: true } : m === 'lights' ? { goal: 'lights' } : {};
  };
  $<HTMLInputElement>('seed').value = String(seed);

  let mode: Mode = 'title';
  let speed = 1;
  let paused = false;
  let menuOpen = false;
  let showFps = false;
  let acc = 0;
  let time = 0;
  let flameT = 0;
  let endShown = false;
  let howFrom: 'title' | 'pause' = 'title';

  /** A game and what shows it: a new one on island `s`, or one taken up from a save (`from`). */
  function makeSession(s: number, opts: GameOpts = {}, from?: Game): Session {
    const game = from ?? new Game(s, opts);
    const terrain = new TerrainView(game.terrain);
    // All of the land is drawn afresh: a new island marks its own chunks, a hold taken up from a save has none marked.
    for (let i = 0; i < CHUNKS * CHUNKS; i++) game.terrain.dirtyChunks.add(i);
    const world = new WorldView(game);
    const units = new UnitsView(game);
    stage.scene.add(terrain.group, world.group, units.group);
    return { game, terrain, world, units };
  }

  function dropSession(s: Session): void {
    for (const g of [s.terrain.group, s.world.group, s.units.group]) {
      stage.scene.remove(g);
      g.traverse((o) => {
        if (o instanceof THREE.InstancedMesh) o.dispose();
      });
    }
    for (const m of s.terrain.group.children) (m as THREE.Mesh).geometry.dispose();
    s.game.phys.dispose();
  }

  let session = makeSession(seed);
  const rig = new CameraRig(stage, session.game);

  // ---- sound ----------------------------------------------------------------------------------

  let muted = store.get('muted', '0') === '1';
  audio.setMuted(muted);
  audio.setMasterVolume(Number(store.get('vol', '70')) / 100);
  audio.setMusicVolume(Number(store.get('music', '60')) / 100);
  $<HTMLInputElement>('vol-master').value = store.get('vol', '70');
  $<HTMLInputElement>('vol-music').value = store.get('music', '60');
  const unlock = (): void => audio.resume();
  window.addEventListener('pointerdown', unlock);
  window.addEventListener('keydown', unlock);

  function sfxAt(name: SfxName, x: number, z: number, vol = 1, vary = 0.08): void {
    if (mode === 'title') return;
    const dx = x - rig.target.x;
    const dz = z - rig.target.z;
    const d = Math.hypot(dx, dz);
    const range = 26 + rig.dist * 0.95;
    const a = clamp(1 - d / range, 0, 1);
    if (a < 0.03) return;
    const zoom = clamp(1.2 - rig.dist / 150, 0.45, 1);
    const pan = clamp((dx * Math.cos(rig.yaw) - dz * Math.sin(rig.yaw)) / (range * 0.55), -0.9, 0.9);
    audio.play(name, { vol: vol * a * a * zoom, pan, pitch: 1 + (Math.random() - 0.5) * 2 * vary });
  }

  // ---- what the crew has to say about beginning a hold -------------------------------------------------
  /** A mouth organ plays one half of its tune every so often: this many seconds from one half to the next. */
  const ORGAN_EVERY = 6.4;
  const SAY: Record<string, readonly string[]> = {
    sawhorse: ['A sawhorse first!', 'Place a sawhorse!', 'No sawhorse, no planks.'],
    trees: ['Which trees shall we fell?', 'Mark trees to fell. (J)', 'Show us the trees. (J)'],
    felling: ['Timber!', 'The first log is for the sawhorse.'],
    stockpile: ['Now a stockpile! (6)', 'Somewhere to keep things?', 'A stockpile: two planks.'],
    planks: ['Sawing planks for the stockpile.', 'Two planks, coming up.'],
    begun: ['A store at last!', 'Now stone and flax.', 'Mark what else to gather. (J)'],
  };
  let sayGame: Game | null = null;
  let sayT = 0;
  let sayNo = 0;
  let sayWas = '';
  let sayDone = 0;
  /** Now and then one or two of the crew say, in a small bubble, what a new hold needs next. */
  function chatter(g: Game, dt: number): void {
    if (g !== sayGame) {
      sayGame = g;
      sayT = 2.5;
      sayNo = 0;
      sayWas = '';
      sayDone = 0;
      overlay.hush();
    }
    let h: string = g.openingHint();
    // The moment the first stockpile stands they say so, for a little while, and then no more.
    if (!h && sayWas && sayWas !== 'begun' && g.begun) sayDone = 14;
    if (!h && sayDone > 0) {
      sayDone -= dt;
      h = 'begun';
    }
    if (h && h !== sayWas) {
      // What was wanted a moment ago is not what is wanted now: the old advice is not left hanging in the air.
      sayT = Math.min(sayT, 0.6);
      overlay.hush();
    }
    sayWas = h || (sayDone > 0 ? 'begun' : '');
    if (!h) return;
    sayT -= dt;
    if (sayT > 0) return;
    sayT = 2.6 + Math.random() * 1.6;
    if (overlay.speakers >= 2) return;
    // One of those near where the player is looking, who is not already talking.
    let best: Unit | null = null;
    let bestD = 1e9;
    for (const u of g.units) {
      if (!u.alive || u.team !== 0 || u.inside || overlay.speaking(u.id)) continue;
      const d = Math.abs(u.x - rig.target.x) + Math.abs(u.z - rig.target.z) + Math.random() * 14;
      if (d < bestD) {
        bestD = d;
        best = u;
      }
    }
    if (!best || bestD > 60 + rig.dist) return;
    const lines = SAY[h];
    overlay.say(best.id, lines[sayNo++ % lines.length]);
  }

  function shakeAt(x: number, z: number, amount: number): void {
    const d = Math.hypot(x - rig.target.x, z - rig.target.z);
    const k = clamp(1 - d / (30 + rig.dist), 0, 1);
    if (k > 0) stage.addShake(amount * k * clamp(60 / (rig.dist + 20), 0.3, 1));
  }

  function syncMood(): void {
    const g = session.game;
    if (mode === 'title') audio.setMood('menu');
    else if (g.night) audio.setMood('night');
    else if (g.untilNight < 40) audio.setMood('dusk');
    else audio.setMood('day');
  }

  // ---- hosts for the controls and the HUD -----------------------------------------------------

  function setSpeed(s: number): void {
    if (net.active) {
      // In a shared hold the pace is everyone's: it changes for all of them, with the next turn.
      if (s === 0) net.send({ k: 'pause', on: !net.paused });
      else net.send({ k: 'speed', s });
      return;
    }
    if (s === 0) paused = !paused;
    else {
      speed = s;
      paused = false;
    }
    hud.setSpeed(speed, paused);
  }

  /** Give the simulation an order: at once in a game of one, with the next turn in a shared hold. */
  function issue(cmd: Command, done?: (r: CmdResult) => void): void {
    if (net.active) net.send(cmd, done);
    else if (mode !== 'title') {
      const r = applyCommand(session.game, cmd);
      done?.(r);
    }
  }

  /** A ring of sparks where an order went or where someone points, in a colour. */
  function ring(x: number, y: number, z: number, r: number, g: number, b: number, n = 14, speed = 2.2): void {
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      effects.glow.emit(x + Math.cos(a) * 0.15, y + 0.1, z + Math.sin(a) * 0.15, Math.cos(a) * speed, 0.3, Math.sin(a) * speed, r, g, b, 1, 0.2, 0.4, 0, 4, 0);
    }
  }
  const inkOf = (hex: string): [number, number, number] => {
    const v = parseInt(hex.slice(1), 16);
    return [((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255];
  };

  /** Someone points a place out: a tall flare in their colour, their name over it, and a flash on the map. */
  function showMark(x: number, y: number, z: number, color: string, name: string): void {
    const [r, g, b] = inkOf(color);
    ring(x, y, z, r, g, b, 22, 3.2);
    for (let i = 0; i < 10; i++) effects.glow.emit(x, y + 0.2 + i * 0.35, z, 0, 1.6, 0, r, g, b, 1, 0.26, 0.9, 0, 1, 0);
    overlay.text(x, y + 2.2, z, name, color);
    minimap.blip(x, z, color);
    audio.play('select', { vol: 0.7 });
  }

  function toggleMute(): void {
    muted = !muted;
    audio.setMuted(muted);
    store.set('muted', muted ? '1' : '0');
    hud.setMuted(muted);
  }

  function toggleBell(): void {
    issue({ k: 'bell' });
  }

  const host = {
    toolChanged: (): void => hud?.toolChanged(),
    selectionChanged: (): void => hud?.selectionChanged(),
    togglePause: (): void => setSpeed(0),
    stepSpeed: (dir: number): void => {
      const order = [1, 2, 4];
      const i = clamp(order.indexOf(speed) + dir, 0, order.length - 1);
      setSpeed(order[i]);
    },
    toggleBell,
    toggleStores: (): void => hud.toggleStores(),
    togglePanel: (which: 'work' | 'defence'): void => hud.togglePanel(which),
    toggleMute,
    openMenu: (): void => toggleMenu(),
    toggleFps: (): void => {
      showFps = !showFps;
    },
    setCut: (level: number | null): void => {
      stage.setCut(level);
      session.terrain.setCut(level);
      hud?.setCut(level);
    },
    setSpeed,
    sfx: (name: 'click' | 'error' | 'blueprint' | 'select' | 'order'): void => audio.play(name, { vol: name === 'select' ? 0.5 : 0.8 }),
    ping: (x: number, y: number, z: number, kind: 'move' | 'attack' | 'gather'): void => {
      const [r, g, b] = kind === 'attack' ? [1, 0.35, 0.25] : kind === 'gather' ? [0.5, 1, 0.55] : [1, 0.8, 0.4];
      ring(x, y, z, r, g, b);
    },
    issue,
    note: (text: string, kind: 'info' | 'warn' | 'good' | 'bad'): void => hud.note(text, kind),
    pileMenu: (ids: number[], x: number, y: number): void => hud.pileMenu(ids, x, y),
    blockPanel: (id: number, x: number, y: number): void => hud.blockPanel(id, x, y),
    beaconPanel: (x: number, y: number): void => hud.beaconPanel(x, y),
    thingOpen: (): boolean => hud.thingOpen,
    ringMenu: (title: string, items: readonly RingItem[], x: number, y: number, about = 0): void => hud.ringMenu(title, items, x, y, about),
    ringDismissed: (stamp: number): boolean => hud.ringDismissed(stamp),
    mark: (x: number, y: number, z: number): void => {
      if (!net.active) return;
      showMark(x, y, z, net.colorOf(net.you), 'You');
      net.mark(x, y, z);
    },
    openChat: (): void => {
      if (net.active) hud.openChat();
    },
    closePopups: (): boolean => hud.closeSection() || hud.closePileMenu() || hud.closeThing(),
    showSection: (at: number, brief: boolean): void => hud.showSection(at, brief),
    say: (text: string): void => net.say(text),
    lookAt: (x: number, z: number): void => rig.lookAt(x, z, false),
  };

  // ---- sharing the hold -----------------------------------------------------------------------

  /** Where an order of another player went, for the ring that shows it. */
  function whereOf(cmd: Command): [number, number, number] | null {
    const g = session.game;
    if (cmd.k === 'move') return [(cmd.cell % MAP) + 0.5, ((cmd.cell / (MAP * MAP)) | 0) + 0.08, (((cmd.cell / MAP) | 0) % MAP) + 0.5];
    if (cmd.k === 'attack') {
      const u = g.byId.get(cmd.target);
      return u ? [u.x, u.y + 0.2, u.z] : null;
    }
    if (cmd.k === 'gather') {
      const n = g.world.nodes[cmd.node];
      return n ? [n.x + 0.5, n.y + 0.1, n.z + 0.5] : null;
    }
    return null;
  }

  const net: NetSession = new NetSession({
    lobby: () => refreshLobby(),
    begin: (s, opts) => {
      startGame(true, s, opts);
      refreshLobby(); // the list of players moves from the lobby into the game
      return session.game;
    },
    tick: (quiet) => stepOnce(quiet),
    pace: (s, p, by) => {
      const was = paused;
      speed = s;
      paused = p;
      hud.setSpeed(speed, paused);
      if (by && by !== net.you && p !== was) hud.chat(net.nameOf(by), net.colorOf(by), p ? 'paused the game.' : 'set the game going again.');
    },
    applied: (by, cmd, r) => {
      if (!r.n) return;
      const at = whereOf(cmd);
      if (at) {
        const [cr, cg, cb] = inkOf(net.colorOf(by));
        ring(at[0], at[1], at[2], cr, cg, cb);
      }
    },
    chat: (from, name, text) => {
      const color = net.colorOf(from);
      if (mode === 'title') lobbyLine(name, color, text);
      else hud.chat(name, color, text);
    },
    mark: (id, x, y, z) => {
      if (mode !== 'title') showMark(x, y, z, net.colorOf(id), net.nameOf(id));
    },
    desync: () => hud.note('The games have drifted apart. Start a new hold to play on together.', 'bad'),
    closed: (why) => {
      if (mode === 'title') {
        lobbyClosed(why);
        return;
      }
      hud.setPlayers([], 0);
      overlay.pointers = [];
      minimap.pointers = [];
      hud.catchUp(null);
      hud.note('The line to the others is lost. Reload to join again.', 'bad');
    },
  });

  const controls = new Controls($<HTMLCanvasElement>('scene'), stage, rig, session.world, overlay, session.game, host);
  // The HUD needs the controls, and the controls call back into the HUD: `hud` is assigned right after.
  // eslint-disable-next-line prefer-const
  let hud: Hud = new Hud(controls, host, session.game);
  const minimap = new Minimap($<HTMLCanvasElement>('minimap'), stage, rig, session.game);
  hud.setMuted(muted);
  hud.setSpeed(speed, paused);

  // ---- events from the simulation -------------------------------------------------------------

  const STONY = new Set<number>([BT.Stone, BT.Long, BT.Corner, BT.Pillar, BT.Stairs, BT.StairStone, BT.SideStairs, BT.Winder, BT.Furnace, BT.Ward, BT.Relay, BT.Spark, BT.Mend]);
  for (let t = BT.Loop; t <= BT.Bollard; t++) STONY.add(t);
  for (let t = BT.ParapetV; t <= BT.ChannelEnd; t++) STONY.add(t);
  const tintOf = (type: number): THREE.Color => (STONY.has(type) ? PAL.stone : isTimber(type) || type === BT.Gate || type === BT.Door || type === BT.Span ? PAL.wood : PAL.device);
  /** The colour a material's floating number is written in. */
  const RES_INK: Record<ResKind, string> = {
    wood: '#e8c48c', stone: '#d7d9dd', iron: '#c4d2e2', rope: '#e6d6a6', brim: '#f2de5c', parts: '#c9c2e8', gravel: '#bdb6ab', logs: '#c99a6a', ore: '#e08a66', flax: '#a9c2f2',
    halberd: '#c4d2e2', sword: '#c4d2e2', crossbow: '#e8c48c', bow: '#e8c48c', relay: '#bff0e4', sear: '#bff0e4', spark: '#bff0e4', mend: '#bff0e4', kindle: '#bff0e4',
  };

  function onEvent(ev: Ev, quiet = false): void {
    const g = session.game;
    session.world.onEvent(ev);
    // While a shared game is run forward to where the others are, nothing sounds, flashes or is said.
    if (quiet) return;
    hud.onEvent(ev);
    const x = ev.x ?? 0, y = ev.y ?? 0, z = ev.z ?? 0;
    switch (ev.t) {
      case 'bell':
        if (mode !== 'title') audio.play('bell', { vol: 0.9 });
        break;
      case 'loose':
        // Goods set down on the ground.
        if ((ev.a ?? 0) > 0) {
          effects.dust(x + 0.5, y + 0.1, z + 0.5, 3, 0.3, 0.5);
          sfxAt('deposit', x, z, 0.35, 0.2);
        }
        break;
      case 'pickup':
        sfxAt('deposit', x, z, 0.3, 0.25);
        break;
      case 'blockBuilt': {
        const b = ev.block!;
        effects.dust(b.x + 0.5, b.y + 0.2, b.z + 0.5, 4, 0.45, 0.55);
        sfxAt('place', b.x, b.z, 0.7);
        break;
      }
      case 'blockHit': {
        const c = tintOf(ev.block!.type);
        effects.chips(x, y, z, 5, c.r * 0.9, c.g * 0.9, c.b * 0.9, 2.6);
        sfxAt('hitBlock', x, z, 0.7);
        break;
      }
      case 'blockBreak': {
        const c = tintOf(ev.n ?? 1);
        effects.dust(x, y, z, 9, 0.6, 1.0);
        effects.chips(x, y, z, 10, c.r * 0.85, c.g * 0.85, c.b * 0.85, 3.6);
        sfxAt('debrisHit', x, z, 0.9);
        break;
      }
      case 'salvage':
        effects.dust(x, y, z, 5, 0.4, 0.6);
        sfxAt('place', x, z, 0.5, 0.2);
        break;
      case 'beaconHit':
        effects.sparks(x, y, z, 16, 1.0, 0.7, 0.3, 5);
        sfxAt('beaconHit', x, z, 1);
        shakeAt(x, z, 0.25);
        break;
      case 'boulder':
        effects.dust(x, y, z, 14, 0.9, 1.2);
        sfxAt('debrisHit', x, z, 1, 0.15);
        shakeAt(x, z, 0.3);
        break;
      case 'collapse': {
        const n = ev.n ?? 1;
        effects.dust(x, y, z, Math.min(40, 6 + n * 3), 1.2 + Math.min(2, n * 0.1), 1.4);
        sfxAt('collapse', x, z, clamp(0.45 + n * 0.07, 0, 1));
        shakeAt(x, z, clamp(0.15 + n * 0.05, 0, 0.8));
        break;
      }
      case 'explosion':
        effects.blast(x, y, z, ev.n ?? 3);
        sfxAt('explosion', x, z, 1);
        shakeAt(x, z, 1);
        break;
      case 'gather': {
        const k = ev.kind;
        if (k === 'tree') {
          effects.chips(x, y, z, 5, 0.72, 0.56, 0.36, 2.4);
          sfxAt('chop', x, z, 0.75, 0.1);
        } else if (k === 'flax') {
          effects.chips(x, y - 0.35, z, 4, 0.56, 0.64, 0.38, 1.5);
          sfxAt('cut', x, z, 0.7, 0.12);
        } else {
          const ore = k === 'ore', brim = k === 'brim';
          effects.chips(x, y - 0.3, z, 5, brim ? 0.88 : ore ? 0.66 : 0.6, brim ? 0.78 : ore ? 0.42 : 0.61, brim ? 0.24 : ore ? 0.32 : 0.63, 2.8);
          effects.dust(x, y - 0.4, z, 2, 0.3, 0.5);
          sfxAt('mine', x, z, 0.75, 0.1);
        }
        break;
      }
      case 'nodeRemove': {
        const n = ev.node!;
        if (n.kind === 'tree') sfxAt('treeFall', n.x, n.z, 0.9);
        else effects.dust(n.x + 0.5, n.y + 0.3, n.z + 0.5, 8, 0.6, 0.9);
        break;
      }
      case 'dug': {
        // Soil comes out with a shovel, rock and the lodes with a pick.
        const m = ev.n;
        const hard = m === M_ROCK || m === M_ORE || m === M_BRIM;
        effects.dust(x, y + 0.6, z, 6, 0.5, 0.8, hard ? 0.7 : 0.6);
        if (m === M_BRIM) effects.chips(x, y + 0.6, z, 7, 0.9, 0.8, 0.24, 2.6);
        else if (m === M_ORE) effects.chips(x, y + 0.6, z, 7, 0.68, 0.42, 0.3, 2.6);
        else effects.chips(x, y + 0.6, z, 6, hard ? 0.55 : 0.5, hard ? 0.56 : 0.4, hard ? 0.58 : 0.3, 2.6);
        sfxAt(hard ? 'mine' : 'dig', x, z, 0.8, 0.1);
        // What the cell gave: nothing from soil, and from rock the more the deeper it lay.
        if ((ev.a ?? 0) > 0) {
          const kind: ResKind = m === M_BRIM ? 'brim' : m === M_ORE ? 'ore' : 'gravel';
          overlay.text(x, y + 0.9, z, `+${ev.a} ${RES_NAME[kind]}`, RES_INK[kind]);
        }
        break;
      }
      case 'stoneSet':
        // A stockpile full of gravel, set into four long stones.
        overlay.text(x, y + 0.4, z, `+${ev.n ?? 4} stone`, RES_INK.stone);
        effects.dust(x, y, z, 5, 0.5, 0.6, 0.7);
        sfxAt('place', x, z, 0.55, 0.1);
        break;
      case 'rockFall':
        // The ground went from under a boulder: it tips into the hole.
        effects.dust(x, y + 0.2, z, 7, 0.6, 0.9, 0.66);
        sfxAt('mine', x, z, 0.7, 0.1);
        break;
      case 'rockLand': {
        // It struck the bottom - whole (n = 0), or in two or three pieces.
        const pieces = ev.n ?? 0;
        effects.dust(x, y, z, pieces ? 16 : 9, pieces ? 1.0 : 0.6, 1.2, 0.66);
        if (pieces) effects.chips(x, y + 0.2, z, 10, 0.56, 0.56, 0.58, 3.2);
        sfxAt(pieces ? 'collapse' : 'debrisHit', x, z, pieces ? 0.6 : 0.8, 0.12);
        shakeAt(x, z, pieces ? 0.22 : 0.12);
        break;
      }
      case 'treeFall':
        // The trunk goes over away from the cut: dust where it stood, and needles shaken loose along its fall.
        effects.dust(x, y + 0.3, z, 8, 0.7, 0.9);
        for (let i = 1; i <= 4; i++) effects.chips(x + (ev.a ?? 0) * i * 0.9, y + 1.2 + i * 0.5, z + (ev.b ?? 0) * i * 0.9, 3, 0.25, 0.4, 0.22, 1.6);
        break;
      case 'bump':
        // Two of the crew ran into each other, and both went down.
        effects.dust(x, y - 0.4, z, 5, 0.4, 0.6);
        sfxAt('hitUnit', x, z, 0.45, 0.2);
        break;
      case 'fall':
        // Someone landed hard after a fall.
        effects.dust(x, y + 0.1, z, 6, 0.5, 0.7);
        if (ev.a === 1) effects.chips(x, y + 0.3, z, 4, 0.2, 0.12, 0.26, 2.2);
        else effects.chips(x, y + 0.3, z, 3, 0.85, 0.3, 0.25, 1.8);
        sfxAt('debrisHit', x, z, 0.6, 0.15);
        break;
      case 'lampUp':
        // A lamp taken up to be carried to another place.
        effects.sparks(x, y + 0.4, z, 6, 1.0, 0.95, 0.7, 1.6);
        sfxAt('lampOff', x, z, 0.55, 0.05);
        break;
      case 'deposit': {
        const kind = (ev.kind ?? 'stone') as ResKind;
        // (One log is a log.)
        overlay.text(x, y, z, `+${ev.n ?? 1} ${kind === 'logs' && (ev.n ?? 1) === 1 ? 'log' : RES_NAME[kind]}`, RES_INK[kind]);
        sfxAt('deposit', x, z, 0.5, 0.12);
        break;
      }
      case 'work':
        // A beat of work at a workshop: the saw, the loom, the bellows.
        if (ev.n === BT.Sawhorse) {
          effects.chips(x, y - 0.05, z, 3, 0.88, 0.74, 0.52, 1.1);
          sfxAt('saw', x, z, 0.6, 0.12);
        } else if (ev.n === BT.Loom) sfxAt('weave', x, z, 0.5, 0.1);
        else if (ev.n === BT.Bench) {
          effects.sparks(x, y + 0.25, z, 2, 1.0, 0.9, 0.6, 1.2);
          sfxAt('bellows', x, z, 0.45, 0.1);
        } else if (ev.n === BT.Armoury) {
          // The hammer on the iron.
          effects.sparks(x, y - 0.05, z, 4, 1.0, 0.72, 0.36, 1.9);
          sfxAt('anvil', x, z, 0.6, 0.12);
        } else if (ev.n === BT.Bowyer) {
          // Shavings off the stave.
          effects.chips(x, y - 0.1, z, 2, 0.9, 0.8, 0.58, 0.9);
          sfxAt('cut', x, z, 0.4, 0.14);
        } else if (ev.n === BT.Fitter) {
          effects.sparks(x, y, z, 2, 1.0, 0.85, 0.55, 1.1);
          sfxAt('anvil', x, z, 0.3, 0.2);
        } else {
          effects.sparks(x, y + 0.3, z, 3, 1.0, 0.55, 0.2, 1.5);
          effects.smoke(x, y + 0.45, z, 1);
          sfxAt('bellows', x, z, 0.6, 0.08);
        }
        break;
      case 'crafted': {
        const kind = (ev.kind ?? 'wood') as ResKind;
        overlay.text(x, y, z, `+${ev.n ?? 1} ${RES_NAME[kind]}`, RES_INK[kind]);
        if (ev.a === BT.Furnace) {
          effects.sparks(x, y - 0.5, z, 10, 1.0, 0.62, 0.25, 3);
          sfxAt('smelt', x, z, 0.8);
        } else if (ev.a === BT.Bench) {
          effects.sparks(x, y - 0.3, z, 8, 1.0, 0.95, 0.7, 2.4);
          sfxAt('lampOn', x, z, 0.8);
        } else if (ev.a === BT.Armoury || ev.a === BT.Fitter) {
          effects.sparks(x, y - 0.4, z, 6, 1.0, 0.78, 0.42, 2.2);
          sfxAt('anvil', x, z, 0.75, 0.05);
        } else sfxAt('deposit', x, z, 0.45, 0.12);
        break;
      }
      case 'spill':
        // Spoil nobody has room for is tipped out where the carrier stands.
        effects.dust(x, y, z, 4, 0.35, 0.6, 0.5);
        sfxAt('fill', x, z, 0.4, 0.1);
        break;
      case 'vent':
        for (let i = 0; i < 6; i++) effects.smoke(x + (Math.random() - 0.5) * 0.3, y + 0.1 + i * 0.12, z + (Math.random() - 0.5) * 0.3, 1);
        effects.sparks(x, y, z, 8, 1.0, 0.5, 0.25, 2.5);
        sfxAt('vent', x, z, 0.8);
        break;
      case 'mend':
        // Motes of warm light rise off whoever is being mended.
        for (let i = 0; i < 3; i++) {
          effects.glow.emit(x + (Math.random() - 0.5) * 0.4, y - 0.5 + Math.random() * 0.4, z + (Math.random() - 0.5) * 0.4, 0, 0.9, 0, 1.0, 0.78, 0.6, 0.7, 0.12, 0.7, 0, 1, 0);
        }
        sfxAt('mend', x, z, 0.5, 0.1);
        break;
      case 'lamp': {
        const b = ev.block!;
        if (g.time > 1) sfxAt(b.on ? 'lampOn' : 'lampOff', b.x, b.z, 0.6, 0.05);
        if (b.on) effects.sparks(b.x + 0.5, b.y + 1.1, b.z + 0.5, 6, 1.0, 0.95, 0.7, 1.6);
        break;
      }
      case 'cairnLit':
        for (let i = 0; i < 40; i++) {
          const a = (i / 40) * Math.PI * 2;
          effects.glow.emit(x, y - 0.4, z, Math.cos(a) * 3.2, 1.4 + (i % 4) * 0.5, Math.sin(a) * 3.2, 1.0, 0.86, 0.52, 1, 0.24, 1.3, 0, 2, 0);
        }
        effects.sparks(x, y - 0.4, z, 24, 1.0, 0.86, 0.5, 5);
        if (ev.n === 1) {
          // A drowned light burnt clean: the shell that had closed over it cracks off and smokes.
          effects.chips(x, y - 0.9, z, 18, 0.12, 0.17, 0.2, 4);
          effects.smoke(x, y - 0.6, z, 8);
        }
        if (mode !== 'title') audio.play('kindle', { vol: 1 });
        break;
      case 'sear': {
        // A thread of pale light from the ward's lamp to the raider it has caught, and the raider smokes.
        const wx = ev.a ?? x, wy = ev.n ?? y, wz = ev.b ?? z;
        for (let i = 1; i <= 7; i++) {
          const k = i / 8;
          effects.glow.emit(wx + (x - wx) * k, wy + (y - wy) * k, wz + (z - wz) * k, 0, 0.15, 0, 1.0, 0.95, 0.72, 0.5, 0.16, 0.22, 0, 2, 0);
        }
        effects.sparks(x, y, z, 5, 1.0, 0.95, 0.7, 2.2);
        effects.smoke(x, y + 0.2, z, 1);
        sfxAt('sear', x, z, 0.5, 0.15);
        break;
      }
      case 'filled':
        effects.dust(x, y, z, 5, 0.45, 0.8, 0.5);
        sfxAt('fill', x, z, 0.7, 0.1);
        break;
      case 'roofLoose':
        // Nothing holds this roof any more: it says so before it comes down.
        effects.dust(x, y - 0.1, z, 3, 0.3, 0.5, 0.5);
        sfxAt('creak', x, z, 0.7, 0.2);
        break;
      case 'creak':
        effects.dust(x, y - 0.1, z, ev.n ? 5 : 2, 0.3, 0.5, 0.5);
        if (ev.n) effects.chips(x, y - 0.15, z, 3, 0.55, 0.56, 0.58, 1.2);
        if (ev.n || Math.random() < 0.4) sfxAt('creak', x, z, ev.n ? 0.8 : 0.5, 0.2);
        break;
      case 'caveIn': {
        const n = ev.n ?? 2;
        effects.dust(x, y + n * 0.5, z, 22, 1.4, 1.6);
        effects.chips(x, y + n * 0.5, z, 12, 0.55, 0.56, 0.58, 3.2);
        sfxAt('collapse', x, z, 0.9);
        shakeAt(x, z, 0.5);
        break;
      }
      case 'raiderDig':
        // A raider tears a cube out of the ground, to fill its way through a moat.
        effects.dust(x, y + 0.5, z, 7, 0.5, 0.8, 0.6);
        effects.chips(x, y + 0.5, z, 6, 0.5, 0.4, 0.3, 2.6);
        sfxAt('mine', x, z, 0.6, 0.15);
        break;
      case 'raiderFill':
        effects.dust(x, y, z, 8, 0.45, 0.8, 0.55);
        sfxAt('fill', x, z, 0.8, 0.1);
        break;
      case 'fire':
        if (ev.kind === 'spark') {
          effects.sparks(x, y, z, 4, 1.0, 0.95, 0.72, 2);
          sfxAt('spark', x, z, 0.6, 0.12);
          break;
        }
        sfxAt(ev.kind === 'arrow' ? 'arrow' : ev.kind === 'quarrel' ? 'quarrel' : ev.kind === 'ballista' ? 'ballista' : ev.kind === 'catapult' ? 'catapult' : 'lob', x, z, ev.kind === 'arrow' ? 0.6 : ev.kind === 'quarrel' ? 0.7 : 0.9, 0.1);
        break;
      case 'hurt':
        if (ev.a === 1) effects.chips(x, y, z, 4, 0.2, 0.12, 0.26, 2.2);
        else effects.chips(x, y, z, 3, 0.85, 0.3, 0.25, 1.8);
        break;
      case 'melee':
        sfxAt(ev.n === 1 ? 'hitBlock' : 'hitUnit', x, z, 0.6, 0.15);
        break;
      case 'projHit':
        sfxAt('hitUnit', x, z, 0.7, 0.15);
        break;
      case 'projStick':
        effects.dust(x, y, z, 1, 0.1, 0.3);
        break;
      case 'tar':
        effects.sparks(x, y + 0.2, z, 14, 0.35, 1.0, 0.6, 4);
        effects.smoke(x, y + 0.2, z, 6);
        sfxAt('splat', x, z, 0.9);
        break;
      case 'spikes':
        effects.sparks(x, y, z, 6, 0.9, 0.9, 1.0, 3);
        sfxAt('hitUnit', x, z, 0.6, 0.2);
        break;
      case 'splash': {
        const s = ev.n ?? 0.3;
        effects.spray(x, y + 0.05, z, Math.round(6 + s * 14), 2 + s * 4);
        sfxAt('splash', x, z, clamp(0.35 + s, 0, 1), 0.2);
        break;
      }
      case 'spawn': {
        const u = g.byId.get(ev.id ?? 0);
        if (u && u.team === 1) {
          effects.spray(x, g.waterLevel + 0.05, z, 10, 3);
          sfxAt('splash', x, z, 0.5, 0.25);
        }
        break;
      }
      case 'death':
        if (ev.a === 0) {
          sfxAt('unitDown', x, z, 0.9);
          effects.dust(x, y + 0.4, z, 5, 0.3, 0.7);
        } else {
          sfxAt('enemyDown', x, z, 0.8, 0.15);
          effects.smoke(x, y + 0.4, z, 5);
          effects.sparks(x, y + 0.5, z, 6, 0.6, 0.35, 0.9, 3);
        }
        break;
      case 'spirit':
        // One of the crew has fallen: what is left of them rises, pale, and makes for the lamp.
        for (let i = 0; i < 10; i++) effects.glow.emit(x + (Math.random() - 0.5) * 0.5, y + i * 0.12, z + (Math.random() - 0.5) * 0.5, 0, 1.1 + i * 0.16, 0, 0.72, 0.9, 1.0, 1, 0.16, 1.5, 0, 0.3, 0);
        break;
      case 'charged':
        // The beacon has gathered light enough to call one back.
        for (let i = 0; i < 28; i++) {
          const a = (i / 28) * Math.PI * 2;
          effects.glow.emit(x, y, z, Math.cos(a) * 2.2, 0.5, Math.sin(a) * 2.2, 0.78, 0.93, 1.0, 1, 0.2, 1.2, 0, 1.2, 0);
        }
        if (mode !== 'title') sfxAt('lampOn', x, z, 0.9);
        break;
      case 'revived':
        // One of the fallen walks out of the light.
        effects.sparks(x, y + 0.9, z, 22, 0.78, 0.93, 1.0, 3.5);
        for (let i = 0; i < 12; i++) effects.glow.emit(x, y + 0.2 + i * 0.14, z, 0, 0.6, 0, 0.78, 0.93, 1.0, 1, 0.22, 1.1, 0, 0.2, 0);
        sfxAt('arrive', x, z, 0.9);
        break;
      case 'nodeMark': {
        // A tree, a boulder or the like was pointed at (or the order withdrawn).
        const n = ev.node;
        if (n && n.wanted) ring(n.x + 0.5, n.y + 0.1, n.z + 0.5, 0.5, 1, 0.55);
        break;
      }
      case 'dusk':
        if (mode !== 'title') audio.play('horn', { vol: 0.8 });
        break;
      case 'night':
        if (mode !== 'title') audio.play('horn', { vol: 1, pitch: 0.84 });
        break;
      case 'dawn':
        if (mode !== 'title') audio.play('arrive', { vol: 0.9 });
        break;
      case 'founded':
        // The lighthouse stands: the hold begins, and the view comes down to it.
        hud.placing(false);
        rig.setView(-0.6, 0.86, 44);
        rig.home();
        if (mode !== 'title') sfxAt('lampOn', x, z, 0.9);
        break;
      case 'medal':
        // A seventh night held: the medal is shown, and the game goes on (the last one ends it).
        if (mode !== 'title' && (ev.n ?? 0) < MEDAL_NAMES.length) {
          hud.medal(ev.n ?? 1);
          audio.play('victory', { vol: 0.7 });
        }
        break;
    }
  }

  // ---- screens --------------------------------------------------------------------------------

  const screens = ['title-screen', 'how-screen', 'pause-screen', 'end-screen', 'loading'];
  function show(id: string | null): void {
    for (const s of screens) $(s).classList.toggle('hidden', s !== id);
  }

  function toTitle(newSeed?: number): void {
    if (newSeed !== undefined) seed = newSeed;
    dropSession(session);
    session = makeSession(seed);
    rig.setGame(session.game);
    controls.attach(session.game, session.world);
    hud.attach(session.game);
    minimap.attach(session.game);
    mode = 'title';
    menuOpen = false;
    endShown = false;
    paused = false;
    controls.enabled = false;
    // The backdrop's crew go unnamed: their tags would lie over the title.
    overlay.names = false;
    $('load-status').textContent = '';
    $('hud').classList.add('hidden');
    const b = session.game.world.beacon;
    rig.setView(0.7, 0.5, 58, true);
    rig.lookAt(b.x + 2, b.z + 2, true, 62);
    $<HTMLInputElement>('seed').value = String(seed);
    show('title-screen');
    syncMood();
  }

  /** Begin a game: of one, on the island named on the title screen, or shared, on the island the host chose. */
  function startGame(shared = false, sharedSeed = 0, sharedOpts: GameOpts = {}): void {
    const typed = Math.floor(Number($<HTMLInputElement>('seed').value));
    const want = Number.isFinite(typed) && typed > 0 ? typed : seed;
    // The title backdrop has been running; a game always starts from a fresh island.
    seed = shared ? sharedSeed : want;
    if (!shared) {
      net.leave();
      store.set('seed', String(seed));
    }
    hud.closePileMenu();
    hud.closeChat();
    hud.catchUp(null);
    overlay.pointers = [];
    minimap.pointers = [];
    shownPlayers = '';
    if (!shared) hud.setPlayers([], 0);
    $('pause-title').textContent = shared ? 'The hold goes on' : 'Paused';
    $('btn-quit').textContent = shared ? 'Leave the hold' : 'Abandon this island';
    // Build only, or the seven nights: alone it is what the title screen says, together what the host chose.
    // (A game of one begins with choosing where the lighthouse stands; a shared one too, if the host's set-up says so.)
    const opts: GameOpts = shared ? sharedOpts : { ...modeOpts(), choose: true };
    dropSession(session);
    session = makeSession(seed, opts);
    rig.setGame(session.game);
    controls.attach(session.game, session.world);
    hud.attach(session.game);
    minimap.attach(session.game);
    overlay.names = true;
    $('load-status').textContent = '';
    mode = 'playing';
    menuOpen = false;
    endShown = false;
    paused = false;
    speed = 1;
    acc = 0;
    hud.setSpeed(speed, paused);
    controls.enabled = true;
    $('hud').classList.remove('hidden');
    show(null);
    // The island from high up, over the shelf it was made with: a good place for the lighthouse, and not the only one.
    rig.setView(-0.6, session.game.placing ? 0.98 : 0.86, session.game.placing ? 78 : 44);
    rig.home(session.game.placing ? 78 : 46);
    audio.resume();
    syncMood();
    hud.placing(session.game.placing);
  }

  function toggleMenu(): void {
    if (mode !== 'playing') return;
    menuOpen = !menuOpen;
    controls.enabled = !menuOpen;
    // A shared hold is everyone's: it is not saved or swapped for another from one player's menu.
    for (const id of ['btn-save', 'btn-load2']) $(id).classList.toggle('hidden', net.active);
    $('save-status').textContent = '';
    show(menuOpen ? 'pause-screen' : null);
  }

  // ---- save and load: the hold as a file ------------------------------------------------------

  let saving = false;
  /** Write the hold out and hand the file to the browser to download. */
  async function saveToFile(): Promise<void> {
    if (saving || mode === 'title' || net.active) return;
    saving = true;
    const g = session.game;
    const say = $('save-status');
    say.textContent = 'Saving...';
    try {
      const bytes = await saveGame(g, new Date().toISOString());
      const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'application/octet-stream' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = `tidehold-${g.seed}-day${g.day}.tidehold`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 30000);
      say.textContent = `Saved: ${a.download}`;
    } catch (e) {
      console.error(e);
      say.textContent = 'Could not save.';
    }
    saving = false;
  }

  /** Take a hold up from a file the player chose, in place of whatever is on the screen. */
  async function loadFromFile(file: File): Promise<void> {
    const say = (s: string): void => {
      $('save-status').textContent = s;
      $('load-status').textContent = s;
    };
    say('Loading...');
    let game: Game;
    try {
      // (No save comes near this size: anything larger is some other file.)
      if (file.size > 96 * 1024 * 1024) throw new SaveError('Not a Tidehold save.');
      game = await loadGame(new Uint8Array(await file.arrayBuffer()));
    } catch (e) {
      if (!(e instanceof SaveError)) console.error(e);
      say(e instanceof SaveError ? e.message : 'The save is damaged.');
      return;
    }
    say('');
    startLoaded(game);
  }

  function startLoaded(game: Game): void {
    net.leave();
    seed = game.seed;
    store.set('seed', String(seed));
    $<HTMLInputElement>('seed').value = String(seed);
    hud.closePileMenu();
    hud.closeChat();
    hud.catchUp(null);
    overlay.pointers = [];
    minimap.pointers = [];
    shownPlayers = '';
    hud.setPlayers([], 0);
    $('pause-title').textContent = 'Paused';
    $('btn-quit').textContent = 'Abandon this island';
    dropSession(session);
    session = makeSession(seed, {}, game);
    rig.setGame(session.game);
    controls.attach(session.game, session.world);
    hud.attach(session.game);
    minimap.attach(session.game);
    overlay.names = true;
    overlay.hush();
    mode = 'playing';
    menuOpen = false;
    endShown = false;
    paused = false;
    speed = 1;
    acc = 0;
    hud.setSpeed(speed, paused);
    controls.enabled = true;
    controls.setTool({ kind: 'select' });
    $('hud').classList.remove('hidden');
    show(null);
    rig.setView(-0.6, game.placing ? 0.98 : 0.86, game.placing ? 78 : 44);
    rig.home(game.placing ? 78 : 46);
    audio.resume();
    syncMood();
    hud.placing(game.placing);
  }

  const loadFile = $<HTMLInputElement>('load-file');
  loadFile.addEventListener('change', () => {
    const f = loadFile.files?.[0];
    loadFile.value = '';
    if (f) void loadFromFile(f);
  });
  for (const id of ['btn-load', 'btn-load2']) $(id).addEventListener('click', () => loadFile.click());
  $('btn-save').addEventListener('click', () => void saveToFile());

  function showEnd(won: boolean): void {
    const g = session.game;
    endShown = true;
    controls.enabled = false;
    hud.closePileMenu();
    hud.closeChat();
    const lights = g.goal === 'lights';
    $('end-kicker').textContent = lights ? `Day ${g.day}` : `Night ${g.stats.nights}`;
    // Two ways to lose: the beacon is broken, or nobody is left alive to tend it.
    const untended = !won && g.world.beacon.hp > 0;
    const medal = g.medal > 0 ? `${MEDAL_NAMES[g.medal - 1]} medal` : '';
    $('end-title').textContent = won ? (lights ? 'Every light is lit' : 'Gold medal') : untended ? 'No hands left' : 'The light is out';
    $('end-text').textContent = won ? (lights ? 'The water is yours.' : 'You held the tide.') : medal ? `You leave with a ${medal.toLowerCase()}.` : '';
    $('end-medal').className = won && !lights ? 'medal m3' : g.medal > 0 ? `medal m${g.medal}` : 'medal hidden';
    const st = g.stats;
    const rows: [string, string][] = [
      ['Nights held', String(st.nights)],
      ['Lights lit', `${g.lights.lit} / ${g.lights.all}`],
      ['Raiders felled', String(st.kills)],
      ['Blocks set', String(st.built)],
      ['Crew lost', String(st.lost)],
    ];
    $('end-stats').innerHTML = rows.map(([k, v]) => `<div><span>${k}</span><b>${v}</b></div>`).join('');
    const shared = net.active;
    $('btn-end-primary').textContent = won ? 'Stay on' : shared ? 'Leave' : 'Try again';
    $('btn-end-secondary').textContent = shared ? 'Leave' : 'New island';
    $('btn-end-secondary').classList.toggle('hidden', shared && !won);
    show('end-screen');
    audio.play(won ? 'victory' : 'defeat', { vol: 1 });
    mode = 'ended';
  }

  $('btn-start').addEventListener('click', () => startGame());
  $('btn-how').addEventListener('click', () => {
    howFrom = 'title';
    show('how-screen');
  });
  $('btn-how2').addEventListener('click', () => {
    howFrom = 'pause';
    show('how-screen');
  });
  $('btn-how-close').addEventListener('click', () => show(howFrom === 'title' ? 'title-screen' : 'pause-screen'));
  $('btn-reroll').addEventListener('click', () => {
    if (net.state !== 'off' && !net.isHost) return;
    toTitle(1 + Math.floor(Math.random() * 99999));
    net.chooseIsland(seed);
  });
  $<HTMLInputElement>('seed').addEventListener('change', (e) => {
    const v = Math.floor(Number((e.target as HTMLInputElement).value));
    if (Number.isFinite(v) && v > 0 && v !== seed && (net.state === 'off' || net.isHost)) {
      toTitle(v);
      net.chooseIsland(seed);
    } else (e.target as HTMLInputElement).value = String(seed);
  });
  $<HTMLInputElement>('seed').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
  });
  const onQuality = (e: Event): void => {
    quality = (e.target as HTMLSelectElement).value as Quality;
    stage.setQuality(quality);
    store.set('quality', quality);
    $<HTMLSelectElement>('quality').value = quality;
    $<HTMLSelectElement>('quality2').value = quality;
    onResize();
  };
  $('quality').addEventListener('change', onQuality);
  $('quality2').addEventListener('change', onQuality);
  $('btn-resume').addEventListener('click', toggleMenu);
  $('btn-quit').addEventListener('click', () => leaveToTitle());
  $<HTMLInputElement>('vol-master').addEventListener('input', (e) => {
    const v = (e.target as HTMLInputElement).value;
    audio.setMasterVolume(Number(v) / 100);
    store.set('vol', v);
  });
  $<HTMLInputElement>('vol-music').addEventListener('input', (e) => {
    const v = (e.target as HTMLInputElement).value;
    audio.setMusicVolume(Number(v) / 100);
    store.set('music', v);
  });
  $('btn-end-primary').addEventListener('click', () => {
    const g = session.game;
    // Staying on is an order like any other: in a shared hold it holds for everyone.
    if (g.state === 'won') issue({ k: 'endless' });
    else if (net.active) leaveToTitle();
    else startGame();
  });
  $('btn-end-secondary').addEventListener('click', () => {
    if (net.active) leaveToTitle();
    else toTitle(1 + Math.floor(Math.random() * 99999));
  });

  /** Back to the title screen, leaving a shared hold if in one. */
  function leaveToTitle(): void {
    net.leave();
    hud.setPlayers([], 0);
    hud.catchUp(null);
    overlay.pointers = [];
    minimap.pointers = [];
    refreshLobby();
    toTitle();
  }

  // ---- the lobby ------------------------------------------------------------------------------

  const ROOM_OK = /^[A-Za-z0-9_-]{1,24}$/;
  const lobbyEl = $('lobby');
  let shownPlayers = '';

  function lobbyLine(name: string, color: string, text: string): void {
    const box = $('mp-chat');
    const row = document.createElement('div');
    const who = document.createElement('b');
    who.style.color = color;
    who.textContent = name;
    row.append(who, ` ${text}`);
    box.appendChild(row);
    while (box.children.length > 60) box.firstElementChild!.remove();
    box.scrollTop = box.scrollHeight;
  }

  function lobbyStatus(id: 'mp-error' | 'mp-status', text: string, bad = false): void {
    const el = $(id);
    el.textContent = text;
    el.classList.toggle('bad', bad);
  }

  /** Show the lobby as the room stands: who is here, who hosts, which island. */
  function refreshLobby(): void {
    const inRoom = net.state === 'lobby' || net.state === 'playing';
    $('lobby-join').classList.toggle('hidden', inRoom);
    $('lobby-room').classList.toggle('hidden', !inRoom);
    const seedBox = $<HTMLInputElement>('seed');
    seedBox.disabled = inRoom && !net.isHost;
    $<HTMLButtonElement>('btn-reroll').disabled = inRoom && !net.isHost;
    $<HTMLButtonElement>('btn-start').disabled = inRoom;
    // (A save is a hold of one: it is not taken up from inside a shared room.)
    $<HTMLButtonElement>('btn-load').disabled = inRoom;
    const list = net.players.map((p) => ({ id: p.id, name: p.name, color: net.colorOf(p.id) }));
    if (mode !== 'title') {
      const key = list.map((p) => `${p.id}:${p.name}`).join('|');
      if (key !== shownPlayers) {
        // Someone came or went while the game was on.
        if (shownPlayers && net.catchingUp === null) {
          const before = new Map(shownPlayers.split('|').map((s): [number, string] => [Number(s.slice(0, s.indexOf(':'))), s.slice(s.indexOf(':') + 1)]));
          for (const p of list) if (!before.has(p.id)) hud.chat(p.name, p.color, 'has joined the hold.');
          for (const [id, name] of before) if (!list.some((p) => p.id === id)) hud.chat(name, net.colorOf(id), 'has left the hold.');
        }
        shownPlayers = key;
        hud.setPlayers(list.length > 1 ? list : [], net.you);
      }
    }
    if (!inRoom) return;
    $('mp-roomname').textContent = net.room;
    $('mp-players').innerHTML = '';
    for (const p of list) {
      const chip = document.createElement('span');
      chip.className = 'pchip';
      chip.style.setProperty('--c', p.color);
      chip.append(document.createElement('i'), p.name);
      const tag = p.id === net.host ? (p.id === net.you ? 'you, host' : 'host') : p.id === net.you ? 'you' : '';
      if (tag) {
        const em = document.createElement('em');
        em.textContent = tag;
        chip.appendChild(em);
      }
      $('mp-players').appendChild(chip);
    }
    const start = $<HTMLButtonElement>('btn-mp-start');
    start.classList.toggle('hidden', !net.isHost);
    if (net.isHost) {
      lobbyStatus('mp-status', list.length > 1 ? 'Choose the island, then begin. Others can join later.' : 'Waiting for the others. Or begin: they can join later.');
      // A new host (the first one left) keeps the island that was chosen.
      if (net.seed && net.seed !== seed) toTitle(net.seed);
      else if (!net.seed) net.chooseIsland(seed);
    } else {
      lobbyStatus('mp-status', `Waiting for ${net.nameOf(net.host)} to begin.`);
      if (net.seed && net.seed !== seed && mode === 'title') toTitle(net.seed);
    }
  }

  function lobbyClosed(why: string): void {
    refreshLobby();
    const text =
      why === 'full' ? 'That hold is full: ten players is the most.'
      : why === 'version' ? 'A different version than the others play. Reload the page.'
      : why === 'room' || why === 'name' ? 'Names take letters, digits, - and _ only.'
      : why === 'unreachable' ? 'No relay here. Shared play needs npm run dev or npm run host.'
      : 'The line to the hold was lost.';
    lobbyStatus('mp-error', text, true);
  }

  $('btn-together').addEventListener('click', () => {
    const open = lobbyEl.classList.toggle('hidden');
    if (open) return;
    const name = $<HTMLInputElement>('mp-name');
    const room = $<HTMLInputElement>('mp-room');
    if (!name.value) name.value = store.get('name', '');
    if (!room.value) {
      const fromLink = decodeURIComponent(location.hash.slice(1));
      // A hold's name is all that keeps strangers out of it, so the one offered is not to be guessed: eight letters
      // drawn by the browser's own dice, in two groups so that it can still be read out.
      const letters = 'abcdefghjkmnpqrstuvwxyz';
      const dice = crypto.getRandomValues(new Uint32Array(8));
      let code = '';
      for (let i = 0; i < 8; i++) code += (i === 4 ? '-' : '') + letters[dice[i] % letters.length];
      room.value = ROOM_OK.test(fromLink) ? fromLink : code;
    }
    lobbyStatus('mp-error', '');
    (name.value ? room : name).focus();
  });
  $('btn-mp-cancel').addEventListener('click', () => lobbyEl.classList.add('hidden'));
  const join = (): void => {
    const name = $<HTMLInputElement>('mp-name').value.trim().slice(0, 20);
    const room = $<HTMLInputElement>('mp-room').value.trim();
    if (!name) {
      lobbyStatus('mp-error', 'Give yourself a name the others will know you by.', true);
      return;
    }
    if (!ROOM_OK.test(room)) {
      lobbyStatus('mp-error', 'A hold\'s name takes letters, digits, - and _ only, at most 24 of them.', true);
      return;
    }
    store.set('name', name);
    lobbyStatus('mp-error', 'Joining…');
    $('mp-chat').textContent = '';
    history.replaceState(null, '', `#${room}`);
    net.connect(room, name);
  };
  $('btn-mp-join').addEventListener('click', join);
  for (const id of ['mp-name', 'mp-room']) {
    $(id).addEventListener('keydown', (e) => {
      e.stopPropagation();
      if ((e as KeyboardEvent).key === 'Enter') join();
    });
  }
  $('mp-say').addEventListener('keydown', (e) => {
    e.stopPropagation();
    const box = e.target as HTMLInputElement;
    if ((e as KeyboardEvent).key !== 'Enter' || !box.value.trim()) return;
    net.say(box.value.trim());
    box.value = '';
  });
  $('btn-mp-copy').addEventListener('click', () => {
    const link = `${location.origin}${location.pathname}#${net.room}`;
    const told = (): void => lobbyStatus('mp-status', `Copied: ${link}`);
    if (navigator.clipboard) navigator.clipboard.writeText(link).then(told, () => lobbyStatus('mp-status', `The link: ${link}`));
    else lobbyStatus('mp-status', `The link: ${link}`);
  });
  $('btn-mp-start').addEventListener('click', () => net.begin(seed, { ...modeOpts(), choose: true }));
  $('btn-mp-leave').addEventListener('click', () => {
    net.leave();
    refreshLobby();
    lobbyStatus('mp-error', '');
  });
  // Someone who followed an invitation link finds the lobby open.
  if (ROOM_OK.test(decodeURIComponent(location.hash.slice(1)))) $('btn-together').click();

  // ---- size -----------------------------------------------------------------------------------

  function onResize(): void {
    stage.resize();
    overlay.resize(stage.width, stage.height);
    const h = stage.renderer.domElement.height;
    effects.soft.setScale(h, stage.camera.fov);
    effects.glow.setScale(h, stage.camera.fov);
  }
  window.addEventListener('resize', onResize);
  stage.resize(true);
  onResize();

  // ---- the loop -------------------------------------------------------------------------------

  let last = performance.now();
  let fpsAcc = 0;
  let signAcc = 0;
  let fpsN = 0;
  let fpsText = '';
  let simMs = 0;

  /** One tick of the simulation, and whatever it has to show for it. */
  function stepOnce(quiet: boolean): void {
    const g = session.game;
    g.update(TICK);
    const evs = g.world.events;
    if (evs.length) {
      for (let i = 0; i < evs.length; i++) onEvent(evs[i], quiet);
      evs.length = 0;
    }
  }

  let pointerT = 0;

  function frame(now: number): void {
    requestAnimationFrame(frame);
    const dt = Math.min(0.1, Math.max(0, (now - last) / 1000));
    last = now;
    time += dt;
    const shared = net.active && mode !== 'title';
    const running = shared ? !paused : (mode === 'playing' && !paused && !menuOpen) || mode === 'title';

    // Simulation, in fixed steps.
    let simDt = 0;
    if (shared) {
      // A shared hold runs by the relay's turns, the same ticks for everyone; an open menu stops nothing.
      const t0 = performance.now();
      const ran = net.run(dt);
      simDt = Math.min(ran, 12) * TICK;
      if (ran) simMs += ((performance.now() - t0) / ran - simMs) * 0.1;
      hud.catchUp(net.catchingUp);
      pointerT -= dt;
      if (pointerT <= 0) {
        pointerT = 0.1;
        const c = controls.cursorWorld();
        if (c && !menuOpen) net.cursor(c.x, c.z);
        const h = session.game.terrain.h;
        const list: { x: number; y: number; z: number; color: string; name: string }[] = [];
        for (const [id, p] of net.cursors) {
          if (now - p.t > 5000 || id === net.you) continue;
          const cx = clamp(Math.floor(p.x), 0, MAP - 1), cz = clamp(Math.floor(p.z), 0, MAP - 1);
          list.push({ x: p.x, y: h[cz * MAP + cx] + 0.15, z: p.z, color: net.colorOf(id), name: net.nameOf(id) });
        }
        overlay.pointers = list;
        minimap.pointers = list;
      }
    }
    const g = session.game;
    if (shared) {
      /* stepped above */
    } else if (running) {
      const rate = mode === 'title' ? 1 : speed;
      acc += dt * rate;
      const t0 = performance.now();
      let steps = 0;
      while (acc >= TICK && steps < 10) {
        // The title screen is a quiet morning that never ends.
        if (mode === 'title' && g.clock > 70) g.clock = 30;
        g.update(TICK);
        acc -= TICK;
        steps++;
        const evs = g.world.events;
        if (evs.length) {
          for (let i = 0; i < evs.length; i++) onEvent(evs[i]);
          evs.length = 0;
        }
        if (g.state !== 'playing') break;
      }
      if (acc > TICK * 3) acc = 0;
      simDt = steps * TICK;
      simMs += (performance.now() - t0 - simMs) * 0.1;
    } else if (g.world.events.length) {
      // Orders given while paused still show up at once.
      for (const ev of g.world.events) onEvent(ev);
      g.world.events.length = 0;
    }

    if (mode === 'playing' && g.state !== 'playing' && !endShown && net.catchingUp === null) showEnd(g.state === 'won');
    // Someone chose to stay on the rock (in a shared hold, anyone may): the game goes on.
    if (mode === 'ended' && g.state === 'playing') {
      mode = 'playing';
      endShown = false;
      controls.enabled = !menuOpen;
      show(menuOpen ? 'pause-screen' : null);
    }
    if (mode !== 'ended') syncMood();

    // Camera.
    if (mode === 'title') rig.drift(dt, 0.045);
    rig.update(dt);

    // Fires burn: the beacon, the braziers, and raiders caught by daylight.
    flameT -= simDt;
    if (flameT <= 0 && simDt > 0) {
      flameT = 0.07;
      const bc = g.world.beacon;
      const f = bc.hp / bc.maxHp;
      if (g.world.founded && Math.random() < 0.35 + 0.65 * f) {
        effects.glow.emit(bc.x + 2 + (Math.random() - 0.5) * 0.6, bc.y + 9.4, bc.z + 2 + (Math.random() - 0.5) * 0.6, (Math.random() - 0.5) * 0.4, 0.9 + Math.random(), (Math.random() - 0.5) * 0.4, 1, 0.62, 0.22, 0.8, 0.5, 0.7, -0.6, 0.6, -0.5);
      }
      for (const id of g.world.devices) {
        const b = g.world.blocks[id]!;
        if (b.type !== BT.Brazier) continue;
        if (Math.abs(b.x - rig.target.x) + Math.abs(b.z - rig.target.z) > 40 + rig.dist) continue;
        effects.glow.emit(b.x + 0.5 + (Math.random() - 0.5) * 0.16, b.y + 0.95, b.z + 0.5 + (Math.random() - 0.5) * 0.16, (Math.random() - 0.5) * 0.3, 0.8 + Math.random() * 0.7, (Math.random() - 0.5) * 0.3, 1, 0.56, 0.18, 0.85, 0.34, 0.5, -0.5, 0.6, -0.6);
      }
      // A spark leaves a thread of light behind it.
      for (const pr of g.projs) {
        if (pr.kind === PK_SPARK) effects.glow.emit(pr.x, pr.y, pr.z, 0, 0.1, 0, 1.0, 0.95, 0.72, 0.6, 0.14, 0.25, 0, 2, 0);
      }
      // Those sat by the beacon: a wisp from the pipe after each draw, a chip from the knife at each stroke.
      const TAU = Math.PI * 2;
      for (const u of g.units) {
        if (!u.sat || !u.alive || u.team !== 0 || u.seg) continue;
        if (Math.abs(u.x - rig.target.x) + Math.abs(u.z - rig.target.z) > 30 + rig.dist) continue;
        const pastime = u.id % PASTIMES;
        const fx = Math.sin(u.yaw), fz = Math.cos(u.yaw);
        if (pastime === 0) {
          const ph = (time * 0.9 + u.seed * 17) % TAU;
          if (ph > 2.3 && ph < 2.3 + 0.9 * 0.3) effects.soft.emit(u.x + fx * 0.42, u.y + 1.28, u.z + fz * 0.42, fx * 0.12 + (Math.random() - 0.5) * 0.1, 0.3, fz * 0.12 + (Math.random() - 0.5) * 0.1, 0.86, 0.86, 0.9, 0.2 + Math.random() * 0.1, 0.13 + Math.random() * 0.1, 2.4, -0.25, 0.8, 2.2);
        } else if (pastime === 1) {
          // The mouth organ: one half of the tune, a rest, the other half. A small sound for whoever is
          // near, and a note rising from the player at every note of it.
          const at = time + u.seed * ORGAN_EVERY;
          const ph = at % ORGAN_EVERY;
          const was = ph - dt;
          if (ph < ORGAN_LEN + 0.1) {
            if (was < 0) sfxAt(Math.floor(at / ORGAN_EVERY) % 2 === 0 ? 'organA' : 'organB', u.x, u.z, 0.9, 0);
            // (Out in front of the mouth, and to one side or the other: clear of the player's own name.)
            for (const b of ORGAN_BEATS) {
              if (was >= b || ph < b) continue;
              const side = (Math.random() - 0.5) * 0.9;
              overlay.note(u.x + fx * 0.75 + fz * side, u.y + 1.05, u.z + fz * 0.75 - fx * side);
            }
          }
        } else if (pastime === 2) {
          const ph = (time * 6.5 + u.seed * 9) % TAU;
          if (ph < 6.5 * 0.075) effects.chips(u.x + fx * 0.4, u.y + 0.66, u.z + fz * 0.4, 1, 0.86, 0.72, 0.52, 0.7);
        }
      }
      chatter(g, dt);
      for (const u of g.units) {
        if (!u.burn || !u.alive) continue;
        effects.smoke(u.x, u.y + 0.5, u.z, 1);
        effects.glow.emit(u.x, u.y + 0.5, u.z, (Math.random() - 0.5) * 0.8, 1 + Math.random(), (Math.random() - 0.5) * 0.8, 1, 0.7, 0.3, 0.8, 0.3, 0.4, -0.5, 0.5, 0);
      }
    }

    // Views.
    controls.update(dt);
    session.terrain.update();
    session.world.hotArea = mode === 'title' ? 0 : hud.hotArea;
    session.world.update(simDt, time, rig.target);
    // Of what stands all over the island, only what is in sight is drawn.
    const sight = stage.sight();
    session.world.cull(sight.view, sight.shadow, sight.eye, sight.moved);
    session.units.update(time, controls.selected, controls.hoverUnit);
    // Wind and self-lit parts: lights show more as the day goes.
    setArtFrame(time, 1 + 0.8 * g.darkness);
    effects.update(running ? dt : 0, g.darkness);
    stage.updateEnvironment(g, running ? dt : 0);
    stage.render(dt);
    // Where work stands still for want of something: a sign on the place, looked for twice a second.
    signAcc += dt;
    if (signAcc > 0.5) {
      signAcc = 0;
      if (mode === 'title') overlay.places.length = 0;
      else g.placeSigns(overlay.places);
    }
    overlay.draw(g, stage.camera, mode === 'title' ? EMPTY : controls.selected, running ? dt : 0, time);

    // HUD.
    fpsAcc += dt;
    fpsN++;
    if (fpsAcc >= 0.5) {
      const info = stage.renderer.info.render;
      fpsText = `${Math.round(fpsN / fpsAcc)} fps  sim ${simMs.toFixed(2)} ms\n${info.calls} draws  ${(info.triangles / 1000).toFixed(0)}k tris\n${g.phys.bodyCount} bodies  ${g.units.length} units`;
      fpsAcc = 0;
      fpsN = 0;
    }
    if (mode !== 'title') {
      hud.update(dt, showFps ? fpsText : null);
      minimap.update(dt);
    }
    audio.update(dt);
  }

  // Debug handle for the console.
  (window as unknown as Record<string, unknown>).tidehold = {
    get game(): Game {
      return session.game;
    },
    stage, rig, controls, audio, effects,
    start: () => startGame(),
    title: toTitle,
    setSpeed,
    net,
    issue,
    /** Run every turn of a shared game that has arrived (for testing, where frames do not come in real time). */
    drain: (): number => net.drain(),
    /** Where a world point is on screen, in CSS pixels (for testing). */
    screenOf(x: number, y: number, z: number): { x: number; y: number; front: boolean } {
      const o = { x: 0, y: 0 };
      const front = overlay.project(stage.camera, x, y, z, o);
      return { x: Math.round(o.x), y: Math.round(o.y), front };
    },
    /** Run the simulation ahead by some seconds at once (for testing). */
    advance(seconds: number): number {
      // Not in a shared hold: there the relay's turns alone move the game, or it would no longer be the others' game.
      if (net.active) return 0;
      const g = session.game;
      const steps = Math.round(seconds / TICK);
      const t0 = performance.now();
      for (let i = 0; i < steps && g.state === 'playing'; i++) stepOnce(false);
      return performance.now() - t0;
    },
    get mode(): Mode {
      return mode;
    },
    /** The hold as the bytes of a save file, and a hold taken up from such bytes (for testing, without a download). */
    save: (): Promise<Uint8Array> => saveGame(session.game, 'test'),
    load: async (bytes: Uint8Array): Promise<void> => startLoaded(await loadGame(bytes)),
    FINAL_NIGHT, MAP,
  };

  toTitle();
  requestAnimationFrame((t) => {
    last = t;
    frame(t);
  });
}

const EMPTY: ReadonlySet<number> = new Set<number>();

boot().catch((err) => {
  console.error(err);
  const el = document.getElementById('loading');
  if (el) {
    el.classList.remove('hidden');
    el.innerHTML = `<div class="loading-text">Tidehold could not start: ${String((err as Error)?.message ?? err)}</div>`;
  }
});
