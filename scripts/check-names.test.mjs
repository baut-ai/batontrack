// The name check and its prose reader (prose.mjs), on made-up names: each
// kind of finding, paths included, the prose rule's edges in every kind of
// file it reads, the package.json exception and its limits, what the output
// never shows, and every refusal.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { KEY, blankOwnUrls, commitLines, githubAddress, ownUrls, parsePatterns, pathTags, run } from './check-names.mjs';
import { cssComments, hashComments, htmlComments, jsComments, markdownProse, proseOf, sqlComments, withoutCodeSpans } from './prose.mjs';

const LIST = '# made-up names\nacme\n\n  glob(?:ex|al-x)  \n';
const env = { FORBIDDEN_NAMES: LIST };
const SECRET = /acme|globex|glob\(/i;

function scratch(t) {
  const dir = mkdtempSync(join(tmpdir(), 'names-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function put(dir, path, content) {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), content);
}

/** The output lines of a tree run with the directory's prefix cut. */
const relative = (dir, lines) => lines.map((line) => line.replace(`${dir.replace(/\\/g, '/')}/`, ''));

test('the list: one pattern a line, # and blank lines skipped, numbered from 1, matched without case', () => {
  const patterns = parsePatterns(LIST);
  assert.deepEqual(patterns.map((p) => p.n), [1, 2]);
  assert.ok(patterns[0].re.test('ACME Corp'));
  assert.ok(patterns[1].re.test('the Globex office'));
  assert.deepEqual(parsePatterns(undefined), []);
  assert.deepEqual(parsePatterns('# only a note\n\n'), []);
  assert.throws(() => parsePatterns('acme\n(unclosed'), (error) => error.message === 'pattern #2 does not compile');
});

test('rule K: a key standing alone, case-sensitive, never inside a word, a number, a path or a host', () => {
  for (const text of ['fixes t1116 and e12', 'see t41.', '(e7)', 'e3, then t9']) assert.ok(KEY.test(text), text);
  for (const text of ['T0', 'E1', 'e2e', '1e9', 't3.micro', 'e1a2c3', 't0', 'path/t12', '#t12', '@t12', 'v.t12', 'x-t12', 't12-x', 't1234567']) {
    assert.ok(!KEY.test(text), text);
  }
});

test('Markdown prose: fenced blocks of either mark left out, code spans of any length blanked', () => {
  const md = ['Fixes t41.', '```js', 'code t42', '```', 'A `t43` span, ``a `t44` b``, then e5.', '~~~~', 't46', '~~~', 'still code t47', '~~~~', 'after `unclosed t48'].join('\n');
  const prose = markdownProse(md);
  assert.deepEqual(prose.map(([line]) => line), [1, 5, 11]);
  assert.deepEqual(prose.filter(([, text]) => KEY.test(text)).map(([line]) => line), [1, 5, 11]);
  assert.ok(!/t43|t44/.test(prose[1][1]));
  assert.equal(withoutCodeSpans('`` `a` ``'), ' ');
  assert.equal(withoutCodeSpans('``a`'), '``a`', 'a run with no closer of its length is text');
  const inline = markdownProse('```js``` names t30\nthen e31\n~~~ a `tilde` fence\nt32\n~~~');
  assert.deepEqual(inline.map(([line]) => line), [1, 2], 'a backtick run with a backtick after it opens no fence; a tilde fence may hold one');
  assert.ok(KEY.test(inline[1][1]));
});

test('other prose: SQL, CSS, HTML and # comments, never inside their strings', () => {
  const keys = (pairs) => [...new Set(pairs.filter(([, t]) => KEY.test(t)).map(([line]) => line))];
  const sql = ["CREATE TABLE x (a TEXT DEFAULT '-- t31 not', b TEXT DEFAULT 'it''s -- t37'); -- t32 why", '/* t33', ' t34 */ SELECT "a--t35" FROM y; -- (t36)'].join('\n');
  assert.deepEqual(keys(sqlComments(sql)), [1, 2, 3]);
  assert.ok(!sqlComments(sql).some(([, t]) => /t31|t35|t37/.test(t)));
  assert.deepEqual(keys(cssComments('a { content: "/* t40 */"; } /* t41 */\nb {}')), [1]);
  assert.ok(!cssComments('a { content: "/* t40 */"; }').length);
  assert.deepEqual(htmlComments('<p>t50</p><!-- t51 -->\n<!--\n t52\n-->').map(([line, t]) => [line, t.trim()]), [[1, 't51'], [2, ''], [3, 't52'], [4, '']]);
  assert.deepEqual(htmlComments('<!-- a <!-- t53 -->\nx <!-- t54 -->').map(([line]) => line), [1, 2], 'a <!-- inside a comment opens none');
  const page = '<p>text</p>\n<!-- a note -->\n'.repeat(50000);
  const started = Date.now();
  const many = htmlComments(page);
  assert.equal(many.length, 50000);
  assert.deepEqual(many.at(-1), [100000, ' a note ']);
  assert.ok(Date.now() - started < 1000, `a page of 50000 comments took ${Date.now() - started} ms`);
  const yml = ['name: "x # t60" # t61', '# t62', 'url: http://a#t63', "key: it's # t64", "q: 'a # t65'", 'b: "x \\" # t66" # t67'].join('\n');
  assert.deepEqual(keys(hashComments(yml)), [1, 2, 4, 6]);
  assert.ok(!hashComments(yml).some(([, t]) => /t60|t63|t65|t66/.test(t)), 'a # inside quotes, an escaped quote included, is no comment');
  for (const [path, text] of [['a.ts', 'const x: Array<string> = []; // t70'], ['b.tsx', 'const v = <View />; // t78'], ['c.jsx', '/* t79 */'], ['m.sql', '-- t71'], ['s.css', '/* t72 */'], ['p.html', '<!-- t73 -->'], ['w.yml', '# t74'], ['r.sh', 'echo hi # t75'], ['c.toml', '# t76']]) {
    assert.equal(keys(proseOf(path, text)).length, 1, path);
  }
  assert.deepEqual(proseOf('data.json', '{"note": "t77"}'), []);
});

test('a path names too: every pattern on the path, K on a segment, and a named file is shown by its place only', (t) => {
  const dir = scratch(t);
  put(dir, 'docs/acme-plan.md', 'Nothing here.\n');
  put(dir, 'globex.txt', 'By acme.\n');
  put(dir, 'notes/t41.md', 'Plain.\n');
  put(dir, 't12/readme.md', 'Plain.\n');
  put(dir, 'e2e/t3.micro.json', '{}\n');
  put(dir, 'src/a.js', 'export const a = 1;\n');
  const { out, code } = run(['tree', dir], { env });
  assert.deepEqual(relative(dir, out), [
    'path#1:#1', 'path#2:#K', 'path#3:#2', 'path#3:1:#1', 'path#4:#K', 'path#6:#K', 'check-names tree: 6 findings in 6 files.',
  ]);
  assert.equal(code, 1);
  assert.ok(!SECRET.test(out.join('\n')) && !/t41|t12|t3/.test(out.join('\n')), 'a named path never shows');
  const patterns = parsePatterns(LIST);
  for (const path of ['src/t9.test.mjs', 'data/e14.fixture.json', 'e7/notes.md']) assert.deepEqual(pathTags(path, patterns), ['#K'], path);
  for (const path of ['e2e.config.js', 'docs/v1.2.md', '.github/a.yml', 'src/t9x.js', 'x-t9.md']) assert.deepEqual(pathTags(path, patterns), [], path);
});

test('JavaScript comments: as a tokenizer sees them, never inside a string, a template or a regular expression', () => {
  const js = [
    '#!/usr/bin/env node',
    "const a = '// t1 not a comment'; // t2 is one",
    'const b = "/* t3 */" + `${"/* t4 */"} // t5 ${x /* t6 */}`;',
    'const c = /\\/\\/ t7 [/]/g.test(s) / 2; // t8 after a division',
    '/* t9',
    '   t10 */ const d = 1;',
    'const e = x / y / z; // t11',
    "const f = `a\\`${'`'}` // t12",
    "const g = /[/'\"]/; // t13 after a slash in a class",
    'function h() { return `${a}`; }',
    "const i = '// t14 not a comment'; // t15",
    'let j = k++ / 2;',
    '// t16 counted on its own line after a slash read as a regular expression',
    'const m = `${ {a: 1}.a // t19 inside the interpolation, past an object',
    '}`;',
    'let n = k++ / 2; // t20 after a postfix increment',
    'y-- / 3; // t21 after a postfix decrement',
    'const o = obj.in / 2; // t22 after a property named like a keyword',
    'const p = obj.return / x; // t23',
  ].join('\n');
  const comments = jsComments(js);
  assert.deepEqual(comments.map(([line]) => line), [1, 2, 3, 4, 5, 6, 7, 8, 9, 11, 13, 14, 16, 17, 18, 19]);
  const text = comments.map(([, t]) => t).join('|');
  for (const key of ['t2', 't6', 't8', 't9', 't10', 't11', 't12', 't13', 't15', 't16', 't19', 't20', 't21', 't22', 't23']) assert.ok(text.includes(key), key);
  for (const key of ['t1 ', 't3', 't4', 't5', 't7', 't14']) assert.ok(!text.includes(key), key);
});

test('rule M: only addresses GitHub hands out pass', () => {
  for (const email of ['12345+octocat@users.noreply.github.com', 'octocat@users.noreply.github.com', '49699333+dependabot[bot]@users.noreply.github.com', 'noreply@github.com']) {
    assert.ok(githubAddress(email), email);
  }
  for (const email of ['octocat@example.com', 'x@users.noreply.github.com.example.com', 'noreply@github.com.example.com', '']) {
    assert.ok(!githubAddress(email), email);
  }
});

test('tree: a listed name anywhere, binary files too, a key in prose only, .git and node_modules left out', (t) => {
  const dir = scratch(t);
  put(dir, 'README.md', 'Made by Acme.\n\nSee t41 in the notes.\n```\nt42 in code\n```\n');
  put(dir, 'src/a.js', "export const key = 't43'; // owned by Globex\n// next: e7\n");
  put(dir, 'src/a.test.mjs', "assert.equal(parse('t44'), 44);\n");
  put(dir, 'notes.txt', 'a plain file names t45\n');
  put(dir, 'logo.bin', Buffer.from('acme\0\x01\x02'));
  put(dir, 'node_modules/x/index.js', 'acme // t46\n');
  put(dir, '.git/config', 'acme\n');
  put(dir, 'docs/.git/x', 'acme\n');
  const { out, err, code } = run(['tree', dir], { env });
  assert.deepEqual(relative(dir, out), [
    'README.md:1:#1', 'README.md:3:#K', 'logo.bin:1:#1', 'src/a.js:1:#2', 'src/a.js:2:#K', 'check-names tree: 5 findings in 5 files.',
  ]);
  assert.deepEqual(err, []);
  assert.equal(code, 1);
  assert.ok(!SECRET.test(out.join('\n')), 'the output never holds the matched text or a pattern');
});

test('tree: a package.json names its own repository in repository, bugs and homepage only, and only with --repo', (t) => {
  const dir = scratch(t);
  put(dir, 'package.json', [
    '{',
    '  "name": "tracker",',
    '  "description": "Tools from acme",',
    '  "repository": { "type": "git", "url": "git+https://github.com/acme/tracker.git" },',
    '  "bugs": "https://github.com/acme/tracker/issues",',
    '  "homepage": "https://github.com/ACME/tracker#readme",',
    '  "funding": "https://github.com/acme/tracker",',
    '  "author": "https://github.com/acme/other"',
    '}',
  ].join('\n'));
  const own = run(['tree', dir, '--repo', 'acme/tracker'], { env });
  assert.deepEqual(relative(dir, own.out).slice(0, -1), ['package.json:3:#1', 'package.json:7:#1', 'package.json:8:#1']);
  const bare = run(['tree', dir], { env });
  assert.equal(relative(dir, bare.out).length - 1, 6, 'without --repo every line naming it is a finding');
  const other = run(['tree', dir, '--repo', 'acme/other'], { env });
  assert.equal(other.out.length - 1, 6, 'another repository blanks none of these');
  assert.equal(blankOwnUrls('{ not json "acme" ', ownUrls('acme/tracker')), '{ not json "acme" ');
  assert.ok(ownUrls('Acme/Tracker').has('git+https://github.com/acme/tracker.git'));
});

test('commits: a listed name and a key in a message by line, a personal author address', (t) => {
  const dir = scratch(t);
  const git = (args, who = {}) => execFileSync('git', ['-c', 'commit.gpgsign=false', ...args], {
    cwd: dir, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 'A', GIT_COMMITTER_NAME: 'C', ...who },
  });
  const noreply = '12345+octocat@users.noreply.github.com';
  git(['init', '-q']);
  git(['commit', '-q', '--allow-empty', '-m', 'Add the parser\n\nCloses t41.'], { GIT_AUTHOR_EMAIL: noreply, GIT_COMMITTER_EMAIL: noreply });
  git(['commit', '-q', '--allow-empty', '-m', 'Tune the Acme output'], { GIT_AUTHOR_EMAIL: 'dev@example.com', GIT_COMMITTER_EMAIL: noreply });
  git(['commit', '-q', '--allow-empty', '-m', 'A plain change'], { GIT_AUTHOR_EMAIL: noreply, GIT_COMMITTER_EMAIL: 'noreply@github.com' });
  const [third, second, first] = git(['rev-list', 'HEAD']).trim().split('\n').map((sha) => sha.slice(0, 7));
  const { out, code } = run(['commits', 'HEAD'], { env, cwd: dir });
  assert.deepEqual(out, [`commit ${second}:1:#1`, `commit ${second}:email`, `commit ${first}:3:#K`, 'check-names commits: 3 findings in 3 commits.']);
  assert.equal(code, 1);
  assert.ok(!out.some((line) => line.includes(third)));
  assert.ok(!SECRET.test(out.join('\n')) && !out.join('\n').includes('example.com'), 'neither the text nor the address is shown');
  assert.deepEqual(run(['commits', '--all'], { env, cwd: dir }).err, ['refused: commits needs its target']);
  assert.deepEqual(run(['commits', '-p'], { env, cwd: dir }).err, ['refused: commits needs a revision range']);
  assert.deepEqual(run(['commits', 'no-such-ref'], { env, cwd: dir }).err, ['refused: git log cannot read the range']);
});

test('pr: the title whole, the body by line, a key in the body outside code only', (t) => {
  const dir = scratch(t);
  const event = (pr) => {
    const path = join(dir, `${Math.random()}.json`);
    writeFileSync(path, JSON.stringify(pr));
    return path;
  };
  const body = 'Line one.\n\nCloses e7 for globex.\n```\nt42\n```\n`t43`';
  const { out, code } = run(['pr', event({ pull_request: { title: 'Fix t41 for Acme', body } })], { env });
  assert.deepEqual(out, ['pr-title:#1', 'pr-title:#K', 'pr-body:3:#2', 'pr-body:3:#K', 'check-names pr: 4 findings in the pull request.']);
  assert.equal(code, 1);
  assert.equal(run(['pr', event({ pull_request: { title: 'Clean', body: null } })], { env }).code, 0);
  assert.deepEqual(run(['pr', event({ issue: {} })], { env }).err, ['refused: the event has no pull_request']);
  assert.deepEqual(run(['pr', join(dir, 'missing.json')], { env }).err, ['refused: the event file cannot be read as JSON']);
});

test('refusals: an empty list still runs K and M first, then refuses; bad input refuses', (t) => {
  const dir = scratch(t);
  put(dir, 'a.md', 'Acme, see t41.\n');
  for (const list of [undefined, '', '# notes only\n']) {
    const { out, err, code } = run(['tree', dir], { env: { FORBIDDEN_NAMES: list } });
    assert.deepEqual(relative(dir, out), ['a.md:1:#K', 'check-names tree: 1 findings in 1 files.']);
    assert.deepEqual(err, ['refused: the pattern list is empty; only rules K and M ran']);
    assert.equal(code, 2);
  }
  const bad = run(['tree', dir], { env: { FORBIDDEN_NAMES: 'acme\nsecret-(' } });
  assert.deepEqual([bad.err, bad.code], [['refused: pattern #2 does not compile'], 2]);
  assert.ok(!bad.err.join('').includes('secret'), 'a pattern that does not compile is named by its number only');
  const refused = (argv) => run(argv, { env }).err[0];
  assert.equal(refused(['pack', dir]), 'refused: npm pack failed in the directory to check');
  assert.equal(refused(['scan', dir]), 'refused: the mode is one of tree, commits, pr, pack');
  assert.equal(refused(['tree']), 'refused: tree needs its target');
  assert.equal(refused(['tree', '']), 'refused: tree needs its target');
  assert.equal(refused(['pr', '']), 'refused: pr needs its target');
  assert.equal(refused(['tree', dir, '--list', 'x']), 'refused: unknown or incomplete option --list');
  assert.equal(refused(['tree', dir, '--patterns']), 'refused: unknown or incomplete option --patterns');
  assert.equal(refused(['tree', join(dir, 'missing')]), 'refused: the directory to check cannot be read');
  assert.equal(refused(['tree', dir, '--repo', 'no-slash']), 'refused: --repo needs the form owner/name');
  assert.equal(refused(['tree', dir, '--patterns', join(dir, 'missing.txt')]), 'refused: the pattern file cannot be read');
});

test('an error that is no refusal exits 2 and is named by its code or name alone, never by its message', (t) => {
  const dir = scratch(t);
  put(dir, 'a.md', 'Plain.\n');
  const denied = run(['tree', dir], { env, read: () => { throw Object.assign(new Error(`EACCES: open ${dir}/acme.md`), { code: 'EACCES' }); } });
  assert.deepEqual(denied, { out: [], err: ['refused: the check failed (EACCES)'], code: 2 });
  const broken = run(['tree', dir], { env, read: () => { throw new TypeError('globex in the message'); } });
  assert.deepEqual(broken.err, ['refused: the check failed (TypeError)']);
  assert.equal(broken.code, 2);
});

test('the command: the list from a file or the variable, exit 0 clean, 1 on a finding, 2 on a refusal', (t) => {
  const dir = scratch(t);
  const list = join(dir, 'list.txt');
  writeFileSync(list, LIST);
  put(dir, 'tree/a.md', 'Nothing to see.\n');
  const cli = (args, vars) => spawnSync(process.execPath, [fileURLToPath(new URL('./check-names.mjs', import.meta.url)), ...args], {
    encoding: 'utf8', env: { ...process.env, FORBIDDEN_NAMES: '', ...vars },
  });
  const clean = cli(['tree', join(dir, 'tree'), '--patterns', list]);
  assert.equal(clean.status, 0, clean.stderr);
  assert.match(clean.stdout, /check-names tree: 0 findings in 1 files\.\n$/);
  put(dir, 'tree/b.md', 'By acme.\n');
  const found = cli(['tree', join(dir, 'tree')], { FORBIDDEN_NAMES: LIST });
  assert.equal(found.status, 1);
  assert.match(found.stdout, /tree\/b\.md:1:#1\n/);
  assert.equal(cli(['tree', join(dir, 'tree')]).status, 2, 'an empty variable is an empty list');
});

test('pack: what npm pack packs, its package.json with the version as it stands, the own URLs blanked with --repo', (t) => {
  const dir = scratch(t);
  put(dir, 'package.json', JSON.stringify({
    name: 'demo-pack', version: '1.2.3', description: 'Made by Acme', files: ['index.js'],
    repository: { type: 'git', url: 'git+https://github.com/acme/demo.git' }, homepage: 'https://github.com/acme/demo#readme',
  }, null, 2));
  put(dir, 'index.js', '// see t41\nexport const a = 1;\n');
  put(dir, 'left-out.md', 'Acme everywhere\n');
  const { out, code } = run(['pack', dir, '--repo', 'acme/demo'], { env });
  assert.equal(code, 1);
  assert.deepEqual(out, ['pack:index.js:1:#K', 'pack:package.json:4:#1', 'check-names pack: 2 findings in 2 files.']);
});

test("GitHub's merge subject: the repository's own owner is blanked, the branch still read, another owner kept", () => {
  const msg = 'Merge pull request #7 from acme/fix/eol\n\nbody line';
  assert.deepEqual(commitLines(msg, 'acme/tracker'), ['Merge pull request #7 from     /fix/eol', '', 'body line']);
  assert.deepEqual(commitLines(msg, 'other/tracker')[0], 'Merge pull request #7 from acme/fix/eol');
  assert.deepEqual(commitLines(msg)[0], 'Merge pull request #7 from acme/fix/eol');
  assert.equal(commitLines('Merged acme/x\nMerge pull request #7 from acme/y', 'acme/tracker')[1], 'Merge pull request #7 from acme/y');
});
