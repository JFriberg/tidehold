// Automated test of the two programs a site runs to keep its games up to date by itself: deploy/host/fetch.mjs, which
// fetches a game's published branch, and deploy/host/run.sh, which runs a game's server from what was fetched.
// Run with:
//   node scripts/hosttest.mjs
// It makes git repositories in a temporary folder, serves them from a stand-in forge on a port of 127.0.0.1
// (scripts/hostforge.mjs), prints one PASS or FAIL line per check, and exits 0 only when every check passed.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chmod, lstat, mkdir, mkdtemp, readdir, readFile, readlink, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { look, memory, readList, refsOf, settings } from '../deploy/host/fetch.mjs';
import { forge, git } from './hostforge.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const RUN = join(here, '..', 'deploy', 'host', 'run.sh');
const MIB = 1024 * 1024;
const sleep = (/** @type {number} */ ms) => new Promise((resolve) => setTimeout(resolve, ms));

let passed = 0;
/** @type {string[]} */
const failed = [];
/** @param {string} name @param {() => Promise<void>} body */
async function check(name, body) {
  try {
    await body();
    passed++;
    console.log(`PASS  ${name}`);
  } catch (error) {
    failed.push(name);
    console.log(`FAIL  ${name}\n      ${String(error instanceof Error ? error.stack : error).replace(/\n/g, '\n      ')}`);
  }
}
/** @param {() => any} condition @param {string} what */
async function until(condition, what, ms = 15000) {
  const t0 = Date.now();
  for (;;) {
    const value = await condition();
    if (value) return value;
    if (Date.now() - t0 > ms) throw new Error(`timed out waiting for ${what}`);
    await sleep(50);
  }
}
const exists = (/** @type {string} */ path) => lstat(path).then(() => true, () => false);
/** A port nobody listens on. */
const freePort = () => new Promise((resolve) => {
  const probe = createServer().listen(0, '127.0.0.1', () => {
    const { port } = /** @type {import('node:net').AddressInfo} */ (probe.address());
    probe.close(() => resolve(port));
  });
});

// ---------------------------------------------------------------------------------------------------------------
// A temporary folder, a forge over it, and games that publish to it.

const top = await realpath(await mkdtemp(join(tmpdir(), 'hosttest-')));
const repos = join(top, 'forge');
const live = join(top, 'live');
const list = join(top, 'games.txt');

/** Paths asked of the forge, in order. @type {string[]} */
const asked = [];
/** Answers a test gives in git's place, by path. @type {Map<string, { status?: number, body: Buffer | string }>} */
const instead = new Map();
const server = forge(repos, (path) => {
  asked.push(path);
  return instead.get(path);
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(undefined)));
const base = `http://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (server.address()).port}`;
const downloads = () => asked.filter((path) => path.includes('/tar.gz/')).length;

/** What fetch.mjs said. @type {string[]} */
const said = [];
const set = { ...settings({ GAMES_LIST: list, GAMES_LIVE: live, GAMES_REFS: base, GAMES_ARCHIVES: base }), say: (/** @type {string} */ line) => void said.push(line) };
const mem = memory();
const status = async () => JSON.parse(await readFile(join(live, 'status.json'), 'utf8'));
/** The commit a link leads to, or null. @param {string} folder @param {string} name */
const leads = (folder, name) => readlink(join(live, folder, name)).then((to) => to.split('/').pop(), () => null);

/**
 * Publishes files on a branch of a repository of the forge, as one commit that replaces what was there. A value that
 * is { link } is written as a link, { mode } sets the file's mode. Resolves with the commit.
 * @param {string} repository @param {string} branch @param {Record<string, string | Buffer | { link: string } | { mode: number, data: string }>} files
 */
async function publish(repository, branch, files) {
  const dir = join(repos, repository);
  if (!(await exists(join(dir, '.git')))) {
    await mkdir(dir, { recursive: true });
    await git(['init', '-q', '-b', 'main'], dir);
    await git(['config', 'user.name', 'hosttest'], dir);
    await git(['config', 'user.email', 'hosttest@example.invalid'], dir);
    await git(['config', 'commit.gpgsign', 'false'], dir);
    await git(['commit', '-q', '--allow-empty', '-m', 'empty'], dir);
  }
  await git(['checkout', '-q', '-B', branch], dir);
  for (const entry of await readdir(dir)) if (entry !== '.git') await rm(join(dir, entry), { recursive: true, force: true });
  for (const [path, value] of Object.entries(files)) {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    if (typeof value === 'object' && !Buffer.isBuffer(value) && 'link' in value) await symlink(value.link, join(dir, path));
    else if (typeof value === 'object' && !Buffer.isBuffer(value)) {
      await writeFile(join(dir, path), value.data);
      await chmod(join(dir, path), value.mode);
    } else await writeFile(join(dir, path), value);
  }
  await git(['add', '-A'], dir);
  await git(['commit', '-q', '--allow-empty', '-m', `published ${Date.now()}-${Math.random()}`], dir);
  return (await git(['rev-parse', 'HEAD'], dir)).toString().trim();
}

