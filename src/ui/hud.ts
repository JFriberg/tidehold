import { ALL_RES, BLOCKS, BT, BUILD_CATS, catOf, DIG_DEPTH, FIGHTERS, FINAL_NIGHT, FURNACE, LAMP_ITEMS, LIMITED, LIMIT_MAX, LOAD, NIGHT_LEN, ORDERS_MOST, PILE_CAPS, RECIPES, RES_NAME, ROLES, WEAPONS, WEAPON_OF, GATHERED, MAX_WORKERS, JOB_BUILD, JOB_CRAFT, JOB_IDLE, costText, isBench, isFighter, recipeFor, resText, type Fighter, type ResKind, type Role, type WorkTool } from '../sim/config';
import type { Game } from '../sim/game';
import type { Ev } from '../sim/world';
import { type Unit, fights } from '../sim/units';
import { TRADE as ROLE_COLOR } from '../art/palette';
import type { CmdResult, Command } from '../sim/commands';
import { BUILD_KEYS, MAX_HEIGHT, PILE_KINDS, toolOfWork, workOf, type Controls } from './controls';
import { Thumbs } from './thumbs';

export interface HudHost {
  setSpeed(s: number): void;
  toggleMute(): void;
  openMenu(): void;
  toggleBell(): void;
  sfx(name: 'click' | 'error'): void;
  /** Give an order (see ControlHost.issue). */
  issue(cmd: Command, done?: (r: CmdResult) => void): void;
  /** Say something to the other players. */
  say(text: string): void;
  /** Turn the camera to a place on the ground. */
  lookAt(x: number, z: number): void;
}

/** Someone sharing the hold, as the HUD lists them. */
export interface HudPlayer {
  id: number;
  name: string;
  color: string;
}

const $ = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;

const ROLE_LABEL: Record<Role, string> = {
  builder: 'Builders', woodcutter: 'Woodcutters', forager: 'Foragers', quarrier: 'Quarriers', miner: 'Miners', crafter: 'Crafters', halberdier: 'Halberdiers', knight: 'Knights', arbalist: 'Arbalists', archer: 'Archers',
};
const ROLE_ONE: Record<Role, string> = {
  builder: 'Builder', woodcutter: 'Woodcutter', forager: 'Forager', quarrier: 'Quarrier', miner: 'Miner', crafter: 'Crafter', halberdier: 'Halberdier', knight: 'Knight', arbalist: 'Arbalist', archer: 'Archer',
};
const ROLE_TIP: Record<Role, string> = {
  builder: 'Build and carry: set blocks, take things down, fetch what lies loose and what you point at, and carry it all to the stores.',
  woodcutter: 'Felling trees in a gather area.',
  forager: 'Cutting flax in a gather area.',
  quarrier: 'Digging marked ground, or breaking boulders in a gather area.',
  miner: 'Working a mine, or the outcrops and vents in a gather area.',
  crafter: 'Work the sawhorse, the loom and the benches, and keep the furnace fed: logs into planks, flax into rope, and whatever you have asked a bench to make. The furnace smelts by itself.',
  halberdier: `Fight hand to hand with a long reach, and hold a post. Each fetches a halberd and a helm from a weapon rack; until a rack has one they build and carry. Made at the armourer's bench: ${costText(recipeFor('halberd')!.r.in)}.`,
  knight: `Shield, sword and full helm: slow to bring down, and the shield turns part of every blow. Each fetches theirs from a weapon rack; until a rack has one they build and carry. Made at the armourer's bench: ${costText(recipeFor('sword')!.r.in)}.`,
  arbalist: `Shoot a crossbow: slower than a bow, but it hits harder and carries farther. Each fetches one from a weapon rack; until a rack has one they build and carry. Made at the armourer's bench: ${costText(recipeFor('crossbow')!.r.in)}.`,
  archer: `Shoot from a distance, farther from up high. Each fetches a bow and quiver from a weapon rack; until a rack has one they build and carry. Made at the bowyer's bench: ${costText(recipeFor('bow')!.r.in)}.`,
};
/** The standing work in the Work panel, top to bottom: the two jobs every hold has, and the watch. */
const WORK_ROWS: readonly { key: 'build' | 'craft' | Fighter; icon: Role; label: string; tip: string }[] = [
  { key: 'build', icon: 'builder', label: 'Build & carry', tip: `Build & carry|${ROLE_TIP.builder} The number on the right is the most hands this may have; the one before it, how many it has now.` },
  { key: 'craft', icon: 'crafter', label: 'Workshops', tip: `Workshops|${ROLE_TIP.crafter} The number on the right is the most hands the workshops may have.` },
  ...FIGHTERS.map((f) => ({ key: f, icon: f as Role, label: ROLE_LABEL[f], tip: `${ROLE_LABEL[f]}|${ROLE_TIP[f]}` })),
];
/** The tools that mark out work: the ninth section of the menu. */
const WORK_TOOL: Record<WorkTool, { icon: string; label: string; key: string; tip: string }> = {
  area: { icon: 'i-area', label: 'Gather', key: 'J', tip: 'Gather area|Drag out an area on the ground, choose what is gathered there - logs, flax, gravel, ore, brimglass, in any mix - and the most hands it may have. Nothing is gathered anywhere else.' },
  dig: { icon: 'i-dig', label: 'Dig', key: 'G', tip: `Dig|Lower the ground: quarries, ditches, pits. The depth counts from the highest ground you drag over and nothing is dug below that level, so the floor comes out even; a pit with no way to walk out gets a ladder at its edge. Soil gives nothing; every cube of rock is one load of ${LOAD} gravel, ore or brimglass, and the digger carries it to a stockpile and comes back. A tree on dug ground goes over, a boulder falls in and may break. Each drag is a place of work of its own, with as many hands as you give it.` },
  mine: { icon: 'i-tunnel', label: 'Mine', key: 'U', tip: `Mine|Go into the ground for what is in it. Point at a bank or a pit wall and drag into it for a drift, or drag across open ground to cut a way down; R / F slope it. Shift-drag from a wall opens a gallery, a level room. Every cube of rock is a load of ${LOAD}; the lodes of ore and brimglass lie in clusters, thicker the deeper it goes. Away from the shore a mine may go below the tide line. C cuts the view open so you can see inside.` },
  fill: { icon: 'i-fill', label: 'Fill', key: 'T', tip: `Fill|${BLOCKS[BT.Earth].desc} Drag over the ground; drag again to go higher.|Costs nothing` },
  level: { icon: 'i-level', label: 'Level', key: 'L', tip: 'Level|Flatten ground. Drag over it: all of it is brought to the height of the cell the drag starts on - dug down where it stands higher, filled up with spoil where it lies lower. A tree or a boulder on ground that is dug comes down.' },
};
const AREA_ICON: Record<string, string> = { gather: 'i-area', dig: 'i-dig', mine: 'i-tunnel', fill: 'i-fill', level: 'i-level' };
const AREA_TIP: Record<string, string> = {
  gather: 'A gather area. The switches under it say what is gathered here: logs, flax, gravel, ore, brimglass. Click its name to look at it.',
  dig: 'Ground marked to be dug. It closes by itself when the digging is done.',
  mine: 'A mine. It closes by itself when all of it is dug out.',
  fill: 'Ground to be filled with earth. It closes by itself when it is filled.',
  level: 'Ground to be levelled. It closes by itself when it is level.',
};
/** The stores panel, top to bottom: each raw thing above what is made of it, then the weapons, then the lamps. */
const STORE_ROWS: readonly ResKind[] = ['logs', 'wood', 'gravel', 'stone', 'ore', 'brim', 'iron', 'parts', 'flax', 'rope', 'halberd', 'sword', 'crossbow', 'bow', 'relay', 'sear', 'spark', 'mend', 'kindle'];
/** How much one press of a stepper changes what is enough: a stack of it, or one weapon. */
const limitStep = (k: ResKind): number => (WEAPONS.includes(k) ? 1 : PILE_CAPS[k]);
const TOOL_ICON: Record<number, string> = {
  [BT.Stone]: 'i-b-stone', [BT.Wood]: 'i-b-wood', [BT.Stairs]: 'i-b-stairs', [BT.Gate]: 'i-b-gate', [BT.Depot]: 'i-b-depot',
  [BT.Corner]: 'i-b-corner', [BT.Pillar]: 'i-b-pillar', [BT.Winder]: 'i-b-winder', [BT.Long]: 'i-b-long', [BT.Rack]: 'i-b-rack',
  [BT.Sawhorse]: 'i-b-sawhorse', [BT.Loom]: 'i-b-loom', [BT.Furnace]: 'i-b-furnace', [BT.Ballista]: 'i-b-ballista',
  [BT.Catapult]: 'i-b-catapult', [BT.Keg]: 'i-b-keg', [BT.Spikes]: 'i-b-spikes', [BT.Brazier]: 'i-b-brazier', [BT.Ward]: 'i-b-ward',
  [BT.Span]: 'i-b-span', [BT.Bench]: 'i-b-bench', [BT.Relay]: 'i-b-relay', [BT.Spark]: 'i-b-spark', [BT.Mend]: 'i-b-mend', [BT.Kindler]: 'i-b-kindler',
  [BT.Armoury]: 'i-b-bench', [BT.Bowyer]: 'i-b-bench', [BT.Fitter]: 'i-b-bench', [BT.Door]: 'i-b-gate', [BT.IronGate]: 'i-b-gate', [BT.LongStairs]: 'i-b-stairs',
};
/** One choice on a ring. `off` says why it cannot be chosen now; it is then shown but does nothing. */
export interface RingItem {
  icon: string;
  label: string;
  act: () => void;
  on?: boolean;
  off?: string;
  /** On the outer ring. */
  far?: boolean;
  /** In the middle. */
  mid?: boolean;
}
/** The picture that stands for each kind of thing a store can hold. */
export const RES_ICON: Record<ResKind, string> = {
  wood: 'i-wood', logs: 'i-logs', stone: 'i-stone', gravel: 'i-gravel', ore: 'i-ore', iron: 'i-iron', flax: 'i-flax', rope: 'i-rope', brim: 'i-brim', parts: 'i-parts',
  halberd: 'i-halberd', sword: 'i-blade', crossbow: 'i-crossbow', bow: 'i-bow', relay: 'i-b-relay', sear: 'i-b-ward', spark: 'i-b-spark', mend: 'i-b-mend', kindle: 'i-b-kindler',
};
const TOOL_LABEL: Record<number, string> = {
  [BT.Stone]: 'Stone', [BT.Wood]: 'Timber', [BT.Stairs]: 'Stairs', [BT.Gate]: 'Gate', [BT.Depot]: 'Stockpile',
  [BT.Corner]: 'Rounded', [BT.Pillar]: 'Pillar', [BT.Winder]: 'Winder', [BT.Long]: 'Long', [BT.Rack]: 'Rack',
  [BT.Sawhorse]: 'Sawhorse', [BT.Loom]: 'Loom', [BT.Furnace]: 'Furnace', [BT.Ballista]: 'Ballista',
  [BT.Catapult]: 'Catapult', [BT.Keg]: 'Keg', [BT.Spikes]: 'Spikes', [BT.Brazier]: 'Brazier', [BT.Ward]: 'Sear',
  [BT.Span]: 'Bridge', [BT.Bench]: 'Lamp bench', [BT.Relay]: 'Relay', [BT.Spark]: 'Spark', [BT.Mend]: 'Mend', [BT.Kindler]: 'Kindle',
  [BT.Loop]: 'Loop', [BT.LoopL]: 'Corner loop', [BT.LoopT]: 'Tee loop', [BT.LoopX]: 'Cross loop', [BT.Niche]: 'Niche',
  [BT.Bay]: 'Bay', [BT.LongBay]: 'Long bay', [BT.RoundEnd]: 'Round end', [BT.Corbel]: 'Corbel', [BT.CorbelL]: 'Corner corbel',
  [BT.Ledge]: 'Ledge', [BT.Coping]: 'Coping', [BT.Cap]: 'Cap', [BT.Parapet]: 'Parapet', [BT.ParapetL]: 'Corner parapet',
  [BT.Pier]: 'Pier', [BT.Bollard]: 'Bollard',
  [BT.Armoury]: 'Armourer', [BT.Bowyer]: 'Bowyer', [BT.Fitter]: 'Fitter', [BT.Door]: 'Door', [BT.IronGate]: 'Iron gate', [BT.LongStairs]: 'Long stairs',
};
/** The line icon that stands for a piece until its picture is drawn (and if it cannot be). */
const iconOf = (type: BT): string => TOOL_ICON[type] ?? 'i-b-stone';
const PITCH_LABEL = ['down', 'level', 'up'];
/** How long a section's button is held before the section opens (a shorter press is a click). */
const HOLD_MS = 240;
/** How long a section stays up after its key was pressed. */
const SECTION_BRIEF_MS = 1500;
/** One of each thing a bench makes, with its article: for saying what a hand is at. */
const RES_ONE_A: Partial<Record<ResKind, string>> = {
  halberd: 'a halberd', sword: 'a sword and shield', crossbow: 'a crossbow', bow: 'a bow', parts: 'a metal part',
  relay: 'a relay lamp', sear: 'a sear ward', spark: 'a spark ward', mend: 'a mend ward', kindle: 'a kindling ward',
};
const RAIDER_NAME: Record<string, [string, string]> = {
  scuttler: ['scuttler', 'scuttlers'], breaker: ['breaker', 'breakers'], lobber: ['lobber', 'lobbers'], maw: ['maw', 'maws'],
};

