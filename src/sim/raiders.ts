import { BEACON, BEACON_DMG, BT, DROWNED, LOBBER, MAP, UNITS, SPIKES, SIEGE, WARD, cellX, cellY, cellZ } from './config';
import type { Game } from './game';
import { PK_TAR } from './game';
import { advanceSeg, stepInto, faceTo, SEG_WALK, SEG_DROP, type Unit } from './units';

const clamp = (v: number, a: number, b: number): number => (v < a ? a : v > b ? b : v);

/** A lobber throws a ball of tar in a high arc. */
function lob(g: Game, e: Unit, tx: number, ty: number, tz: number): void {
  const def = UNITS.lobber;
  const dist = Math.hypot(tx - e.x, tz - e.z);
  const T = clamp(dist / 6.5, 1.0, 2.3);
  e.cd = def.cd * (0.85 + g.rand() * 0.3);
  e.swing = 0.45;
  g.shoot(PK_TAR, 1, e.x, e.y + 1.1, e.z, tx, ty, tz, T, def.dmg, 0, 1.8);
  g.world.ev({ t: 'fire', x: e.x, y: e.y + 1, z: e.z, kind: 'lob' });
}

/** Things that happen when a raider steps into a new cell: traps. */
function onArrive(g: Game, e: Unit): void {
  const w = g.world;
  const x = cellX(e.cell), y = cellY(e.cell), z = cellZ(e.cell);
  const here = w.blockAt(x, y, z);
  if (here && here.built && here.type === BT.Spikes) {
    g.hurt(e, SPIKES.dmg);
    here.uses++;
    w.ev({ t: 'spikes', x: x + 0.5, y: y + 0.2, z: z + 0.5 });
    if (here.uses >= SPIKES.uses) w.removeBlock(here, 'debris', 0, 2, 0);
  }
  if (w.devices.size === 0) return;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        const b = w.blockAt(x + dx, y + dy, z + dz);
        if (b && b.built && b.type === BT.Keg) g.damageBlock(b, 999);
      }
    }
  }
}