/** A game's server that says which version it is, and stops when asked to. */
const serverOf = (/** @type {string} */ version) => `import { createServer } from 'node:http';
const server = createServer((req, res) => res.end(${JSON.stringify(version)}));
server.listen(Number(process.env.PORT), '127.0.0.1');
process.on('SIGTERM', () => server.close(() => process.exit(0)));
`;

// ---- an archive made by hand, for what git itself would never make ----
/** @param {string} path @param {{ type?: string, data?: Buffer, link?: string }} [more] */
function entry(path, { type = '0', data = Buffer.alloc(0), link = '' } = {}) {
  const head = Buffer.alloc(512);
  head.write(path, 0, 100, 'utf8');
  head.write('0000644\0', 100);
  head.write('0000000\0', 108);
  head.write('0000000\0', 116);
  head.write(`${data.length.toString(8).padStart(11, '0')}\0`, 124);
  head.write('00000000000\0', 136);
  head.fill(0x20, 148, 156);
  head.write(type, 156);
  head.write(link, 157, 100, 'utf8');
  head.write('ustar\x0000', 257);
  let sum = 0;
  for (const byte of head) sum += byte;
  head.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148);
  return Buffer.concat([head, data, Buffer.alloc((512 - (data.length % 512)) % 512)]);
}
/** The header in which an archive of a commit says which commit it is. @param {string} commit */
const says = (commit) => entry('pax_global_header', { type: 'g', data: Buffer.from(`52 comment=${commit}\n`) });
const archive = (/** @type {Buffer[]} */ ...entries) => gzipSync(Buffer.concat([...entries, Buffer.alloc(1024)]));

// ---------------------------------------------------------------------------------------------------------------

await check('the list: games are read, comments and empty lines are not', async () => {
  const games = readList('# name  repository  branch  kind\n\n tidehold   JFriberg/tidehold deploy server # the game\npages a/b gh-pages files\n');
  assert.deepEqual(games, [
    { name: 'tidehold', repository: 'JFriberg/tidehold', branch: 'deploy', kind: 'server' },
    { name: 'pages', repository: 'a/b', branch: 'gh-pages', kind: 'files' },
  ]);
  assert.deepEqual(readList('# nothing yet\n'), []);
});

await check('the list: a line that is not a game is refused, and says which line', async () => {
  const wrong = {
    'a b/c deploy': /line 1.*four words/,
    'a b/c deploy server extra': /four words/,
    'Tidehold b/c deploy server': /no name for a game/,
    '../x b/c deploy server': /no name for a game/,
    'a b deploy server': /no repository/,
    'a ../c deploy server': /no repository/,
    'a b/c/d deploy server': /no repository/,
    'a https://github.com/b/c deploy server': /no repository/,
    'a b/c ../main server': /no name for a branch/,
    'a b/c deploy image': /"server" or "files"/,
    'a b/c deploy server\na d/e deploy files': /line 2.*twice/,
  };
  for (const [text, why] of Object.entries(wrong)) assert.throws(() => readList(text), why, text);
});

await check('branches are read from what git is told, and one is not taken for another that begins the same', async () => {
  const line = (/** @type {string} */ text) => `${(text.length + 4).toString(16).padStart(4, '0')}${text}`;
  const a = 'a'.repeat(40);
  const b = 'b'.repeat(40);
  const c = 'c'.repeat(40);
  const answer = Buffer.from(
    line('# service=git-upload-pack\n') + '0000' +
      line(`${a} HEAD\0multi_ack thin-pack symref=HEAD:refs/heads/main agent=git/2\n`) +
      line(`${b} refs/heads/deploy-preview\n`) + line(`${c} refs/heads/deploy\n`) + line(`${a} refs/heads/main\n`) + '0000',
  );
  const refs = refsOf(answer);
  assert.equal(refs.get('refs/heads/deploy'), c);
  assert.equal(refs.get('refs/heads/deploy-preview'), b);
  assert.equal(refs.get('HEAD'), a);
  assert.equal(refs.get('refs/heads/dep'), undefined);
  // A repository with nothing in it names no branch at all.
  assert.equal(refsOf(Buffer.from(line(`${'0'.repeat(40)} capabilities^{}\0agent=git/2\n`) + '0000')).size, 0);
  assert.throws(() => refsOf(Buffer.from('<html>Not Found</html>')), /not a list of branches/);
  assert.throws(() => refsOf(Buffer.from('00ff' + 'short')), /cut short/);
});

