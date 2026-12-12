#!/usr/bin/env node
// The name check: a repository whose tree, history and pull requests must not
// carry names from a list kept outside it. The list is one JavaScript regular
// expression per line, matched without case; surrounding blanks are dropped,
// blank lines and lines starting with # are skipped, and the rest are
// numbered from 1. A finding says where it is and which pattern, never the
// text it matched and never the pattern, so the output may be shown to anyone
// the list is hidden from.
//
// Two rules need no list:
//   K  a work-item key in prose: a lower-case t or e, then a number from 1,
//      standing alone (KEY below). Prose is what prose.mjs reads in a file
//      (Markdown outside code; the comments of JavaScript, TypeScript, JSX, SQL,
//      CSS, HTML, YAML, TOML and shell), a commit message, a pull request's
//      title and body. Code and its tests may hold keys.
//   M  a commit's author or committer address that is neither a GitHub
//      noreply address nor GitHub's web-flow committer. Names are not read.
//
// A file's path is checked too: every pattern against the path below <dir>,
// and K against each segment with every extension cut. A file whose path
// matches is never shown by its path: all its findings name it path#<n>, its
// place in the sorted list of the tree's files, so the output never repeats
// a name.
//
// Usage:
//   node check-names.mjs tree <dir> [--patterns <file>] [--repo <owner/name>]
//   node check-names.mjs commits <range> [--patterns <file>] [--repo <owner/name>]
//   node check-names.mjs pr <event.json> [--patterns <file>]
//   node check-names.mjs pack <dir> [--patterns <file>] [--repo <owner/name>]
//
// The list is the file given by --patterns, else the FORBIDDEN_NAMES variable.
// Exit 0 with no finding, 1 with any, 2 on a refusal: an empty list (K and M
// still run and report first), a pattern that does not compile, an argument
// missing or malformed.
//
// tree reads every file under <dir> but .git/ and node_modules/, whatever its
// size or content; symbolic links are not followed. In a package.json, the
// string values of repository, bugs and homepage (or their url) that are a
// URL form of the repository named by --repo are blanked before matching;
// without --repo nothing is. commits reads `git log <range>` in the working
// directory; with --repo, the owner in the subject GitHub writes for a merge
// (`Merge pull request #<n> from <owner>/<branch>`) is blanked when it is
// the repository's own, the branch still read. pr reads a GitHub pull_request event's title and body. pack runs
// `npm pack --ignore-scripts` in <dir> (no script of the tree runs; its
// package.json as it stands, the version included),
// unpacks the tarball in a temporary directory and reads it as tree does,
// each path shown as pack:<path>.
//
// Output, one finding a line: <path>:<line>:#<n>, <path>:<line>:#K,
// path#<i>:#<n> and path#<i>:#K for the path itself, then path#<i>:<line>:...
// for that file's text; commit <sha7>:<line>:#<n>, commit <sha7>:<line>:#K,
// commit <sha7>:email, pr-title:#<n>, pr-title:#K, pr-body:<line>:#<n>,
// pr-body:<line>:#K; then a count.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { linesOf, proseOf } from './prose.mjs';

