import * as THREE from 'three';
import { BT, LAMP_BLOCK, ROLES, UNITS, WEAPONS, isFighter, type ResKind, type Role, DRAWN } from '../sim/config';
import type { Game } from '../sim/game';
import { JUMP_PREP, SEG_CLIMB, SEG_DROP, SEG_HOP, SEG_JUMP, SEG_LADDER, groundLift, type Unit } from '../sim/units';
import { artMaterial } from '../art/kit';
import { deviceObject } from '../art/machines';
import { LOAD, RIG, SEAT, TOOL, crewArm, crewBody, crewLeg, mouthOrgan, pipe, shield, stool, whittledHorse, whittlingKnife } from '../art/folk';
import { TIDE_RIG, breakerArm, breakerBody, breakerClub, earthCube, lobberBody, mawBody, mawJaw, scuttlerBody, stiltLeg, stumpLeg } from '../art/tideborn';
import { Pool } from './worldView';

/** What the view remembers about a unit between frames, to move it smoothly. */
interface Anim {
  walk: number;
  aim: number;
  phase: number;
  /** How far sat down, 0..1: it sinks onto its stool, and gets up from it, over a moment. */
  sit: number;
}

/** What a hand with nothing to do passes the time with, by turns: a pipe, a mouth organ, a horse to whittle. */
export const PASTIMES = 3;
/** How much bigger than it was first made the whittled horse is drawn: big enough to see what it is from where the game is played. */
const HORSE = 1.45;

/** Walk-cycle speed, radians a second. */
// (Longer legs take fewer steps to cover the same ground.)
const STRIDE = { worker: 7.4, scuttler: 13.5, breaker: 5.4, lobber: 7, maw: 4.6 } as const;

const M = new THREE.Matrix4();
const B = new THREE.Matrix4();
const L = new THREE.Matrix4();
const H = new THREE.Matrix4();
const Q = new THREE.Quaternion();
const E = new THREE.Euler();
const V = new THREE.Vector3();
const S = new THREE.Vector3();
const COL = new THREE.Color();
const HURT = new THREE.Color(2.0, 0.72, 0.66);
const EMBER = new THREE.Color(1.7, 0.6, 0.22);
/** A raider in a ward's light: bleached, as if seen at noon. */
const SEARED = new THREE.Color(1.9, 1.75, 1.15);
/** What is carried in a basket. (A lamp is carried as the lamp itself, on the back.) */
const LOADS = ['wood', 'stone', 'iron', 'rope', 'brim', 'parts', 'gravel', 'logs', 'ore', 'flax', 'halberd', 'sword', 'crossbow', 'bow'] as const;
/** The clothes that go with each kit of arms, by the number the game keeps for them (0: a worker's own). */
const GARB: readonly Role[] = ['builder', 'halberdier', 'archer', 'knight', 'arbalist'];

/** A part's place on its parent: position, then rotation about x, y, z (applied z first), then scale. */
function local(out: THREE.Matrix4, px: number, py: number, pz: number, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx): THREE.Matrix4 {
  E.set(rx, ry, rz, 'XYZ');
  Q.setFromEuler(E);
  V.set(px, py, pz);
  S.set(sx, sy, sz);
  return out.compose(V, Q, S);
}

const smooth = (t: number): number => {
  const k = Math.min(1, Math.max(0, t));
  return k * k * (3 - 2 * k);
};

const ringGeo = new THREE.RingGeometry(0.43, 0.5, 40).rotateX(-Math.PI / 2);
const ringMat = new THREE.MeshBasicMaterial({ color: 0xffd27a, transparent: true, opacity: 0.95, depthWrite: false, fog: false });
const ringMatFoe = new THREE.MeshBasicMaterial({ color: 0xff6a55, transparent: true, opacity: 0.95, depthWrite: false, fog: false });

/** The crew and the raiders. Every figure is posed from a few instanced parts each frame. */
/** The trade a hand is seen in: its own - or, for one of the watch whose arms are not there yet, that of the work they do meanwhile. */
const seenAs = (u: Unit): Role => (isFighter(u.role) && !u.armed ? u.guise || 'builder' : u.role);