/** @type {string} */
let s1;
await check('a game with a server is fetched: its files, a link to them, and nothing for the proxy to serve', async () => {
  s1 = await publish('owner/game', 'deploy', {
    'server/serve.mjs': serverOf('one'),
    'dist/index.html': '<p>one</p>',
    'dist/assets/app.js': 'console.log(1)',
    'README.md': 'built',
  });
  await writeFile(list, '# name repository branch kind\ngame owner/game deploy server\n');
  await look(set, mem);
  assert.equal(await leads('current', 'game'), s1);
  const release = join(live, 'releases', 'game', s1);
  assert.equal(await readFile(join(release, 'dist', 'index.html'), 'utf8'), '<p>one</p>');
  assert.equal(await readFile(join(release, 'dist', 'assets', 'app.js'), 'utf8'), 'console.log(1)');
  assert.equal(await readFile(join(live, 'current', 'game', 'server', 'serve.mjs'), 'utf8'), serverOf('one'));
  assert.equal(await exists(join(live, 'www', 'game')), false, 'a game with a server is not handed to the proxy as files');
  assert.equal(await exists(join(live, 'previous', 'game')), false);
  assert.equal(await exists(join(live, '.incoming', `game-${s1}`)), false, 'nothing is left half-fetched');
  const report = await status();
  assert.equal(report.problem, null);
  assert.deepEqual(
    { ...report.games.game, since: typeof report.games.game.since },
    { name: 'game', repository: 'owner/game', branch: 'deploy', kind: 'server', commit: s1, since: 'string', seen: s1, moved: null, problem: null },
  );
  assert.ok(said.some((line) => line.includes(`game is now at ${s1.slice(0, 7)}`)), said.join('\n'));
});

await check('every file is plain: 0644 in folders of 0755, whatever the branch says, and a long path is kept whole', async () => {
  const long = `dist/${'a-folder-with-a-long-name/'.repeat(6)}a-file-with-a-name-that-does-not-fit-in-a-header-of-its-own.txt`;
  assert.ok(long.length > 200);
  const commit = await publish('owner/game', 'deploy', {
    'server/serve.mjs': { mode: 0o755, data: serverOf('one') },
    'dist/index.html': '<p>one</p>',
    [long]: 'far down',
  });
  await look(set, mem);
  assert.equal(await leads('current', 'game'), commit);
  const release = join(live, 'releases', 'game', commit);
  assert.equal((await stat(join(release, 'server', 'serve.mjs'))).mode & 0o777, 0o644);
  assert.equal((await stat(join(release, 'server'))).mode & 0o777, 0o755);
  assert.equal(await readFile(join(release, long), 'utf8'), 'far down');
  s1 = commit;
});

await check('a look that finds nothing new downloads nothing and says nothing', async () => {
  const before = downloads();
  const lines = said.length;
  await look(set, mem);
  await look(set, mem);
  assert.equal(downloads(), before);
  assert.equal(said.length, lines, said.slice(lines).join('\n'));
  assert.equal(await leads('current', 'game'), s1);
});

/** @type {string} */
let s2;
/** @type {string} */
let s3;
await check('when the branch moves the game is changed over; the release before is kept, older ones go', async () => {
  s2 = await publish('owner/game', 'deploy', { 'server/serve.mjs': serverOf('two'), 'dist/index.html': '<p>two</p>' });
  await look(set, mem);
  assert.equal(await leads('current', 'game'), s2);
  assert.equal(await leads('previous', 'game'), s1);
  assert.deepEqual((await readdir(join(live, 'releases', 'game'))).sort(), [s1, s2].sort());
  assert.equal(await readFile(join(live, 'current', 'game', 'dist', 'index.html'), 'utf8'), '<p>two</p>');
  assert.equal(await readFile(join(live, 'previous', 'game', 'dist', 'index.html'), 'utf8'), '<p>one</p>');

  s3 = await publish('owner/game', 'deploy', { 'server/serve.mjs': serverOf('three'), 'dist/index.html': '<p>three</p>' });
  await look(set, mem);
  assert.equal(await leads('current', 'game'), s3);
  assert.equal(await leads('previous', 'game'), s2);
  assert.deepEqual((await readdir(join(live, 'releases', 'game'))).sort(), [s2, s3].sort());
  assert.deepEqual((await readdir(join(live, 'current'))).sort(), ['game'], 'no link is left half-moved');
});

