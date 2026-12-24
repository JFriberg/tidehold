// Headless test of saving and loading: a hold written to a file and taken up again must go on exactly
// as the one it was saved from. Run with: npm run savetest [seed]
import RAPIER from '@dimforge/rapier3d-compat';
import { Game } from '../src/sim/game';
import { BT, MAP, TICK, GATHER_ALL, colOf } from '../src/sim/config';
import { type Command, applyCommand } from '../src/sim/commands';
import { SAVE_VERSION, SaveError, loadGame, readMeta, saveGame } from '../src/sim/save';

declare const process: { exit(code: number): never; argv: string[] };

let failures = 0;
function check(name: string, ok: boolean, detail = ''): void {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  - ' + detail : ''}`);
  if (!ok) failures++;
}

function run(g: Game, seconds: number): void {
  const steps = Math.round(seconds / TICK);
  for (let i = 0; i < steps; i++) {
    g.update(TICK);
    g.world.events.length = 0;
  }
}

/** Run two games side by side, giving both the same orders, and say at which step they first differ (-1: never). */
function together(a: Game, b: Game, seconds: number, orders: Map<number, Command[]> = new Map()): number {
  const steps = Math.round(seconds / TICK);
  for (let i = 0; i < steps; i++) {
    for (const c of orders.get(i) ?? []) {
      applyCommand(a, c);
      applyCommand(b, c);
    }
    a.update(TICK);
    b.update(TICK);
    a.world.events.length = 0;
    b.world.events.length = 0;
    if (i % 20 === 0 && a.checksum() !== b.checksum()) return i;
  }
  return a.checksum() === b.checksum() ? -1 : steps;
}

/** A save file unpacked: what is in it, byte for byte. */
async function unpacked(file: Uint8Array): Promise<Uint8Array> {
  const stream = new DecompressionStream('gzip');
  const writer = stream.writable.getWriter();
  void writer.write(file as BufferSource).then(() => writer.close());
  const reader = stream.readable.getReader();
  const parts: Uint8Array[] = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    n += value.byteLength;
  }
  const out = new Uint8Array(n);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.byteLength;
  }
  return out;
}

/** Where two saves first differ: -1 if nowhere, else the byte, and whether that is in the written-down game or in the raw arrays after it. */
function firstDifference(a: Uint8Array, b: Uint8Array): { at: number; where: string } {
  const n = Math.min(a.byteLength, b.byteLength);
  let at = -1;
  for (let i = 0; i < n; i++) {
    if (a[i] !== b[i]) {
      at = i;
      break;
    }
  }
  if (at < 0 && a.byteLength !== b.byteLength) at = n;
  if (at < 0) return { at, where: '' };
  const json = new DataView(a.buffer, a.byteOffset, a.byteLength).getUint32(12, true);
  if (at < 16 + json) return { at, where: `in the game as written: ...${new TextDecoder().decode(a.subarray(Math.max(16, at - 90), at + 40))}...` };
  return { at, where: `in the raw arrays, ${at - 16 - json} bytes in (lengths ${a.byteLength} and ${b.byteLength})` };
}

/** A level site for the lighthouse, as near the middle of the map as there is one. */
function site(g: Game): [number, number] {
  const hx = MAP >> 1, hz = MAP >> 1;
  for (let r = 0; r < 90; r++) {
    for (let dz = -r; dz <= r; dz++) {
      for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
        if (g.world.canFound(hx + dx, hz + dz)) return [hx + dx, hz + dz];
      }
    }
  }
  throw new Error('no site for the lighthouse');
}

