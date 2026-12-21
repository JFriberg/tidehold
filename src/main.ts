import './ui/styles.css';
import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { BT, FINAL_NIGHT, MAP, M_BRIM, M_ORE, M_ROCK, RES_NAME, TICK, type ResKind } from './sim/config';
import { Game, PK_SPARK } from './sim/game';
import type { Ev } from './sim/world';
import { AudioEngine, type SfxName } from './audio/audio';
import { CameraRig } from './render/camera';
import { Effects, Overlay } from './render/fx';
import { setArtFrame } from './art/kit';
import { PAL } from './art/palette';
import { Stage, type Quality } from './render/stage';
import { TerrainView } from './render/terrainView';
import { UnitsView } from './render/unitsView';
import { WorldView } from './render/worldView';
import { Controls } from './ui/controls';
import { Hud } from './ui/hud';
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

  function makeSession(s: number): Session {
    const game = new Game(s);
    const terrain = new TerrainView(game.terrain);
    for (let i = 0; i < 36; i++) game.terrain.dirtyChunks.add(i);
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
    if (s === 0) paused = !paused;
    else {
      speed = s;
      paused = false;
    }
    hud.setSpeed(speed, paused);
  }

  function toggleMute(): void {
    muted = !muted;
    audio.setMuted(muted);
    store.set('muted', muted ? '1' : '0');
    hud.setMuted(muted);
  }

  function toggleBell(): void {
    const g = session.game;
    g.bell = !g.bell;
    audio.play('bell', { vol: 0.9 });
    g.note(g.bell ? 'The bell rings: everyone to the beacon!' : 'All clear. Back to work.', g.bell ? 'warn' : 'info');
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
      for (let i = 0; i < 14; i++) {
        const a = (i / 14) * Math.PI * 2;
        effects.glow.emit(x + Math.cos(a) * 0.15, y + 0.1, z + Math.sin(a) * 0.15, Math.cos(a) * 2.2, 0.3, Math.sin(a) * 2.2, r, g, b, 1, 0.2, 0.4, 0, 4, 0);
      }
    },
  };

  const controls = new Controls($<HTMLCanvasElement>('scene'), stage, rig, session.world, overlay, session.game, host);
  // The HUD needs the controls, and the controls call back into the HUD: `hud` is assigned right after.
  // eslint-disable-next-line prefer-const
  let hud: Hud = new Hud(controls, host, session.game);
  const minimap = new Minimap($<HTMLCanvasElement>('minimap'), stage, rig, session.game);
  hud.setMuted(muted);
  hud.setSpeed(speed, paused);

  // ---- events from the simulation -------------------------------------------------------------

  const STONY = new Set<number>([BT.Stone, BT.Stairs, BT.Furnace, BT.Ward, BT.Relay, BT.Spark, BT.Mend]);
  const tintOf = (type: number): THREE.Color => (STONY.has(type) ? PAL.stone : type === BT.Wood || type === BT.Gate || type === BT.Span ? PAL.wood : PAL.device);
  /** The colour a material's floating number is written in. */
  const RES_INK: Record<ResKind, string> = {
    wood: '#e8c48c', stone: '#d7d9dd', iron: '#c4d2e2', rope: '#e6d6a6', brim: '#f2de5c', glass: '#fff3c0', earth: '#b89474', logs: '#c99a6a', ore: '#e08a66', flax: '#a9c2f2',
  };

  function onEvent(ev: Ev): void {
    const g = session.game;
    session.world.onEvent(ev);
    hud.onEvent(ev);
    const x = ev.x ?? 0, y = ev.y ?? 0, z = ev.z ?? 0;
    switch (ev.t) {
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
        break;
      }
      case 'deposit': {
        const kind = (ev.kind ?? 'stone') as ResKind;
        overlay.text(x, y, z, `+${ev.n ?? 1} ${RES_NAME[kind]}`, RES_INK[kind]);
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
        } else sfxAt('deposit', x, z, 0.45, 0.12);
        break;
      }
      case 'spill':
        // Earth nobody has room for is tipped out where the carrier stands.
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
      case 'fire':
        if (ev.kind === 'spark') {
          effects.sparks(x, y, z, 4, 1.0, 0.95, 0.72, 2);
          sfxAt('spark', x, z, 0.6, 0.12);
          break;
        }
        sfxAt(ev.kind === 'arrow' ? 'arrow' : ev.kind === 'ballista' ? 'ballista' : ev.kind === 'catapult' ? 'catapult' : 'lob', x, z, ev.kind === 'arrow' ? 0.6 : 0.9, 0.1);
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
      case 'dusk':
        if (mode !== 'title') audio.play('horn', { vol: 0.8 });
        break;
      case 'night':
        if (mode !== 'title') audio.play('horn', { vol: 1, pitch: 0.84 });
        break;
      case 'dawn':
        if (mode !== 'title') audio.play('arrive', { vol: 0.9 });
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
    $('hud').classList.add('hidden');
    const b = session.game.world.beacon;
    rig.setView(0.7, 0.5, 58, true);
    rig.lookAt(b.x + 1, b.z + 1, true, 58);
    $<HTMLInputElement>('seed').value = String(seed);
    show('title-screen');
    syncMood();
  }

  function startGame(): void {
    const typed = Math.floor(Number($<HTMLInputElement>('seed').value));
    const want = Number.isFinite(typed) && typed > 0 ? typed : seed;
    // The title backdrop has been running; a game always starts from a fresh island.
    seed = want;
    store.set('seed', String(seed));
    dropSession(session);
    session = makeSession(seed);
    rig.setGame(session.game);
    controls.attach(session.game, session.world);
    hud.attach(session.game);
    minimap.attach(session.game);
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
    rig.setView(-0.6, 0.86, 44);
    rig.home();
    audio.resume();
    syncMood();
    const g = session.game;
    g.note('Your crew is already felling trees, sawing planks and breaking stone. Night is a few minutes off.', 'info');
    g.note('Press 1 and drag a stone wall around the beacon. Three high keeps raiders out; they cannot climb masonry. Leave room for a gate (4) so your own crew can pass.', 'info');
    g.note('Stone comes out of the ground: press G and drag over a patch to quarry it. Soil gives earth, the rock under it stone.', 'info');
  }

  function toggleMenu(): void {
    if (mode !== 'playing') return;
    menuOpen = !menuOpen;
    controls.enabled = !menuOpen;
    show(menuOpen ? 'pause-screen' : null);
  }

  function showEnd(won: boolean): void {
    const g = session.game;
    endShown = true;
    controls.enabled = false;
    $('end-kicker').textContent = won ? 'The seventh dawn' : `Night ${g.day}`;
    // Two ways to lose: the beacon is broken, or nobody is left alive to tend it.
    const untended = !won && g.world.beacon.hp > 0;
    $('end-title').textContent = won ? 'The fleet has come' : untended ? 'No one left to tend it' : 'The fire is out';
    $('end-text').textContent = won
      ? 'Sails on the morning water. They found the rock because the beacon never went dark. You held the tide.'
      : untended
        ? 'The beacon still stands, but every hand that fed it is gone. By morning it will burn down to nothing.'
        : 'Without the light there is nothing here for a ship to find. The sea keeps the rock.';
    const st = g.stats;
    const rows: [string, string][] = [
      ['Nights held', String(st.nights)],
      ['Raiders felled', String(st.kills)],
      ['Blocks set', String(st.built)],
      ['Blocks lost to collapse', String(st.collapsed)],
      ['Crew lost', String(st.lost)],
    ];
    $('end-stats').innerHTML = rows.map(([k, v]) => `<div><span>${k}</span><b>${v}</b></div>`).join('');
    $('btn-end-primary').textContent = won ? 'Stay on the rock' : 'Try this island again';
    $('btn-end-secondary').textContent = won ? 'A new island' : 'Another island';
    show('end-screen');
    audio.play(won ? 'victory' : 'defeat', { vol: 1 });
    mode = 'ended';
  }

  $('btn-start').addEventListener('click', startGame);
  $('btn-how').addEventListener('click', () => {
    howFrom = 'title';
    show('how-screen');
  });
  $('btn-how2').addEventListener('click', () => {
    howFrom = 'pause';
    show('how-screen');
  });
  $('btn-how-close').addEventListener('click', () => show(howFrom === 'title' ? 'title-screen' : 'pause-screen'));
  $('btn-reroll').addEventListener('click', () => toTitle(1 + Math.floor(Math.random() * 99999)));
  $<HTMLInputElement>('seed').addEventListener('change', (e) => {
    const v = Math.floor(Number((e.target as HTMLInputElement).value));
    if (Number.isFinite(v) && v > 0 && v !== seed) toTitle(v);
    else (e.target as HTMLInputElement).value = String(seed);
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
  $('btn-quit').addEventListener('click', () => toTitle());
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
    if (g.state === 'won') {
      g.continueEndless();
      mode = 'playing';
      endShown = false;
      controls.enabled = true;
      show(null);
    } else {
      startGame();
    }
  });
  $('btn-end-secondary').addEventListener('click', () => toTitle(1 + Math.floor(Math.random() * 99999)));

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
  let fpsN = 0;
  let fpsText = '';
  let simMs = 0;

  function frame(now: number): void {
    requestAnimationFrame(frame);
    const dt = Math.min(0.1, Math.max(0, (now - last) / 1000));
    last = now;
    time += dt;
    const g = session.game;
    const running = (mode === 'playing' && !paused && !menuOpen) || mode === 'title';

    // Simulation, in fixed steps.
    let simDt = 0;
    if (running) {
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

    if (mode === 'playing' && g.state !== 'playing' && !endShown) showEnd(g.state === 'won');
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
      if (Math.random() < 0.35 + 0.65 * f) {
        effects.glow.emit(bc.x + 1 + (Math.random() - 0.5) * 0.3, bc.y + 4.7, bc.z + 1 + (Math.random() - 0.5) * 0.3, (Math.random() - 0.5) * 0.4, 0.9 + Math.random(), (Math.random() - 0.5) * 0.4, 1, 0.62, 0.22, 0.8, 0.5, 0.7, -0.6, 0.6, -0.5);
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
      for (const u of g.units) {
        if (!u.burn || !u.alive) continue;
        effects.smoke(u.x, u.y + 0.5, u.z, 1);
        effects.glow.emit(u.x, u.y + 0.5, u.z, (Math.random() - 0.5) * 0.8, 1 + Math.random(), (Math.random() - 0.5) * 0.8, 1, 0.7, 0.3, 0.8, 0.3, 0.4, -0.5, 0.5, 0);
      }
    }

    // Views.
    controls.update(dt);
    session.terrain.update();
    session.world.update(simDt, time, rig.target);
    session.units.update(time, controls.selected, controls.hoverUnit);
    // Wind and self-lit parts: lights show more as the day goes.
    setArtFrame(time, 1 + 0.8 * g.darkness);
    effects.update(running ? dt : 0, g.darkness);
    stage.updateEnvironment(g, running ? dt : 0);
    stage.render(dt);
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
    start: startGame,
    title: toTitle,
    setSpeed,
    /** Where a world point is on screen, in CSS pixels (for testing). */
    screenOf(x: number, y: number, z: number): { x: number; y: number; front: boolean } {
      const o = { x: 0, y: 0 };
      const front = overlay.project(stage.camera, x, y, z, o);
      return { x: Math.round(o.x), y: Math.round(o.y), front };
    },
    /** Run the simulation ahead by some seconds at once (for testing). */
    advance(seconds: number): number {
      const g = session.game;
      const steps = Math.round(seconds / TICK);
      const t0 = performance.now();
      for (let i = 0; i < steps && g.state === 'playing'; i++) {
        g.update(TICK);
        const evs = g.world.events;
        for (let k = 0; k < evs.length; k++) onEvent(evs[k]);
        evs.length = 0;
      }
      return performance.now() - t0;
    },
    get mode(): Mode {
      return mode;
    },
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
