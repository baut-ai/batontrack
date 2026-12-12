/**
 * The policy contract: what an instance gives the engine
 * beyond its data. `definePolicy` checks every part once and returns the
 * policy the tracker runs on, frozen; a part it does not know, or one of the
 * wrong form, throws a TypeError, so a mistake stops the start instead of a
 * write.
 *
 *   api         the POLICY_API the policy is written against, "<major>.<minor>";
 *               another major than the engine's is refused, and a later minor,
 *               which may lean on what this engine lacks
 *   legacyKeys  { pattern, canonical }: the keys issues carried in another tracker
 *   actors      (id) => { type, level } | null: what B1-B4 and V5 know of an actor
 *   labels      { rows, added() }: the label registry's rows
 *   tools       { setFor, args, text, server, whoami } (X7): `setFor(actor)` the
 *               tools an actor holds, a list or null; `args` { tool: { name:
 *               schema } }, arguments the policy's rules read, listed before
 *               dry_run; `text(tool, property, text)` the policy's words for a
 *               definition (property null for the tool's own), or nothing to
 *               keep the engine's; `server` what the server says of itself
 *               (SERVER_PARTS); `whoami(actor)` the answer of the tool whoami
 *   fields      [{ name, statement(db, ids), shape(rows) }]: fields on full reads
 *   views       { name: (params) => { where, binds, order } }: the view table,
 *               whole, in the order a refusal lists it; the engine's VIEWS
 *               when absent
 *   rules       { args, load, replace: { B2, B3, B4 }, check: [fn], inline: [id] }
 *   write       (op, state, b): what a write causes, in its batch (X2,
 *               pipeline.js effectsOf)
 *   migrations  { dir, ledger, tables, adopt }: the policy's own migration
 *               files (dir, as its instance reads it), the ledger they are
 *               recorded in, the tables they make, and the one file, if any,
 *               that adopts the engine's baseline on a database that had its
 *               tables before its ledger (X3, migrations.js planMigrations)
 *   roadmap     { label }: the label a task carries to be on the roadmap
 *               (ops/roadmap.js), `roadmap` when absent
 *
 * `rules` is the write pipeline's (pipeline.js): `args(op, state)` returns the
 * arguments the rest reads, or nothing to keep them; `load(op, state)` reads
 * what the policy's rules need; each of `replace` runs in place of that base
 * rule; each of `check` runs after the base rules; `inline` names rules of
 * steps 3 and 4 that the policy's checks state at their own place, in their
 * own words, which then run after the checks instead of before them: any but
 * V5, which is held where it stands. A rule is `(op, state) => void` and
 * throws a Refusal; it may return a promise.
 */
import { checkLegacyKeys } from './domain/keys.js';
import { checkFields } from './domain/shapes.js';
import { REPLACEABLE, STEPS } from './rules/base.js';
import { ENGINE_TABLES } from './schema.js';
import { ROADMAP_LABEL } from './ops/roadmap.js';

/**
 * The version of this contract. It is 1.0 until the package's first release,
 * which fixes it: the parts listed in POLICY_PARTS join 1.0 as they are
 * built (views and write among them). After that release a new hook is a
 * minor, a hook removed or changed a major.
 */
export const POLICY_API = '1.0';

const PARTS = ['api', 'legacyKeys', 'actors', 'labels', 'tools', 'fields', 'views', 'rules', 'write', 'migrations', 'roadmap'];
const MIGRATION_PARTS = ['dir', 'ledger', 'tables', 'adopt'];
const RULE_PARTS = ['args', 'load', 'replace', 'check', 'inline'];
const TOOL_PARTS = ['setFor', 'args', 'text', 'server', 'whoami'];
const SERVER_PARTS = ['name', 'version', 'instructions', 'signIn', 'opens'];
const SIGN_IN_PARTS = ['unconfigured', 'refused'];

/** The parts a policy may state, at each level: the hooks of POLICY_API (contract.json). */
export const POLICY_PARTS = /* @__PURE__ */ Object.freeze({
  policy: PARTS, migrations: MIGRATION_PARTS, rules: RULE_PARTS, tools: TOOL_PARTS, server: SERVER_PARTS, signIn: SIGN_IN_PARTS,
});

/**
 * What the server says of itself when the policy says nothing: its name (the
 * MCP serverInfo, the bearer realm, the protected resource's name, the
 * consent page), its version, the instructions a connection gets, the
 * reasons a sign-in is refused, and which surface an actor may open (`opens`
 * answers null, or the refusal { rule, name, text } of a 403).
 */
const SERVER = /* @__PURE__ */ Object.freeze({
  name: 'batontrack',
  version: '1.0.0',
  instructions: (actor) => `This connection's actor is ${actor}; it comes from the connection and is never an argument. ` +
    'The tools you are given follow from it. ' +
    'The server enforces the board rules: a refused write names its rule, writes nothing, and is not retried unchanged.',
  signIn: Object.freeze({ unconfigured: 'the sign-in is not configured', refused: 'no participant signs in with this address' }),
  opens: () => null,
});