/** Rule K: case-sensitive, so a capital or a letter glued to a word or a number is not a key. */
export const KEY = /(?<![\w./#@-])[te][1-9][0-9]{0,5}(?![\w-]|\.\w)/;
const NOREPLY = /^(?:\d+\+)?[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\[bot\])?@users\.noreply\.github\.com$/i;
const WEB_FLOW = /^noreply@github\.com$/i;
const SKIPPED_DIRS = new Set(['.git', 'node_modules']);
const REPO = /^[\w.-]+\/[\w.-]+$/;

/** A refusal: the check cannot answer, so it fails without a verdict on the content. */
export class Refusal extends Error {}

/** The list's patterns, each { n, re }; a pattern that does not compile refuses by its number alone. */
export function parsePatterns(text) {
  const sources = String(text ?? '').split('\n').map((line) => line.trim()).filter((line) => line && !line.startsWith('#'));
  return sources.map((source, i) => {
    try {
      return { n: i + 1, re: new RegExp(source, 'i') };
    } catch {
      throw new Refusal(`pattern #${i + 1} does not compile`);
    }
  });
}

/** Rule M: whether an address is one GitHub hands out for commits. */
export const githubAddress = (email) => NOREPLY.test(email) || WEB_FLOW.test(email);

/** The numbers of the patterns matching one line, each once. */
const hits = (line, patterns) => patterns.filter((p) => p.re.test(line)).map((p) => p.n);

/** The URL forms of a GitHub repository a package.json may name it by, lower-cased. */
export function ownUrls(repo) {
  const web = `https://github.com/${repo}`;
  const git = `github.com/${repo}.git`;
  return new Set([repo, `github:${repo}`, web, `${web}.git`, `git+${web}`, `git+https://${git}`, `git://${git}`,
    `git+ssh://git@${git}`, `ssh://git@${git}`, `git@github.com:${repo}.git`, `${web}/issues`, `${web}#readme`]
    .map((url) => url.toLowerCase()));
}

const OWN_URL_PLACES = new Set(['repository', 'repository.url', 'bugs', 'bugs.url', 'homepage']);

/** The end of the JSON string starting at `i` (its closing quote). */
function stringEnd(text, i) {
  let j = i + 1;
  while (j < text.length && text[j] !== '"') j += text[j] === '\\' ? 2 : 1;
  return j;
}

/** One JSON string at `i`: an object's key, or a value pushed with its place. Returns the index of its closing quote. */
function onString(text, i, stack, out) {
  const end = stringEnd(text, i);
  const value = JSON.parse(text.slice(i, end + 1));
  const top = stack[stack.length - 1];
  if (top?.object && top.wantKey) Object.assign(top, { key: value, wantKey: false });
  else out.push({ start: i, end, place: stack.map((f) => (f.object ? f.key : '[]')).join('.'), value });
  return end;
}

/** Every string value of a JSON text with where it sits: { start, end, place, value }, place as `a.b`. */
function stringValues(text) {
  const out = [];
  const stack = [];
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (c === '"') i = onString(text, i, stack, out);
    else if (c === '{' || c === '[') stack.push({ object: c === '{', key: null, wantKey: c === '{' });
    else if (c === '}' || c === ']') stack.pop();
    else if (c === ',' && stack[stack.length - 1]?.object) stack[stack.length - 1].wantKey = true;
  }
  return out;
}

/**
 * A package.json with its repository, bugs and homepage values blanked where
 * they are one of `urls`; every other character stays where it was, so lines
 * keep their numbers. A text that is not JSON is returned as it is.
 */
export function blankOwnUrls(text, urls) {
  try {
    JSON.parse(text);
  } catch {
    return text;
  }
  let out = text;
  for (const v of stringValues(text)) {
    if (OWN_URL_PLACES.has(v.place) && typeof v.value === 'string' && urls.has(v.value.toLowerCase())) {
      out = out.slice(0, v.start + 1) + ' '.repeat(v.end - v.start - 1) + out.slice(v.end);
    }
  }
  return out;
}

/** The findings of one file's text, `where` naming it, as output lines in line order. */
export function textFindings(where, path, text, { patterns, urls }) {
  const body = urls && path.split('/').pop() === 'package.json' ? blankOwnUrls(text, urls) : text;
  const found = [];
  linesOf(body).forEach((line, i) => {
    for (const n of hits(line, patterns)) found.push([i + 1, `#${n}`]);
  });
  const keyLines = new Set(proseOf(path, body).filter(([, prose]) => KEY.test(prose)).map(([line]) => line));
  for (const line of keyLines) found.push([line, '#K']);
  return found.sort((a, b) => a[0] - b[0]).map(([line, tag]) => `${where}:${line}:${tag}`);
}

/** The files under `dir`, as paths relative to it with forward slashes, .git/ and node_modules/ left out. */
export function treeFiles(dir) {
  const out = [];
  const walk = (rel) => {
    for (const entry of readdirSync(join(dir, rel), { withFileTypes: true })) {
      const path = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory() && !SKIPPED_DIRS.has(entry.name)) walk(path);
      else if (entry.isFile()) out.push(path);
    }
  };
  walk('');
  return out.sort();
}

