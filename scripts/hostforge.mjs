#!/usr/bin/env node
// A stand-in for the two addresses deploy/host/fetch.mjs asks a forge at, serving git repositories from a folder of
// this machine. For tests: scripts/hosttest.mjs uses it, and so does CI, to publish a game to a stand-in site before
// the real branch is written.
//
//   node scripts/hostforge.mjs <folder> [port]
//
//   <folder>/<owner>/<name>/     a git repository
//
//   GET /<owner>/<name>.git/info/refs?service=git-upload-pack   where its branches are, as git itself is told
//   GET /<owner>/<name>/tar.gz/<commit>                         that commit's files, as git archives them
//
// Both answers are made by git, so they are what a real forge sends. It only reads.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Runs git and resolves with what it wrote. @param {string[]} args @param {string} [cwd] @returns {Promise<Buffer>} */
export function git(args, cwd) {
  return new Promise((done, fail) => {
    const child = spawn('git', args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
    /** @type {Buffer[]} */
    const out = [];
    /** @type {Buffer[]} */
    const err = [];
    child.stdout.on('data', (chunk) => out.push(chunk));
    child.stderr.on('data', (chunk) => err.push(chunk));
    child.on('error', fail);
    child.on('close', (code) => {
      if (code === 0) done(Buffer.concat(out));
      else fail(new Error(`git ${args.join(' ')}: ${Buffer.concat(err).toString().trim() || `exit ${code}`}`));
    });
  });
}

/**
 * The server, not yet listening.
 *
 * `instead` lets a test answer in git's place: it is given the request's path and may return a status and a body, or
 * nothing to let git answer.
 *
 * @param {string} root
 * @param {(path: string) => { status?: number, body: Buffer | string } | undefined | null} [instead]
 */
export function forge(root, instead) {
  const folder = resolve(root);
  return createServer(async (req, res) => {
    const say = (/** @type {number} */ status, /** @type {Buffer | string} */ body, type = 'text/plain') => {
      res.writeHead(status, { 'Content-Type': type, 'Content-Length': Buffer.byteLength(body) });
      res.end(body);
    };
    try {
      const url = new URL(req.url ?? '/', 'http://forge');
      const answer = instead?.(url.pathname);
      if (answer) return say(answer.status ?? 200, answer.body, 'application/octet-stream');

      const refs = /^\/([\w.-]+)\/([\w.-]+)\.git\/info\/refs$/.exec(url.pathname);
      const archive = /^\/([\w.-]+)\/([\w.-]+)\/tar\.gz\/([0-9a-f]{40})$/.exec(url.pathname);
      const found = refs ?? archive;
      if (!found || found[1].startsWith('.') || found[2].startsWith('.')) return say(404, 'Not Found');
      const repository = join(folder, found[1], found[2]);
      if (!existsSync(join(repository, '.git'))) return say(404, 'Not Found');

      if (refs) {
        if (url.searchParams.get('service') !== 'git-upload-pack') return say(400, 'only git-upload-pack');
        const said = await git(['upload-pack', '--stateless-rpc', '--advertise-refs', repository]);
        const first = '# service=git-upload-pack\n';
        const head = `${(first.length + 4).toString(16).padStart(4, '0')}${first}0000`;
        return say(200, Buffer.concat([Buffer.from(head), said]), 'application/x-git-upload-pack-advertisement');
      }
      const commit = found[3];
      await git(['cat-file', '-e', `${commit}^{commit}`], repository).catch(() => {
        throw Object.assign(new Error('no such commit'), { status: 404 });
      });
      const body = await git(['archive', '--format=tar.gz', `--prefix=${found[2]}-${commit}/`, commit], repository);
      return say(200, body, 'application/x-gzip');
    } catch (error) {
      const status = /** @type {any} */ (error).status ?? 500;
      say(status, status === 404 ? 'Not Found' : String(error instanceof Error ? error.message : error));
    }
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [root, port = '9100'] = process.argv.slice(2);
  if (!root) {
    console.error('Say which folder holds the repositories: node scripts/hostforge.mjs <folder> [port]');
    process.exit(2);
  }
  forge(root).listen(Number(port), '0.0.0.0', () => console.log(`hostforge: serving ${resolve(root)} on port ${port}`));
}
