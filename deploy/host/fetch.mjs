#!/usr/bin/env node
/**
 * Keeps the games of a site up to date by itself.
 *
 * A site that serves games lists them in a small file. This program asks each game's repository, once a minute, where
 * the branch it publishes on has got to. When the branch has moved it downloads that commit's files, checks them, and
 * changes the game over. Nobody has to deploy the site for a game to publish, and the site never builds, installs or
 * runs anything of a game's to get its files.
 *
 *   node fetch.mjs
 *
 * Node's own modules only. Settings, all optional, from the environment:
 *
 *   GAMES_LIST      the list of games                                  games.txt, next to this file
 *   GAMES_LIVE      folder the games are kept in                       /live
 *   GAMES_EVERY     seconds between two looks                          60
 *   GAMES_REFS      where a repository says where its branches are     https://github.com
 *   GAMES_ARCHIVES  where a commit's files are downloaded from         https://codeload.github.com
 *   GAMES_MAX_MIB   megabytes one release may unpack to                200
 *   GAMES_ONCE      "1" looks once and stops
 *
 * The list holds one game a line, four words each; a # starts a comment:
 *
 *   # name     repository          branch   kind
 *   tidehold   JFriberg/tidehold   deploy   server
 *
 *   kind "server"   the branch holds server/serve.mjs, which run.sh starts with Node
 *   kind "files"    the branch holds index.html and the files it names, which the site's proxy serves
 *
 * The repository has to be public: nothing here signs in anywhere. The list is read again at every look, so a game is
 * added by adding its line, with nothing to restart; one taken off the list is forgotten, files and all, at the second
 * look that finds it gone.
 *
 * What it keeps, under GAMES_LIVE:
 *
 *   releases/<name>/<commit>/   the files of a release: plain files and folders, nothing else
 *   current/<name>              a link to the release in use
 *   previous/<name>             a link to the one before it, which run.sh goes back to if the new one will not stay up
 *   www/<name>                  for kind "files" only: a link to the release, for the proxy to serve
 *   status.json                 what was seen at the last look, and what went wrong
 *
 * A release is checked before the game is changed over to it, and one that fails is left alone until the branch moves
 * again, while the release in use goes on being served:
 *
 * - The download has to be the commit that was asked for: an archive made by git says which commit it is.
 * - It may hold plain files and folders only. A link is refused, because the proxy would follow it out of the game's
 *   folder, to its own keys for instance. So is a path that climbs out of the release.
 * - It has to hold what its kind needs, and stay under the size above.
 */