export class UnitsView {
  readonly group = new THREE.Group();
  private readonly anims = new Map<number, Anim>();
  private readonly pools: Pool[] = [];
  private readonly body = new Map<Role, Pool>();
  private readonly tool = new Map<Role, Pool>();
  private readonly load = {} as Partial<Record<ResKind | 'kit', Pool>>;
  private readonly arm: Pool;
  private readonly leg: Pool;
  private readonly shield: Pool;
  /** A stool for whoever sits by the beacon, and what they pass the time with. */
  private readonly stool: Pool;
  private readonly pastime: Pool[];
  private readonly knife: Pool;
  private readonly stilt: Pool;
  private readonly stump: Pool;
  private readonly scuttler: Pool;
  private readonly breaker: Pool;
  private readonly club: Pool;
  private readonly claw: Pool;
  private readonly lobber: Pool;
  private readonly maw: Pool;
  private readonly jaw: Pool;
  /** The cube of earth a raider carries to fill a moat. */
  private readonly cube: Pool;
  private readonly ring: Pool;
  private readonly ringFoe: Pool;
  private last = 0;
  /** Lamps on their way to another place: each rides on its carrier's back as itself, with no light in it. */
  private readonly lamps = new Map<BT, { o: THREE.Group; used: boolean }[]>();

  constructor(private readonly game: Game) {
    const mat = artMaterial();
    const pool = (geo: THREE.BufferGeometry, cap: number): Pool => {
      const p = new Pool(geo, mat, cap, this.group);
      this.pools.push(p);
      return p;
    };
    for (const r of ROLES) {
      this.body.set(r, pool(crewBody(r), 16));
      this.tool.set(r, pool(TOOL[r](), 16));
    }
    this.arm = pool(crewArm(), 64);
    this.leg = pool(crewLeg(), 64);
    this.shield = pool(shield(), 16);
    this.stool = pool(stool(), 16);
    this.pastime = [pool(pipe(), 8), pool(mouthOrgan(), 8), pool(whittledHorse(), 8)];
    this.knife = pool(whittlingKnife(), 8);
    for (const k of LOADS) this.load[k] = pool(LOAD[k](), 8);
    this.load.kit = pool(LOAD.kit(), 8);
    this.stilt = pool(stiltLeg(), 128);
    this.stump = pool(stumpLeg(), 32);
    this.scuttler = pool(scuttlerBody(), 32);
    this.breaker = pool(breakerBody(), 16);
    this.club = pool(breakerClub(), 16);
    this.claw = pool(breakerArm(), 16);
    this.lobber = pool(lobberBody(), 16);
    this.maw = pool(mawBody(), 4);
    this.jaw = pool(mawJaw(), 4);
    this.cube = pool(earthCube(), 4);
    this.ring = new Pool(ringGeo, ringMat, 32, this.group, false);
    this.ringFoe = new Pool(ringGeo, ringMatFoe, 8, this.group, false);
    this.ring.mesh.renderOrder = 9;
    this.ringFoe.mesh.renderOrder = 9;
    this.pools.push(this.ring, this.ringFoe);
  }

  /** The model of a lamp that is being carried: one that no other carrier is using this frame. */
  private lampOnBack(type: BT): THREE.Group {
    let list = this.lamps.get(type);
    if (!list) this.lamps.set(type, (list = []));
    let e = list.find((q) => !q.used);
    if (!e) {
      const o = deviceObject(type);
      // Taken up, it is out of the light: whatever glows in it is dark.
      for (const name of ['light', 'hot', 'fire', 'foot']) {
        const glow = o.getObjectByName(name);
        if (glow) glow.visible = false;
      }
      o.matrixAutoUpdate = false;
      this.group.add(o);
      list.push((e = { o, used: false }));
    }
    e.used = true;
    e.o.visible = true;
    return e.o;
  }

  /** Draw a part: `L` is its place on the unit, `B` the unit's place in the world. */
  private put(p: Pool, part: THREE.Matrix4 = L): void {
    M.multiplyMatrices(B, part);
    p.push(M, COL);
  }