/** What `inline` may name: the rules of steps 3 and 4 but V5, held before any check. */
const INLINE = /* @__PURE__ */ STEPS.filter((id) => id !== 'V5');

const defined = /* @__PURE__ */ new WeakSet();

/** Whether `policy` is one definePolicy returned. */
export const isPolicy = (policy) => defined.has(policy);

const isPlain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const fn = (v, what) => {
  if (v !== undefined && v !== null && typeof v !== 'function') throw new TypeError(`${what} is a function.`);
  return v ?? null;
};

function only(object, known, what) {
  if (!isPlain(object)) throw new TypeError(`${what} is an object.`);
  const extra = Object.keys(object).filter((k) => !known.includes(k));
  if (extra.length) throw new TypeError(`${what} takes no ${extra.join(', ')}; it takes ${known.join(', ')}.`);
  return object;
}

function versionOf(api) {
  const m = /^(\d+)\.(\d+)$/.exec(typeof api === 'string' ? api : '');
  if (!m) throw new TypeError(`api is the POLICY_API the policy is written against, "<major>.<minor>"; ${JSON.stringify(api ?? null)} is not one.`);
  return { major: Number(m[1]), minor: Number(m[2]) };
}

/** Refuses a policy of another major, or of a later minor than this engine serves. */
function checkApi(api) {
  const want = versionOf(api);
  const own = versionOf(POLICY_API);
  if (want.major !== own.major) {
    throw new Error(`the policy is written against POLICY_API ${api}; this engine serves ${POLICY_API}, and another major is refused.`);
  }
  if (want.minor > own.minor) {
    throw new Error(`the policy is written against POLICY_API ${api}; this engine serves ${POLICY_API} and lacks what ${api} adds.`);
  }
}

function checkLabels(labels) {
  only(labels, ['rows', 'added'], 'labels');
  if (!Array.isArray(labels.rows)) throw new TypeError('labels.rows is a list of { name, kinds, setters, removers, rule }.');
  for (const row of labels.rows) {
    const name = row?.name;
    if (typeof name !== 'string' || !name) throw new TypeError('a label row has a name.');
    if (!['task', 'epic', 'both'].includes(row.kinds)) throw new TypeError(`the label ${name} sits on task, epic or both.`);
    if (!Array.isArray(row.setters) || !Array.isArray(row.removers)) throw new TypeError(`the label ${name} has setter and remover lists.`);
  }
  fn(labels.added, 'labels.added');
  return labels;
}

/** The view table as given, its order kept: each entry a builder of { where, binds, order }. */
function checkViews(views) {
  if (views === undefined || views === null) return null;
  if (!isPlain(views)) throw new TypeError('views is an object: name -> (params) => { where, binds, order }.');
  for (const [name, view] of Object.entries(views)) if (typeof view !== 'function') throw new TypeError(`views.${name} is a function.`);
  return Object.freeze({ ...views });
}

const TABLE = /^[a-z_][a-z0-9_]*$/;
const ownTable = (name) => typeof name === 'string' && TABLE.test(name) && !ENGINE_TABLES.includes(name) && !/^(sqlite_|_cf_)/.test(name);

/** X3: the policy's own files, ledger and tables, none of them the engine's. */
function checkMigrations(migrations) {
  if (migrations === undefined || migrations === null) return null;
  only(migrations, MIGRATION_PARTS, 'migrations');
  if (typeof migrations.dir !== 'string' || !migrations.dir) throw new TypeError('migrations.dir is the directory of the policy\'s files.');
  if (!ownTable(migrations.ledger)) throw new TypeError('migrations.ledger is a table name of the policy\'s own, no engine table.');
  const tables = migrations.tables ?? [];
  if (!Array.isArray(tables) || !tables.every(ownTable) || tables.includes(migrations.ledger) || new Set(tables).size !== tables.length) {
    throw new TypeError('migrations.tables names the policy\'s own tables once each, neither its ledger nor an engine table.');
  }
  const adopt = migrations.adopt ?? null;
  if (adopt !== null && !/^\d{4}-[a-z0-9][a-z0-9-]*\.sql$/.test(adopt)) throw new TypeError('migrations.adopt is a file name, NNNN-lower-case-words.sql.');
  return Object.freeze({ dir: migrations.dir, ledger: migrations.ledger, tables: Object.freeze([...tables]), adopt });
}