async function main(): Promise<void> {
  await RAPIER.init();
  const seed = Number(process.argv[2]) || 7;

  // ---- a working hold: felling, sawing, storing, digging, building, and a raid on the way -----------
  const g = new Game(seed, { choose: true });
  const [fx, fz] = site(g);
  check('the lighthouse is placed', applyCommand(g, { k: 'found', x: fx, z: fz }).n > 0, `at ${fx},${fz}`);
  const w = g.world, t = g.terrain;
  const H = (x: number, z: number): number => t.h[colOf(x, z)];
  // Everything the hold needs is asked for by ordinary orders; what the land is slow to give is granted.
  applyCommand(g, { k: 'area', x0: fx - 30, z0: fz - 30, x1: fx + 30, z1: fz + 30, res: GATHER_ALL, max: 3 });
  const flat = (x: number, z: number, n: number): boolean => {
    for (let dz = 0; dz < n; dz++) for (let dx = 0; dx < n; dx++) if (H(x + dx, z + dz) !== H(x, z) || !w.canPlace(BT.Stone, x + dx, H(x, z), z + dz, 0)) return false;
    return true;
  };
  const spots: [number, number][] = [];
  for (let r = 6; r < 30 && spots.length < 8; r += 3) {
    for (const [dx, dz] of [[r, 0], [0, r], [-r, 0], [0, -r], [r, r], [-r, r], [r, -r], [-r, -r]]) {
      const x = fx + dx, z = fz + dz;
      if (spots.length < 8 && flat(x, z, 3) && !spots.some(([sx, sz]) => Math.abs(sx - x) < 4 && Math.abs(sz - z) < 4)) spots.push([x, z]);
    }
  }
  check('there is level ground to build on', spots.length >= 6, `${spots.length} spots`);
  applyCommand(g, { k: 'plan', cells: [{ x: spots[0][0], y: H(...spots[0]), z: spots[0][1], type: BT.Sawhorse, dir: 0 }] });
  run(g, 240);
  for (const [x, z] of spots.slice(1, 5)) applyCommand(g, { k: 'plan', cells: [{ x, y: H(x, z), z, type: BT.Depot, dir: 0 }] });
  run(g, 300);
  g.grant('stone', 24);
  g.grant('wood', 12);
  const [wx, wz] = spots[5];
  const wall = [];
  for (let i = 0; i < 3; i++) for (let k = 0; k < 2; k++) wall.push({ x: wx + i, y: H(wx, wz) + k, z: wz, type: BT.Stone, dir: 0 });
  applyCommand(g, { k: 'plan', cells: wall });
  applyCommand(g, { k: 'dig', cols: [{ x: wx, z: wz + 2 }, { x: wx + 1, z: wz + 2 }], depth: 2, max: 2 });
  applyCommand(g, { k: 'role', role: 'archer', delta: 1 });
  run(g, 60);
  // Something loose and still moving: raiders ashore, and rubble in the air.
  const shore = g.nav.nearestStandable(fx + 12, H(fx + 12, fz), fz, 6, true);
  if (shore >= 0) g.spawnEnemy('scuttler', shore);
  run(g, 3);
  // ...and a block of the wall knocked out a moment ago, its rubble still in the air.
  const top = w.blockAt(wx + 1, H(wx, wz) + 1, wz);
  if (top && top.built) w.removeBlock(top, 'debris');
  run(g, 0.4);
  let built = 0;
  for (const b of w.blocks) if (b && b.built) built++;
  check('the hold is at work when it is saved, with rubble in the air and a raider ashore', built >= 3 && g.phys.bodyCount > 0 && g.enemies > 0 && g.units.filter((u) => u.alive && u.team === 0 && u.task).length > 0, `${built} blocks built, ${w.blueprints.size} planned, ${g.phys.bodyCount} loose bodies, day ${g.day}`);

  // ---- save, load, and go on side by side -------------------------------------------------------------
  const t0 = performance.now();
  const file = await saveGame(g, 'test');
  const t1 = performance.now();
  const back = await loadGame(file);
  const t2 = performance.now();
  const raw = await unpacked(file);
  console.log(`      (${(file.byteLength / 1024).toFixed(0)} KB, ${(raw.byteLength / 1048576).toFixed(1)} MB unpacked; saved in ${(t1 - t0).toFixed(0)} ms, loaded in ${(t2 - t1).toFixed(0)} ms)`);
  // Written out again at once, the loaded game is the same file: nothing was lost or changed on the way.
  const d0 = firstDifference(raw, await unpacked(await saveGame(back, 'test')));
  check('a loaded game saves to the very same file', d0.at < 0, d0.at < 0 ? '' : `first differs at byte ${d0.at}, ${d0.where}`);
  check('a save is a few megabytes at most', file.byteLength < 12 * 1024 * 1024, `${(file.byteLength / 1048576).toFixed(2)} MB`);
  const meta = await readMeta(file);
  check('the file says what it holds', meta.version === SAVE_VERSION && meta.seed === seed && meta.day === g.day && meta.crew === g.crew && meta.when === 'test', JSON.stringify(meta));
  check('the loaded game is the saved one', back.checksum() === g.checksum() && back.time === g.time && back.units.length === g.units.length && back.world.blocks.length === w.blocks.length);
  check('saving leaves the game as it was', (await saveGame(g, 'test')).byteLength > 0 && g.checksum() === back.checksum());
  // Both are given the same orders after the load: a wall, a dig, a soldier, the bell.
  const [ox, oz] = spots[6] ?? spots[5];
  const orders = new Map<number, Command[]>([
    [30, [{ k: 'plan', cells: [{ x: ox, y: H(ox, oz), z: oz, type: BT.Stone, dir: 0 }, { x: ox + 1, y: H(ox + 1, oz), z: oz, type: BT.Wood, dir: 0 }] }]],
    [400, [{ k: 'role', role: 'halberdier', delta: 1 }]],
    [900, [{ k: 'bell' }]],
    [1500, [{ k: 'bell' }]],
    [2000, [{ k: 'dig', cols: [{ x: ox, z: oz + 3 }], depth: 1, max: 1 }]],
  ]);
  const differs = together(g, back, 900, orders);
  check('it goes on exactly as the game it was saved from, through a dusk and a night', differs < 0, differs < 0 ? `night ${g.night ? 'on' : 'over'}, day ${g.day}` : `they differ from step ${differs}`);
  check('the loaded game has been played, not just kept', back.day >= 2 || back.night, `day ${back.day}`);
  // The strictest look there is: after all that, the two games are written out, and the files are the same.
  const d1 = firstDifference(await unpacked(await saveGame(g, 'test')), await unpacked(await saveGame(back, 'test')));
  check('after playing on, the two games are the same down to the last byte', d1.at < 0, d1.at < 0 ? '' : `first differs at byte ${d1.at}, ${d1.where}`);

  // ---- a save of a save ----------------------------------------------------------------------------------
  const again = await loadGame(await saveGame(back));
  const d2 = together(back, again, 120);
  check('a loaded game can be saved and loaded again', d2 < 0, d2 < 0 ? '' : `they differ from step ${d2}`);

  // ---- before the lighthouse is placed, and a sandbox ---------------------------------------------------
  const fresh = new Game(seed + 1, { choose: true, sandbox: true });
  const freshBack = await loadGame(await saveGame(fresh));
  check('a game saved before the lighthouse stands is still to be placed', freshBack.placing && freshBack.sandbox && freshBack.peaceful);
  const [px, pz] = site(fresh);
  applyCommand(fresh, { k: 'found', x: px, z: pz });
  applyCommand(freshBack, { k: 'found', x: px, z: pz });
  check('and plays on the same from there', together(fresh, freshBack, 30) < 0);

  // ---- files that are not saves --------------------------------------------------------------------------
  const refuses = async (bytes: Uint8Array): Promise<string> => {
    try {
      await loadGame(bytes);
      return '';
    } catch (e) {
      return e instanceof SaveError ? e.message : `(not a SaveError) ${String(e)}`;
    }
  };
  const junk = await refuses(new TextEncoder().encode('this is not a save file at all, only some text'));
  check('a file that is not a save is refused', junk === 'Not a Tidehold save.', junk);
  check('an empty file is refused', (await refuses(new Uint8Array(0))) === 'Not a Tidehold save.');
  const cut = await refuses(file.subarray(0, file.byteLength >> 1));
  check('half a save is refused', cut === 'The save is damaged.', cut);
  const spoilt = file.slice();
  for (let i = 200; i < 260 && i < spoilt.length; i++) spoilt[i] ^= 0x5a;
  const bad = await refuses(spoilt);
  check('a spoilt save is refused', bad !== '' && !bad.startsWith('(not'), bad);

  console.log(failures === 0 ? '\nAll checks passed.' : `\n${failures} check(s) FAILED.`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