function clockText(sec: number): string {
  const s = Math.max(0, Math.ceil(sec));
  return `${(s / 60) | 0}:${String(s % 60).padStart(2, '0')}`;
}

function esc(s: string): string {
  return s.replace(/[&<>"]/g, (c) => (c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : '&quot;'));
}

/** Everything drawn in HTML over the 3D view while a game is running. */
export class Hud {
  private game: Game;
  private readonly crewEl: { root: HTMLElement; b: HTMLElement; i: HTMLElement; last: number };
  private readonly workEl = new Map<string, { has: HTMLElement; count: HTMLElement }>();
  private readonly areaEl = new Map<number, { row: HTMLElement; has: HTMLElement; max: HTMLElement; left: HTMLElement; chips: HTMLElement[] }>();
  private areaKey = '';
  /** The place of work the pointer is over in the Work panel (0 = none): it is shown lit in the world. */
  hotArea = 0;
  private readonly toolEl = new Map<string, HTMLElement>();
  /** The pictures of the pieces, drawn from the game's own models. */
  private readonly thumbs = new Thumbs();
  /** The nine sections' buttons on the bar (keys 1-9), and which piece each shows now. */
  private readonly quickEl: HTMLButtonElement[] = [];
  private readonly quickType: BT[] = [];
  /** A section of the building menu, opened over its key: which one (-1 when shut), its cards, and what is going on with it. */
  private readonly section = $('section');
  private sectionAt = -1;
  private readonly sectionEl = new Map<BT, HTMLButtonElement>();
  private readonly sectionWork = new Map<WorkTool, HTMLButtonElement>();
  /** The work tool the ninth section's button shows. */
  private quickWork: WorkTool | '' = '';
  /** The cards of the work tools in the palette. */
  private readonly cardWork = new Map<WorkTool, HTMLElement>();
  /** The mouse button is still down from the hold that opened it: letting go over a piece takes that piece. */
  private sectionHeld = false;
  private sectionTimer = 0;
  private holdTimer = 0;
  private holdFired = false;
  private readonly palette = $('palette');
  private readonly catEl: HTMLElement[] = [];
  private cards!: HTMLElement;
  private readonly cardEl = new Map<number, HTMLElement>();
  private shownCat = -1;
  /** The options of the tool in hand: what is shown, and how to bring each up to date. */
  private readonly opts = $('toolopts');
  private optsShape = '';
  private optsSync: (() => void)[] = [];
  private readonly dial: CanvasRenderingContext2D;
  private readonly notes = $('notes');
  private readonly hint = $('hint');
  private readonly selinfo = $('selinfo');
  private readonly tip = $('tip');
  private slow = 0;
  private lastHint = '';
  private lastSel = '';
  private lastClock = '';
  private lastRaid = '';
  private lastNote = '';
  private lastNoteT = -10;
  private clock = 0;

  constructor(private readonly controls: Controls, private readonly host: HudHost, game: Game) {
    this.game = game;
    // (The bar along the top counts the crew and nothing else: what the hold has is seen on its stockpiles.)
    const crewRoot = $('res-crew');
    this.crewEl = { root: crewRoot, b: crewRoot.querySelector('b')!, i: crewRoot.querySelector('i')!, last: -1 };
    this.dial = $<HTMLCanvasElement>('dial').getContext('2d')!;
    this.buildRoles();
    this.buildToolbar();
    this.wire();
    this.toolChanged();
    // The notes hang under the status box, which grows by a row while a spirit waits by the lamp.
    // (In a narrow window they are laid out in the flow, and this has no effect.)
    const status = $('status');
    const place = (): void => {
      const host = (this.notes.offsetParent as HTMLElement | null)?.getBoundingClientRect();
      if (host) this.notes.style.top = `${Math.round(status.getBoundingClientRect().bottom - host.top + 6)}px`;
    };
    new ResizeObserver(place).observe(status);
    window.addEventListener('resize', place);
  }

  attach(game: Game): void {
    this.game = game;
    this.notes.textContent = '';
    this.crewEl.last = -1;
    this.lastSel = '';
    // (Forgotten, not just emptied: the line on screen may still say what the last game left there.)
    this.lastRaid = '?';
    this.lastClock = '';
    this.closeThing();
    for (const el of this.storeEl.values()) el.last = '';
    $<HTMLInputElement>('chk-shelter').checked = game.autoShelter;
    $<HTMLInputElement>('chk-rebuild').checked = game.autoRebuild;
    this.selectionChanged();
  }

  // ---- building the static parts ------------------------------------------------------------

  private buildRoles(): void {
    const box = $('roles');
    box.textContent = '';
    const sfx = (r: CmdResult): void => this.host.sfx(r.n ? 'click' : 'error');
    for (const def of WORK_ROWS) {
      const row = document.createElement('div');
      row.className = 'role';
      row.dataset.tip = def.tip;
      const color = `#${ROLE_COLOR[def.icon].toString(16).padStart(6, '0')}`;
      const job = def.key === 'build' || def.key === 'craft';
      row.innerHTML =
        `<svg style="color:${color}"><use href="#i-${def.icon}" /></svg><span class="name">${def.label}</span>` +
        `<span class="has">${job ? '0' : ''}</span>` +
        '<button class="minus" aria-label="One fewer">&minus;</button><span class="count">0</span><button class="plus" aria-label="One more">+</button>';
      box.appendChild(row);
      const step = (dir: number, shift: boolean): void => {
        const by = (shift ? 5 : 1) * dir;
        if (def.key !== 'build' && def.key !== 'craft') this.host.issue({ k: 'role', role: def.key, delta: by }, sfx);
        else this.host.issue({ k: 'job', job: def.key, max: Math.max(0, Math.min(MAX_WORKERS, Math.min(this.game.jobMax[def.key], this.game.crew + 5) + by)) }, sfx);
      };
      row.querySelector('.plus')!.addEventListener('click', (e) => step(1, (e as MouseEvent).shiftKey));
      row.querySelector('.minus')!.addEventListener('click', (e) => step(-1, (e as MouseEvent).shiftKey));
      // Clicking the name selects everyone at that work.
      row.querySelector('.name')!.addEventListener('click', () => {
        const at = def.key === 'build' ? JOB_BUILD : def.key === 'craft' ? JOB_CRAFT : -1;
        const ids = this.game.units.filter((u) => u.alive && u.team === 0 && (at < 0 ? u.role === def.key : u.job === at && !isFighter(u.role))).map((u) => u.id);
        this.controls.select(ids);
        this.host.sfx('click');
      });
      this.workEl.set(def.key, { has: row.querySelector('.has')!, count: row.querySelector('.count')! });
    }
  }

  /** The rows of the Work panel that come and go: one for every place of work. Rebuilt when the list changes, kept current every frame. */
  private updateAreas(): void {
    const g = this.game;
    const box = $('areas');
    let key = '';
    for (const a of g.areas.values()) key += `${a.id},`;
    const sfx = (r: CmdResult): void => this.host.sfx(r.n ? 'click' : 'error');
    if (key !== this.areaKey) {
      this.areaKey = key;
      this.areaEl.clear();
      box.textContent = '';
      for (const a of g.areas.values()) {
        const row = document.createElement('div');
        row.className = 'area';
        row.dataset.tip = `${g.areaName(a)}|${AREA_TIP[a.kind]} The number on the right is the most hands it may have; the one before it, how many work there now.`;
        row.innerHTML =
          `<svg><use href="#${AREA_ICON[a.kind]}" /></svg><span class="name">${esc(g.areaName(a))}<small></small></span>` +
          '<span class="has">0</span><button class="minus" aria-label="One fewer">&minus;</button><span class="max">0</span><button class="plus" aria-label="One more">+</button>' +
          '<button class="shut" aria-label="Close this place of work" title="Close it">&times;</button>';
        const chips: HTMLElement[] = [];
        if (a.kind === 'gather') {
          const line = document.createElement('div');
          line.className = 'chips';
          GATHERED.forEach((kind, i) => {
            const b = document.createElement('button');
            b.title = RES_NAME[kind];
            b.innerHTML = `<svg><use href="#i-${kind}" /></svg>`;
            b.addEventListener('click', () => {
              const cur = g.areas.get(a.id);
              if (cur) this.host.issue({ k: 'areaSet', id: a.id, res: cur.res ^ (1 << i) }, sfx);
            });
            line.appendChild(b);
            chips.push(b);
          });
          row.appendChild(line);
        }
        const step = (dir: number, shift: boolean): void => {
          const cur = g.areas.get(a.id);
          if (cur) this.host.issue({ k: 'areaSet', id: a.id, max: Math.max(0, Math.min(MAX_WORKERS, cur.max + (shift ? 5 : 1) * dir)) }, sfx);
        };
        row.querySelector('.plus')!.addEventListener('click', (e) => step(1, (e as MouseEvent).shiftKey));
        row.querySelector('.minus')!.addEventListener('click', (e) => step(-1, (e as MouseEvent).shiftKey));
        row.querySelector('.shut')!.addEventListener('click', () => this.host.issue({ k: 'areaDel', id: a.id }, sfx));
        row.querySelector('.name')!.addEventListener('click', () => {
          const cur = g.areas.get(a.id);
          if (cur) this.host.lookAt((cur.x0 + cur.x1 + 1) / 2, (cur.z0 + cur.z1 + 1) / 2);
          this.host.sfx('click');
        });
        row.addEventListener('mouseenter', () => (this.hotArea = a.id));
        row.addEventListener('mouseleave', () => {
          if (this.hotArea === a.id) this.hotArea = 0;
        });
        box.appendChild(row);
        this.areaEl.set(a.id, { row, has: row.querySelector('.has')!, max: row.querySelector('.max')!, left: row.querySelector('small')!, chips });
      }
      if (this.hotArea && !g.areas.has(this.hotArea)) this.hotArea = 0;
    }
    for (const a of g.areas.values()) {
      const el = this.areaEl.get(a.id);
      if (!el) continue;
      const has = String(a.crew);
      if (el.has.textContent !== has) {
        el.has.textContent = has;
        el.has.classList.toggle('some', a.crew > 0);
      }
      const max = String(a.max);
      if (el.max.textContent !== max) el.max.textContent = max;
      const left = a.left > 0 ? `${a.left} left` : a.kind === 'gather' ? (a.res ? 'nothing now' : 'nothing chosen') : '';
      if (el.left.textContent !== left) el.left.textContent = left;
      for (let i = 0; i < el.chips.length; i++) el.chips[i].classList.toggle('on', (a.res & (1 << i)) !== 0);
    }
  }

  private buildToolbar(): void {
    const bar = $('toolbar');
    bar.textContent = '';
    this.toolEl.clear();
    const make = (key: string, icon: string, label: string, hotkey: string, tip: string, click: () => void): HTMLButtonElement => {
      const b = document.createElement('button');
      b.className = 'tool';
      b.dataset.tip = tip;
      b.innerHTML = `<svg><use href="#${icon}" /></svg><span class="key">${hotkey}</span><span class="lbl">${label}</span>`;
      b.addEventListener('click', () => {
        click();
        this.host.sfx('click');
      });
      this.toolEl.set(key, b);
      return b;
    };
    // Two groups, so that a narrow window breaks the bar between them: what is built, and what is done to the ground.
    const group = (): HTMLElement => {
      const g = document.createElement('div');
      g.className = 'tgroup';
      bar.appendChild(g);
      return g;
    };
    let row = group();
    const sep = (): void => {
      const s = document.createElement('div');
      s.className = 'tsep';
      row.appendChild(s);
    };
    row.appendChild(make('select', 'i-select', 'Select', 'Esc', 'Select|Click or drag a box around your crew, then right-click to send them somewhere, or at a raider. Click a tree, the ground, a block, a stockpile, a bench or the beacon for what can be done with it.', () => this.controls.setTool({ kind: 'select' })));
    sep();
    // The nine sections, on the keys 1-9: each shows the piece of it that was taken up last.
    this.quickEl.length = 0;
    this.quickType.length = 0;
    for (let i = 0; i < BUILD_KEYS.length; i++) {
      const b = document.createElement('button');
      b.className = 'tool quick';
      // A click takes the section's piece; a hold (or a right-click) opens the section to choose from.
      let down = false;
      const open = (): void => {
        window.clearTimeout(this.holdTimer);
        if (this.holdFired) return;
        this.holdFired = true;
        this.sectionHeld = true;
        this.showSection(i, false);
        this.host.sfx('click');
      };
      b.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        down = true;
        this.holdFired = false;
        window.clearTimeout(this.holdTimer);
        this.holdTimer = window.setTimeout(open, HOLD_MS);
      });
      const letGo = (): void => {
        down = false;
        window.clearTimeout(this.holdTimer);
      };
      b.addEventListener('pointerup', letGo);
      b.addEventListener('pointercancel', letGo);
      b.addEventListener('pointerleave', (e) => {
        // Pressed and dragged off the button, towards where the pieces come up: the section opens at once.
        if (down && e.buttons & 1) open();
        down = false;
      });
      b.addEventListener('click', () => {
        if (this.holdFired) {
          this.holdFired = false;
          return;
        }
        this.closeSection();
        // (Taking up the tool in hand again puts it down.)
        if (BUILD_CATS[i].work) this.controls.setTool(toolOfWork(this.controls.workTool));
        else this.controls.setTool({ kind: 'build', type: this.controls.quick[i] });
        this.host.sfx('click');
      });
      b.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        if (this.sectionAt === i && !this.sectionTimer) this.closeSection();
        else this.showSection(i, false);
        this.host.sfx('click');
      });
      row.appendChild(b);
      this.quickEl.push(b);
      this.quickType.push(BT.None);
    }
    // Wherever the button is let go, the hold is over; and a click anywhere else puts the section away.
    window.addEventListener('pointerup', () => {
      this.sectionHeld = false;
    });
    window.addEventListener('pointerdown', (e) => {
      if (this.sectionAt < 0) return;
      const t = e.target as Node | null;
      if (t && (this.section.contains(t) || this.quickEl.some((q) => q.contains(t)))) return;
      this.closeSection();
    });
    row.appendChild(make('build', 'i-palette', 'All', 'Tab', 'Everything that can be built|Opens all nine sections at once: stone, timber, masonry, stairs, ways, works, war, lamps and the tools that mark out work, each piece with its picture and what it costs. The piece you take is the one its section keeps on its key.|Tab opens it and goes on to the next section \u00b7 P takes up the piece under the cursor', () => this.controls.togglePalette()));
    row = group();
    row.appendChild(make('erase', 'i-erase', 'Take down', 'X', 'Take down|Withdraw blueprints and mine marks, or mark built blocks to be salvaged by builders (you get the material back).', () => this.controls.setTool({ kind: 'erase' })));
    sep();
    row.appendChild(make('cut', 'i-cut', 'Cutaway', 'C', 'Cutaway|Cut the view open at a level, leaving out everything above it, to see into mines and pits. The , and . keys move the cut down and up.', () => this.controls.toggleCut()));

    // The palette: the kinds along the top, the pieces of the open kind under them.
    const pal = this.palette;
    pal.textContent = '';
    const cats = document.createElement('div');
    cats.className = 'pal-cats';
    this.catEl.length = 0;
    BUILD_CATS.forEach((cat, i) => {
      const b = document.createElement('button');
      // The same nine sections as on the bar, each with its key.
      b.innerHTML = `<span class="pal-key">${BUILD_KEYS[i] ?? ''}</span>${cat.name}`;
      b.dataset.tip = `${cat.name}|${cat.tip}|Key ${BUILD_KEYS[i] ?? ''}`;
      b.addEventListener('click', () => {
        this.controls.setCat(i);
        this.host.sfx('click');
      });
      cats.appendChild(b);
      this.catEl.push(b);
    });
    const shut = document.createElement('button');
    shut.className = 'pal-shut';
    shut.textContent = '×';
    shut.dataset.tip = 'Put the palette away|Esc';
    shut.addEventListener('click', () => {
      this.controls.togglePalette(false);
      this.host.sfx('click');
    });
    cats.appendChild(shut);
    pal.appendChild(cats);
    this.cards = document.createElement('div');
    this.cards.className = 'pal-grid';
    pal.appendChild(this.cards);
    this.shownCat = -1;
    this.optsShape = '';
  }

  /** The picture of a piece, in a button: its line icon until the picture is drawn. */
  private picture(type: BT): string {
    return `<svg class="ph"><use href="#${iconOf(type)}" /></svg><img class="thumb" alt="" draggable="false" />`;
  }

  private loadPicture(el: HTMLElement, type: BT): void {
    const img = el.querySelector<HTMLImageElement>('img.thumb')!;
    this.thumbs.want(type, (url) => {
      // The button may show another piece by the time the picture is ready.
      if (el.dataset.piece !== String(type)) return;
      img.src = url;
      el.classList.add('pic');
    });
  }

  /** What a piece costs, as small icons with numbers. */
  private costChips(type: BT): string {
    const cost: Partial<Record<ResKind, number>> = this.game.costFor(type);
    const parts: string[] = [];
    for (const k of ALL_RES) if (cost[k]) parts.push(`<span><svg><use href="#${RES_ICON[k]}" /></svg>${cost[k]}</span>`);
    return parts.length ? parts.join('') : '<span>free</span>';
  }

  /**
   * Open a section of the building menu over its key: every piece of it, with its picture and what it
   * costs. `brief`: only for a moment - what a key press shows, so that it is seen what else is there.
   */
  showSection(at: number, brief: boolean): void {
    const cat = BUILD_CATS[at];
    const anchor = this.quickEl[at];
    if (!cat || !anchor) return;
    window.clearTimeout(this.sectionTimer);
    this.sectionTimer = 0;
    const el = this.section;
    if (this.sectionAt !== at) {
      this.sectionAt = at;
      this.sectionEl.clear();
      el.textContent = '';
      const head = document.createElement('div');
      head.className = 'sec-head';
      head.innerHTML = `<span class="sec-key">${BUILD_KEYS[at]}</span><b>${cat.name}</b><span>${cat.tip}</span>`;
      el.appendChild(head);
      const row = document.createElement('div');
      row.className = 'sec-cards';
      this.sectionWork.clear();
      for (const work of cat.work ?? []) {
        // The tools that mark out work: a line icon each, and the key that also takes it up.
        const b = this.workCard(work);
        const take = (): void => {
          this.controls.takeWork(work);
          this.host.sfx('click');
          this.closeSection();
        };
        b.addEventListener('click', take);
        b.addEventListener('pointerup', () => {
          if (this.sectionHeld) take();
        });
        row.appendChild(b);
        this.sectionWork.set(work, b);
      }
      for (const type of cat.work ? [] : cat.pieces) {
        const def = BLOCKS[type];
        const b = document.createElement('button');
        b.className = 'pcard';
        b.dataset.piece = String(type);
        b.dataset.tip = `${def.name}|${def.desc}|${costText(this.game.costFor(type)) || 'Costs nothing'}`;
        b.innerHTML = `${this.picture(type)}<span class="pname">${TOOL_LABEL[type] ?? def.name}</span><span class="pcost">${this.costChips(type)}</span>`;
        const take = (): void => {
          this.controls.takePiece(type);
          this.host.sfx('click');
          this.closeSection();
        };
        b.addEventListener('click', take);
        // Held down from the section's button and let go here: this piece.
        b.addEventListener('pointerup', () => {
          if (this.sectionHeld) take();
        });
        row.appendChild(b);
        this.sectionEl.set(type, b);
        this.loadPicture(b, type);
      }
      el.appendChild(row);
      if (!cat.work) this.thumbs.first(cat.pieces);
    }
    el.classList.remove('hidden');
    el.classList.toggle('brief', brief);
    // Over its key, and inside the window.
    const host = el.parentElement!.getBoundingClientRect();
    const a = anchor.getBoundingClientRect();
    const w = el.offsetWidth;
    // (Between the panels at either side where it fits there; else anywhere in the window - and still
    // clear of the map, at the right, for as long as the window is wide enough for that.)
    const fits = w <= host.width;
    const lo = fits ? 0 : 6 - host.left;
    let hi = fits ? host.width - w : window.innerWidth - 6 - host.left - w;
    const map = document.getElementById('mapbox')?.getBoundingClientRect();
    if (!fits && map && map.left - 8 - host.left - w >= lo) hi = Math.min(hi, map.left - 8 - host.left - w);
    const left = Math.max(lo, Math.min(hi, a.left + a.width / 2 - host.left - w / 2));
    el.style.left = `${Math.round(left)}px`;
    // Right above the toolbar (over the tool's options, while it is up).
    el.style.bottom = `${Math.round(host.bottom - $('toolbar').getBoundingClientRect().top + 5)}px`;
    this.quickEl.forEach((q, i) => q.classList.toggle('open', i === at));
    this.markSection();
    if (brief) this.sectionTimer = window.setTimeout(() => this.closeSection(), SECTION_BRIEF_MS);
  }

  /** The card of one of the tools that mark out work, for a section or the palette. */
  private workCard(work: WorkTool): HTMLButtonElement {
    const def = WORK_TOOL[work];
    const b = document.createElement('button');
    b.className = 'pcard wcard';
    b.dataset.tip = def.tip;
    b.innerHTML = `<svg class="ph"><use href="#${def.icon}" /></svg><span class="pname">${def.label}</span><span class="pcost"><span>key ${def.key}</span></span>`;
    return b;
  }

  /** Put the open section away. Returns whether one was open (and not just flashing by). */
  closeSection(): boolean {
    if (this.sectionAt < 0) return false;
    const stayed = !this.sectionTimer;
    window.clearTimeout(this.sectionTimer);
    this.sectionTimer = 0;
    this.sectionAt = -1;
    this.sectionHeld = false;
    this.section.classList.add('hidden');
    this.quickEl.forEach((q) => q.classList.remove('open'));
    return stayed;
  }

  /** Light the piece in hand in the open section, and grey what cannot be paid for. */
  private markSection(): void {
    if (this.sectionAt < 0) return;
    const t = this.controls.tool;
    const piece = t.kind === 'build' ? t.type : BT.None;
    for (const [type, b] of this.sectionEl) {
      b.classList.toggle('on', type === piece);
      b.classList.toggle('cant', !this.game.canAfford(this.game.costFor(type)));
    }
    const work = workOf(t);
    for (const [w, b] of this.sectionWork) b.classList.toggle('on', w === work);
  }

  /** Bring the nine kept pieces up to date with what the controls keep on the keys. */
  private showQuick(): void {
    const quick = this.controls.quick;
    for (let i = 0; i < this.quickEl.length; i++) {
      const cat = BUILD_CATS[i];
      if (cat.work) {
        // The ninth section: the tool for marking out work that was used last.
        const work = this.controls.workTool;
        if (this.quickWork === work) continue;
        this.quickWork = work;
        const def = WORK_TOOL[work];
        const b = this.quickEl[i];
        b.className = `tool quick work${this.sectionAt === i ? ' open' : ''}`;
        delete b.dataset.piece;
        b.dataset.tip = `${def.tip.split('|').slice(0, 2).join('|')}|${cat.name}: hold, right-click or press ${BUILD_KEYS[i]} again for the other ${cat.work.length - 1} \u00b7 key ${def.key}`;
        b.innerHTML = `<svg><use href="#${def.icon}" /></svg><span class="key">${BUILD_KEYS[i]}</span><span class="more"></span><span class="lbl">${def.label}</span>`;
        continue;
      }
      const type = quick[i];
      if (this.quickType[i] === type) continue;
      this.quickType[i] = type;
      const b = this.quickEl[i];
      const def = BLOCKS[type];
      b.className = `tool quick${this.sectionAt === i ? ' open' : ''}`;
      b.dataset.piece = String(type);
      b.dataset.tip = `${def.name}|${def.desc}|${costText(this.game.costFor(type)) || 'Costs nothing'} \u00b7 ${cat.name}: hold, right-click or press ${BUILD_KEYS[i]} again for the other ${cat.pieces.length - 1}`;
      b.innerHTML = `${this.picture(type)}<span class="key">${BUILD_KEYS[i]}</span><span class="more"></span><span class="lbl">${TOOL_LABEL[type] ?? def.name}</span>`;
      this.loadPicture(b, type);
    }
  }

  /** Fill in the pieces of the kind that is open in the palette. */
  private showCat(cat: number): void {
    if (cat === this.shownCat) return;
    this.shownCat = cat;
    this.cardEl.clear();
    this.cardWork.clear();
    this.cards.textContent = '';
    for (const work of BUILD_CATS[cat].work ?? []) {
      const b = this.workCard(work);
      b.addEventListener('click', () => {
        this.controls.takeWork(work);
        this.host.sfx('click');
      });
      this.cards.appendChild(b);
      this.cardWork.set(work, b);
    }
    const pieces = BUILD_CATS[cat].work ? [] : BUILD_CATS[cat].pieces;
    for (const type of pieces) {
      const def = BLOCKS[type];
      const b = document.createElement('button');
      b.className = 'pcard';
      b.dataset.piece = String(type);
      b.dataset.tip = `${def.name}|${def.desc}|${costText(this.game.costFor(type)) || 'Costs nothing'}`;
      b.innerHTML = `${this.picture(type)}<span class="pname">${TOOL_LABEL[type] ?? def.name}</span><span class="pcost">${this.costChips(type)}</span><span class="pkey"></span>`;
      b.addEventListener('click', () => {
        this.controls.takePiece(type);
        this.host.sfx('click');
      });
      this.cards.appendChild(b);
      this.cardEl.set(type, b);
      this.loadPicture(b, type);
    }
    this.thumbs.first(pieces);
    this.catEl.forEach((el, i) => el.classList.toggle('on', i === cat));
  }

  /**
   * The options of the tool in hand, as things to click: how high, which way, how many hands, what
   * is gathered, what a stockpile is for. The keys do the same; this shows what they stand at.
   */
  private showOpts(): void {
    const c = this.controls;
    const t = c.tool;
    const piece = t.kind === 'build' ? t.type : BT.None;
    const pile = piece === BT.Depot;
    const shape = [t.kind, piece, c.stacks() ? 'h' : '', c.turns() ? 't' : '', c.worksTool() ? 'w' : ''].join(':');
    if (shape !== this.optsShape) {
      this.optsShape = shape;
      this.optsSync = [];
      const box = this.opts;
      box.textContent = '';
      const group = (label: string, keys: string): HTMLElement => {
        const g = document.createElement('div');
        g.className = 'opt';
        g.innerHTML = `<span class="oname">${label}</span>`;
        if (keys) g.dataset.tip = `${label}|${keys}`;
        box.appendChild(g);
        return g;
      };
      const button = (parent: HTMLElement, html: string, click: () => void, cls = ''): HTMLButtonElement => {
        const b = document.createElement('button');
        b.className = cls;
        b.innerHTML = html;
        b.addEventListener('click', () => {
          click();
          this.host.sfx('click');
        });
        parent.appendChild(b);
        return b;
      };
      const stepper = (label: string, keys: string, value: () => string, step: (dir: number) => void): void => {
        const g = group(label, keys);
        button(g, '−', () => step(-1), 'ostep');
        const v = document.createElement('b');
        v.className = 'oval';
        g.appendChild(v);
        button(g, '+', () => step(1), 'ostep');
        this.optsSync.push(() => {
          const text = value();
          if (v.textContent !== text) v.textContent = text;
        });
      };
      if (c.stacks()) stepper('Height', `R raises it, F lowers it, or Shift and the wheel: up to ${MAX_HEIGHT} high`, () => String(c.height), (d) => c.stepHeight(d));
      if (t.kind === 'dig') stepper('Depth', `R / F, or Shift and the wheel: up to ${DIG_DEPTH} levels in one drag`, () => String(c.digDepth), (d) => c.stepHeight(d));
      if (t.kind === 'mine') stepper('Slope', 'R / F: a drift runs down, level or up once it is under a roof', () => PITCH_LABEL[c.pitch + 1], (d) => c.stepHeight(d));
      if (c.turns()) {
        const g = group('Turn', 'Z turns it a quarter, Shift+Z the other way');
        button(g, '<svg><use href="#i-turn" /></svg>', () => c.turn(1), 'oturn');
        if (piece === BT.Winder) button(g, 'other hand', () => c.turn(1, true), 'ochip');
      }
      if (pile) {
        const g = group('Kept for', 'R / F step through them. A stockpile holds one kind of thing.');
        const chips = PILE_KINDS.map((k) => button(g, k ? `<svg><use href="#${RES_ICON[k]}" /></svg>` : 'any', () => c.setPileKind(k), 'ochip'));
        chips.forEach((b, i) => {
          const k = PILE_KINDS[i];
          b.dataset.tip = k ? `${RES_NAME[k]}|Up to ${PILE_CAPS[k]} in one stockpile` : 'Whatever is brought first';
        });
        this.optsSync.push(() => chips.forEach((b, i) => b.classList.toggle('on', PILE_KINDS[i] === c.pileKind)));
      }
      if (t.kind === 'area') {
        const g = group('Gather', 'What the crew gathers in the area you drag out next');
        const chips = GATHERED.map((k, i) => button(g, `<svg><use href="#${RES_ICON[k]}" /></svg>${RES_NAME[k]}`, () => c.toggleAreaRes(i), 'ochip'));
        this.optsSync.push(() => chips.forEach((b, i) => b.classList.toggle('on', (c.areaRes & (1 << i)) !== 0)));
      }
      if (c.worksTool()) stepper('Hands', '[ and ]: the most hands this place of work may have. The crew is shared out evenly over all of them.', () => (c.hands >= MAX_WORKERS ? 'all' : String(c.hands)), (d) => c.stepHands(d));
      box.classList.toggle('hidden', !box.childElementCount);
    }
    for (const sync of this.optsSync) sync();
  }

  /** The cutaway button shows the level the view is cut at. */
  setCut(level: number | null): void {
    const b = this.toolEl.get('cut');
    if (!b) return;
    b.classList.toggle('cuton', level !== null);
    b.querySelector('.lbl')!.textContent = level === null ? 'Cutaway' : `Level ${level}`;
  }

  private wire(): void {
    for (const b of document.querySelectorAll<HTMLButtonElement>('#speed button[data-speed]')) {
      b.addEventListener('click', () => {
        this.host.setSpeed(Number(b.dataset.speed));
        this.host.sfx('click');
      });
    }
    // In a narrow window the crew panel folds away under its title.
    document.querySelector('#crewpanel .ptitle')!.addEventListener('click', () => $('crewpanel').classList.toggle('open'));
    $('btn-sound').addEventListener('click', () => this.host.toggleMute());
    $('btn-menu').addEventListener('click', () => this.host.openMenu());
    $('btn-bell').addEventListener('click', () => this.host.toggleBell());
    $('btn-area').addEventListener('click', () => {
      this.controls.setTool({ kind: 'area' }); // (taking up the tool in hand again puts it down)
      this.host.sfx('click');
    });
    $('btn-stores').addEventListener('click', () => {
      this.toggleStores();
      this.host.sfx('click');
    });
    $('btn-stores-close').addEventListener('click', () => this.toggleStores(false));
    this.buildStores();
    $<HTMLInputElement>('chk-shelter').addEventListener('change', (e) => {
      this.host.issue({ k: 'opt', shelter: (e.target as HTMLInputElement).checked });
    });
    $<HTMLInputElement>('chk-rebuild').addEventListener('change', (e) => {
      this.host.issue({ k: 'opt', rebuild: (e.target as HTMLInputElement).checked });
    });
    // The line for writing to the other players.
    const say = $<HTMLInputElement>('chat-say');
    say.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') {
        const text = say.value.trim();
        if (text) this.host.say(text);
        say.value = '';
        this.closeChat();
      } else if (e.key === 'Escape') this.closeChat();
    });
    say.addEventListener('blur', () => this.closeChat());
    // The ring of materials closes on a click anywhere else.
    window.addEventListener(
      'pointerdown',
      (e) => {
        if (this.ringOpen && !(e.target as HTMLElement).closest('#pilemenu')) {
          this.closePileMenu();
          this.dismissStamp = e.timeStamp;
        }
        if (this.thing && !(e.target as HTMLElement).closest('#thingpanel')) {
          this.closeThing();
          this.dismissStamp = e.timeStamp;
        }
      },
      true,
    );
    // The panel of a bench, the furnace or the beacon: its buttons say what they do in `data-act`.
    $('thingpanel').addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-act]');
      if (b && !b.classList.contains('off')) this.thingAct(b.dataset.act!, b.dataset.arg ?? '');
      else if (b) this.host.sfx('error');
    });
    // Tooltips for anything with a data-tip: "Title|text|cost" or just text.
    const hud = $('hud');
    hud.addEventListener('pointerover', (e) => {
      const el = (e.target as HTMLElement).closest<HTMLElement>('[data-tip]');
      if (!el) return;
      // Nothing to say is no tip, not an empty box.
      if (!el.dataset.tip && !el.dataset.more) {
        this.tip.classList.add('hidden');
        return;
      }
      const parts = (el.dataset.tip ?? '').split('|');
      // A line that changes as the game goes (how much of a material lies loose) comes last.
      const more = el.dataset.more ? `<div class="c">${esc(el.dataset.more)}</div>` : '';
      this.tip.innerHTML =
        (parts.length === 1
          ? `<div class="d">${esc(parts[0])}</div>`
          : `<div class="t">${esc(parts[0])}</div><div class="d">${esc(parts[1])}</div>${parts[2] ? `<div class="c">${esc(parts[2])}</div>` : ''}`) + more;
      this.tip.classList.remove('hidden');
      const r = el.getBoundingClientRect();
      const host = hud.getBoundingClientRect();
      const tw = this.tip.offsetWidth;
      const th = this.tip.offsetHeight;
      let x = r.left + r.width / 2 - tw / 2 - host.left;
      x = Math.max(8, Math.min(host.width - tw - 8, x));
      let y = r.top - th - 8 - host.top;
      if (y < 8) y = r.bottom + 8 - host.top;
      // Panels on the left edge: show the tip beside them instead of on top.
      if (r.left < 240 && r.width > 150) {
        x = r.right + 10 - host.left;
        y = Math.max(8, Math.min(host.height - th - 8, r.top - host.top));
      }
      this.tip.style.left = `${Math.round(x)}px`;
      this.tip.style.top = `${Math.round(y)}px`;
    });
    hud.addEventListener('pointerout', (e) => {
      const el = (e.target as HTMLElement).closest('[data-tip]');
      if (el && !el.contains(e.relatedTarget as Node | null)) this.tip.classList.add('hidden');
    });
    hud.addEventListener('pointerdown', () => this.tip.classList.add('hidden'));
  }

  // ---- changes pushed from outside ----------------------------------------------------------

  toolChanged(): void {
    const c = this.controls;
    const t = c.tool;
    const piece = t.kind === 'build' ? t.type : BT.None;
    this.showQuick();
    this.palette.classList.toggle('hidden', !c.paletteOpen);
    if (c.paletteOpen) {
      this.showCat(c.cat);
      for (const [type, el] of this.cardEl) {
        el.classList.toggle('on', type === piece);
        const slot = c.quick.indexOf(type);
        el.querySelector('.pkey')!.textContent = slot >= 0 ? BUILD_KEYS[slot] : '';
      }
    }
    const work = workOf(t);
    for (const [w, el] of this.cardWork) el.classList.toggle('on', w === work);
    for (const [k, el] of this.toolEl) el.classList.toggle('on', k === t.kind);
    this.quickEl.forEach((el, i) => el.classList.toggle('on', BUILD_CATS[i].work ? work !== null : c.quick[i] === piece));
    // An open section goes when another tool is taken up; a thing of its own keeps it up to date.
    const mine = work ? BUILD_CATS.findIndex((cat) => !!cat.work) : t.kind === 'build' ? catOf(piece) : -1;
    if (this.sectionAt >= 0 && !this.sectionTimer && mine !== this.sectionAt) this.closeSection();
    this.markSection();
    // The palette's own button is lit while it is open, or while the piece in hand is not on the bar.
    this.toolEl.get('build')!.classList.toggle('on', c.paletteOpen || (piece !== BT.None && piece !== BT.Earth && !c.quick.includes(piece)));
    $('btn-area').classList.toggle('on', t.kind === 'area');
    this.showOpts();
  }

  selectionChanged(): void {
    // A value no panel text can equal, so the next update redraws (or hides) the panel.
    this.lastSel = '\u0000';
  }

  setSpeed(speed: number, paused: boolean): void {
    for (const b of document.querySelectorAll<HTMLButtonElement>('#speed button[data-speed]')) {
      const s = Number(b.dataset.speed);
      b.classList.toggle('on', paused ? s === 0 : s === speed);
    }
    $('pausedflag').classList.toggle('hidden', !paused);
  }

  setMuted(muted: boolean): void {
    $('btn-sound').querySelector('use')!.setAttribute('href', muted ? '#i-mute' : '#i-sound');
  }

  note(text: string, kind: string): void {
    // The same line twice in a row within a few seconds is noise.
    if (text === this.lastNote && this.clock - this.lastNoteT < 5) return;
    this.lastNote = text;
    this.lastNoteT = this.clock;
    const el = document.createElement('div');
    el.className = `note ${kind === 'info' ? '' : kind}`.trim();
    el.textContent = text;
    this.notes.appendChild(el);
    // A narrow window has room for fewer lines before they cover the island.
    const most = window.innerWidth <= 900 ? 3 : 5;
    while (this.notes.children.length > most) this.notes.firstElementChild!.remove();
    const life = 5200 + text.length * 45;
    window.setTimeout(() => {
      el.classList.add('out');
      window.setTimeout(() => el.remove(), 450);
    }, life);
  }

  onEvent(ev: Ev): void {
    if (ev.t === 'note' && ev.s) this.note(ev.s, ev.kind ?? 'info');
  }

  // ---- the stores panel ---------------------------------------------------------------------

  private readonly storeEl = new Map<ResKind, { row: HTMLElement; kept: HTMLElement; more: HTMLElement; val: HTMLElement | null; last: string }>();
  private storesOpen = false;

  /** One row for each kind of thing: how much is kept, how much is about, and - where the crew gathers or makes it unasked - how much is enough. */
  private buildStores(): void {
    const rows = $('stores-rows');
    rows.textContent = '';
    const head = document.createElement('div');
    head.className = 'srow shead';
    head.innerHTML = '<span></span><span></span><span data-tip="On stockpiles and weapon racks">Kept</span><span data-tip="Lying on the ground or in hands, on its way in">About</span><span data-tip="The most to gather: the crew gathers or makes no more of it once there is this much (kept and about together)">Max</span>';
    rows.appendChild(head);
    for (const k of STORE_ROWS) {
      const row = document.createElement('div');
      row.className = 'srow';
      const name = RES_NAME[k];
      row.innerHTML = `<svg><use href="#${RES_ICON[k]}" /></svg><span class="nm">${name[0].toUpperCase()}${name.slice(1)}</span><b class="kept">0</b><span class="more"></span>`;
      let val: HTMLElement | null = null;
      if (LIMITED.includes(k)) {
        const lim = document.createElement('span');
        lim.className = 'lim';
        const step = limitStep(k);
        const btn = (text: string, tip: string, act: () => number | null): HTMLButtonElement => {
          const b = document.createElement('button');
          b.textContent = text;
          b.dataset.tip = tip;
          b.addEventListener('click', () => {
            this.host.issue({ k: 'limit', kind: k, n: act() });
            this.host.sfx('click');
          });
          return b;
        };
        const now = (): number | undefined => this.game.limits[k];
        // (With no limit set, the steppers start from what there is now.)
        const from = (): number => now() ?? Math.ceil(this.game.held(k) / step) * step;
        lim.appendChild(btn('\u2212', `${step} less`, () => Math.max(0, from() - step)));
        val = document.createElement('span');
        val.className = 'val';
        lim.appendChild(val);
        lim.appendChild(btn('+', `${step} more`, () => Math.min(LIMIT_MAX, from() + step)));
        lim.appendChild(btn('\u221e', 'No limit: as much as the stores have room for', () => null));
        row.appendChild(lim);
      } else {
        const note = document.createElement('span');
        note.className = 'lim dim';
        note.textContent = k === 'gravel' ? 'set into stone' : k === 'iron' ? 'from the furnace' : 'made to order';
        row.appendChild(note);
      }
      rows.appendChild(row);
      this.storeEl.set(k, { row, kept: row.querySelector('.kept')!, more: row.querySelector('.more')!, val, last: '' });
    }
  }

  /** Open or close the stores panel. */
  toggleStores(open = !this.storesOpen): void {
    this.storesOpen = open;
    $('storespanel').classList.toggle('hidden', !open);
    $('btn-stores').classList.toggle('on', open);
    if (open) this.updateStores();
  }

  private updateStores(): void {
    const g = this.game;
    for (const k of STORE_ROWS) {
      const el = this.storeEl.get(k)!;
      const kept = g.res[k];
      const about = g.afoot(k);
      // For a weapon, "about" is in the hands of those who carry it.
      const borne = WEAPONS.includes(k) ? g.held(k) - kept - about : 0;
      const lim = g.limits[k];
      const room = g.roomFor(k);
      const key = `${kept}|${about}|${borne}|${lim ?? 'x'}|${room > 0 ? 1 : 0}`;
      if (key === el.last) continue;
      el.last = key;
      el.kept.textContent = String(kept);
      el.more.textContent = borne > 0 ? `${borne} borne${about > 0 ? `, +${about}` : ''}` : about > 0 ? `+${about}` : '';
      if (el.val) {
        el.val.textContent = lim === undefined ? '\u221e' : String(lim);
        el.val.classList.toggle('hit', lim !== undefined && g.atCap(k));
      }
      // What is made to order takes a line only when there is some.
      const quiet = (LAMP_ITEMS.includes(k) || WEAPONS.includes(k) || k === 'parts') && kept + about + borne === 0;
      el.row.classList.toggle('hidden', quiet);
      el.row.classList.toggle('full', kept > 0 && room <= 0);
      if (kept > 0 && room <= 0) el.row.dataset.tip = `No stockpile has room for more ${RES_NAME[k]}: build another, or set one aside for it.`;
      else delete el.row.dataset.tip;
    }
  }

  // ---- the ring of materials ----------------------------------------------------------------

  private ringOpen = false;
  /** The block the open ring is about, if it is about one: the ring closes when that is gone. */
  private ringAbout = 0;
  /** The time stamp of the press of the pointer that last closed a ring by landing outside it. */
  private dismissStamp = -1;

  /** Did this very press close a ring? (The click it belongs to should do nothing more.) */
  ringDismissed(stamp: number): boolean {
    return stamp === this.dismissStamp;
  }

  /** Open the ring for choosing what these stockpiles are kept for, at a point on screen. */
  /**
   * A ring of choices round a point on screen: what to do with the thing that was clicked. Items
   * lie on the inner ring, or on an outer one (`far`), and one may sit in the middle (`mid`). The
   * line under the ring says what the pointer is on, and `title` the rest of the time. The ring
   * closes when one is chosen, on a click elsewhere, and when the block it is about (`about`) is gone.
   */
  ringMenu(title: string, items: readonly RingItem[], x: number, y: number, about = 0): void {
    const el = $('pilemenu');
    const inner = items.filter((it) => !it.far && !it.mid);
    const outer = items.filter((it) => it.far);
    const wide = outer.length > 0;
    const reach = wide ? 138 : 96;
    const frame = $('hud').getBoundingClientRect();
    const px = Math.max(reach, Math.min(frame.width - reach, x - frame.left));
    const py = Math.max(reach, Math.min(frame.height - reach - 28, y - frame.top));
    el.style.left = `${Math.round(px)}px`;
    el.style.top = `${Math.round(py)}px`;
    el.classList.toggle('wide', wide);
    el.textContent = '';
    const hoop = document.createElement('div');
    hoop.className = 'hoop';
    el.appendChild(hoop);
    const what = document.createElement('div');
    what.className = 'what';
    what.textContent = title;
    const place = (it: RingItem, left: number, top: number): void => {
      const b = document.createElement('button');
      if (it.on) b.className = 'on';
      if (it.off) b.classList.add('off');
      b.style.left = `${left.toFixed(1)}px`;
      b.style.top = `${top.toFixed(1)}px`;
      b.setAttribute('aria-label', it.label);
      b.innerHTML = `<svg><use href="#${it.icon}" /></svg>`;
      b.addEventListener('pointerenter', () => (what.textContent = it.off ?? it.label));
      b.addEventListener('pointerleave', () => (what.textContent = title));
      b.addEventListener('click', () => {
        if (it.off) {
          this.host.sfx('error');
          return;
        }
        this.closePileMenu();
        this.host.sfx('click');
        it.act();
      });
      el.appendChild(b);
    };
    // Few choices are spread over the top of the ring, where the eye and the pointer already are.
    inner.forEach((it, i) => {
      const a = inner.length <= 3 ? -Math.PI / 2 + (i - (inner.length - 1) / 2) * 1.05 : (i / inner.length) * Math.PI * 2 - Math.PI / 2;
      place(it, Math.cos(a) * 62, Math.sin(a) * 62);
    });
    outer.forEach((it, i) => {
      const a = (i / outer.length) * Math.PI * 2 - Math.PI / 2 + Math.PI / outer.length;
      place(it, Math.cos(a) * 106, Math.sin(a) * 106);
    });
    for (const it of items) if (it.mid) place(it, 0, 0);
    el.appendChild(what);
    this.ringOpen = true;
    this.ringAbout = about;
    el.classList.remove('hidden');
  }

  /** The ring for one store or several: what each is kept for. A stockpile takes materials and lamps, a rack weapons. */
  pileMenu(ids: number[], x: number, y: number): void {
    const first = this.game.world.blocks[ids[0]];
    if (!first) return;
    const rack = first.type === BT.Rack;
    const now = first.want ?? null;
    const noun = rack ? 'rack' : 'stockpile';
    const which = ids.length > 1 ? `These ${ids.length} ${noun}s` : `This ${noun}`;
    const set = (kind: ResKind | null) => (): void => this.host.issue({ k: 'pile', ids, kind });
    const item = (k: ResKind, far = false): RingItem => ({ icon: RES_ICON[k], label: `Keep for ${RES_NAME[k]}`, on: now === k, far, act: set(k) });
    const items: RingItem[] = rack ? WEAPONS.map((k) => item(k)) : [...PILE_KINDS.filter((k): k is ResKind => k !== null).map((k) => item(k)), ...LAMP_ITEMS.map((k) => item(k, true))];
    items.push({ icon: 'i-any', label: rack ? 'Take whichever weapon is brought first' : 'Take whatever is brought first', on: now === null, mid: true, act: set(null) });
    this.ringMenu(`${which}: ${now ? `kept for ${RES_NAME[now]}` : rack ? 'takes whichever weapon is brought first' : 'takes whatever is brought first'}`, items, x, y, ids[0]);
  }

  /** Close the ring. Returns whether it was open. */
  closePileMenu(): boolean {
    if (!this.ringOpen) return false;
    this.ringOpen = false;
    this.ringAbout = 0;
    $('pilemenu').classList.add('hidden');
    return true;
  }

  // ---- the panel of a bench, the furnace or the beacon -------------------------------------

  /** What the open panel is about: a bench or the furnace (its block), or the beacon. Null when it is shut. */
  private thing: { kind: 'bench' | 'furnace' | 'beacon'; block: number } | null = null;
  private thingSig = '';

  /** Open the panel of a bench (what it is asked to make) or of the furnace (what is in it), at a point on screen. */
  blockPanel(id: number, x: number, y: number): void {
    const b = this.game.world.blocks[id];
    if (!b) return;
    this.openThing({ kind: b.type === BT.Furnace ? 'furnace' : 'bench', block: id }, x, y);
  }

  /** Open the beacon's panel: the souls by its lamp, how far each in the making has come, and the calling of them. */
  beaconPanel(x: number, y: number): void {
    this.openThing({ kind: 'beacon', block: 0 }, x, y);
  }

  private openThing(thing: NonNullable<Hud['thing']>, x: number, y: number): void {
    this.closePileMenu();
    this.thing = thing;
    this.thingSig = '';
    const el = $('thingpanel');
    el.classList.remove('hidden');
    this.updateThing();
    // Beside the point that was clicked, and inside the window.
    const frame = $('hud').getBoundingClientRect();
    const w = el.offsetWidth, h = el.offsetHeight;
    const px = Math.max(8, Math.min(frame.width - w - 8, x - frame.left + 18));
    const py = Math.max(8, Math.min(frame.height - h - 8, y - frame.top - h / 2));
    el.style.left = `${Math.round(px)}px`;
    el.style.top = `${Math.round(py)}px`;
  }

  /** Is the panel of a bench, the furnace or the beacon open? */
  get thingOpen(): boolean {
    return this.thing !== null;
  }

  /** Shut the panel. Returns whether it was open. */
  closeThing(): boolean {
    if (!this.thing) return false;
    this.thing = null;
    $('thingpanel').classList.add('hidden');
    return true;
  }

  private thingAct(act: string, arg: string): void {
    const t = this.thing;
    if (!t) return;
    const sfx = (r: CmdResult): void => this.host.sfx(r.n ? 'click' : 'error');
    if (act === 'close') this.closeThing();
    else if (act === 'more' || act === 'less') this.host.issue({ k: 'order', block: t.block, out: arg as ResKind, delta: act === 'more' ? 1 : -1 }, sfx);
    else if (act === 'pickup') {
      this.host.issue({ k: 'erase', block: t.block }, sfx);
      this.closeThing();
    } else if (act === 'call') this.host.issue(arg ? { k: 'revive', which: arg as 'new' | 'fallen' } : { k: 'revive' }, sfx);
    if (act !== 'close' && act !== 'pickup') this.thingSig = '';
  }

  /** Bring the open panel up to date: it is drawn again whenever what it shows has changed. */
  private updateThing(): void {
    const t = this.thing;
    if (!t) return;
    const g = this.game;
    const el = $('thingpanel');
    const bar = (share: number, cls = ''): string => `<div class="tbar ${cls}"><div style="width:${(Math.max(0, Math.min(1, share)) * 100).toFixed(0)}%"></div></div>`;
    const head = (title: string, sub: string): string => `<div class="thead"><b>${title}</b><button class="link" data-act="close">Close</button></div>${sub ? `<div class="tsub dim">${sub}</div>` : ''}`;
    const chips = (cost: Partial<Record<ResKind, number>>): string =>
      ALL_RES.filter((k) => cost[k]).map((k) => `<span class="${g.res[k] >= cost[k]! ? '' : 'lack'}" title="${resText(k, cost[k]!)} - ${g.res[k]} in store"><svg><use href="#${RES_ICON[k]}" /></svg>${cost[k]}</span>`).join('');
    let html = '';
    if (t.kind === 'beacon') {
      const ready = g.soulsReady();
      const full = g.crew >= MAX_WORKERS;
      const rows: string[] = [];
      const call = (which: 'new' | 'fallen', n: number, label: string): string =>
        `<button class="tbtn${n > 0 && !full ? '' : ' off'}" data-act="call" data-arg="${which}">${label}</button>`;
      rows.push(`<div class="trow"><svg><use href="#i-spirit" /></svg><span class="nm">New souls by the lamp</span><b>${ready.fresh}</b>${call('new', ready.fresh, 'Call out')}</div>`);
      rows.push(`<div class="trow"><svg><use href="#i-revive" /></svg><span class="nm">Fallen, made again</span><b>${ready.fallen}</b>${call('fallen', ready.fallen, 'Call back')}</div>`);
      if (ready.fallen > 0) rows.push(`<div class="tsub dim">${esc(g.soulNames.filter((n) => n).join(', '))}</div>`);
      // Each of the fallen is made again by itself: how far each has come.
      for (const m of g.making) {
        const share = (g.time - m.born) / Math.max(1, m.due - m.born);
        rows.push(`<div class="trow making"><span class="nm">${esc(m.name || 'One of the crew')}</span>${bar(share)}<span class="when">dawn of day ${m.day}</span></div>`);
      }
      const next = g.nextSoul();
      const room = g.crew + g.souls + g.making.length < MAX_WORKERS;
      rows.push(`<div class="trow making"><span class="nm">Next new soul</span>${bar(room ? next : 0, 'new')}<span class="when">${room ? 'at dawn' : 'no room'}</span></div>`);
      const cairns = g.world.cairns.filter((c) => c.lit).length;
      const sub = full
        ? `The rock feeds no more than ${MAX_WORKERS} hands.`
        : `The lamp makes a new soul every morning${cairns ? `, and ${cairns === 1 ? 'one more for the cairn light' : `${cairns} more for the cairn lights`} that ${cairns === 1 ? 'burns' : 'burn'} for the hold` : ''}. One of the crew who falls is made again in two full days.`;
      html = head('The beacon', sub) + rows.join('');
    } else {
      const b = g.world.blocks[t.block];
      if (!b || !b.built) {
        this.closeThing();
        return;
      }
      const name = BLOCKS[b.type].name;
      const foot = `<div class="tfoot"><button class="tbtn${b.demolish ? ' off' : ''}" data-act="pickup">Pick it up</button></div>`;
      if (t.kind === 'furnace') {
        const ore = b.got?.ore ?? 0, brim = b.got?.brim ?? 0;
        const going = b.stock < FURNACE.plate && ore >= FURNACE.ore && brim >= FURNACE.brim;
        const state = b.stock >= FURNACE.plate ? 'The plate is full: the bars must be taken away before it smelts more.' : going ? 'Smelting.' : `Cold: it wants ${FURNACE.ore} ore and ${FURNACE.brim} brimglass for a bar.`;
        html = head(name, `It smelts by itself: ${FURNACE.ore} ore and ${FURNACE.brim} brimglass make one bar of iron, every ${FURNACE.time} seconds. The crew at the workshops keeps it fed from the stockpiles.`)
          + `<div class="trow"><svg><use href="#${RES_ICON.ore}" /></svg><span class="nm">Ore</span>${bar(ore / FURNACE.holds)}<b>${ore}</b><span class="of">/ ${FURNACE.holds}</span></div>`
          + `<div class="trow"><svg><use href="#${RES_ICON.brim}" /></svg><span class="nm">Brimglass</span>${bar(brim / FURNACE.holds)}<b>${brim}</b><span class="of">/ ${FURNACE.holds}</span></div>`
          + `<div class="trow"><svg><use href="#${RES_ICON.iron}" /></svg><span class="nm">Bars on the plate</span>${bar(b.stock / FURNACE.plate, 'new')}<b>${b.stock}</b><span class="of">/ ${FURNACE.plate}</span></div>`
          + `<div class="trow making"><span class="nm">This bar</span>${bar(going ? b.work : 0)}<span class="when">${going ? `${Math.max(0, Math.ceil(FURNACE.time * (1 - b.work)))} s` : ''}</span></div>`
          + `<div class="tsub">${state}</div>` + foot;
      } else {
        const queue = b.orders ?? [];
        const rows = (RECIPES[b.type] ?? []).map((r) => {
          const asked = queue.filter((k) => k === r.out).length;
          // ("a sword and shield" -> "Sword and shield")
          const label = (RES_ONE_A[r.out] ?? RES_NAME[r.out]).replace(/^an? /, '');
          return `<div class="trow order"><svg><use href="#${RES_ICON[r.out]}" /></svg><span class="nm">${label[0].toUpperCase()}${label.slice(1)}</span><span class="pcost">${chips(r.in)}</span>`
            + `<button class="tstep${asked > 0 ? '' : ' off'}" data-act="less" data-arg="${r.out}" aria-label="One fewer">&minus;</button><b>${asked}</b>`
            + `<button class="tstep${queue.length < ORDERS_MOST ? '' : ' off'}" data-act="more" data-arg="${r.out}" aria-label="One more">+</button></div>`;
        });
        // The queue itself, in the order it will be made: the first is the one in work.
        const line = queue.length
          ? `<div class="tqueue">${queue.map((k, i) => `<span class="${i === 0 ? 'now' : ''}" title="${RES_ONE_A[k] ?? RES_NAME[k]}"><svg><use href="#${RES_ICON[k]}" /></svg></span>`).join('')}</div>`
          : '';
        const first = queue.length ? RECIPES[b.type]?.find((r) => r.out === queue[0]) : undefined;
        const why = !queue.length
          ? 'Nothing asked for: add work with +.'
          : g.jobMax.craft === 0
            ? 'The workshops have no hands: give them some in the Work panel.'
            : first && !ALL_RES.every((k) => g.res[k] >= (first.in[k] ?? 0))
              ? `Waiting for material: ${costText(first.in)}.`
              : '';
        html = head(name, `Nothing is made here unasked. ${queue.length} of ${ORDERS_MOST} asked for.`) + rows.join('') + line + (why ? `<div class="tsub">${why}</div>` : '') + foot;
      }
    }
    if (html === this.thingSig) return;
    this.thingSig = html;
    el.innerHTML = html;
  }

  // ---- other players ------------------------------------------------------------------------

  /** Who shares the hold (an empty list in a game of one hides the panel). */
  setPlayers(players: readonly HudPlayer[], you: number): void {
    const el = $('players');
    el.classList.toggle('hidden', players.length === 0);
    el.innerHTML = players.map((p) => `<span class="pchip" style="--c:${p.color}"><i></i>${esc(p.name)}${p.id === you ? '<em>you</em>' : ''}</span>`).join('');
  }

  /** A line someone wrote, in the feed, under their name and colour. */
  chat(name: string, color: string, text: string): void {
    const el = document.createElement('div');
    el.className = 'note';
    el.innerHTML = `<b style="color:${color}">${esc(name)}</b> ${esc(text)}`;
    this.notes.appendChild(el);
    const most = window.innerWidth <= 900 ? 3 : 5;
    while (this.notes.children.length > most) this.notes.firstElementChild!.remove();
    window.setTimeout(() => {
      el.classList.add('out');
      window.setTimeout(() => el.remove(), 450);
    }, 9000 + text.length * 60);
  }

  openChat(): void {
    $('chatbar').classList.remove('hidden');
    $<HTMLInputElement>('chat-say').focus();
  }

  closeChat(): void {
    const bar = $('chatbar');
    if (bar.classList.contains('hidden')) return;
    bar.classList.add('hidden');
    $<HTMLInputElement>('chat-say').blur();
  }

  /** While a shared game is run forward to where the others are: how far along (0-1), or null when level with them. */
  catchUp(done: number | null): void {
    const el = $('catchup');
    if (done === null) {
      el.classList.add('hidden');
      return;
    }
    el.classList.remove('hidden');
    el.innerHTML = `Catching up with the others<div class="bar"><div style="width:${(Math.max(0, Math.min(1, done)) * 100).toFixed(0)}%"></div></div>`;
  }

  // ---- per frame ----------------------------------------------------------------------------

  private describe(u: Unit): string {
    const g = this.game;
    if (u.rag) return 'Knocked off their feet';
    const t = u.task;
    if (fights(u)) {
      if (u.target) return u.role === 'archer' || u.role === 'arbalist' ? 'Shooting' : 'Fighting';
      return u.station >= 0 ? 'Holding a post' : 'Standing watch by the beacon';
    }
    if (t?.t === 'arm') return isFighter(u.role) ? `Fetching ${RES_ONE_A[WEAPON_OF[u.role]]} from a rack` : 'Fetching arms from a rack';
    if (!t) return g.sheltering ? 'Sheltering' : 'Looking for work';
    switch (t.t) {
      case 'build': {
        const bp = g.world.blocks[t.bp];
        // A lamp on its way to another place is fetched and carried, not built.
        if (bp?.from || u.kit !== BT.None) return u.kit !== BT.None ? 'Carrying a lamp to its new place' : 'Fetching a lamp to move it';
        const earth = bp?.type === BT.Earth;
        return earth ? 'Shovelling earth in' : t.phase === 0 ? 'Fetching material' : 'Building';
      }
      case 'gather': {
        const k = g.world.nodes[t.node]?.kind;
        return k === 'tree' ? 'Felling a tree' : k === 'flax' ? 'Cutting flax' : k === 'ore' ? 'Mining ore' : k === 'brim' ? 'Mining brimglass' : 'Breaking a boulder into gravel';
      }
      case 'collect': {
        const piece = g.phys.piece(t.piece);
        return piece?.res === 'logs' ? 'Fetching a log' : 'Fetching a fallen block';
      }
      case 'deposit':
        return 'Carrying a load home';
      case 'haul':
        return t.loose ? 'Fetching goods off the ground' : 'Clearing a stockpile';
      case 'dig':
        return 'Digging';
      case 'bore':
        return 'Mining';
      case 'demolish':
        return 'Taking a block down';
      case 'craft': {
        const shop = g.world.blocks[t.block]?.type;
        if (shop === BT.Loom) return 'Working flax into rope';
        if (shop === BT.Sawhorse) return 'Sawing planks';
        return t.out ? `Making ${RES_ONE_A[t.out] ?? RES_NAME[t.out]} at the ${shop !== undefined ? BLOCKS[shop].name.toLowerCase() : 'bench'}` : 'Working at a bench';
      }
      case 'stoke':
        return `Feeding the furnace with ${RES_NAME[t.kind]}`;
      case 'goto':
        return t.shelter ? 'Running for shelter' : 'Going where you sent them';
      case 'escape':
        return 'Climbing out: there was no way to walk from there';
    }
  }

  /** Is there a workshop of this kind standing? */
  private hasShop(type: BT): boolean {
    const w = this.game.world;
    for (const id of w.workshops) if (w.blocks[id]?.type === type) return true;
    return false;
  }

  private drawDial(): void {
    const g = this.game;
    const ctx = this.dial;
    const W = 168, H = 92;
    ctx.clearRect(0, 0, W, H);
    const cx = W / 2, cy = H - 14, r = 62;
    const dark = g.darkness;
    // Sky arc.
    const grad = ctx.createLinearGradient(0, cy - r, 0, cy);
    const mix = (a: number, b: number): number => Math.round(a + (b - a) * dark);
    grad.addColorStop(0, `rgb(${mix(60, 10)},${mix(120, 16)},${mix(190, 40)})`);
    grad.addColorStop(1, `rgb(${mix(220, 34)},${mix(170, 46)},${mix(120, 84)})`);
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r, Math.PI, 0);
    ctx.closePath();
    ctx.clip();
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);
    // Sun by day, moon by night, travelling left to right.
    const ph = g.phase;
    const night = ph >= 1;
    const t = night ? ph - 1 : ph;
    const a = Math.PI * (1 - t);
    const bx = cx + Math.cos(a) * (r - 15);
    const by = cy - Math.sin(a) * (r - 15);
    ctx.beginPath();
    ctx.arc(bx, by, night ? 6.5 : 8, 0, Math.PI * 2);
    ctx.fillStyle = night ? '#dfe8f5' : '#ffd77a';
    ctx.shadowColor = night ? 'rgba(200,220,255,0.8)' : 'rgba(255,200,90,0.9)';
    ctx.shadowBlur = 12;
    ctx.fill();
    ctx.shadowBlur = 0;
    if (night) {
      ctx.beginPath();
      ctx.arc(bx + 3, by - 2, 5.5, 0, Math.PI * 2);
      ctx.fillStyle = `rgb(${mix(60, 10)},${mix(120, 18)},${mix(190, 44)})`;
      ctx.fill();
    }
    ctx.restore();
    // Horizon: the sea.
    ctx.fillStyle = dark > 0.5 ? '#0c1a26' : '#1d4a5c';
    ctx.fillRect(cx - r, cy, r * 2, 5);
    ctx.strokeStyle = 'rgba(233,228,214,0.25)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(cx, cy, r, Math.PI, 0);
    ctx.stroke();
    // The seven nights.
    const n = FINAL_NIGHT;
    const done = g.stats.nights;
    for (let i = 0; i < n; i++) {
      const x = cx - (n - 1) * 5.5 + i * 11;
      ctx.beginPath();
      ctx.arc(x, H - 4, 2.6, 0, Math.PI * 2);
      ctx.fillStyle = i < done ? '#f2b04a' : i === done && g.night ? '#e2604a' : 'rgba(233,228,214,0.22)';
      ctx.fill();
    }
  }

  update(dt: number, fpsText: string | null): void {
    const g = this.game;
    this.clock += dt;
    // The hint line may change every frame; everything else a few times a second.
    const hint = this.controls.hint;
    if (hint !== this.lastHint) {
      this.lastHint = hint;
      this.hint.textContent = hint;
    }
    this.slow -= dt;
    if (this.slow > 0) return;
    this.slow = 0.15;

    const crew = this.crewEl;
    if (crew.last !== g.crew) {
      crew.last = g.crew;
      crew.b.textContent = String(g.crew);
    }
    const idle = g.jobCrew.idle > 0 ? `${g.jobCrew.idle} idle` : '';
    if (crew.i.textContent !== idle) crew.i.textContent = idle;

    for (const def of WORK_ROWS) {
      const el = this.workEl.get(def.key)!;
      if (def.key !== 'build' && def.key !== 'craft') {
        // Of those under arms, the ones with no arms yet are told apart: "3+1" reads as three armed and one waiting.
        const bare = g.unarmed(def.key);
        const n = bare > 0 ? `${g.countRole(def.key) - bare}+${bare}` : String(g.countRole(def.key));
        if (el.count.textContent !== n) {
          el.count.textContent = n;
          el.count.title = bare > 0 ? `${bare} without ${RES_ONE_A[WEAPON_OF[def.key]]}: building and carrying until a rack has one` : '';
        }
      } else {
        const has = String(g.jobCrew[def.key]);
        if (el.has.textContent !== has) {
          el.has.textContent = has;
          el.has.classList.toggle('some', g.jobCrew[def.key] > 0);
        }
        const max = g.jobMax[def.key] >= MAX_WORKERS ? 'all' : String(g.jobMax[def.key]);
        if (el.count.textContent !== max) el.count.textContent = max;
      }
    }
    this.updateAreas();
    const sum = `${g.crew} hands${g.housed > 0 ? ` · ${g.housed} in the tower` : g.jobCrew.idle > 0 ? ` · ${g.jobCrew.idle} idle` : ''}`;
    const sumEl = $('work-sum');
    if (sumEl.textContent !== sum) sumEl.textContent = sum;
    this.quickEl.forEach((el, i) => el.classList.toggle('cant', !BUILD_CATS[i].work && !g.canAfford(g.costFor(this.controls.quick[i]))));
    if (this.controls.paletteOpen) for (const [type, el] of this.cardEl) el.classList.toggle('cant', !g.canAfford(g.costFor(type)));
    $('btn-bell').classList.toggle('on', g.bell);
    // The two standing orders belong to the hold, not to one player: show them as they stand.
    const sh = $<HTMLInputElement>('chk-shelter');
    if (sh.checked !== g.autoShelter) sh.checked = g.autoShelter;
    const rb = $<HTMLInputElement>('chk-rebuild');
    if (rb.checked !== g.autoRebuild) rb.checked = g.autoRebuild;
    // A stockpile that is gone takes its ring with it.
    if (this.ringOpen && this.ringAbout && !g.world.blocks[this.ringAbout]) this.closePileMenu();

    if (this.storesOpen) this.updateStores();

    // The panel of a bench, the furnace or the beacon, while it is open.
    this.updateThing();

    // Clock.
    const night = g.night;
    const title = night ? `Night ${g.day}` : `Day ${g.day}`;
    const sub = g.peaceful ? (night ? 'A quiet night' : g.sandbox ? 'Sandbox' : 'Build only') : night ? `Dawn in ${clockText(g.untilDawn)}` : `Nightfall in ${clockText(g.untilNight)}`;
    const key = title + sub;
    if (key !== this.lastClock) {
      this.lastClock = key;
      $('clock-title').textContent = title;
      $('clock-sub').textContent = sub;
    }
    let raid = '';
    if (night) {
      // How many are ashore gets a line of its own: a long line wraps badly in a narrow window.
      if (g.enemies - g.wardens > 0) raid = `${g.enemies - g.wardens} ashore`;
    } else if (!g.peaceful && g.untilNight < 75) {
      const plan = g.raidPlan(g.day);
      const parts: string[] = [];
      for (const k of ['scuttler', 'breaker', 'lobber', 'maw']) {
        const c = plan[k as keyof typeof plan];
        if (c > 0) parts.push(`${c} ${RAIDER_NAME[k][c === 1 ? 0 : 1]}`);
      }
      raid = `Tonight: ${parts.join(', ')}`;
    }
    if (raid !== this.lastRaid) {
      this.lastRaid = raid;
      $('clock-raid').textContent = raid;
    }
    const clockEl = $('clock');
    clockEl.classList.toggle('warn', !night && !g.peaceful && g.untilNight < 40);
    clockEl.classList.toggle('night', night);
    this.drawDial();

    // Beacon.
    const b = g.world.beacon;
    const f = Math.max(0, b.hp / b.maxHp);
    $('beacon-fill').style.width = `${(f * 100).toFixed(1)}%`;
    $('beacon-row').classList.toggle('hurt', f < 0.4);
    $('beacon-num').textContent = String(Math.max(0, Math.ceil(b.hp)));

    // Selection.
    const sel = this.controls.selected;
    let html = '';
    if (sel.size === 1) {
      const u = g.byId.get([...sel][0]);
      if (u) {
        const hp = Math.max(0, u.hp / u.maxHp);
        const load = u.carryN > 0 && u.carry ? ` · carrying ${u.carryN} ${RES_NAME[u.carry]}` : '';
        html = `<div class="h">${ROLE_ONE[u.role]}</div><div class="hp"><div style="width:${(hp * 100).toFixed(0)}%"></div></div><div class="dim">${esc(this.describe(u))}${load}</div>`;
      }
    } else if (sel.size > 1) {
      const count = new Map<Role, number>();
      for (const id of sel) {
        const u = g.byId.get(id);
        if (u) count.set(u.role, (count.get(u.role) ?? 0) + 1);
      }
      const parts = ROLES.filter((r) => count.has(r)).map((r) => `${count.get(r)} ${(count.get(r) === 1 ? ROLE_ONE[r] : ROLE_LABEL[r]).toLowerCase()}`);
      html = `<div class="h">${sel.size} selected</div><div class="dim">${parts.join(', ')}</div>`;
    }
    if (html !== this.lastSel) {
      this.lastSel = html;
      this.selinfo.innerHTML = html;
      this.selinfo.classList.toggle('hidden', !html);
    }

    const fps = $('fps');
    if (fpsText === null) fps.classList.add('hidden');
    else {
      fps.classList.remove('hidden');
      fps.textContent = fpsText;
    }
  }
}

export { NIGHT_LEN };