export function tickRaider(g: Game, e: Unit, dt: number): void {
  const def = UNITS[e.kind];
  const w = g.world;
  const nav = g.nav;
  e.cd -= dt;

  // A warden lives in the gloom of its drowned light, where the day does not touch it. Out of the
  // gloom by day, or once its light has been kindled clean, it withers like any other.
  const light = e.gloom ? w.cairns[e.gloom - 1] : undefined;
  if (e.gloom) {
    e.burn = !light || !light.foe || (!g.night && Math.max(Math.abs(light.x + 0.5 - e.x), Math.abs(light.z + 0.5 - e.z)) > DROWNED.gloom);
  }

  if (e.burn) {
    // Daylight: what is left of the raid withers away.
    e.hp -= e.maxHp * 0.3 * dt;
    if (e.hp <= 0) {
      g.kill(e);
      return;
    }
  }

  if (e.seg) {
    const s = e.seg;
    if (advanceSeg(e, dt)) {
      // A jump off a wall is a fall like any other.
      if (s.kind === SEG_DROP) g.fallHurt(e, s.fy - s.ty);
      if (e.alive) onArrive(g, e);
    }
    return;
  }
  e.vx = 0;
  e.vz = 0;
  // A ward's light makes everything but the maw drag its feet.
  const pace = e.slow > 0 ? WARD.slow : 1;

  // Breaking through something.
  if (e.breakId) {
    const b = w.blocks[e.breakId];
    if (!b || !b.built) e.breakId = 0;
    else {
      faceTo(e, b.x + 0.5, b.z + 0.5, dt);
      if (e.cd <= 0) {
        if (e.kind === 'lobber') lob(g, e, b.x + 0.5, b.y + 0.5, b.z + 0.5);
        else {
          e.cd = def.cd;
          e.swing = 0.3;
          const dx = b.x + 0.5 - e.x;
          const dz = b.z + 0.5 - e.z;
          const inv = 1 / Math.max(0.3, Math.hypot(dx, dz));
          const k = e.kind === 'breaker' ? 5.5 : e.kind === 'maw' ? 9 : 1.5;
          w.ev({ t: 'melee', x: b.x + 0.5, y: b.y + 0.5, z: b.z + 0.5, a: 1, n: 1 });
          g.damageBlock(b, def.blockDmg, dx * inv * k, 1, dz * inv * k, true);
        }
      }
      return;
    }
  }

  // Crew nearby?
  e.think -= dt;
  if (e.think <= 0) {
    e.think = 0.33 + g.rand() * 0.15;
    const lobber = e.kind === 'lobber';
    if (light) {
      // A drowned light's own: it goes for whoever comes into the gloom, and no further than that by day,
      // when the daylight outside would wither it. By night it follows a little way out.
      const t = g.nearest(0, e.x, e.y, e.z, DROWNED.gloom + DROWNED.leash, 2.5);
      const leash = DROWNED.gloom - 0.75 + (g.night ? DROWNED.leash : 0);
      e.target = t && !t.rag && Math.max(Math.abs(light.x + 0.5 - t.x), Math.abs(light.z + 0.5 - t.z)) <= leash ? t.id : 0;
    } else {
      const t = g.nearest(0, e.x, e.y, e.z, lobber ? LOBBER.crew : e.kind === 'maw' ? 3.2 : 4.8, lobber ? 9 : 1.7);
      e.target = t && !t.rag ? t.id : 0;
    }
    if (lobber) {
      // Lobbers go for war machines and wards first.
      e.station = 0;
      let bd = LOBBER.machine * LOBBER.machine;
      for (const id of w.devices) {
        const b = w.blocks[id]!;
        if (b.type !== BT.Ballista && b.type !== BT.Catapult && b.type !== BT.Ward) continue;
        const d2 = (b.x + 0.5 - e.x) ** 2 + (b.z + 0.5 - e.z) ** 2;
        if (d2 < bd && d2 > 4) {
          bd = d2;
          e.station = id;
        }
      }
    }
  }

  if (e.kind === 'lobber') {
    const machine = e.station > 0 ? w.blocks[e.station] : undefined;
    if (machine && machine.built) {
      faceTo(e, machine.x + 0.5, machine.z + 0.5, dt);
      if (e.cd <= 0) lob(g, e, machine.x + 0.5, machine.y + 0.5, machine.z + 0.5);
      return;
    }
    const tgt = e.target ? g.byId.get(e.target) : undefined;
    if (tgt && tgt.alive) {
      const d = Math.hypot(tgt.x - e.x, tgt.z - e.z);
      if (d > 2.2) {
        faceTo(e, tgt.x, tgt.z, dt);
        if (e.cd <= 0) lob(g, e, tgt.x + tgt.vx, tgt.y + 0.3, tgt.z + tgt.vz);
        return;
      }
    }
    const bc = w.beacon;
    const bd = Math.hypot(bc.x + BEACON.half - e.x, bc.z + BEACON.half - e.z);
    if (bd <= LOBBER.beacon) {
      faceTo(e, bc.x + BEACON.half, bc.z + BEACON.half, dt);
      if (e.cd <= 0) lob(g, e, bc.x + BEACON.half, bc.y + 3, bc.z + BEACON.half);
      return;
    }
  } else {
    const tgt = e.target ? g.byId.get(e.target) : undefined;
    if (tgt && tgt.alive && !tgt.rag) {
      const dx = tgt.x - e.x;
      const dz = tgt.z - e.z;
      const flat = Math.hypot(dx, dz);
      const dy = tgt.y - e.y;
      const reach = 0.95 + def.radius + UNITS[tgt.kind].radius;
      if (flat <= reach && Math.abs(dy) <= 1.4) {
        faceTo(e, tgt.x, tgt.z, dt);
        if (e.cd <= 0) {
          e.cd = def.cd;
          e.swing = 0.3;
          const inv = 1 / Math.max(flat, 0.2);
          const k = e.kind === 'breaker' ? 6.5 : e.kind === 'maw' ? 11 : 1.5;
          w.ev({ t: 'melee', x: tgt.x, y: tgt.y + 0.6, z: tgt.z, a: 1, n: 0 });
          g.hurt(tgt, def.dmg, dx * inv * k, k > 3 ? 4 : 1, dz * inv * k);
        }
        return;
      }
      const c = nav.chaseStep(e.cell, tgt.x, tgt.y, tgt.z);
      // (One of a drowned light's own does not take the step that would carry it out of the gloom by day.)
      const out = light && !g.night && c >= 0 && Math.max(Math.abs(light.x - cellX(c)), Math.abs(light.z - cellZ(c))) > DROWNED.gloom - 1;
      if (c >= 0 && !out) {
        stepInto(nav, e, c, SEG_WALK, pace);
        return;
      }
      if (out) return;
      e.target = 0;
      e.think = 1.2;
    }
  }

  // A warden has no business with the beacon: it goes for the kindling ward that is waking its light,
  // and without one keeps close to the cairn.
  if (light) {
    const k = g.kindlerOf(light);
    const tx = (k ? k.x : light.x) + 0.5, tz = (k ? k.z : light.z) + 0.5, ty = k ? k.y : light.y;
    const d = Math.max(Math.abs(tx - e.x), Math.abs(tz - e.z));
    if (k && d <= 1.6 && Math.abs(k.y - e.y) <= 1.5) {
      e.breakId = k.id;
      return;
    }
    if (d > (k ? 1.2 : 3)) {
      const c = nav.chaseStep(e.cell, tx, ty, tz);
      if (c >= 0) stepInto(nav, e, c, SEG_WALK, pace);
    }
    return;
  }

  // The beacon itself.
  if (nav.eDist[e.cell] === 0) {
    const bc = w.beacon;
    faceTo(e, bc.x + BEACON.half, bc.z + BEACON.half, dt);
    if (e.cd <= 0) {
      e.cd = def.cd;
      e.swing = 0.3;
      g.damageBeacon(def.blockDmg * BEACON_DMG);
    }
    return;
  }

  // Otherwise: follow the tide in.
  const m = nav.enemyStep(e.cell);
  if (m) e.cube = false;
  else if (fillIn(g, e, pace, dt)) return;
  if (!m) {
    const bc = w.beacon;
    const c = nav.chaseStep(e.cell, bc.x + BEACON.half, bc.y, bc.z + BEACON.half);
    if (c >= 0) stepInto(nav, e, c, SEG_WALK, pace);
    return;
  }
  if (m.enter > 0) {
    e.breakId = nav.blockerOf(m.to);
    if (e.breakId) return;
  }
  stepInto(nav, e, m.to, m.kind, pace);
}