await check('a branch put back to the commit before is followed, without a download', async () => {
  await git(['reset', '-q', '--hard', s2], join(repos, 'owner/game'));
  const before = downloads();
  await look(set, mem);
  assert.equal(await leads('current', 'game'), s2);
  assert.equal(await leads('previous', 'game'), s3);
  assert.equal(downloads(), before);
  assert.ok(said.at(-1)?.includes('which was here already'), said.at(-1));
});

/** @type {string} */
let p1;
await check('a game that is only files is fetched, and linked for the proxy to serve', async () => {
  p1 = await publish('owner/pages', 'gh-pages', { 'index.html': '<p>pages one</p>', 'assets/app-1a2b.js': 'one' });
  await writeFile(list, 'game owner/game deploy server\npages owner/pages gh-pages files\n');
  await look(set, mem);
  assert.equal(await leads('current', 'pages'), p1);
  assert.equal(await leads('www', 'pages'), p1);
  assert.equal(await readFile(join(live, 'www', 'pages', 'index.html'), 'utf8'), '<p>pages one</p>');
  assert.equal(await readFile(join(live, 'www', 'pages', 'assets', 'app-1a2b.js'), 'utf8'), 'one');
  assert.equal(await exists(join(live, 'www', 'game')), false);
  // The links are relative, so they hold wherever the folder is mounted.
  assert.equal(await readlink(join(live, 'www', 'pages')), join('..', 'releases', 'pages', p1));
  const p2 = await publish('owner/pages', 'gh-pages', { 'index.html': '<p>pages two</p>' });
  await look(set, mem);
  assert.equal(await leads('www', 'pages'), p2);
  assert.equal(await readFile(join(live, 'www', 'pages', 'index.html'), 'utf8'), '<p>pages two</p>');
  p1 = p2;
});

/**
 * Publishes something that has to be refused, looks, and checks that the release in use stayed, that the reason was
 * said once, and that the refused commit is not downloaded again.
 * @param {string} name @param {string} repository @param {string} branch @param {string} using @param {RegExp} why
 * @param {() => Promise<string>} how publishes, and resolves with the commit that is to be refused
 */
async function refused(name, repository, branch, using, why, how) {
  const commit = await how();
  const lines = said.length;
  await look(set, mem);
  assert.equal(await leads('current', name), using, 'the release in use stays');
  assert.equal(await exists(join(live, 'releases', name, commit)), false, 'the refused release is not kept');
  assert.deepEqual(await readdir(join(live, '.incoming')).catch(() => []), [], 'nothing is left half-fetched');
  const report = await status();
  assert.match(report.games[name].problem, why);
  assert.ok(report.games[name].problem.startsWith(`${commit.slice(0, 7)} was refused: `), report.games[name].problem);
  assert.equal(report.games[name].commit, using);
  assert.equal(report.games[name].seen, commit);
  const before = downloads();
  await look(set, mem);
  await look(set, mem);
  assert.equal(downloads(), before, 'a refused commit is not downloaded again');
  assert.equal(said.slice(lines).filter((line) => line.startsWith(`${name}: `)).length, 1, said.slice(lines).join('\n'));
  return commit;
}
/** Puts a hand-made archive in place of the one git would make for a new commit of a repository. */
async function forged(/** @type {string} */ repository, /** @type {string} */ branch, /** @type {(commit: string) => Buffer} */ make) {
  const commit = await publish(repository, branch, { 'index.html': `<p>${Math.random()}</p>` });
  instead.set(`/${repository}/tar.gz/${commit}`, { body: make(commit) });
  return commit;
}

await check('a release without what its kind needs is refused, and the one in use stays', async () => {
  await refused('game', 'owner/game', 'deploy', s2, /has no server\/serve\.mjs/, () =>
    publish('owner/game', 'deploy', { 'dist/index.html': '<p>no server</p>' }));
  await refused('pages', 'owner/pages', 'gh-pages', p1, /has no index\.html/, () =>
    publish('owner/pages', 'gh-pages', { 'dist/index.html': '<p>in a folder</p>' }));
  s2 = await publish('owner/game', 'deploy', { 'server/serve.mjs': serverOf('two again'), 'dist/index.html': '<p>two again</p>' });
  await look(set, mem);
  assert.equal(await leads('current', 'game'), s2);
  assert.equal((await status()).games.game.problem, null);
});

