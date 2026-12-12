/**
 * The judgement tracker-bump.yml runs when CI passes on a Dependabot pull
 * request: whether it is an update of @batontrack/core alone, and of what
 * class. Merged only when every point holds:
 *
 *   - the pull request is Dependabot's, open, its head the commit CI judged,
 *     and every commit on it Dependabot's;
 *   - it changes exactly package.json and package-lock.json;
 *   - package.json differs from the base in the engine's range alone;
 *   - the lock differs in the engine's entry and the root's range alone, the
 *     new entry the registry's own tarball with a sha512 integrity, pulling
 *     in no package of its own;
 *   - the versions go up within one major.
 *
 * A major is held for a person (label and comment); anything else is left
 * alone with the reason printed. The reads and the merge go through gh.
 */
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const ENGINE = '@batontrack/core';
export const FILES = ['package-lock.json', 'package.json'];
export const AUTHOR = 'dependabot[bot]';
const KEY = `node_modules/${ENGINE}`;
export const tarballOf = (v) => `https://registry.npmjs.org/${ENGINE}/-/core-${v}.tgz`;

const parse = (v) => (/^(\d+)\.(\d+)\.(\d+)$/.exec(v ?? '') ?? []).slice(1).map(Number);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const without = (obj, drop) => Object.fromEntries(Object.entries(obj ?? {}).filter(([k]) => !drop(k)));

/** 'patch' | 'minor' | 'major' | null (not a step up) from version `from` to `to`. */
export function classOf(from, to) {
  const [a, b] = [parse(from), parse(to)];
  if (a.length !== 3 || b.length !== 3) return null;
  if (b[0] !== a[0]) return b[0] > a[0] ? 'major' : null;
  if (b[1] !== a[1]) return b[1] > a[1] ? 'minor' : null;
  return b[2] > a[2] ? 'patch' : null;
}

/**
 * { action: 'merge' | 'hold' | 'leave', why, from, to }.
 * pr { author, state, headSha }, sha the commit CI judged, commits [author
 * login], files [path], base and head { manifest, lock } as parsed JSON.
 */
export function bumpVerdict({ pr, sha, commits, files, base, head }) {
  const leave = (why) => ({ action: 'leave', why });
  if (pr.author !== AUTHOR) return leave(`the pull request is ${pr.author}'s, not ${AUTHOR}'s`);
  if (pr.state !== 'open' || pr.headSha !== sha) return leave('the pull request is closed, or its head is no longer the commit CI judged');
  if (!commits.length || commits.some((a) => a !== AUTHOR)) return leave(`a commit is not ${AUTHOR}'s`);
  if (!same([...files].sort(), FILES)) return leave(`it changes ${files.join(', ')}, not exactly ${FILES.join(' and ')}`);
  const deps = (m) => ({ ...m, dependencies: without(m.dependencies, (k) => k === ENGINE) });
  if (!same(deps(base.manifest), deps(head.manifest))) return leave(`package.json changes more than the range of ${ENGINE}`);
  const engineKeys = (k) => k === KEY || k.startsWith(`${KEY}/`) || k.startsWith('node_modules/@batontrack/');
  const rest = (lock) => ({
    ...lock,
    packages: { ...without(lock.packages, engineKeys), '': deps(lock.packages?.[''] ?? {}) },
  });
  if (!same(rest(base.lock), rest(head.lock))) return leave(`package-lock.json changes more than ${ENGINE}'s entry`);
  const keys = Object.keys(head.lock.packages ?? {}).filter(engineKeys);
  if (!same(keys, [KEY])) return leave(`the lock holds ${keys.join(', ') || 'no entry of the engine'}, not ${KEY} alone`);
  const entry = head.lock.packages[KEY];
  if (entry.resolved !== tarballOf(entry.version)) return leave(`the lock resolves ${ENGINE} from ${entry.resolved}, not the registry's tarball`);
  if (!/^sha512-[A-Za-z0-9+/]+=*$/.test(entry.integrity ?? '')) return leave('the lock carries no sha512 integrity for the engine');
  if (['dependencies', 'optionalDependencies', 'peerDependencies', 'bundleDependencies', 'link'].some((k) => k in entry)) return leave('the engine\'s entry pulls in packages or links elsewhere');
  const from = base.lock.packages?.[KEY]?.version;
  const to = entry.version;
  const kind = classOf(from, to);
  if (!kind) return leave(`${from} to ${to} is no step up`);
  if (kind === 'major') return { action: 'hold', why: `${ENGINE} ${from} to ${to} is a major: it may carry a migration that does more than add schema`, from, to };
  return { action: 'merge', why: `${ENGINE} ${from} to ${to}, a ${kind}`, from, to };
}

const gh = (args, input) => execFileSync('gh', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...(input ? { input } : {}) });
const api = (path) => JSON.parse(gh(['api', path]));
const pages = (path) => gh(['api', '--paginate', path, '--jq', '.[] | @json']).split('\n').filter(Boolean).map((l) => JSON.parse(l));
const fileAt = (repo, path, ref) => JSON.parse(Buffer.from(api(`repos/${repo}/contents/${path}?ref=${ref}`).content, 'base64').toString('utf8'));

function main() {
  const { REPO, HEAD_SHA } = process.env;
  const pull = pages(`repos/${REPO}/commits/${HEAD_SHA}/pulls`).find((p) => p.head.sha === HEAD_SHA && p.state === 'open');
  if (!pull) return console.log(`no open pull request has ${HEAD_SHA} at its head`);
  const n = pull.number;
  const at = (ref) => ({ manifest: fileAt(REPO, 'package.json', ref), lock: fileAt(REPO, 'package-lock.json', ref) });
  const verdict = bumpVerdict({
    pr: { author: pull.user.login, state: pull.state, headSha: pull.head.sha },
    sha: HEAD_SHA,
    commits: pages(`repos/${REPO}/pulls/${n}/commits`).map((c) => c.author?.login ?? null),
    files: pages(`repos/${REPO}/pulls/${n}/files`).map((f) => f.filename),
    base: at(pull.base.sha),
    head: at(HEAD_SHA),
  });
  console.log(`#${n}: ${verdict.action}: ${verdict.why}`);
  if (verdict.action === 'hold') {
    gh(['label', 'create', 'tracker-major', '--repo', REPO, '--force', '--color', 'B60205', '--description', 'A major update of the tracker engine, for a person']);
    gh(['pr', 'edit', String(n), '--repo', REPO, '--add-label', 'tracker-major']);
    gh(['pr', 'comment', String(n), '--repo', REPO, '--body-file', '-'], `${verdict.why}. Read the engine's release notes and its new migrations, merge, then run the Deploy workflow by hand, naming in non_additive any migration it refuses.`);
  }
  if (verdict.action === 'merge') {
    gh(['pr', 'merge', String(n), '--repo', REPO, '--squash', '--match-head-commit', HEAD_SHA]);
    gh(['workflow', 'run', 'deploy.yml', '--repo', REPO, '--ref', pull.base.ref]);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
