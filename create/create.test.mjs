// create-batontrack writes the template into a new directory: every file,
// the dot names restored, the Worker's name in place of {{name}}. The
// template's own tests (its update judgement) run here too.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { argsOf, create, nameFor, targetOf, templateFiles } from './bin/create.mjs';
import './template/scripts/tracker-bump.spec.mjs';

const scratch = (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'create-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};

test('a new project: every template file, dot names restored, the name filled in', (t) => {
  const dir = join(scratch(t), 'Team Board');
  const { name, written } = create(dir);
  assert.equal(name, 'team-board');
  assert.deepEqual(written, templateFiles().map(targetOf));
  for (const path of ['.gitignore', '.github/workflows/ci.yml', '.github/workflows/deploy.yml', '.github/workflows/tracker-bump.yml', '.github/dependabot.yml', 'src/index.js', 'wrangler.toml', 'README.md']) {
    assert.ok(written.includes(path), path);
  }
  for (const path of written) assert.doesNotMatch(readFileSync(join(dir, path), 'utf8'), /\{\{name\}\}/, path);
  const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  assert.equal(pkg.name, 'team-board');
  assert.match(pkg.dependencies['@batontrack/core'], /^\^1\.\d+\.\d+$/);
  assert.match(readFileSync(join(dir, 'wrangler.toml'), 'utf8'), /^name = "team-board"$/m);
});

test('a directory in use, a name that is no Worker name, and the arguments', (t) => {
  const base = scratch(t);
  const used = join(base, 'used');
  mkdirSync(used);
  writeFileSync(join(used, 'x'), '');
  assert.throws(() => create(used), /is not empty/);
  assert.equal(create(join(base, 'empty'), { name: 'tracker' }).name, 'tracker');
  assert.throws(() => nameFor('x', 'Has Caps'), /is no Worker name/);
  assert.throws(() => nameFor(join(base, '9lives')), /is no Worker name/);
  assert.deepEqual(argsOf(['board', '--name', 'team']), { directory: 'board', name: 'team' });
  assert.deepEqual(argsOf(['--name=team', 'board']), { directory: 'board', name: 'team' });
  assert.throws(() => argsOf([]), /usage/);
  assert.throws(() => argsOf(['a', 'b']), /what is b/);
});