await check('a link in the branch is refused: the proxy would follow it out of the game', async () => {
  await refused('pages', 'owner/pages', 'gh-pages', p1, /"secrets" is a link/, () =>
    publish('owner/pages', 'gh-pages', { 'index.html': '<p>x</p>', secrets: { link: '/etc' } }));
  await refused('pages', 'owner/pages', 'gh-pages', p1, /"assets\/key\.pem" is a link/, () =>
    publish('owner/pages', 'gh-pages', { 'index.html': '<p>x</p>', 'assets/key.pem': { link: '../../../../../../etc/hostname' } }));
  // And one that git would not make: a second name for a file elsewhere on the disk.
  await refused('pages', 'owner/pages', 'gh-pages', p1, /"passwd" is a link/, () =>
    forged('owner/pages', 'gh-pages', (commit) =>
      archive(says(commit), entry(`pages-${commit}/index.html`), entry(`pages-${commit}/passwd`, { type: '1', link: '/etc/passwd' }))));
});

await check('a path that climbs out of the release is refused, and writes nothing outside it', async () => {
  for (const path of ['../../escaped.txt', 'assets/../../../escaped.txt', '..']) {
    await refused('pages', 'owner/pages', 'gh-pages', p1, /climbs out of the release/, () =>
      forged('owner/pages', 'gh-pages', (commit) =>
        archive(says(commit), entry(`pages-${commit}/index.html`), entry(`pages-${commit}/${path}`, { data: Buffer.from('out') }))));
  }
  /** @param {string} dir @returns {Promise<string[]>} */
  const walk = async (dir) =>
    (await Promise.all((await readdir(dir, { withFileTypes: true })).map((e) =>
      e.isDirectory() && e.name !== '.git' ? walk(join(dir, e.name)) : [join(dir, e.name)]))).flat();
  assert.deepEqual((await walk(top)).filter((path) => path.includes('escaped')), []);
});

await check('an absolute path is kept inside the release, not written where it says', async () => {
  const commit = await forged('owner/pages', 'gh-pages', (c) =>
    archive(says(c), entry(`pages-${c}/index.html`, { data: Buffer.from('<p>abs</p>') }), entry('/etc/hosttest-absolute', { data: Buffer.from('x') })));
  await look(set, mem);
  assert.equal(await leads('current', 'pages'), commit);
  assert.equal(await exists('/etc/hosttest-absolute'), false);
  assert.equal(await readFile(join(live, 'www', 'pages', 'hosttest-absolute'), 'utf8'), 'x');
  p1 = commit;
});

await check('an archive of another commit, or one that does not say which it is, is refused', async () => {
  const other = 'd'.repeat(40);
  await refused('pages', 'owner/pages', 'gh-pages', p1, /the archive is of ddddddd, not of/, () =>
    forged('owner/pages', 'gh-pages', (commit) => archive(says(other), entry(`pages-${commit}/index.html`))));
  await refused('pages', 'owner/pages', 'gh-pages', p1, /does not say which commit it is/, () =>
    forged('owner/pages', 'gh-pages', (commit) => archive(entry(`pages-${commit}/index.html`))));
});

await check('an archive that is damaged, cut short, or of an unknown kind is refused', async () => {
  await refused('pages', 'owner/pages', 'gh-pages', p1, /the archive is damaged/, () =>
    forged('owner/pages', 'gh-pages', (commit) => {
      const good = entry(`pages-${commit}/index.html`, { data: Buffer.from('<p>x</p>') });
      good[3] ^= 0x01; // one letter of the name is not what the header's sum was made over
      return archive(says(commit), good);
    }));
  await refused('pages', 'owner/pages', 'gh-pages', p1, /the archive is cut short/, () =>
    forged('owner/pages', 'gh-pages', (commit) =>
      gzipSync(Buffer.concat([says(commit), entry(`pages-${commit}/index.html`, { data: Buffer.alloc(5000, 0x61) })]).subarray(0, 512 * 3 + 100))));
  await refused('pages', 'owner/pages', 'gh-pages', p1, /"pipe" is neither a file nor a folder/, () =>
    forged('owner/pages', 'gh-pages', (commit) => archive(says(commit), entry(`pages-${commit}/index.html`), entry(`pages-${commit}/pipe`, { type: '6' }))));
  await refused('pages', 'owner/pages', 'gh-pages', p1, /"index\.html" is in the archive twice/, () =>
    forged('owner/pages', 'gh-pages', (commit) => archive(says(commit), entry(`pages-${commit}/index.html`), entry(`pages-${commit}/index.html`))));
});

await check('a path that is there both as a file and as a folder is refused, not downloaded again every minute', async () => {
  await refused('pages', 'owner/pages', 'gh-pages', p1, /"index\.html\/inside" is in the archive twice, or as a file and as a folder/, () =>
    forged('owner/pages', 'gh-pages', (commit) =>
      archive(says(commit), entry(`pages-${commit}/index.html`), entry(`pages-${commit}/index.html/inside`))));
  await refused('pages', 'owner/pages', 'gh-pages', p1, /"assets" is in the archive twice, or as a file and as a folder/, () =>
    forged('owner/pages', 'gh-pages', (commit) =>
      archive(says(commit), entry(`pages-${commit}/index.html`), entry(`pages-${commit}/assets/a.js`), entry(`pages-${commit}/assets`))));
});