import { open } from 'node:fs/promises';
import { lstat, mkdir, readdir, readFile, readlink, rename, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { createGunzip } from 'node:zlib';

const MIB = 1024 * 1024;
/** Sent with every request. It names this program, and nobody. */
const AGENT = 'games-fetch';
/** What a release of each kind has to hold. */
export const NEEDS = { server: 'server/serve.mjs', files: 'index.html' };

/**
 * What is wrong with a release itself, as against with getting hold of it. A release that is refused is not fetched
 * again until its branch moves; a download that fails is tried again at the next look.
 */
export class Refused extends Error {}

/**
 * @typedef {{ name: string, repository: string, branch: string, kind: 'server' | 'files' }} Game
 * @typedef {{ list: string, live: string, every: number, refs: string, archives: string, maxBytes: number,
 *             maxFiles: number, say: (line: string) => void }} Settings
 */

/** The settings, from the environment. @returns {Settings} */
export function settings(env = process.env) {
  const here = dirname(fileURLToPath(import.meta.url));
  /** @param {string} name @param {number} fallback @param {number} least @param {number} most */
  const number = (name, fallback, least, most) => {
    const given = env[name];
    if (given === undefined || given === '') return fallback;
    const n = Number(given);
    if (!Number.isFinite(n) || n < least || n > most) {
      throw new Error(`${name} has to be a number from ${least} to ${most}, not "${given}"`);
    }
    return n;
  };
  const base = (/** @type {string} */ name, /** @type {string} */ fallback) => (env[name] || fallback).replace(/\/+$/, '');
  return {
    list: env.GAMES_LIST || join(here, 'games.txt'),
    live: env.GAMES_LIVE || '/live',
    every: number('GAMES_EVERY', 60, 1, 86400),
    refs: base('GAMES_REFS', 'https://github.com'),
    archives: base('GAMES_ARCHIVES', 'https://codeload.github.com'),
    maxBytes: number('GAMES_MAX_MIB', 200, 1, 100000) * MIB,
    maxFiles: 20000,
    say: (line) => console.log(`fetch: ${line}`),
  };
}

/** The games a list names. Throws at the first line that is not a game. @param {string} text @returns {Game[]} */
export function readList(text) {
  /** @type {Game[]} */
  const games = [];
  const seen = new Set();
  text.split('\n').forEach((raw, i) => {
    const line = raw.replace(/#.*$/, '').trim();
    if (!line) return;
    const words = line.split(/\s+/);
    const wrong = (/** @type {string} */ why) => new Error(`line ${i + 1} of the list: ${why}`);
    if (words.length !== 4) throw wrong('a game is four words: name, repository, branch and kind');
    const [name, repository, branch, kind] = words;
    if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(name)) {
      throw wrong(`"${name}" is no name for a game: small letters, digits and hyphens, forty at most`);
    }
    if (seen.has(name)) throw wrong(`"${name}" is on the list twice`);
    if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository) || repository.split('/').some((p) => /^\.+$/.test(p))) {
      throw wrong(`"${repository}" is no repository: it is written owner/name`);
    }
    if (!/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(branch) || branch.includes('..') || branch.includes('//') || branch.endsWith('/')) {
      throw wrong(`"${branch}" is no name for a branch`);
    }
    if (kind !== 'server' && kind !== 'files') throw wrong(`the kind is "server" or "files", not "${kind}"`);
    seen.add(name);
    games.push({ name, repository, branch, kind });
  });
  return games;
}

/**
 * The branches a repository says it has, read from the answer git itself gets when it asks: lines that each begin
 * with their own length. @param {Buffer} answer @returns {Map<string, string>} branch or tag → commit
 */
export function refsOf(answer) {
  /** @type {Map<string, string>} */
  const refs = new Map();
  let at = 0;
  while (at < answer.length) {
    const said = answer.toString('latin1', at, at + 4);
    if (!/^[0-9a-f]{4}$/.test(said)) throw new Error('the answer is not a list of branches');
    const length = parseInt(said, 16);
    if (length < 4) {
      at += 4; // a marker between sections, which has no text of its own
      continue;
    }
    if (at + length > answer.length) throw new Error('the list of branches is cut short');
    let line = answer.toString('utf8', at + 4, at + length);
    at += length;
    if (line.startsWith('#')) continue; // "# service=git-upload-pack"
    const nul = line.indexOf('\0'); // the first line goes on to say what the server can do
    if (nul >= 0) line = line.slice(0, nul);
    line = line.replace(/\n$/, '');
    const space = line.indexOf(' ');
    if (space < 0) continue;
    const commit = line.slice(0, space);
    if (/^([0-9a-f]{40}|[0-9a-f]{64})$/.test(commit) && !/^0+$/.test(commit)) refs.set(line.slice(space + 1), commit);
  }
  return refs;
}

/** A request that gives up after a while, and says what could not be reached. @param {string} url @param {number} ms */
async function ask(url, ms) {
  try {
    return await fetch(url, { headers: { 'User-Agent': AGENT }, signal: AbortSignal.timeout(ms) });
  } catch (error) {
    throw new Error(`${new URL(url).host} could not be reached (${reason(error, ms)})`);
  }
}