  update(time: number, selected: ReadonlySet<number>, hover: number): void {
    const game = this.game;
    const dt = Math.min(0.1, Math.max(0, time - this.last));
    this.last = time;
    for (const p of this.pools) p.begin();
    for (const list of this.lamps.values()) for (const e of list) e.used = false;

    for (const u of game.units) {
      if (u.inside) continue; // in the tower: nothing of it shows
      const def = UNITS[u.kind];
      let a = this.anims.get(u.id);
      if (!a) {
        a = { walk: 0, aim: 0, phase: u.seed * 20, sit: 0 };
        this.anims.set(u.id, a);
      }
      const moving = u.seg !== null && !u.rag;
      const blend = Math.min(1, dt * 10);
      a.walk += ((moving ? 1 : 0) - a.walk) * blend;
      a.phase += dt * STRIDE[u.kind] * (0.25 + 0.75 * a.walk);
      const armed = u.target !== 0 && u.alive && !u.rag;
      a.aim += ((armed && !moving ? 1 : 0) - a.aim) * Math.min(1, dt * 7);
      // Down onto the stool over a moment; up off it at once (the stool is put away as they rise).
      const sitting = u.sat && u.alive && !u.rag && !moving;
      a.sit += ((sitting ? 1 : 0) - a.sit) * Math.min(1, dt * (sitting ? 4.5 : 16));
      if (a.sit < 0.002) a.sit = 0;

      // The models were made for a crew one cell tall: each kind is drawn as much larger as it now stands.
      const size = DRAWN[u.kind];
      let scale = size;
      if (!u.alive) scale *= 1 - THREE.MathUtils.smoothstep(u.deadT, 1.7, 2.6);
      if (u.hurt > 0) scale *= 1 + Math.min(0.3, u.hurt) * 0.3;
      if (u.burn && u.alive) scale *= 0.55 + 0.45 * Math.max(0, u.hp / u.maxHp);
      scale = Math.max(0.001, scale);

      // Colour: a little difference between one and the next, a flash when hit, embers at dawn.
      const tone = u.team === 0 ? 0.96 + u.seed * 0.08 : 0.86 + u.seed * 0.28;
      COL.setRGB(tone, tone, tone);
      if (u.burn && u.alive) COL.lerp(EMBER, 0.45 + 0.25 * Math.sin(time * 14 + u.seed * 40));
      else if (u.slow > 0 && u.alive) COL.lerp(SEARED, 0.22 + 0.1 * Math.sin(time * 19 + u.seed * 30));
      if (u.hurt > 0) COL.lerp(HURT, Math.min(1, u.hurt * 4));

      const seg = moving ? u.seg : null;
      const climbing = seg !== null && (seg.kind === SEG_CLIMB || seg.kind === SEG_LADDER);
      // A jump: how far through it, 0..1 (or -1 when not jumping).
      const jump = seg !== null && seg.kind === SEG_JUMP ? Math.min(1, seg.t / seg.dur) : -1;
      let squash = 1;
      const strike = Math.min(1, Math.max(0, u.swing / 0.3));
      // Ready to hit again soon: draw back.
      const windup = armed && u.cd > 0 ? smooth(1 - u.cd / 0.45) : armed ? 1 : 0;
      let lean = 0, roll = 0, bob = 0;

      if (u.rag) {
        V.set(u.x, u.y + def.height * 0.5, u.z);
        Q.set(u.qx, u.qy, u.qz, u.qw);
        S.setScalar(scale);
        B.compose(V, Q, S);
        B.multiply(H.makeTranslation(0, (-def.height * 0.5) / size, 0));
      } else {
        const sw = Math.sin(a.phase);
        bob = Math.abs(sw) * 0.03 * def.height * a.walk;
        lean = 0.1 * a.walk;
        if (u.stun > 0) lean -= 0.5 * Math.min(1, u.stun);
        if (u.kind === 'worker') {
          if (climbing) lean = -0.14;
          if (jump >= 0) {
            // Gather: knees bend and the body sinks. Spring: stretched and leaning into it. Land: sink again.
            if (jump < JUMP_PREP) {
              const k = Math.sin((jump / JUMP_PREP) * Math.PI * 0.5);
              squash = 1 - 0.2 * k;
              lean = 0.3 * k;
              bob = 0;
            } else {
              const j = (jump - JUMP_PREP) / (1 - JUMP_PREP);
              squash = j < 0.25 ? 0.8 + 0.28 * smooth(j / 0.25) : j > 0.82 ? 1.08 - 0.2 * smooth((j - 0.82) / 0.18) : 1.08;
              lean = 0.3 - 0.4 * j;
              bob = 0;
            }
          } else if (seg !== null && seg.kind === SEG_HOP) {
            lean = 0.2;
            const k = seg.t / seg.dur;
            if (k > 0.86) squash = 1 - 0.12 * smooth((k - 0.86) / 0.14);
          }
          if (u.work > 0 && !moving) {
            const t = u.task;
            // Sawing, weaving and cutting flax are done bent over the work; the rest is a blow at a time.
            if (t !== null && t.t === 'craft') lean += 0.2 + 0.05 * Math.sin(u.work * 9.5);
            else if (t !== null && t.t === 'gather' && seenAs(u) === 'forager') lean += 0.42 + 0.08 * Math.sin(u.work * 6);
            else lean += 0.26 * (1 - this.lift(u.work));
          }
          lean += 0.3 * strike;
          if (a.sit > 0) {
            // Sat on its stool: bent over the knife and the horse, or swaying to its own tune.
            const pastime = u.id % PASTIMES;
            lean += a.sit * (pastime === 2 ? 0.2 : 0.04);
            if (pastime === 1) roll += a.sit * 0.07 * Math.sin(time * 2.3 + u.seed * 11);
          }
        } else if (u.kind === 'scuttler') {
          if (climbing) lean = -1.25;
          lean += 0.4 * strike - 0.25 * windup * (1 - strike);
          roll = sw * 0.05 * a.walk;
        } else if (u.kind === 'breaker') {
          roll = sw * 0.07 * a.walk;
          lean += 0.36 * strike - 0.16 * windup * (1 - strike);
        } else if (u.kind === 'maw') {
          roll = sw * 0.06 * a.walk;
          lean += 0.3 * strike - 0.1 * windup * (1 - strike);
        } else {
          roll = sw * 0.05 * a.walk;
          lean -= 0.2 * windup * (1 - strike);
        }
        const rise = u.spawnT > 0 ? -Math.min(1, u.spawnT) * (def.height + 0.3) : 0;
        E.set(lean, u.yaw, roll, 'YXZ');
        Q.setFromEuler(E);
        // On ground that lies in a slope, they stand on the slope.
        const up = groundLift(this.game.terrain, u);
        V.set(u.x, u.y + up + rise + bob, u.z);
        S.set(scale, scale * squash, scale);
        B.compose(V, Q, S);

        if (selected.has(u.id) || hover === u.id) {
          local(M, u.x, u.y + up + 0.05, u.z, 0, time * 0.8, 0, def.radius * 3.4);
          (u.team === 0 ? this.ring : this.ringFoe).push(M);
        }
      }

      switch (u.kind) {
        case 'worker':
          this.crew(u, a, time, strike, windup, climbing, moving, jump);
          break;
        case 'scuttler':
          this.put(this.scuttler, local(L, 0, 0, 0.12 * strike));
          this.stilts(a, TIDE_RIG.scuttler.hipX, TIDE_RIG.scuttler.hipY, TIDE_RIG.scuttler.hipZ, 1, u.rag);
          break;
        case 'lobber': {
          // The bag swells before it throws and flattens as it lets go.
          const k = 0.1 * windup * (1 - strike) - 0.16 * strike + 0.02 * Math.sin(time * 2.2 + u.seed * 9);
          this.put(this.lobber, local(L, 0, 0, 0, 0, 0, 0, 1 + k, 1 - k * 0.8, 1 + k));
          this.stilts(a, TIDE_RIG.lobber.hipX, TIDE_RIG.lobber.hipY, TIDE_RIG.lobber.hipZ, TIDE_RIG.lobber.leg, u.rag);
          break;
        }
        case 'breaker':
          this.brute(u, a, time, strike, windup);
          break;
        case 'maw': {
          const r = TIDE_RIG.maw;
          this.put(this.maw, local(L, 0, 0, 0));
          const gape = u.rag ? -0.5 : -0.14 - 0.07 * Math.sin(time * 1.3 + u.seed * 7) - 0.75 * windup * (1 - strike) + 0.2 * strike;
          this.put(this.jaw, local(L, r.hinge[0], r.hinge[1], r.hinge[2], Math.min(0.06, gape)));
          const sw = Math.sin(a.phase) * a.walk * 0.45;
          this.put(this.stump, local(L, r.hipX, r.hipY, 0, u.rag ? 0.5 : sw, 0, 0, r.leg));
          this.put(this.stump, local(L, -r.hipX, r.hipY, 0, u.rag ? -0.4 : -sw, 0, 0, r.leg));
          break;
        }
      }
      // A raider filling its way through carries a clod of earth, held high over its back where it is seen from above.
      if (u.cube && u.team === 1 && !u.rag) {
        const top = UNITS[u.kind].height;
        const low = u.kind === 'scuttler';
        this.put(this.cube, local(L, 0, top * (low ? 0.86 : 1.02) + 0.04 * Math.sin(time * 5 + u.seed * 9), UNITS[u.kind].radius * 0.35, 0.1, u.seed * 3, 0.06, low ? 1.05 : 1.3));
      }
    }

    for (const p of this.pools) p.end();
    for (const list of this.lamps.values()) for (const e of list) if (!e.used) e.o.visible = false;
    if (this.anims.size > game.units.length) {
      for (const id of this.anims.keys()) if (!game.byId.has(id)) this.anims.delete(id);
    }
  }