await check('a release over the size a site allows is refused', async () => {
  const small = { ...set, maxBytes: MIB };
  const commit = await publish('owner/pages', 'gh-pages', { 'index.html': '<p>big</p>', 'assets/big.bin': Buffer.alloc(MIB + 1, 0x62) });
  await look(small, mem);
  assert.equal(await leads('current', 'pages'), p1);
  assert.match((await status()).games.pages.problem, /more than 1 MB when unpacked/);
  // The same commit under the ordinary ceiling: but it was refused, and stays so until the branch moves.
  await look(set, mem);
  assert.equal(await leads('current', 'pages'), p1);
  assert.notEqual(commit, p1);
  const few = { ...set, maxFiles: 3 };
  await publish('owner/pages', 'gh-pages', { 'index.html': '1', 'a/b.txt': '2', 'c.txt': '3' });
  await look(few, mem);
  assert.match((await status()).games.pages.problem, /more than 3 files and folders/);
});

await check('after a refusal, the next good release is taken and the problem is said to be over', async () => {
  const lines = said.length;
  const commit = await publish('owner/pages', 'gh-pages', { 'index.html': '<p>good again</p>' });
  await look(set, mem);
  assert.equal(await leads('current', 'pages'), commit);
  assert.equal((await status()).games.pages.problem, null);
  assert.ok(said.slice(lines).includes('pages: all is well again'), said.slice(lines).join('\n'));
  p1 = commit;
});

await check('a download that fails is tried again at the next look', async () => {
  const commit = await publish('owner/pages', 'gh-pages', { 'index.html': '<p>second try</p>' });
  instead.set(`/owner/pages/tar.gz/${commit}`, { status: 503, body: 'busy' });
  await look(set, mem);
  assert.equal(await leads('current', 'pages'), p1);
  assert.match((await status()).games.pages.problem, /could not be downloaded \(503\)/);
  // Half an archive, the way a dropped line leaves it: not what the release is, so not a reason to refuse it.
  const whole = gzipSync(Buffer.concat([says(commit), entry(`pages-${commit}/index.html`, { data: Buffer.alloc(40000, 0x63) })]));
  instead.set(`/owner/pages/tar.gz/${commit}`, { body: whole.subarray(0, whole.length - 20) });
  await look(set, mem);
  assert.equal(await leads('current', 'pages'), p1);
  assert.doesNotMatch((await status()).games.pages.problem, /was refused/);
  instead.delete(`/owner/pages/tar.gz/${commit}`);
  await look(set, mem);
  assert.equal(await leads('current', 'pages'), commit);
  assert.equal(await readFile(join(live, 'www', 'pages', 'index.html'), 'utf8'), '<p>second try</p>');
  p1 = commit;
});

await check('a forge that cannot be reached is said in words, once, and the games in use stay', async () => {
  const nowhere = `http://127.0.0.1:${await freePort()}`;
  const lines = said.length;
  await look({ ...set, refs: nowhere }, mem);
  await look({ ...set, refs: nowhere }, mem);
  const report = await status();
  assert.match(report.games.pages.problem, /^127\.0\.0\.1:\d+ could not be reached \(ECONNREFUSED\)$/);
  assert.equal(report.games.pages.commit, p1);
  assert.equal(await leads('www', 'pages'), p1);
  assert.equal(said.slice(lines).filter((line) => line.startsWith('pages: ')).length, 1, said.slice(lines).join('\n'));
  // The branches can be asked for, the files cannot be had: the same words, and the release in use stays.
  const commit = await publish('owner/pages', 'gh-pages', { 'index.html': '<p>fetched when the line is back</p>' });
  await look({ ...set, archives: nowhere }, mem);
  assert.match((await status()).games.pages.problem, /^127\.0\.0\.1:\d+ could not be reached \(ECONNREFUSED\)$/);
  assert.equal(await leads('www', 'pages'), p1);
  await look(set, mem);
  assert.equal((await status()).games.pages.problem, null);
  assert.equal(await leads('www', 'pages'), commit);
  assert.ok(said.slice(lines).includes('pages: all is well again'));
  p1 = commit;
});