/** The tags a path makes by itself: each pattern matching it, and K where a segment, every extension cut, is a key. */
export function pathTags(path, patterns) {
  const tags = hits(path, patterns).map((n) => `#${n}`);
  if (path.split('/').some((segment) => KEY.test(segment.replace(/(.)\..*$/, '$1')))) tags.push('#K');
  return tags;
}

function checkTree(dir, { patterns, repo, read, shownAs = null }) {
  if (repo && !REPO.test(repo)) throw new Refusal('--repo needs the form owner/name');
  let files;
  try {
    files = treeFiles(dir);
  } catch {
    throw new Refusal('the directory to check cannot be read');
  }
  const shown = shownAs ?? dir.replace(/\\/g, '/').replace(/\/?$/, '/').replace(/^\.\/$/, '');
  const urls = repo ? ownUrls(repo) : null;
  const lines = files.flatMap((path, index) => {
    const named = pathTags(path, patterns);
    const where = named.length ? `${shown}path#${index + 1}` : `${shown}${path}`;
    const text = read(join(dir, path), 'utf8');
    return [...named.map((tag) => `${where}:${tag}`), ...textFindings(where, path, text, { patterns, urls })];
  });
  return { lines, count: `${lines.length} findings in ${files.length} files` };
}

/** The commits of a range, each { sha, author, committer, message }. */
export function commitsOf(range, cwd) {
  if (!range || range.startsWith('-')) throw new Refusal('commits needs a revision range');
  let log;
  try {
    log = execFileSync('git', ['log', '--format=%H%x1f%ae%x1f%ce%x1f%B%x1e', range, '--'],
      { cwd, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] });
  } catch {
    throw new Refusal('git log cannot read the range');
  }
  return log.split('\x1e').map((record) => record.replace(/^\n/, '')).filter(Boolean).map((record) => {
    const [sha, author, committer, message] = record.split('\x1f');
    return { sha, author, committer, message: message.replace(/\n+$/, '') };
  });
}

