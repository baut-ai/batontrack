// The judgement of an engine update, on made-up pull requests.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AUTHOR, bumpVerdict, classOf, tarballOf } from './tracker-bump.mjs';

const SHA = 'a'.repeat(40);
const manifest = (v) => ({ name: 'team', private: true, dependencies: { '@batontrack/core': `^${v}`, '@cloudflare/workers-oauth-provider': '1.2.3' }, devDependencies: { wrangler: '^4.40.0' } });
const lock = (v, entry = {}) => ({
  name: 'team',
  lockfileVersion: 3,
  packages: {
    '': manifest(v),
    'node_modules/@batontrack/core': { version: v, resolved: tarballOf(v), integrity: 'sha512-abc+/=', license: 'MIT', ...entry },
    'node_modules/wrangler': { version: '4.40.0' },
  },
});
const pr = (over = {}) => ({
  pr: { author: AUTHOR, state: 'open', headSha: SHA },
  sha: SHA,
  commits: [AUTHOR],
  files: ['package.json', 'package-lock.json'],
  base: { manifest: manifest('1.0.1'), lock: lock('1.0.1') },
  head: { manifest: manifest('1.1.0'), lock: lock('1.1.0') },
  ...over,
});

test('classes: patch, minor, major, and no step up', () => {
  assert.deepEqual([classOf('1.0.1', '1.0.2'), classOf('1.0.1', '1.1.0'), classOf('1.9.0', '2.0.0'), classOf('1.1.0', '1.0.9'), classOf('1.0.0', 'x')], ['patch', 'minor', 'major', null, null]);
});

test('a patch or a minor of the engine alone merges; a major is held', () => {
  assert.equal(bumpVerdict(pr()).action, 'merge');
  assert.equal(bumpVerdict(pr({ head: { manifest: manifest('1.0.2'), lock: lock('1.0.2') } })).action, 'merge');
  const major = bumpVerdict(pr({ head: { manifest: manifest('2.0.0'), lock: lock('2.0.0') } }));
  assert.deepEqual([major.action, major.from, major.to], ['hold', '1.0.1', '2.0.0']);
});

test('anything else is left: who wrote it, its head, its files', () => {
  const why = (over) => { const v = bumpVerdict(pr(over)); assert.equal(v.action, 'leave'); return v.why; };
  assert.match(why({ pr: { author: 'someone', state: 'open', headSha: SHA } }), /someone's/);
  assert.match(why({ pr: { author: AUTHOR, state: 'open', headSha: 'b'.repeat(40) } }), /no longer the commit CI judged/);
  assert.match(why({ commits: [AUTHOR, 'someone'] }), /a commit is not/);
  assert.match(why({ files: ['package.json', 'package-lock.json', 'src/index.js'] }), /not exactly/);
});

test('anything else is left: the manifest, the lock, the engine\'s entry', () => {
  const why = (head) => { const v = bumpVerdict(pr({ head })); assert.equal(v.action, 'leave'); return v.why; };
  const m = manifest('1.1.0');
  assert.match(why({ manifest: { ...m, scripts: { postinstall: 'x' } }, lock: lock('1.1.0') }), /package\.json changes more/);
  const other = lock('1.1.0');
  other.packages['node_modules/wrangler'] = { version: '4.41.0' };
  assert.match(why({ manifest: m, lock: other }), /package-lock\.json changes more/);
  const extra = lock('1.1.0');
  extra.packages['node_modules/@batontrack/core/node_modules/x'] = { version: '1.0.0' };
  assert.match(why({ manifest: m, lock: extra }), /not node_modules\/@batontrack\/core alone/);
  assert.match(why({ manifest: m, lock: lock('1.1.0', { resolved: 'https://example.test/core.tgz' }) }), /not the registry's tarball/);
  assert.match(why({ manifest: m, lock: lock('1.1.0', { integrity: 'sha1-abc' }) }), /no sha512 integrity/);
  assert.match(why({ manifest: m, lock: lock('1.1.0', { dependencies: { x: '1' } }) }), /pulls in packages/);
  assert.match(why({ manifest: manifest('1.0.0'), lock: lock('1.0.0') }), /no step up/);
});