await check('a repository or a branch that is not there is said once, and the other games go on', async () => {
  await writeFile(list, 'gone owner/nowhere deploy files\ngame owner/game deploy server\nlate owner/pages not-yet files\npages owner/pages gh-pages files\n');
  const commit = await publish('owner/pages', 'gh-pages', { 'index.html': '<p>others go on</p>' });
  const lines = said.length;
  await look(set, mem);
  await look(set, mem);
  await look(set, mem);
  const report = await status();
  assert.match(report.games.gone.problem, /owner\/nowhere is not there, or is not public \(404\)/);
  assert.equal(report.games.gone.commit, null);
  assert.match(report.games.late.problem, /owner\/pages has no branch not-yet/);
  assert.equal(report.games.game.problem, null);
  assert.equal(await leads('current', 'pages'), commit);
  assert.equal(said.slice(lines).filter((line) => line.startsWith('gone: ')).length, 1);
  assert.equal(said.slice(lines).filter((line) => line.startsWith('late: ')).length, 1);
  // The branch appears: the game is taken at the next look, with no change to the list.
  const first = await publish('owner/pages', 'not-yet', { 'index.html': '<p>late</p>' });
  await git(['checkout', '-q', 'gh-pages'], join(repos, 'owner/pages'));
  await look(set, mem);
  assert.equal(await leads('www', 'late'), first);
  assert.ok(said.includes('late: all is well again'));
  p1 = commit;
});

await check('a list that cannot be read changes nothing', async () => {
  await writeFile(list, 'game owner/game deploy server\nthis line is not a game at all\n');
  await look(set, mem);
  assert.match((await status()).problem, /line 2 of the list/);
  assert.deepEqual((await readdir(join(live, 'current'))).sort(), ['game', 'late', 'pages']);
  // The games of the last list that could be read are still looked at.
  const commit = await publish('owner/pages', 'gh-pages', { 'index.html': '<p>list broken, game published</p>' });
  await look(set, mem);
  assert.equal(await leads('www', 'pages'), commit);
  await rm(list);
  await look(set, mem);
  assert.match((await status()).problem, /ENOENT/);
  assert.deepEqual((await readdir(join(live, 'current'))).sort(), ['game', 'late', 'pages']);
  p1 = commit;
});

await check('a game taken off the list is forgotten at the second look that finds it gone: its links first, then its files', async () => {
  const without = 'game owner/game deploy server\npages owner/pages gh-pages files\n';
  await writeFile(list, without);
  await look(set, mem);
  assert.equal((await status()).problem, null);
  // Once is not enough: a list caught half-written must not take a game down.
  assert.deepEqual((await readdir(join(live, 'current'))).sort(), ['game', 'late', 'pages']);
  assert.notEqual(await leads('www', 'late'), null);
  assert.deepEqual(Object.keys((await status()).games).sort(), ['game', 'pages']);
  // Back on the list at the next look: nothing was lost, nothing is fetched again, and the count starts over.
  await writeFile(list, `late owner/pages not-yet files\n${without}`);
  const before = downloads();
  await look(set, mem);
  assert.equal(downloads(), before);
  assert.deepEqual(Object.keys((await status()).games).sort(), ['game', 'late', 'pages']);
  await writeFile(list, without);
  await look(set, mem);
  assert.deepEqual((await readdir(join(live, 'current'))).sort(), ['game', 'late', 'pages']);
  await look(set, mem);
  assert.deepEqual((await readdir(join(live, 'current'))).sort(), ['game', 'pages']);
  assert.deepEqual((await readdir(join(live, 'www'))).sort(), ['pages']);
  assert.deepEqual((await readdir(join(live, 'releases'))).sort(), ['game', 'pages']);
  assert.deepEqual(Object.keys((await status()).games).sort(), ['game', 'pages']);
  assert.ok(said.includes('late is no longer on the list, and its files are gone'));
});

await check('a game on the list that changes kind is handed to the proxy, or taken from it', async () => {
  await writeFile(list, 'game owner/game deploy server\npages owner/pages gh-pages server\n');
  await look(set, mem);
  assert.equal(await exists(join(live, 'www', 'pages')), false);
  assert.equal(await leads('current', 'pages'), p1);
  await writeFile(list, 'game owner/game deploy server\npages owner/pages gh-pages files\n');
  await look(set, mem);
  assert.equal(await leads('www', 'pages'), p1);
});

// ---------------------------------------------------------------------------------------------------------------
// run.sh, with a real Node server for it to run.

const port = await freePort();
/** What the game's server answers, or null when nothing answers. */
const answer = () => fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(1000) }).then((res) => res.text(), () => null);
let output = '';
/** @type {import('node:child_process').ChildProcess | undefined} */
let runner;
/** @type {Promise<string> | undefined} */
let ended;