function checkRules(rules) {
  only(rules, RULE_PARTS, 'rules');
  const replace = only(rules.replace ?? {}, REPLACEABLE, 'rules.replace');
  for (const [id, f] of Object.entries(replace)) fn(f, `rules.replace.${id}`);
  const check = rules.check ?? [];
  if (!Array.isArray(check) || check.some((f) => typeof f !== 'function')) throw new TypeError('rules.check is a list of functions.');
  const inline = rules.inline ?? [];
  if (!Array.isArray(inline) || inline.some((id) => !INLINE.includes(id)) || new Set(inline).size !== inline.length) {
    throw new TypeError(`rules.inline names rules of steps 3 and 4 once each, V5 never: ${INLINE.join(', ')}.`);
  }
  return Object.freeze({
    args: fn(rules.args, 'rules.args'),
    load: fn(rules.load, 'rules.load'),
    replace: Object.freeze({ ...replace }),
    check: Object.freeze([...check]),
    inline: Object.freeze(STEPS.filter((id) => inline.includes(id))),
  });
}

const text = (v, what) => {
  if (typeof v !== 'string' || !v) throw new TypeError(`${what} is a text.`);
  return v;
};

function checkServer(server) {
  if (server === undefined || server === null) return SERVER;
  only(server, SERVER_PARTS, 'tools.server');
  const signIn = only(server.signIn ?? {}, SIGN_IN_PARTS, 'tools.server.signIn');
  return Object.freeze({
    name: server.name === undefined ? SERVER.name : text(server.name, 'tools.server.name'),
    version: server.version === undefined ? SERVER.version : text(server.version, 'tools.server.version'),
    instructions: fn(server.instructions, 'tools.server.instructions') ?? SERVER.instructions,
    signIn: Object.freeze({
      unconfigured: signIn.unconfigured === undefined ? SERVER.signIn.unconfigured : text(signIn.unconfigured, 'tools.server.signIn.unconfigured'),
      refused: signIn.refused === undefined ? SERVER.signIn.refused : text(signIn.refused, 'tools.server.signIn.refused'),
    }),
    opens: fn(server.opens, 'tools.server.opens') ?? SERVER.opens,
  });
}

/** X7 `tools.args`: per tool, the arguments the policy adds, each a JSON schema. */
function checkArgs(args) {
  if (args === undefined || args === null) return null;
  if (!isPlain(args)) throw new TypeError('tools.args is an object: tool -> { argument: schema }.');
  for (const [tool, props] of Object.entries(args)) {
    if (!isPlain(props) || !Object.values(props).every(isPlain)) throw new TypeError(`tools.args.${tool} is an object: argument -> schema.`);
  }
  return Object.freeze({ ...args });
}

/** The roadmap's part: the label its items carry. */
function checkRoadmap(roadmap) {
  if (roadmap === undefined || roadmap === null) return Object.freeze({ label: ROADMAP_LABEL });
  only(roadmap, ['label'], 'roadmap');
  const label = roadmap.label ?? ROADMAP_LABEL;
  if (typeof label !== 'string' || !label) throw new TypeError('roadmap.label is the name of a label.');
  return Object.freeze({ label });
}

function checkTools(tools) {
  only(tools, TOOL_PARTS, 'tools');
  return Object.freeze({
    setFor: fn(tools.setFor, 'tools.setFor') ?? (() => null),
    args: checkArgs(tools.args),
    text: fn(tools.text, 'tools.text'),
    server: checkServer(tools.server),
    whoami: fn(tools.whoami, 'tools.whoami'),
  });
}

/** What the server says of itself under `policy` (X7 `tools.server`, SERVER where it says nothing). */
export const serverOf = (policy) => policy.tools.server;

/**
 * The policy the tracker runs on, from its parts. Throws an Error for a
 * policy of another POLICY_API major or a later minor, before anything else
 * is read of it: the engine refuses it at the start. Then a TypeError for a
 * part it does not know, or of the wrong form.
 */
/** The actors of a policy that names none: nobody, so the tracker reads its participants (X5's default). */
export const NO_ACTORS = /* @__PURE__ */ Object.freeze(() => null);

export function definePolicy(spec) {
  if (!isPlain(spec)) throw new TypeError('definePolicy is an object.');
  checkApi(spec.api);
  only(spec, PARTS, 'definePolicy');
  if (spec.legacyKeys !== undefined && spec.legacyKeys !== null) checkLegacyKeys(spec.legacyKeys);
  const policy = Object.freeze({
    api: spec.api,
    legacyKeys: spec.legacyKeys ?? null,
    actors: fn(spec.actors, 'actors') ?? NO_ACTORS,
    labels: spec.labels === undefined ? null : checkLabels(spec.labels),
    tools: checkTools(spec.tools ?? {}),
    fields: checkFields(spec.fields ?? []),
    views: checkViews(spec.views),
    rules: checkRules(spec.rules ?? {}),
    write: fn(spec.write, 'write'),
    migrations: checkMigrations(spec.migrations),
    roadmap: checkRoadmap(spec.roadmap),
  });
  defined.add(policy);
  return policy;
}
