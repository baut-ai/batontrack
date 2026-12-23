// The batontrack CLI's participant and token commands on FakeD1: the plans
// are pure SQL, sent here as wrangler would send them (one --command per
// change), so the tables' own CHECKs and the CLI's checks both stand. A
// token is printed once and stored only as its SHA-256; a stored hash is
// never printed whole. Neutral participants: ada and cy people, bo an agent.
import test from 'node:test';
import assert from 'node:assert/strict';
import { definePolicy } from '../index.js';
import { FakeD1 } from '../testing.js';
import { participantsIdentity, sha256Hex } from '../auth/participants.js';
import { commandOf, databaseOf, main, wranglerCommand, wranglerJson } from './batontrack.mjs';
import { CliError, lit, plan, tokenOf, TOKEN_LENGTH } from './participants.js';

/** The pages of a Worker over the CLI's database: the status a link answers. */
async function accountsOver(db) {
  const { createWorker } = await import('../worker.js');
  const { handleUi } = await import('../ui/index.js');
  class Provider {
    constructor(options) { this.options = options; }
    fetch(...args) { return this.options.defaultHandler.fetch(...args); }
  }
  const w = createWorker({ policy: definePolicy({ api: '1.0' }), basePath: '/t', OAuthProvider: Provider, pages: { handleUi, ui: {} }, accounts: { leaked: async () => 0 } });
  const ask = async (url, init) => (await w.fetch(new Request(url, init), { PUBLIC_ORIGIN: 'https://team.test', DB: db }, {})).status;
  // The links here are made at NOW, long past: they are kept standing.
  const stand = () => db.db.exec("UPDATE auth_tokens SET expires_at = '2999-01-01T00:00:00Z'");
  return {
    get: (url) => { stand(); return ask(url); },
    post: (url, form) => ask(url, { method: 'POST', headers: { Origin: 'https://team.test' }, body: new URLSearchParams(form) }),
  };
}

const NOW = '2026-03-01T10:00:00.000Z';

/** A runner over a FakeD1, as wrangler d1 execute answers: the rows of each statement; a change runs whole or not at all. */
function harness() {
  const db = new FakeD1();
  const sent = [];
  const run = async (sql) => {
    sent.push(sql);
    if (/^SELECT/.test(sql)) return [db.db.prepare(sql).all().map((r) => ({ ...r }))];
    db.db.exec('BEGIN');
    try {
      db.db.exec(sql);
      db.db.exec('COMMIT');
    } catch (e) {
      db.db.exec('ROLLBACK');
      throw e;
    }
    return [];
  };
  let n = 0;
  const cli = (line, extra = {}) => main(line.split(' '), { run, now: () => NOW, random: (k) => Buffer.alloc(k, (n += 1)), ...extra });
  const rows = (sql) => db.db.prepare(sql).all().map((r) => ({ ...r }));
  return { db, sent, cli, rows };
}

async function seeded() {
  const h = harness();
  await h.cli('participant add ada --type human --level owner --name Ada --email Ada@Example.test --caption Lead');
  await h.cli('participant add bo --type agent --level member --name Bo --as ada');
  await h.cli('participant add cy --type human --level member --name Cy --email cy@example.test --as ada');
  return h;
}

test('the first participant is an owner and a person, adding itself; after it, an owner adds the rest', async () => {
  const h = harness();
  await assert.rejects(h.cli('participant add bo --type agent --level member --name Bo'), /the first participant is an owner and a person/);
  assert.deepEqual(await h.cli('participant add ada --type human --level owner --name Ada --email ada@example.test'), ['added ada: human, owner, Ada']);
  await assert.rejects(h.cli('participant add bo --type agent --level member --name Bo'), /--as <owner id> is required/);
  await h.cli('participant add bo --type agent --level member --name Bo --as ada');
  await assert.rejects(h.cli('participant add cy --type human --level member --name Cy --email cy@example.test --as bo'), /bo is no enabled owner/);
  assert.deepEqual(h.rows('SELECT id, type, level, email, created_by FROM participants ORDER BY id'), [
    { id: 'ada', type: 'human', level: 'owner', email: 'ada@example.test', created_by: 'ada' },
    { id: 'bo', type: 'agent', level: 'member', email: null, created_by: 'ada' },
  ]);
  assert.deepEqual(h.rows('SELECT actor, kind, participant, to_value FROM participant_events ORDER BY id'), [
    { actor: 'ada', kind: 'add', participant: 'ada', to_value: 'owner' },
    { actor: 'ada', kind: 'add', participant: 'bo', to_value: 'member' },
  ]);
});