await check('run.sh waits for the files of a game, then starts its server', async () => {
  await writeFile(list, 'game owner/game deploy server\npages owner/pages gh-pages files\nplay owner/play deploy server\n');
  runner = spawn('sh', [RUN, 'play'], { env: { ...process.env, GAMES_LIVE: live, GAMES_SETTLE: '2', PORT: String(port) }, stdio: ['ignore', 'pipe', 'pipe'] });
  runner.stdout?.on('data', (chunk) => (output += chunk));
  runner.stderr?.on('data', (chunk) => (output += chunk));
  ended = new Promise((resolve) => runner?.on('close', (code, signal) => resolve(signal ?? `exit ${code}`)));
  await until(() => output.includes('run: waiting for the files of play'), 'run.sh to say it is waiting');
  assert.equal(await answer(), null);
  s1 = await publish('owner/play', 'deploy', { 'server/serve.mjs': serverOf('one') });
  await look(set, mem);
  await until(async () => (await answer()) === 'one', 'the server of the first release');
  assert.ok(output.includes(`run: starting play at ${s1.slice(0, 7)}`), output);
  assert.equal(output.split('waiting for the files').length - 1, 1, 'said once, not every two seconds');
});

await check('run.sh changes over when the game publishes, by itself', async () => {
  s2 = await publish('owner/play', 'deploy', { 'server/serve.mjs': serverOf('two') });
  await look(set, mem);
  await until(async () => (await answer()) === 'two', 'the server of the second release');
  assert.ok(output.includes('run: play has published; changing over'), output);
  assert.ok(output.includes(`run: starting play at ${s2.slice(0, 7)}`), output);
});

await check('a release that will not stay up is given up for the one before it', async () => {
  const bad = await publish('owner/play', 'deploy', { 'server/serve.mjs': 'console.error("cannot start"); process.exit(3);\n' });
  await look(set, mem);
  assert.equal(await leads('current', 'play'), bad, 'the files are in order, so the release is taken');
  await until(() => output.includes('(code 3); going back to the release before it'), 'run.sh to go back');
  await until(async () => (await answer()) === 'two', 'the server of the release before');
  assert.ok(output.includes(`run: ${bad.slice(0, 7)} stopped after`), output);
  await sleep(2500);
  assert.equal(await answer(), 'two', 'and it stays there');
  assert.equal(output.split('going back to the release before it').length - 1, 1, output);
});

await check('the release that comes after a bad one is taken as any other', async () => {
  s3 = await publish('owner/play', 'deploy', { 'server/serve.mjs': serverOf('three') });
  await look(set, mem);
  await until(async () => (await answer()) === 'three', 'the server of the third release');
});

await check('a server that stops after it had settled is started again, from the same release', async () => {
  const again = () => output.split('stopped (code 7); starting it again').length - 1;
  const commit = await publish('owner/play', 'deploy', {
    'server/serve.mjs': `${serverOf('four')}setTimeout(() => process.exit(7), 3000);\n`,
  });
  await look(set, mem);
  await until(async () => (await answer()) === 'four', 'the server of the fourth release');
  await until(() => again() >= 2, 'the server to be started again twice', 30000);
  assert.equal(await leads('current', 'play'), commit);
  assert.equal(output.split('going back to the release before it').length - 1, 1, 'it had settled, so it is not given up');
  const good = await publish('owner/play', 'deploy', { 'server/serve.mjs': serverOf('five') });
  await look(set, mem);
  await until(async () => (await answer()) === 'five', 'the server of the fifth release');
  assert.equal(await leads('current', 'play'), good);
});

await check('run.sh stops when asked to, and takes the server with it', async () => {
  const t0 = Date.now();
  runner?.kill('SIGTERM');
  assert.equal(await ended, 'exit 0', output);
  assert.ok(Date.now() - t0 < 5000, `it took ${Date.now() - t0} ms to stop`);
  await until(async () => (await answer()) === null, 'the server to be gone', 5000);
});

await check('run.sh says what it needs when it is not told which game', async () => {
  const child = spawn('sh', [RUN], { stdio: ['ignore', 'pipe', 'pipe'] });
  let err = '';
  child.stderr.on('data', (chunk) => (err += chunk));
  const code = await new Promise((resolve) => child.on('close', resolve));
  assert.notEqual(code, 0);
  assert.match(err, /say which game/);
});

// ---- wrap up ----
runner?.kill('SIGKILL');
await new Promise((resolve) => server.close(resolve));
await rm(top, { recursive: true, force: true });
console.log(`\nhosttest: ${passed} passed, ${failed.length} failed${failed.length ? `:\n  - ${failed.join('\n  - ')}` : ''}`);
process.exit(failed.length === 0 ? 0 : 1);