/** Why a request or a download failed, in a few words. @param {any} error @param {number} ms */
function reason(error, ms) {
  if (error?.name === 'TimeoutError' || error?.name === 'AbortError') return `not done in ${Math.round(ms / 1000)} s`;
  return String(error?.cause?.code ?? error?.code ?? error?.cause?.message ?? error?.message ?? error);
}

/**
 * The commit a branch of a repository is at, or null when the repository has no such branch. `moved` is the address
 * the answer came from when the repository is no longer where the list says: a forge sends on from an old name.
 * @param {string} base @param {string} repository @param {string} branch
 * @returns {Promise<{ commit: string | null, moved: string | null }>}
 */
export async function headOf(base, repository, branch) {
  const asked = `${base}/${repository}.git/info/refs?service=git-upload-pack`;
  const res = await ask(asked, 20000);
  if (res.status === 404 || res.status === 401 || res.status === 403) {
    await res.body?.cancel();
    throw new Error(`the repository ${repository} is not there, or is not public (${res.status})`);
  }
  if (!res.ok) {
    await res.body?.cancel();
    throw new Error(`${repository} did not say where its branches are (${res.status})`);
  }
  const answer = Buffer.from(await res.arrayBuffer());
  if (answer.length > 16 * MIB) throw new Error(`${repository} has too many branches to read`);
  const moved = res.redirected && res.url !== asked ? res.url.replace(/\.git\/info\/refs.*$/, '') : null;
  return { commit: refsOf(answer).get(`refs/heads/${branch}`) ?? null, moved };
}

/** The records of an extended header: "<length> <key>=<value>\n", one after the other. @param {Buffer} data */
function records(data) {
  /** @type {Record<string, string>} */
  const found = {};
  let at = 0;
  while (at < data.length) {
    const space = data.indexOf(0x20, at);
    const length = space < 0 ? NaN : Number(data.toString('latin1', at, space));
    if (!Number.isInteger(length) || length <= space - at + 1 || at + length > data.length) {
      throw new Refused('the archive has a header that cannot be read');
    }
    const record = data.toString('utf8', space + 1, at + length - 1);
    const equals = record.indexOf('=');
    if (equals > 0) found[record.slice(0, equals)] = record.slice(equals + 1);
    at += length;
  }
  return found;
}

/**
 * Where in a release a path of the archive goes, as its parts, or null for the archive's own top folder. Every path
 * in an archive of a commit begins with one folder named after it, which is left out.
 * @param {string} path
 */
function place(path) {
  if (path.includes('\0') || path.includes('\\')) throw new Refused(`"${path}" is not a path this keeps`);
  const parts = path.split('/').filter((part) => part !== '' && part !== '.');
  if (parts.includes('..')) throw new Refused(`"${path}" climbs out of the release`);
  parts.shift();
  return parts.length ? parts : null;
}

/**
 * A write that failed because of what the archive holds, as against what the disk is like: a path that is there both
 * as a file and as a folder, or a name too long to keep. @param {string} named as the branch names it
 */
const unwritable = (named) => (/** @type {any} */ error) => {
  if (error?.code === 'ENAMETOOLONG') throw new Refused(`"${named.slice(0, 60)}…" is too long a name`);
  if (error?.code === 'EEXIST' || error?.code === 'ENOTDIR' || error?.code === 'EISDIR') {
    throw new Refused(`"${named}" is in the archive twice, or as a file and as a folder`);
  }
  throw error;
};

/**
 * Unpacks an archive of a commit (tar, already unzipped) into a folder, writing plain files and folders and refusing
 * the whole of it for anything else. Resolves with what was written.
 *
 * Written out here rather than left to a tar program, because this is the one place where bytes from elsewhere decide
 * what lands on the disk, and the rules are few: no links, no way out of the folder, a ceiling on size and number,
 * and the archive has to say it is the commit that was asked for.
 *
 * @param {AsyncIterable<Buffer>} stream @param {string} into
 * @param {{ commit: string, maxBytes: number, maxFiles: number }} rules
 */