  /** 1 with the tool raised, 0 as the blow lands; one blow every two thirds of a second. */
  private lift(work: number): number {
    const p = ((work * 9.5) / (Math.PI * 2)) % 1;
    return p < 0.55 ? smooth(p / 0.55) : p < 0.7 ? 1 - smooth((p - 0.55) / 0.15) : 0;
  }

  private crew(u: Unit, a: Anim, time: number, strike: number, windup: number, climbing: boolean, moving: boolean, jump: number): void {
    // One of the watch who has no weapon yet works like the rest, with the tool of the work they are at (and in its clothes).
    const role = seenAs(u);
    const sw = Math.sin(a.phase) * a.walk;
    const breathe = Math.sin(time * 1.7 + u.seed * 9) * 0.04;
    const twoHanded = role === 'woodcutter' || role === 'quarrier' || role === 'miner';
    let legL = sw * 0.75, legR = -sw * 0.75;
    // Arm angles about x: negative swings forward and up. Splay: positive opens away from the body.
    let armR = sw * 0.5 - 0.1 + breathe, armL = -sw * 0.55 - breathe;
    let splayR = 0.1, splayL = 0.1;
    let tilt = role === 'halberdier' ? -1.2 : -0.55; // the tool rests pointing forward and a little up (a halberd, at the slope)
    let turn = 0; // the shield, turned to the front

    if (u.rag) {
      armR = -2.4; armL = -1.9; splayR = 0.75; splayL = 0.6; legL = 0.5; legR = -0.4;
    } else if (u.stun > 0) {
      const k = Math.min(1, u.stun);
      armR -= 1.2 * k; armL -= 1.2 * k; splayR += 0.8 * k; splayL += 0.8 * k;
    } else if (climbing) {
      const c = Math.sin(a.phase);
      armR = -2.5 + c * 0.5; armL = -2.5 - c * 0.5; tilt = 0.4;
    } else if (jump >= 0) {
      if (jump < JUMP_PREP) {
        // Gather: arms swing back, knees come forward.
        const k = Math.sin((jump / JUMP_PREP) * Math.PI * 0.5);
        armR = 0.95 * k; armL = 0.95 * k; legL = -0.55 * k; legR = -0.55 * k;
      } else {
        // Spring: arms thrown up, one knee leading; they come down again for the landing.
        const j = (jump - JUMP_PREP) / (1 - JUMP_PREP);
        const up = Math.sin(Math.min(1, j * 1.15) * Math.PI);
        const loaded = u.carryN > 0 || u.kit !== BT.None ? 0.55 : 1;
        armR = 0.6 - (0.6 + 2.5 * loaded) * Math.max(up, j < 0.5 ? j * 2 : 0);
        armL = armR + 0.15;
        splayR = 0.28; splayL = 0.28;
        legL = -0.95 * up; legR = 0.45 * up;
        tilt = -0.9;
      }
    } else if (u.seg !== null && u.seg.kind === SEG_HOP) {
      // A step down: arms out for balance.
      armR = -0.35; armL = -0.35; splayR = 0.95; splayL = 0.95; legL = -0.4; legR = 0.3;
    } else if (u.seg !== null && u.seg.kind === SEG_DROP) {
      armR = -2.5; armL = -2.5; splayR = 0.55; splayL = 0.55; legL = 0.3; legR = -0.3;
    } else if (role === 'archer') {
      // Bow arm out, string hand drawn back to the cheek; let go on the shot.
      const k = a.aim;
      armL += (-1.5 - armL) * k;
      armR += (-1.25 + 0.5 * strike - armR) * k;
      splayR += (-0.5 - splayR) * k;
      splayL += (-0.12 - splayL) * k;
    } else if (role === 'arbalist') {
      // The crossbow comes up level, the left hand under the stock; it kicks on the shot.
      const k = a.aim;
      armR += (-1.3 + 0.3 * strike - armR) * k;
      armL += (-1.2 - armL) * k;
      splayR += (-0.3 - splayR) * k;
      splayL += (-0.5 - splayL) * k;
      tilt += (1.3 - 0.25 * strike - tilt) * k;
    } else if (role === 'knight') {
      const k = a.aim;
      armL += (-0.85 - armL) * k;
      turn = 1.15 * k;
      armR += (-2.3 - armR) * windup * (1 - strike);
      armR += (-0.75 - armR) * strike;
      tilt += (0.45 - tilt) * strike + (-0.9 - tilt) * windup * (1 - strike);
    } else if (role === 'halberdier') {
      // Both hands on the shaft: lowered to the guard when something is near, swung up and brought down in a long chop.
      const k = a.aim;
      tilt += (-0.55 - tilt) * k;
      armL += (-1.0 - armL) * k;
      splayL += (-0.45 - splayL) * k;
      armR += (-0.55 - armR) * k;
      armR += (-2.2 - armR) * windup * (1 - strike);
      armR += (-0.8 - armR) * strike;
      tilt += (0.45 - tilt) * strike + (-1.1 - tilt) * windup * (1 - strike);
    } else if (u.work > 0 && !moving && u.task !== null && u.task.t === 'craft') {
      const shop = this.game.world.blocks[u.task.block]?.type;
      const beat = Math.sin(u.work * 9.5);
      if (shop === BT.Loom) {
        // Both hands at the threads, one up as the other comes down.
        armR = -1.25 + 0.3 * beat; armL = -1.25 - 0.3 * beat; splayR = -0.1; splayL = -0.1; tilt = 0.9;
      } else if (shop === BT.Furnace) {
        // Leaning on the bellows: both arms down and up together.
        const pump = Math.sin(u.work * 6.5);
        armR = -0.85 + 0.35 * pump; armL = armR; splayR = -0.15; splayL = -0.15; tilt = 0.7;
      } else {
        // Sawing: the right arm drives the tool to and fro, the left steadies the log.
        armR = -0.95 + 0.4 * beat; armL = -1.1; splayR = -0.12; splayL = -0.05; tilt = role === 'crafter' ? -0.5 : 0.1 - 0.5 * beat;
      }
    } else if (u.work > 0 && !moving && role === 'forager' && u.task !== null && u.task.t === 'gather') {
      // Cutting flax: stooped, the left hand gathers the stalks, the sickle sweeps across them.
      const sweep = Math.sin(u.work * 6);
      armL = -0.95; splayL = -0.2;
      armR = -0.85 - 0.25 * sweep; splayR = 0.55 - 0.8 * (0.5 + 0.5 * sweep); tilt = 0.25;
    } else if (u.work > 0 && !moving) {
      const up = this.lift(u.work);
      const reach = role === 'builder' || role === 'crafter' || role === 'forager' ? 1.05 : 1.85;
      armR = -0.75 - reach * up;
      tilt = 0.4 - 1.25 * up;
      if (twoHanded) {
        armL = armR + 0.12;
        splayR = -0.32; splayL = -0.36;
      }
    }

    // Sat by the beacon with nothing to do: legs out in front, heels on the ground, and both hands busy
    // with a pipe, a mouth organ, or a knife and a little horse.
    const sit = u.rag || u.stun > 0 ? 0 : a.sit;
    const pastime = u.id % PASTIMES;
    if (sit > 0) {
      const mix = (from: number, to: number): number => from + (to - from) * sit;
      legL = mix(legL, -0.93);
      legR = mix(legR, -0.8);
      if (pastime === 0) {
        // The pipe: up to the mouth for a long draw, then down to the knee while the smoke drifts off.
        const draw = smooth(Math.max(0, Math.sin(time * 0.9 + u.seed * 17)));
        armR = mix(armR, -1.25 - 0.95 * draw);
        splayR = mix(splayR, -0.3 - 0.24 * draw);
        armL = mix(armL, -0.72);
        splayL = mix(splayL, -0.2);
      } else if (pastime === 1) {
        // The mouth organ: both hands at the mouth, sliding along it.
        const slide = 0.05 * Math.sin(time * 3.1 + u.seed * 13);
        armR = mix(armR, -2.4);
        armL = mix(armL, -2.4);
        splayR = mix(splayR, -0.55 + slide);
        splayL = mix(splayL, -0.55 - slide);
      } else {
        // Whittling: the horse held still in the left hand, short strokes of the knife with the right.
        armL = mix(armL, -0.8);
        splayL = mix(splayL, -0.46);
        armR = mix(armR, -0.86 + 0.13 * Math.sin(time * 6.5 + u.seed * 9));
        splayR = mix(splayR, -0.42);
      }
      // The stool is pulled up from behind as they sit; then they are on it. The moment they stand, it is gone.
      if (u.sat) this.put(this.stool, local(L, 0, 0, -0.03 - 0.3 * (1 - sit), 0, u.seed * 5, 0, 1, 0.4 + 0.6 * sit, 1));
      B.multiply(H.makeTranslation(0, -SEAT.drop * sit, 0));
    }

    // A log on the shoulder: the left arm goes up to steady it, whatever else the figure is doing on its feet.
    if (u.carry === 'logs' && u.carryN > 0 && u.kit === BT.None && !u.rag && u.stun <= 0) {
      armL = -2.75 + sw * 0.06;
      splayL = 0.34;
    }

    const r = RIG;
    // The clothes follow the weapon: the watch's go on at the rack, and come off there when it is hung back.
    const worn: Role = u.garb > 0 ? (GARB[u.garb] ?? 'builder') : isFighter(u.role) ? u.guise || 'builder' : u.role;
    this.put(this.body.get(worn)!, local(L, 0, 0, 0));
    this.put(this.leg, local(L, r.hipX, r.hipY, 0, legL));
    this.put(this.leg, local(L, -r.hipX, r.hipY, 0, legR));
    // Left arm (+x): what it carries is placed on the arm's own frame.
    local(H, r.shoulderX, r.shoulderY, 0, armL, 0, splayL);
    this.put(this.arm, H);
    if (role === 'archer') {
      local(L, 0, -r.armLen, 0);
      this.put(this.tool.get(role)!, M.multiplyMatrices(H, L));
    } else if (role === 'knight') {
      local(L, 0.07, -0.2, 0.01, 0, -turn, 0);
      this.put(this.shield, M.multiplyMatrices(H, L));
    }
    // Right arm (-x) and the tool in its hand.
    local(H, -r.shoulderX, r.shoulderY, 0, armR, 0, -splayR);
    this.put(this.arm, H);
    if (u.sat && sit > 0.5) {
      // Tools are laid by; what is in hand now is for passing the time. (Placed on the body, where the hands come to.)
      if (pastime === 0) {
        const draw = smooth(Math.max(0, Math.sin(time * 0.9 + u.seed * 17)));
        this.put(this.pastime[0], local(L, -0.085 + 0.03 * draw, 0.44 + 0.3 * draw, 0.2 + 0.015 * draw, 0.25 * (1 - draw), 0.2, 0));
      } else if (pastime === 1) {
        this.put(this.pastime[1], local(L, 0.05 * Math.sin(time * 3.1 + u.seed * 13) * 0.3, 0.765, 0.17));
      } else {
        this.put(this.pastime[2], local(L, 0.08, 0.375, 0.23, 0.5, -0.9, 0.2, HORSE, HORSE, HORSE));
        this.put(this.knife, local(L, -0.075, 0.42 + 0.02 * Math.sin(time * 6.5 + u.seed * 9), 0.24, -0.6, 0.3, -1.0));
      }
    } else if (role !== 'archer') {
      local(L, 0, -r.armLen, 0, tilt);
      this.put(this.tool.get(role)!, M.multiplyMatrices(H, L));
    }
    // What is in the basket.
    const lamp = u.kit !== BT.None && u.kitHp > 0 ? u.kit : u.carryN > 0 && u.carry !== null ? (LAMP_BLOCK[u.carry] ?? BT.None) : BT.None;
    if (lamp !== BT.None && !u.rag) {
      // A lamp on its way - from the bench to a stockpile, from a stockpile to where it will stand,
      // or taken up to be set down somewhere else: the lamp itself, leaning back in the basket.
      const o = this.lampOnBack(lamp);
      // (At its true size: the carrier is drawn larger than the model, so the lamp is made that much smaller here.)
      o.matrix.multiplyMatrices(B, local(L, r.creel[0], r.creel[1] - 0.2, r.creel[2] - 0.12, -0.2, u.seed * 6, 0, 1 / DRAWN.worker));
      o.matrixWorldNeedsUpdate = true;
    } else if ((u.carryN > 0 || u.kit !== BT.None) && !u.rag) {
      const pool = (u.kit !== BT.None ? this.load.kit : this.load[u.carry ?? 'stone']) ?? this.load.kit!;
      // A log is one whole log at its true size, carried lengthways; a basket shows how full it is.
      const log = u.kit === BT.None && u.carry === 'logs';
      const single = u.kit !== BT.None || log || (u.carry !== null && WEAPONS.includes(u.carry));
      const n = single ? 1 : Math.min(1.5, 0.75 + 0.25 * Math.min(3, u.carryN));
      this.put(pool, local(L, r.creel[0], r.creel[1], r.creel[2], 0, log ? 0 : u.seed * 6, 0, 1, n, 1));
    }
  }

