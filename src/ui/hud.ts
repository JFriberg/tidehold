import { ALL_RES, BLOCKS, BT, BUILD_GROUPS, BUILD_GROUP_NAME, FINAL_NIGHT, LAMP_ITEMS, LIMITED, LIMIT_MAX, NIGHT_LEN, PILE_CAPS, RES_NAME, ROLES, WEAPONS, costText, recipeFor, type ResKind, type Role, YIELD } from '../sim/config';
import type { Game } from '../sim/game';
import type { Ev } from '../sim/world';
import { type Unit, fights } from '../sim/units';
import { TRADE as ROLE_COLOR } from '../art/palette';
import type { CmdResult, Command } from '../sim/commands';
import { BUILD_KEYS, PILE_KINDS, type Controls, type Tool } from './controls';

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
}

/** Someone sharing the hold, as the HUD lists them. */
export interface HudPlayer {
  id: number;
  name: string;
  color: string;
}

const $ = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;

const ROLE_LABEL: Record<Role, string> = {
  builder: 'Builders', woodcutter: 'Woodcutters', forager: 'Foragers', quarrier: 'Quarriers', miner: 'Miners', crafter: 'Crafters', guard: 'Guards', archer: 'Archers',
};
const ROLE_ONE: Record<Role, string> = {
  builder: 'Builder', woodcutter: 'Woodcutter', forager: 'Forager', quarrier: 'Quarrier', miner: 'Miner', crafter: 'Crafter', guard: 'Guard', archer: 'Archer',
};
const ROLE_TIP: Record<Role, string> = {
  builder: 'Builders set blocks, dig, fill and take things down, and lend a hand at the workshops when there is nothing to build. Everyone you take out of another trade comes back here.',
  woodcutter: 'Fell trees for logs. Logs are sawn into planks at a sawhorse. Trees grow back in time.',
  forager: 'Cut flax for the loom. Flax is scarcer than trees and grows back slowly.',
  quarrier: 'Dig wherever you have marked the ground, and break stone from boulders the rest of the time.',
  miner: 'Dig where you have marked the ground, and work the outcrops and vents that show where ore and brimstone lie in the rock.',
  crafter: 'Work the sawhorse, loom, furnace and lamp bench: logs into planks, flax into rope, ore and brimstone into iron, iron and brimstone into brimglass.',
  guard: `Fight hand to hand and hold a post. Each fetches a blade from a weapon rack, and works as a builder until there is one. Blades are forged at a furnace: ${costText(recipeFor('blade')!.r.in)}.`,
  archer: `Shoot from a distance, farther from up high. Each fetches a bow from a weapon rack, and works as a builder until there is one. Bows are made at a sawhorse: ${costText(recipeFor('bow')!.r.in)}.`,
};
/** The materials: what the bar along the top counts. Weapons and lamps are counted where they are kept. */
const BAR: readonly ResKind[] = ALL_RES.filter((k) => !WEAPONS.includes(k) && !LAMP_ITEMS.includes(k));
/** The stores panel, top to bottom: each raw thing above what is made of it, then the weapons, then the lamps. */
const STORE_ROWS: readonly ResKind[] = ['logs', 'wood', 'gravel', 'stone', 'ore', 'iron', 'brim', 'glass', 'flax', 'rope', 'blade', 'bow', 'relay', 'sear', 'spark', 'mend', 'kindle'];
/** How much one press of a stepper changes what is enough: a stack of it, or one weapon. */
const limitStep = (k: ResKind): number => (WEAPONS.includes(k) ? 1 : PILE_CAPS[k]);
const TOOL_ICON: Record<number, string> = {
  [BT.Stone]: 'i-b-stone', [BT.Wood]: 'i-b-wood', [BT.Stairs]: 'i-b-stairs', [BT.Gate]: 'i-b-gate', [BT.Depot]: 'i-b-depot',
  [BT.Corner]: 'i-b-corner', [BT.Pillar]: 'i-b-pillar', [BT.Winder]: 'i-b-winder', [BT.Long]: 'i-b-long', [BT.Rack]: 'i-b-rack',
  [BT.Sawhorse]: 'i-b-sawhorse', [BT.Loom]: 'i-b-loom', [BT.Furnace]: 'i-b-furnace', [BT.Ballista]: 'i-b-ballista',
  [BT.Catapult]: 'i-b-catapult', [BT.Keg]: 'i-b-keg', [BT.Spikes]: 'i-b-spikes', [BT.Brazier]: 'i-b-brazier', [BT.Ward]: 'i-b-ward',
  [BT.Span]: 'i-b-span', [BT.Bench]: 'i-b-bench', [BT.Relay]: 'i-b-relay', [BT.Spark]: 'i-b-spark', [BT.Mend]: 'i-b-mend', [BT.Kindler]: 'i-b-kindler',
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
  wood: 'i-wood', logs: 'i-logs', stone: 'i-stone', gravel: 'i-gravel', ore: 'i-ore', iron: 'i-iron', flax: 'i-flax', rope: 'i-rope', brim: 'i-brim', glass: 'i-glass',
  blade: 'i-blade', bow: 'i-bow', relay: 'i-b-relay', sear: 'i-b-ward', spark: 'i-b-spark', mend: 'i-b-mend', kindle: 'i-b-kindler',
};
const TOOL_LABEL: Record<number, string> = {
  [BT.Stone]: 'Stone', [BT.Wood]: 'Timber', [BT.Stairs]: 'Stairs', [BT.Gate]: 'Gate', [BT.Depot]: 'Stockpile',
  [BT.Corner]: 'Rounded', [BT.Pillar]: 'Pillar', [BT.Winder]: 'Winder', [BT.Long]: 'Long', [BT.Rack]: 'Rack',
  [BT.Sawhorse]: 'Sawhorse', [BT.Loom]: 'Loom', [BT.Furnace]: 'Furnace', [BT.Ballista]: 'Ballista',
  [BT.Catapult]: 'Catapult', [BT.Keg]: 'Keg', [BT.Spikes]: 'Spikes', [BT.Brazier]: 'Brazier', [BT.Ward]: 'Sear',
  [BT.Span]: 'Bridge', [BT.Bench]: 'Bench', [BT.Relay]: 'Relay', [BT.Spark]: 'Spark', [BT.Mend]: 'Mend', [BT.Kindler]: 'Kindle',
};
const GROUP_TIP = [
  'Masonry|Stone and timber blocks, rounded corners, pillars, straight and corner stairs, gates and bridge spans: what a castle is made of.',
  'Works|Stockpiles to keep materials and lamps in, weapon racks, and the workshops that turn what the crew gathers into what you build with.',
  'War|Machines and traps that fight for you.',
  'Wards|Lamps lit from the beacon. Relay lamps carry its light outwards; wards work only where light reaches.',
];
/** What a raw material waits for: the workshop that turns it into something you can build with. */
const RAW_SHOP: Partial<Record<ResKind, { type: BT; name: string }>> = {
  logs: { type: BT.Sawhorse, name: 'sawhorse' },
  flax: { type: BT.Loom, name: 'loom' },
  ore: { type: BT.Furnace, name: 'furnace' },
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
  private readonly resEl: Record<ResKind | 'crew', { root: HTMLElement; b: HTMLElement; i: HTMLElement; last: number }>;
  private readonly roleEl = new Map<Role, { count: HTMLElement; plus: HTMLButtonElement | null; minus: HTMLButtonElement | null }>();
  private readonly toolEl = new Map<string, HTMLElement>();
  private readonly groupEl: HTMLElement[] = [];
  private pieces!: HTMLElement;
  private shownGroup = -1;
  private readonly dial: CanvasRenderingContext2D;
  private readonly notes = $('notes');
  private readonly hint = $('hint');
  private readonly selinfo = $('selinfo');
  private readonly tip = $('tip');
  private slow = 0;
  private lastHint = '';
  private lastSel = '';
  private lastClock = '';
  private lastLight = '';
  private lastRaid = '';
  private lastNote = '';
  private lastNoteT = -10;
  private clock = 0;

  constructor(private readonly controls: Controls, private readonly host: HudHost, game: Game) {
    this.game = game;
    const chip = (id: string): { root: HTMLElement; b: HTMLElement; i: HTMLElement; last: number } => {
      const root = $(id);
      return { root, b: root.querySelector('b')!, i: root.querySelector('i')!, last: -1 };
    };
    this.resEl = { crew: chip('res-crew') } as typeof this.resEl;
    for (const k of BAR) this.resEl[k] = chip(`res-${k}`);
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
    for (const k of Object.values(this.resEl)) k.last = -1;
    this.lastSel = '';
    // (Forgotten, not just emptied: the line on screen may still say what the last game left there.)
    this.lastRaid = '?';
    this.lastClock = '';
    this.lastLight = '?';
    for (const el of this.storeEl.values()) el.last = '';
    $<HTMLInputElement>('chk-shelter').checked = game.autoShelter;
    $<HTMLInputElement>('chk-rebuild').checked = game.autoRebuild;
    this.selectionChanged();
  }

  // ---- building the static parts ------------------------------------------------------------

  private buildRoles(): void {
    const box = $('roles');
    box.textContent = '';
    for (const role of ROLES) {
      const row = document.createElement('div');
      row.className = 'role';
      row.dataset.tip = `${ROLE_LABEL[role]}|${ROLE_TIP[role]}`;
      const color = `#${ROLE_COLOR[role].toString(16).padStart(6, '0')}`;
      const pool = role === 'builder';
      row.innerHTML =
        `<svg style="color:${color}"><use href="#i-${role}" /></svg><span class="name">${ROLE_LABEL[role]}</span>` +
        (pool ? '<span></span>' : '<button class="minus" aria-label="One fewer">&minus;</button>') +
        '<span class="count">0</span>' +
        (pool ? '<span></span>' : '<button class="plus" aria-label="One more">+</button>');
      box.appendChild(row);
      const plus = row.querySelector<HTMLButtonElement>('.plus');
      const minus = row.querySelector<HTMLButtonElement>('.minus');
      plus?.addEventListener('click', (e) => {
        this.host.issue({ k: 'role', role, delta: e.shiftKey ? 5 : 1 }, (r) => this.host.sfx(r.n ? 'click' : 'error'));
      });
      minus?.addEventListener('click', (e) => {
        this.host.issue({ k: 'role', role, delta: e.shiftKey ? -5 : -1 }, (r) => this.host.sfx(r.n ? 'click' : 'error'));
      });
      // Clicking a trade's name selects everyone in it.
      row.querySelector('.name')!.addEventListener('click', () => {
        const ids = this.game.units.filter((u) => u.alive && u.team === 0 && u.role === role).map((u) => u.id);
        this.controls.select(ids);
        this.host.sfx('click');
      });
      this.roleEl.set(role, { count: row.querySelector('.count')!, plus, minus });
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
    const add = (key: string, icon: string, label: string, hotkey: string, tip: string, tool: Tool): void => {
      bar.appendChild(make(key, icon, label, hotkey, tip, () => this.controls.setTool(tool)));
    };
    const sep = (): void => {
      const s = document.createElement('div');
      s.className = 'tsep';
      bar.appendChild(s);
    };
    add('select', 'i-select', 'Select', 'Esc', 'Select|Click or drag a box around your crew, then right-click to send them somewhere, at a raider, to a tree, boulder, flax or outcrop, or to a workshop.', { kind: 'select' });
    sep();
    // The four groups, and the pieces of whichever is open.
    const tabs = document.createElement('div');
    tabs.className = 'tgroups';
    this.groupEl.length = 0;
    BUILD_GROUP_NAME.forEach((name, i) => {
      const b = document.createElement('button');
      b.textContent = name;
      b.dataset.tip = `${GROUP_TIP[i]}|Tab opens the next group`;
      b.addEventListener('click', () => {
        this.controls.setGroup(i);
        this.host.sfx('click');
      });
      tabs.appendChild(b);
      this.groupEl.push(b);
    });
    bar.appendChild(tabs);
    this.pieces = document.createElement('div');
    this.pieces.className = 'tpieces';
    bar.appendChild(this.pieces);
    this.shownGroup = -1;
    sep();
    add('dig', 'i-dig', 'Dig', 'G', `Dig|Lower the ground one level at a time: quarries, ditches, level building ground. Soil gives nothing. Every cell of rock gives ${YIELD.min} to ${YIELD.max} gravel, and one more for every ${YIELD.per} levels down; rock with ore or brimstone in it gives that instead. The crew always leaves itself a way out.`, { kind: 'dig' });
    add('mine', 'i-tunnel', 'Mine', 'U', 'Mine|Go into the ground for what is in it. Point at a bank or a pit wall and drag into it for a drift, or drag across open ground to cut a way down; R / F slope it. Shift-drag from a wall opens a gallery. The deeper a cell lies, the more it gives, and the lodes lie in clusters down there.', { kind: 'mine' });
    const earth = BLOCKS[BT.Earth];
    add(`b${BT.Earth}`, 'i-fill', 'Fill', 'T', `Fill|${earth.desc} Drag over the ground; drag again to go higher.|Costs nothing`, { kind: 'build', type: BT.Earth });
    add('level', 'i-level', 'Level', 'L', `Level|Flatten ground. Drag over it: all of it is brought to the height of the cell the drag starts on - dug down where it stands higher, filled up with spoil where it lies lower.|Costs nothing but the work`, { kind: 'level' });
    add('erase', 'i-erase', 'Take down', 'X', 'Take down|Withdraw blueprints and mine marks, or mark built blocks to be salvaged by builders (you get the material back).', { kind: 'erase' });
    sep();
    bar.appendChild(make('cut', 'i-cut', 'Cutaway', 'C', 'Cutaway|Cut the view open at a level, leaving out everything above it, to see into mines and pits. The , and . keys move the cut down and up.', () => this.controls.toggleCut()));
  }

  /** Fill in the pieces of the toolbar group that is open. */
  private showGroup(group: number): void {
    if (group === this.shownGroup) return;
    this.shownGroup = group;
    for (const k of [...this.toolEl.keys()]) if (/^b\d+$/.test(k) && k !== `b${BT.Earth}`) this.toolEl.delete(k);
    this.pieces.textContent = '';
    BUILD_GROUPS[group].forEach((type, i) => {
      const def = BLOCKS[type];
      const b = document.createElement('button');
      b.className = 'tool';
      b.dataset.tip = `${def.name}|${def.desc}|${costText(def.cost)}`;
      b.innerHTML = `<svg><use href="#${TOOL_ICON[type]}" /></svg><span class="key">${BUILD_KEYS[i] ?? ''}</span><span class="lbl">${TOOL_LABEL[type]}</span>`;
      b.addEventListener('click', () => {
        this.controls.setTool({ kind: 'build', type });
        this.host.sfx('click');
      });
      this.pieces.appendChild(b);
      this.toolEl.set(`b${type}`, b);
    });
    this.groupEl.forEach((el, i) => el.classList.toggle('on', i === group));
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
    $('btn-stores').addEventListener('click', () => {
      this.toggleStores();
      this.host.sfx('click');
    });
    $('btn-stores-close').addEventListener('click', () => this.toggleStores(false));
    $('btn-revive').addEventListener('click', () => this.host.issue({ k: 'revive' }, (r) => this.host.sfx(r.n ? 'click' : 'error')));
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
      },
      true,
    );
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
    this.showGroup(this.controls.group);
    const t = this.controls.tool;
    const key = t.kind === 'build' ? `b${t.type}` : t.kind;
    for (const [k, el] of this.toolEl) el.classList.toggle('on', k === key);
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
        note.textContent = k === 'gravel' ? 'counts as stone' : k === 'glass' || LAMP_ITEMS.includes(k) ? 'made to order' : '';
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
        el.val.classList.toggle('hit', lim !== undefined && g.enough(k));
      }
      // The lamps and brimglass take a line only when there are some.
      const quiet = (LAMP_ITEMS.includes(k) || k === 'glass') && kept + about === 0;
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
      if (u.target) return u.role === 'archer' ? 'Shooting' : 'Fighting';
      return u.station >= 0 ? 'Holding a post' : 'Standing watch by the beacon';
    }
    if (t?.t === 'arm') return u.role === 'archer' ? 'Fetching a bow from a rack' : 'Fetching a blade from a rack';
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
        return k === 'tree' ? 'Felling a tree' : k === 'flax' ? 'Cutting flax' : k === 'ore' ? 'Mining ore' : k === 'brim' ? 'Mining brimstone' : 'Breaking a boulder into gravel';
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
        return shop === BT.Loom ? 'Working flax into rope' : shop === BT.Furnace ? 'Smelting iron' : shop === BT.Bench ? 'Casting brimglass' : 'Sawing planks';
      }
      case 'goto':
        return t.shelter ? 'Running for shelter' : 'Going where you sent them';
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

    const need: Partial<Record<ResKind, number>> = g.blueprintNeed();
    const crafters = g.countRole('crafter') + g.countRole('builder');
    for (const k of BAR) {
      const el = this.resEl[k];
      const v = g.res[k];
      if (v !== el.last) {
        if (el.last >= 0 && v > el.last) {
          el.root.classList.remove('bump');
          void el.root.offsetWidth;
          el.root.classList.add('bump');
        }
        el.last = v;
        el.b.textContent = String(v);
      }
      const raw = RAW_SHOP[k];
      let short = false;
      let txt = '';
      if (raw) {
        // A raw material that cannot be worked says what it is waiting for.
        if (v > 0 && !this.hasShop(raw.type)) txt = `no ${raw.name}`;
        else if (v > 0 && k === 'ore' && g.res.brim < 1) txt = 'no brimstone';
        else if (v > 0 && crafters === 0) txt = 'no crafter';
        short = txt !== '';
      } else {
        const want = need[k] ?? 0;
        short = want > v;
        if (short) txt = `need ${want}`;
      }
      // Nowhere left to put more of it: the gatherers of it have stopped.
      if (!txt && v > 0 && g.roomFor(k) <= 0) txt = 'full';
      // Or there is as much of it as the keeper set as the most to gather (see the stores panel).
      else if (!txt && v > 0 && LIMITED.includes(k) && g.enough(k)) txt = 'max';
      // What lies on the ground waiting for room is not counted above: a dotted tag says how much there is.
      const lying = g.looseTotal(k);
      if (!short && lying > 0) txt = `+${lying}`;
      el.root.classList.toggle('lying', !short && lying > 0);
      const more = lying > 0 ? `${lying} more lie loose on the ground, to be carried in when a store has room.` : '';
      if ((el.root.dataset.more ?? '') !== more) {
        if (more) el.root.dataset.more = more;
        else delete el.root.dataset.more;
      }
      el.root.classList.toggle('short', short);
      el.root.classList.toggle('none', v === 0 && !short);
      if (el.i.textContent !== txt) el.i.textContent = txt;
    }
    const crew = this.resEl.crew;
    if (crew.last !== g.crew) {
      crew.last = g.crew;
      crew.b.textContent = String(g.crew);
    }
    const idle = g.idleCrew > 0 ? `${g.idleCrew} idle` : '';
    if (crew.i.textContent !== idle) crew.i.textContent = idle;

    for (const role of ROLES) {
      const el = this.roleEl.get(role)!;
      // Of the watch, those who have no weapon yet are told apart: "3 (1 unarmed)" reads as "3", with one waiting.
      const bare = role === 'guard' || role === 'archer' ? g.unarmed(role) : 0;
      const n = bare > 0 ? `${g.countRole(role) - bare}+${bare}` : String(g.countRole(role));
      if (el.count.textContent !== n) {
        el.count.textContent = n;
        el.count.title = bare > 0 ? `${bare} without a ${role === 'guard' ? 'blade' : 'bow'}: working as ${bare === 1 ? 'a builder' : 'builders'} until a rack has one` : '';
      }
    }
    for (const type of BUILD_GROUPS[this.shownGroup] ?? []) this.toolEl.get(`b${type}`)?.classList.toggle('cant', !g.canAfford(BLOCKS[type].cost));
    this.toolEl.get(`b${BT.Earth}`)!.classList.toggle('cant', !g.canAfford(BLOCKS[BT.Earth].cost));
    $('btn-bell').classList.toggle('on', g.bell);
    // The two standing orders belong to the hold, not to one player: show them as they stand.
    const sh = $<HTMLInputElement>('chk-shelter');
    if (sh.checked !== g.autoShelter) sh.checked = g.autoShelter;
    const rb = $<HTMLInputElement>('chk-rebuild');
    if (rb.checked !== g.autoRebuild) rb.checked = g.autoRebuild;
    // A stockpile that is gone takes its ring with it.
    if (this.ringOpen && this.ringAbout && !g.world.blocks[this.ringAbout]) this.closePileMenu();

    if (this.storesOpen) this.updateStores();

    // The fallen, and the light the beacon has gathered for them.
    const lightRow = $('light-row');
    const waiting = g.spirits > 0;
    lightRow.classList.toggle('hidden', !waiting);
    if (waiting) {
      const pct = Math.floor(g.charge * 100);
      const ready = g.reviveBar() === '';
      const lkey = `${g.spirits}|${pct}|${ready}`;
      if (lkey !== this.lastLight) {
        this.lastLight = lkey;
        $('light-num').textContent = String(g.spirits);
        $('light-fill').style.width = `${pct}%`;
        const btn = $<HTMLButtonElement>('btn-revive');
        btn.disabled = !ready;
        btn.textContent = ready ? 'Call back' : `${pct}%`;
        lightRow.classList.toggle('ready', ready);
      }
    } else this.lastLight = '';

    // Clock.
    const night = g.night;
    const title = night ? `Night ${g.day}` : `Day ${g.day}`;
    const sub = g.peaceful ? (night ? 'A quiet night' : 'Build only') : night ? `Dawn in ${clockText(g.untilDawn)}` : `Nightfall in ${clockText(g.untilNight)}`;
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