test('the constraints, with plain errors: owner a person, person an address, agent none, id lower-case, no id reused', async () => {
  const h = await seeded();
  const cases = [
    ['participant add robo --type agent --level owner --name R --as ada', /an owner is a person/],
    ['participant add dee --type human --level member --name D --as ada', /a person has an address/],
    ['participant add eve --type agent --level member --name E --email e@example.test --as ada', /an agent has no address/],
    ['participant add Zed --type human --level member --name Z --email z@example.test --as ada', /the id is lower-case/],
    ['participant add bo --type agent --level member --name B --as ada', /bo is already a participant/],
    ['participant add dup --type human --level member --name D --email CY@example.test --as ada', /another participant's address/],
    ['participant add x --type robot --level member --name X --as ada', /--type is human or agent/],
    ['participant add x --type agent --level member --as ada', /--name is required/],
    ['participant level bo owner --as ada', /an owner is a person/],
    ['participant level ada member --as ada', /ada is the last enabled owner/],
    ['participant disable ada --as ada', /ada is the last enabled owner/],
    ['participant enable bo --as ada', /bo is not disabled/],
  ];
  for (const [line, re] of cases) await assert.rejects(h.cli(line), (e) => e instanceof CliError && re.test(e.message), line);
  assert.equal(h.rows('SELECT count(*) AS n FROM participants')[0].n, 3, 'nothing written');
});

test('level, caption, disable and enable each write the change and its event in one command; the identity sees it at once', async () => {
  const h = await seeded();
  const who = participantsIdentity(h.db);
  assert.deepEqual(await h.cli('participant level cy viewer --as ada'), ['cy: member -> viewer']);
  assert.equal((await who.actor('cy')).level, 'viewer');
  await h.cli('participant caption cy Designer --as ada');
  assert.equal((await who.actor('cy')).caption, 'Designer');
  await h.cli('participant caption cy --as ada');
  assert.equal((await who.actor('cy')).caption, null);
  await h.cli('participant disable cy --as ada');
  assert.equal(await who.access('cy@example.test'), null);
  await h.cli('participant enable cy --as ada');
  assert.equal((await who.access('cy@example.test')).id, 'cy');
  assert.deepEqual(h.rows("SELECT kind, from_value, to_value FROM participant_events WHERE participant = 'cy' AND kind <> 'add' ORDER BY id").map((r) => [r.kind, r.from_value, r.to_value]), [
    ['level', 'member', 'viewer'], ['caption', null, 'Designer'], ['caption', 'Designer', null], ['disable', null, NOW], ['enable', NOW, null],
  ]);
  const change = h.sent.filter((s) => !s.startsWith('SELECT'));
  assert.ok(change.slice(-4).every((s) => s.startsWith('INSERT INTO participant_events')), 'the event first, then the change, one command');
  assert.deepEqual(change.slice(-4).map((s) => s.split(';\n').length), [2, 2, 5, 2], "a person's disable ends their sessions, links and tokens in the same command");
});

test('token issue prints a 40-character token once and stores its SHA-256; revoke by prefix or label holds at once; no hash is printed whole', async () => {
  const h = await seeded();
  const who = participantsIdentity(h.db);
  const out = await h.cli('token issue bo --label laptop --as ada');
  const token = out[1];
  assert.equal(token.length, TOKEN_LENGTH);
  assert.match(token, /^[A-Za-z0-9]{40}$/);
  const hash = await sha256Hex(token);
  assert.deepEqual(h.rows('SELECT hash, participant, label, created_by FROM agent_tokens'), [{ hash, participant: 'bo', label: 'laptop', created_by: 'ada' }]);
  assert.ok(h.sent.every((s) => !s.includes(token)), 'the token itself never reaches the database');
  assert.equal((await who.bearer(token)).id, 'bo');
  await assert.rejects(h.cli('token issue cy --as ada'), /cy is a person/);
  await assert.rejects(h.cli('token issue bo --label laptop --as ada'), /labelled "laptop" already/);

  const second = (await h.cli('token issue bo --as ada'))[1];
  const listed = (await h.cli('token list')).join('\n');
  assert.ok(!listed.includes(hash) && listed.includes(hash.slice(0, 12)), 'a hash is shown by its first 12 digits');
  assert.ok(!listed.includes(token) && !listed.includes(second));
  await assert.rejects(h.cli('token revoke abc --as ada'), /no live token matches abc/);
  assert.match((await h.cli('token revoke laptop --as ada'))[0], /^revoked [0-9a-f]{12}… of bo \(laptop\)/);
  assert.equal(await who.bearer(token), null);
  assert.equal((await who.bearer(second)).id, 'bo');
  await h.cli(`token revoke ${(await sha256Hex(second)).slice(0, 8)} --as ada`);
  assert.equal(await who.bearer(second), null);
  assert.deepEqual(h.rows("SELECT kind FROM participant_events WHERE kind LIKE 'token_%' ORDER BY id").map((r) => r.kind), ['token_issue', 'token_issue', 'token_revoke', 'token_revoke']);
  assert.match((await h.cli('participant list')).join('\n'), /bo\s+agent\s+member\s+enabled\s+Bo\s+0 token\(s\)/);
});

test('a guarded change finds the state moved and writes nothing, its event neither', async () => {
  const h = await seeded();
  const state = { participants: h.rows('SELECT * FROM participants'), tokens: [] };
  const { sql } = plan({ verb: 'level', id: 'cy', value: 'viewer' }, state, { now: NOW, by: 'ada' });
  h.db.db.exec("UPDATE participants SET level = 'viewer' WHERE id = 'cy'");
  h.db.db.exec(sql.join(';\n'));
  assert.equal(h.rows("SELECT count(*) AS n FROM participant_events WHERE kind = 'level'")[0].n, 0);
});

test('parsing: commands, the database from wrangler.toml, literals, tokens, and wrangler run without a shell', () => {
  assert.deepEqual(commandOf(['participant', 'caption', 'cy', 'Head of design', '--as', 'ada']), { verb: 'caption', id: 'cy', value: 'Head of design', as: 'ada' });
  assert.deepEqual(commandOf(['token', 'issue', 'bo', '--label=ci runner']), { verb: 'token-issue', id: 'bo', value: undefined, label: 'ci runner' });
  assert.throws(() => commandOf(['participant', 'delete', 'bo']), /usage: batontrack/);
  assert.equal(databaseOf('name = "w"\n[[d1_databases]]\nbinding = "DB"\ndatabase_name = "team-board"\ndatabase_id = "x"\n'), 'team-board');
  assert.equal(databaseOf('name = "w"\n'), null);
  assert.equal(lit("O'Hara"), "'O''Hara'");
  assert.equal(lit(null), 'NULL');
  assert.equal(tokenOf(Buffer.from(Array.from({ length: 64 }, (_, i) => (i * 37) % 256))).length, 40);
  assert.throws(() => tokenOf(Buffer.alloc(10, 1)), /not enough random bytes/);
  assert.deepEqual(wranglerCommand({ env: { WRANGLER: '/opt/w' } }), ['/opt/w']);
  assert.equal(wranglerCommand({ env: { WRANGLER: 'tools/w.js' } })[0], process.execPath);
  assert.throws(() => wranglerCommand({ env: {}, cwd: '/' }), /wrangler is not installed here/);
});

test('two owners demoting or disabling each other from the same read leave one owner standing', async () => {
  const h = await seeded();
  await h.cli('participant level cy owner --as ada');
  const state = { participants: h.rows('SELECT * FROM participants'), tokens: [] };
  const adaDemotesCy = plan({ verb: 'level', id: 'cy', value: 'member' }, state, { now: NOW, by: 'ada' }).sql;
  const cyDisablesAda = plan({ verb: 'disable', id: 'ada' }, state, { now: NOW, by: 'cy' }).sql;
  h.db.db.exec(adaDemotesCy.join(';\n'));
  h.db.db.exec(cyDisablesAda.join(';\n'));
  assert.deepEqual(h.rows("SELECT id FROM participants WHERE level = 'owner' AND disabled_at IS NULL"), [{ id: 'ada' }]);
  assert.equal(h.rows("SELECT count(*) AS n FROM participant_events WHERE kind = 'disable'")[0].n, 0, 'the refused half writes no event');
});

test('disable says the tokens come back on enable; list shows control characters escaped', async () => {
  const h = await seeded();
  const said = await h.cli('participant disable bo --as ada');
  assert.match(said.join('\n'), /let it in again on enable unless revoked/);
  const esc = String.fromCharCode(27);
  h.db.db.prepare('UPDATE participants SET name = ? WHERE id = ?').run(`Bo${esc}[2J\nforged`, 'bo');
  const listed = (await h.cli('participant list')).join('\n');
  assert.doesNotMatch(listed, new RegExp(esc));
  assert.equal(listed.split('\n').length, 4, 'one line per participant and the head');
  const shown = (code) => String.fromCharCode(92) + 'u' + code;
  assert.ok(listed.includes('Bo' + shown('001b') + '[2J' + shown('000a') + 'forged'));
});

test("wrangler's JSON is found past a notice; a .cmd WRANGLER is refused plainly", () => {
  const rows = [{ results: [{ n: 1 }], success: true }];
  assert.deepEqual(wranglerJson(`[WARNING] a newer wrangler is out\n${JSON.stringify(rows, null, 2)}\n`), rows);
  assert.deepEqual(wranglerJson(JSON.stringify(rows)), rows);
  assert.throws(() => wranglerJson('[WARNING] nothing else'), /wrangler answered no JSON: \[WARNING\] nothing else/);
  for (const name of ['C:/tools/wrangler.cmd', 'wrangler.BAT']) {
    assert.throws(() => wranglerCommand({ env: { WRANGLER: name } }), (e) => e instanceof CliError && /\.cmd or \.bat/.test(e.message));
  }
});

test('password link: how the first owner gets a password; the link before it is spent', async () => {
  const h = await seeded();
  const { get, post } = await accountsOver(h.db);
  const url = 'https://team.test/t/';
  const [, first] = await h.cli(`password link ada --as ada --url ${url}`);
  const [, link] = await h.cli(`password link ada --as ada --url ${url}`);
  assert.match(link, /^https:\/\/team\.test\/t\/reset\/[A-Za-z0-9_-]{43}$/);
  assert.ok(!h.sent.join().includes(link.split('/').pop()), 'the secret is not in the SQL');
  assert.equal(await get(first), 410);
  assert.equal(await get(link), 200);
  assert.equal(await post(link, { password: 'Staple gravel window 7', again: 'Staple gravel window 7' }), 303);
  await assert.rejects(h.cli(`password link bo --as ada --url ${url}`), /connects with a token/);
  await assert.rejects(h.cli(`password link ada --as cy --url ${url}`), /no enabled owner/);
  await assert.rejects(h.cli('password link ada --as ada --url http://team.test'), /an https address/);
  await assert.rejects(h.cli('password link ada --as ada'), /--url is the address/);
});

test('invite: made, listed, taken once, ended; the page\'s rules hold here too', async () => {
  const h = await seeded();
  const { get } = await accountsOver(h.db);
  const [said, link] = await h.cli('invite create --as ada --level member --days 2 --url https://team.test/t');
  assert.match(said, /^invitation as member, 1 use\(s\), until 2026-03-03T10:00:00Z/);
  h.db.db.exec("UPDATE invites SET expires_at = '2999-01-01T00:00:00Z'");
  assert.equal(await get(link), 200);
  assert.match((await h.cli('invite list')).join('\n'), /member +anyone +0\/1 +ada .* stands/);
  assert.deepEqual(await h.cli('invite revoke 1 --as ada'), ['invitation 1 is ended']);
  assert.equal(await get(link), 410);
  await assert.rejects(h.cli('invite revoke 1 --as ada'), /already ended/);
  await assert.rejects(h.cli('invite create --as ada --level owner --url https://team.test'), /by address/);
  await assert.rejects(h.cli('invite create --as ada --level member --email cy@example.test --url https://team.test'), /another participant/);
  await assert.rejects(h.cli('invite create --as ada --level member --uses x --url https://team.test'), /times/);
});

test('a person disabled here is signed out for good: an enable brings back no session and no link', async () => {
  const h = await seeded();
  h.db.db.exec("INSERT INTO sessions (hash, participant, created_at, seen_at, expires_at) VALUES ('s', 'cy', 'x', 'x', '2999'), ('o', 'ada', 'x', 'x', '2999')");
  h.db.db.exec("INSERT INTO auth_tokens (hash, participant, purpose, email, created_at, expires_at) VALUES ('l', 'cy', 'set_password', 'cy@example.test', 'x', '2999')");
  assert.match((await h.cli('participant disable cy --as ada'))[0], /disabled and signed out/);
  await h.cli('participant enable cy --as ada');
  assert.deepEqual(h.rows('SELECT hash FROM sessions WHERE revoked_at IS NULL').map((r) => r.hash), ['o']);
  assert.equal(h.rows('SELECT * FROM auth_tokens WHERE used_at IS NULL').length, 0);
});