  /** The many-legged walk shared by scuttlers and lobbers: legs on opposite corners move together. */
  private stilts(a: Anim, hipX: number, hipY: number, hipZ: readonly number[], size: number, rag: boolean): void {
    const n = hipZ.length;
    for (let i = 0; i < n; i++) {
      const fan = n === 1 ? 0 : (0.5 - i / (n - 1)) * 1.0; // front legs reach forward, back legs back
      for (const side of [1, -1]) {
        const off = (i + (side > 0 ? 0 : 1)) % 2 === 0 ? 0 : Math.PI;
        const s = rag ? 0.3 * side : Math.sin(a.phase + off) * 0.42 * a.walk;
        const up = rag ? 0.9 : Math.max(0, Math.cos(a.phase + off)) * 0.4 * a.walk;
        const yaw = side > 0 ? -(fan + s) : Math.PI + fan + s;
        this.put(this.stilt, local(L, side * hipX, hipY, hipZ[i], 0, yaw, up, size));
      }
    }
  }

  private brute(u: Unit, a: Anim, time: number, strike: number, windup: number): void {
    const r = TIDE_RIG.breaker;
    const sw = Math.sin(a.phase) * a.walk;
    this.put(this.breaker, local(L, 0, 0, 0));
    this.put(this.stump, local(L, r.hipX, r.hipY, 0, u.rag ? 0.5 : sw * 0.5));
    this.put(this.stump, local(L, -r.hipX, r.hipY, 0, u.rag ? -0.4 : -sw * 0.5));
    // The club hangs heavy, is heaved up behind the head, and comes down in front.
    let club = 0.12 + sw * 0.22 + Math.sin(time * 1.1 + u.seed * 5) * 0.03;
    club += (-2.75 - club) * windup * (1 - strike);
    club += (-0.7 - club) * strike;
    if (u.rag) club = -2.2;
    this.put(this.club, local(L, r.club[0], r.club[1], r.club[2], club, 0, u.rag ? -0.6 : -0.08));
    this.put(this.claw, local(L, r.arm[0], r.arm[1], r.arm[2], u.rag ? -1.6 : -0.5 - sw * 0.3 - 0.5 * windup, 0, 0.25));
  }
}