/**
 * A raider with no way in fills its way through. It cannot climb, so a moat or a cut bank stops it -
 * until it has taken cubes out of the ground it stands by and set them down where its next step has
 * to be. True while it is at that (or waiting to be told the way); false if there is no way through
 * to be made from where it stands.
 */
const NOTHING = new Set<number>();

function fillIn(g: Game, e: Unit, pace: number, dt: number): boolean {
  const nav = g.nav;
  const ready = g.fillReady(e);
  if (ready !== 2) {
    if (ready === 0) e.path = null;
    return ready === 1; // 1: the way is being worked out - wait
  }
  const f = nav.fillStep(e.cell);
  if (!f) {
    e.path = null;
    return false;
  }
  // Gone for a cube: to where the ground gives one, and take it.
  if (!e.cube && e.path) {
    if (e.pi < e.path.length) {
      const kind = nav.plainStep(e.cell, e.path[e.pi]);
      if (kind < 0) e.path = null;
      else stepInto(nav, e, e.path[e.pi++], kind, pace);
      return true;
    }
    const s = e.src;
    if (s < 0 || !g.cubeOk(s, cellY(e.cell), NOTHING)) {
      e.path = null;
      return true;
    }
    faceTo(e, (s % MAP) + 0.5, ((s / MAP) | 0) + 0.5, dt);
    if (e.cd > 0) return true;
    if (g.raiderDig(e, s)) {
      e.cube = true;
      e.cd = SIEGE.dig;
      e.swing = 0.35;
    }
    e.path = null;
    return true;
  }
  if (!f.raise) {
    if (f.enter > 0) {
      e.breakId = nav.blockerOf(f.to);
      if (e.breakId) return true;
    }
    stepInto(nav, e, f.to, f.kind, pace);
    return true;
  }
  // The ground ahead has to come up first.
  faceTo(e, cellX(f.to) + 0.5, cellZ(f.to) + 0.5, dt);
  if (e.cd > 0) return true;
  if (e.cube) {
    if (g.raiderFill(e, cellX(f.to), cellZ(f.to))) e.swing = 0.35;
    e.cube = false;
    e.cd = SIEGE.place;
    return true;
  }
  // No cube in hand: go for one (a few at a time; the rest wait at the head of the causeway).
  const way = g.cubeWay(e);
  if (way) {
    e.path = way;
    e.pi = 0;
  } else if (way === false) {
    // The ground near gives none: it scrapes one together where it stands. Slow, but nothing holds it for good.
    e.cube = true;
    e.cd = SIEGE.scrape;
    e.swing = 0.35;
    g.stats.moved++;
    g.world.ev({ t: 'raiderDig', id: e.id, x: e.x, y: e.y, z: e.z });
  } else e.cd = 1;
  return true;
}