export async function unpack(stream, into, rules) {
  const chunks = stream[Symbol.asyncIterator]();
  let rest = Buffer.alloc(0);
  let ended = false;
  const more = async () => {
    const { value, done } = await chunks.next();
    if (done) ended = true;
    else rest = rest.length ? Buffer.concat([rest, value]) : value;
  };
  /** The next n bytes, or null when the archive ends exactly here. @param {number} n */
  const take = async (n) => {
    while (rest.length < n && !ended) await more();
    if (rest.length < n) {
      if (rest.length === 0) return null;
      throw new Refused('the archive is cut short');
    }
    const taken = rest.subarray(0, n);
    rest = rest.subarray(n);
    return taken;
  };
  /** Passes the next n bytes to a file, or nowhere, without holding them all. @param {number} n @param {import('node:fs/promises').FileHandle | null} file */
  const pour = async (n, file) => {
    let left = n;
    while (left > 0) {
      if (rest.length === 0) {
        if (ended) throw new Refused('the archive is cut short');
        await more();
        continue;
      }
      const part = rest.subarray(0, Math.min(left, rest.length));
      rest = rest.subarray(part.length);
      left -= part.length;
      if (file) await file.write(part);
    }
  };
  /** @param {Buffer} head @param {number} from @param {number} to */
  const text = (head, from, to) => {
    const field = head.subarray(from, to);
    const end = field.indexOf(0);
    return field.toString('utf8', 0, end < 0 ? field.length : end);
  };
  /** @param {Buffer} head @param {number} from @param {number} to */
  const number = (head, from, to) => {
    const digits = text(head, from, to).trim();
    if (!/^[0-7]*$/.test(digits)) throw new Refused('the archive is of a kind this does not read');
    return digits ? parseInt(digits, 8) : 0;
  };

  let files = 0;
  let entries = 0;
  let bytes = 0;
  /** The commit the archive says it is. @type {string | undefined} */
  let said;
  /** What an extended header said about the entry after it. @type {Record<string, string>} */
  let next = {};

  for (;;) {
    const head = await take(512);
    if (!head) break;
    if (head.every((byte) => byte === 0)) break; // the end of an archive is written as empty blocks

    let sum = 0;
    for (let i = 0; i < 512; i++) sum += i >= 148 && i < 156 ? 0x20 : head[i];
    if (sum !== number(head, 148, 156)) throw new Refused('the archive is damaged');

    const type = head[156] === 0 ? '0' : String.fromCharCode(head[156]);
    let size = number(head, 124, 136);
    const padding = (512 - (size % 512)) % 512;

    if (type === 'g' || type === 'x') {
      if (size > MIB) throw new Refused('the archive has a header too long to read');
      const data = await take(size);
      if (!data) throw new Refused('the archive is cut short');
      await pour(padding, null);
      const found = records(data);
      if (type === 'g') said = found.comment ?? said;
      else next = found;
      continue;
    }

    let path = text(head, 0, 100);
    const prefix = text(head, 345, 500);
    if (text(head, 257, 262) === 'ustar' && prefix) path = `${prefix}/${path}`;
    if (next.path !== undefined) path = next.path;
    if (next.size !== undefined) {
      size = Number(next.size);
      if (!Number.isSafeInteger(size) || size < 0) throw new Refused('the archive has a header that cannot be read');
    }
    next = {};

    // As the branch names it: without the folder every path of the archive begins with.
    const named = path.replace(/^\/*[^/]*\//, '') || path;
    if (type === '1' || type === '2') {
      throw new Refused(`"${named}" is a link, and a published branch may hold plain files and folders only`);
    }
    if (type !== '0' && type !== '5') throw new Refused(`"${named}" is neither a file nor a folder`);

    if (++entries > rules.maxFiles) throw new Refused(`more than ${rules.maxFiles} files and folders`);
    const parts = place(path);
    if (type === '5') {
      if (parts) await mkdir(join(into, ...parts), { recursive: true, mode: 0o755 }).catch(unwritable(named));
      await pour(size + ((512 - (size % 512)) % 512), null);
      continue;
    }
    if (!parts) throw new Refused(`"${path}" is a file where the archive's own folder should be`);
    bytes += size;
    if (bytes > rules.maxBytes) throw new Refused(`more than ${Math.round(rules.maxBytes / MIB)} MB when unpacked`);
    const target = join(into, ...parts);
    await mkdir(dirname(target), { recursive: true, mode: 0o755 }).catch(unwritable(named));
    // "wx": a path named twice is refused rather than written over. Every file is 0644, whatever the archive says.
    const file = await open(target, 'wx', 0o644).catch(unwritable(named));
    try {
      await pour(size, file);
    } finally {
      await file.close();
    }
    await pour((512 - (size % 512)) % 512, null);
    files++;
  }

  if (said !== rules.commit) {
    throw new Refused(
      said ? `the archive is of ${said.slice(0, 7)}, not of ${rules.commit.slice(0, 7)}` : 'the archive does not say which commit it is',
    );
  }
  return { files, bytes };
}

/**
 * Downloads the files of one commit into a folder.
 * @param {Settings} set @param {string} repository @param {string} commit @param {string} into
 */
export async function download(set, repository, commit, into) {
  const res = await ask(`${set.archives}/${repository}/tar.gz/${commit}`, 5 * 60000);
  if (!res.ok || !res.body) {
    await res.body?.cancel();
    throw new Error(`the files of ${commit.slice(0, 7)} could not be downloaded (${res.status})`);
  }
  const source = Readable.fromWeb(/** @type {any} */ (res.body));
  const unzip = createGunzip();
  source.on('error', (error) => unzip.destroy(error));
  source.pipe(unzip);
  try {
    await mkdir(into, { recursive: true, mode: 0o755 });
    return await unpack(unzip, into, { commit, maxBytes: set.maxBytes, maxFiles: set.maxFiles });
  } catch (error) {
    // What is wrong with the release, or with the disk, is said as it is; anything else is the download itself.
    const wrote = ['open', 'write', 'mkdir', 'close'].includes(/** @type {any} */ (error)?.syscall);
    if (error instanceof Refused || wrote) throw error;
    throw new Error(`the download of ${commit.slice(0, 7)} broke off (${reason(error, 5 * 60000)})`);
  } finally {
    source.destroy();
    unzip.destroy();
  }
}

/** The release a link leads to: its commit, or null when there is no such link. @param {string} link */
async function leadsTo(link) {
  try {
    return basename(await readlink(link));
  } catch {
    return null;
  }
}

/** Makes a link, or moves it, in one step: it is never missing in between. @param {string} link @param {string} target */
async function point(link, target) {
  await mkdir(dirname(link), { recursive: true, mode: 0o755 });
  const fresh = `${link}.new`;
  await rm(fresh, { force: true });
  await symlink(target, fresh);
  await rename(fresh, link);
}

/**
 * What is remembered between looks: the last list that could be read, and for each game what was last said about it,
 * so that a problem is reported when it starts and when it ends and not once a minute in between.
 * @typedef {{ games?: Game[], refused: Map<string, { commit: string, why: string }>, problems: Map<string, string>,
 *             seen: Map<string, string>, moved: Map<string, string>, absent: Map<string, number> }} Memory
 */
/** @returns {Memory} */
export function memory() {
  return { refused: new Map(), problems: new Map(), seen: new Map(), moved: new Map(), absent: new Map() };
}

/**
 * Looks at one game, and changes it over if its branch has moved. Resolves with the commit now in use, if any.
 * @param {Settings} set @param {Memory} mem @param {Game} game
 */
async function lookAt(set, mem, game) {
  const { name, repository, branch, kind } = game;
  const current = join(set.live, 'current', name);
  const using = await leadsTo(current);
  const www = join(set.live, 'www', name);

  // The link the proxy serves from follows the kind, also when a game on the list changes kind.
  if (using) {
    if (kind === 'files' && (await leadsTo(www)) !== using) await point(www, join('..', 'releases', name, using));
    if (kind === 'server') await rm(www, { force: true });
  }

  const { commit: head, moved } = await headOf(set.refs, repository, branch);
  if (moved && mem.moved.get(name) !== moved) {
    set.say(`${name}: ${repository} has moved to ${moved}; the list should name it by where it is now`);
  }
  if (moved) mem.moved.set(name, moved);
  else mem.moved.delete(name);
  if (!head) throw new Error(`${repository} has no branch ${branch}`);
  mem.seen.set(name, head);
  if (head === using) return using;
  const refused = mem.refused.get(name);
  if (refused && refused.commit === head) throw new Refused(refused.why);
  mem.refused.delete(name);

  const release = join(set.live, 'releases', name, head);
  const incoming = join(set.live, '.incoming', `${name}-${head}`);
  const had = await stat(release).then(
    (s) => s.isDirectory(),
    () => false,
  );
  try {
    /** @type {{ files: number, bytes: number } | null} */
    let got = null;
    if (!had) {
      // A release that is already here was checked when it arrived: a branch put back to where it was.
      await rm(incoming, { recursive: true, force: true });
      got = await download(set, repository, head, incoming);
      const needs = await stat(join(incoming, NEEDS[kind])).then(
        (s) => s.isFile(),
        () => false,
      );
      if (!needs) throw new Refused(`the branch has no ${NEEDS[kind]}, which a game of kind "${kind}" has to have`);
      await mkdir(dirname(release), { recursive: true, mode: 0o755 });
      await rename(incoming, release);
    }
    if (using) await point(join(set.live, 'previous', name), join('..', 'releases', name, using));
    await point(current, join('..', 'releases', name, head));
    if (kind === 'files') await point(www, join('..', 'releases', name, head));
    set.say(
      `${name} is now at ${head.slice(0, 7)}` +
        (got ? ` (${got.files} files, ${(got.bytes / MIB).toFixed(1)} MB)` : ', which was here already') +
        (using ? `; it was at ${using.slice(0, 7)}` : ''),
    );
  } catch (error) {
    await rm(incoming, { recursive: true, force: true });
    if (!(error instanceof Refused)) throw error; // the download failed: the next look tries again
    const why = `${head.slice(0, 7)} was refused: ${error.message}`;
    mem.refused.set(name, { commit: head, why });
    throw new Refused(why);
  }

  // Keep the release in use and the one before it; older ones go.
  const keep = new Set([head, using]);
  for (const entry of await readdir(dirname(release))) {
    if (!keep.has(entry)) await rm(join(dirname(release), entry), { recursive: true, force: true });
  }
  return head;
}

/** Forgets a game that is no longer on the list: its links first, so that nothing serves it, then its files. */
async function forget(/** @type {Settings} */ set, /** @type {string} */ name) {
  for (const folder of ['www', 'current', 'previous']) await rm(join(set.live, folder, name), { force: true });
  await rm(join(set.live, 'releases', name), { recursive: true, force: true });
  set.say(`${name} is no longer on the list, and its files are gone`);
}

/**
 * One look at every game on the list. Never throws: what goes wrong with one game is said, written to status.json,
 * and leaves the other games and the release in use alone.
 * @param {Settings} set @param {Memory} mem
 */
export async function look(set, mem) {
  /** @type {string | null} */
  let listProblem = null;
  let listed = false;
  try {
    mem.games = readList(await readFile(set.list, 'utf8'));
    listed = true;
  } catch (error) {
    // A list that cannot be read changes nothing: the games it named last time are looked at, and none is forgotten.
    listProblem = error instanceof Error ? error.message : String(error);
  }
  const said = (/** @type {string} */ key, /** @type {string | null} */ problem, /** @type {string} */ label) => {
    const before = mem.problems.get(key) ?? null;
    if (problem === before) return;
    if (problem) mem.problems.set(key, problem);
    else mem.problems.delete(key);
    set.say(problem ? `${label}: ${problem}` : `${label}: all is well again`);
  };
  said('', listProblem, 'the list');

  const games = mem.games ?? [];
  await mkdir(join(set.live, 'current'), { recursive: true, mode: 0o755 });
  /** @type {Record<string, unknown>} */
  const report = {};
  for (const game of games) {
    /** @type {string | null} */
    let problem = null;
    let commit = await leadsTo(join(set.live, 'current', game.name));
    try {
      commit = await lookAt(set, mem, game);
    } catch (error) {
      problem = error instanceof Error ? error.message : String(error);
    }
    said(game.name, problem, game.name);
    const since = commit ? await lstat(join(set.live, 'current', game.name)).then((s) => s.mtime.toISOString()) : null;
    const moved = mem.moved.get(game.name) ?? null;
    report[game.name] = { ...game, commit, since, seen: mem.seen.get(game.name) ?? null, moved, problem };
  }

  if (listed) {
    const names = new Set(games.map((game) => game.name));
    // Forgotten at the second look in a row that finds the game off the list, not the first: the list is read while
    // the site may be writing it, and a list caught half-written must not take a game down.
    for (const entry of await readdir(join(set.live, 'current'))) {
      if (names.has(entry) || entry.endsWith('.new')) continue;
      const looks = (mem.absent.get(entry) ?? 0) + 1;
      if (looks < 2) {
        mem.absent.set(entry, looks);
        continue;
      }
      mem.absent.delete(entry);
      await forget(set, entry);
    }
    for (const name of [...mem.absent.keys()]) if (names.has(name)) mem.absent.delete(name);
    for (const map of [mem.problems, mem.refused, mem.seen, mem.moved]) {
      for (const key of [...map.keys()]) if (key && !names.has(key)) map.delete(key);
    }
  }

  const status = JSON.stringify({ looked: new Date().toISOString(), problem: listProblem, games: report }, null, 1);
  await writeFile(join(set.live, 'status.json.new'), `${status}\n`, { mode: 0o644 });
  await rename(join(set.live, 'status.json.new'), join(set.live, 'status.json'));
}

async function main() {
  const set = settings();
  const mem = memory();
  // As the first process of a container nothing stops this unless it says so itself.
  process.on('SIGTERM', () => process.exit(0));
  process.on('SIGINT', () => process.exit(0));
  try {
    await mkdir(set.live, { recursive: true, mode: 0o755 });
    await rm(join(set.live, '.incoming'), { recursive: true, force: true }); // whatever a stop left half-fetched
    await mkdir(join(set.live, '.incoming'), { mode: 0o755 });
  } catch (error) {
    const who = typeof process.getuid === 'function' ? ` as user ${process.getuid()}` : '';
    throw new Error(`${set.live} cannot be written to${who}: ${error instanceof Error ? error.message : String(error)}`);
  }
  set.say(`looking every ${set.every}s at the games in ${set.list}; keeping them in ${set.live}`);
  for (;;) {
    try {
      await look(set, mem);
    } catch (error) {
      set.say(`a look went wrong: ${error instanceof Error ? error.message : String(error)}`);
    }
    if (process.env.GAMES_ONCE === '1') return;
    // Not on the dot, so that many sites that started together do not all ask at once.
    await new Promise((resolve) => setTimeout(resolve, set.every * 1000 * (0.9 + Math.random() * 0.2)));
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error) => {
    console.error(`fetch: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  });
}