/** A commit's lines, the repository's own owner blanked from GitHub's merge subject. */
export function commitLines(message, repo) {
  const lines = linesOf(message);
  const owner = repo ? repo.split('/')[0] : null;
  const merge = /^(Merge pull request #\d+ from )([^/\s]+)\/(\S+)$/.exec(lines[0] ?? '');
  if (owner && merge && merge[2] === owner) lines[0] = `${merge[1]}${' '.repeat(owner.length)}/${merge[3]}`;
  return lines;
}

function checkCommits(range, { patterns, cwd, repo }) {
  if (repo && !REPO.test(repo)) throw new Refusal('--repo needs the form owner/name');
  const commits = commitsOf(range, cwd);
  const lines = commits.flatMap((c) => {
    const where = `commit ${c.sha.slice(0, 7)}`;
    const found = commitLines(c.message, repo).flatMap((line, i) => [
      ...hits(line, patterns).map((n) => `${where}:${i + 1}:#${n}`),
      ...(KEY.test(line) ? [`${where}:${i + 1}:#K`] : []),
    ]);
    return githubAddress(c.author) && githubAddress(c.committer) ? found : [...found, `${where}:email`];
  });
  return { lines, count: `${lines.length} findings in ${commits.length} commits` };
}

function checkPr(eventPath, { patterns, read }) {
  let pr;
  try {
    pr = JSON.parse(read(eventPath, 'utf8')).pull_request;
  } catch {
    throw new Refusal('the event file cannot be read as JSON');
  }
  if (!pr) throw new Refusal('the event has no pull_request');
  const title = String(pr.title ?? '');
  const lines = [...hits(title, patterns).map((n) => `pr-title:#${n}`), ...(KEY.test(title) ? ['pr-title:#K'] : [])];
  lines.push(...textFindings('pr-body', 'body.md', String(pr.body ?? ''), { patterns }));
  return { lines, count: `${lines.length} findings in the pull request` };
}

/** What `npm pack` packs in `dir`, unpacked and read as a tree. */
function checkPack(dir, { patterns, repo, read }) {
  const out = mkdtempSync(join(tmpdir(), 'names-pack-'));
  try {
    let packed;
    try {
      const options = { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] };
      // On Windows npm is a .cmd, which only a shell runs: one command line, the destination quoted.
      const text = process.platform === 'win32'
        ? execFileSync(`npm pack --json --ignore-scripts --pack-destination "${out}"`, { ...options, shell: true })
        : execFileSync('npm', ['pack', '--json', '--ignore-scripts', '--pack-destination', out], options);
      packed = JSON.parse(text);
    } catch {
      throw new Refusal('npm pack failed in the directory to check');
    }
    try {
      execFileSync('tar', ['-xzf', packed[0].filename], { cwd: out, stdio: 'ignore' });
    } catch {
      throw new Refusal('the packed tarball cannot be unpacked');
    }
    return checkTree(join(out, 'package'), { patterns, repo, read, shownAs: 'pack:' });
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}

const MODES = { tree: checkTree, commits: checkCommits, pr: checkPr, pack: checkPack };

/** The arguments: a mode, its target and the options; a missing target or an unknown option refuses. */
export function parseArgs(argv) {
  const [mode, target, ...rest] = argv;
  if (!target || target.startsWith('--')) throw new Refusal(`${mode ?? 'a mode'} needs its target`);
  const options = {};
  for (let i = 0; i < rest.length; i += 2) {
    const name = { '--patterns': 'patterns', '--repo': 'repo' }[rest[i]];
    if (!name || rest[i + 1] === undefined) throw new Refusal(`unknown or incomplete option ${rest[i]}`);
    options[name] = rest[i + 1];
  }
  return { mode, target, options };
}

/**
 * One run, without printing: { out, err, code }. `env` gives FORBIDDEN_NAMES,
 * `cwd` the repository commits reads, `read` the files (a test's seam). An
 * error that is not a refusal is reported by its code or name alone, since its
 * message may quote a pattern, a path or a file's text, and exits 2 like a
 * refusal, never 1 like a finding.
 */
export function run(argv, { env = process.env, cwd = process.cwd(), read = readFileSync } = {}) {
  try {
    const { mode, target, options } = parseArgs(argv);
    if (!MODES[mode]) throw new Refusal('the mode is one of tree, commits, pr, pack');
    const list = options.patterns === undefined ? env.FORBIDDEN_NAMES : readList(options.patterns);
    const patterns = parsePatterns(list);
    const { lines, count } = MODES[mode](target, { patterns, cwd, repo: options.repo, read });
    const out = [...lines, `check-names ${mode}: ${count}.`];
    if (patterns.length === 0) return { out, err: ['refused: the pattern list is empty; only rules K and M ran'], code: 2 };
    return { out, err: [], code: lines.length ? 1 : 0 };
  } catch (error) {
    const reason = error instanceof Refusal ? error.message : `the check failed (${error.code ?? error.name})`;
    return { out: [], err: [`refused: ${reason}`], code: 2 };
  }
}

function readList(file) {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    throw new Refusal('the pattern file cannot be read');
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { out, err, code } = run(process.argv.slice(2));
  for (const line of out) console.log(line);
  for (const line of err) console.error(line);
  process.exitCode = code;
}
