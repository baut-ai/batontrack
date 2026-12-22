#!/usr/bin/env node
/**
 * batontrack: an owner's commands over a tracker's database, through
 * wrangler.
 *
 *   batontrack participant add <id> --type human|agent --level owner|member|viewer --name <name> [--email <address>] [--caption <text>]
 *   batontrack participant level <id> <level>
 *   batontrack participant caption <id> [<text>]       (no text clears it)
 *   batontrack participant disable|enable <id>
 *   batontrack participant list
 *   batontrack token issue <id> [--label <text>]       prints the token once
 *   batontrack token revoke <hash-prefix|label>
 *   batontrack token list [<id>]
 *   batontrack invite create --level <level> [--email <address>] [--uses <n>] [--days <n>] --url <tracker's address>
 *   batontrack invite list | invite revoke <id>
 *   batontrack password link <id> --url <tracker's address>   a link to set a password, how the first owner gets one
 *   batontrack migrate [--non-additive <file>]       the engine's migrations the database needs
 *
 * Every command takes --local or --remote (one of them, said every time),
 * --as <owner id> for a change (the first participant adds itself), and the
 * database: --database <name>, else the first [[d1_databases]] of
 * ./wrangler.toml (--config <file> for another). It reads with
 * `wrangler d1 execute <database> --json --command <SELECT>` and sends each
 * change, its event row first, as one `--command`. Wrangler is the one the
 * project installs, its package's bin run by this node, never through a
 * shell; WRANGLER names another: a script node runs, or an executable.
 */
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { newToken } from '../auth/sessions.js';
import { isAccountCommand, planAccounts, readInvites } from './accounts.js';
import { migrate } from './migrate.js';
import { CliError, plan, readState, tokenOf } from './participants.js';
import { sha256Hex } from '../auth/participants.js';

const USAGE = `usage: batontrack participant add|level|caption|disable|enable|list ... | token issue|revoke|list ... | invite create|list|revoke ... | password link <id> | migrate
       options: --local | --remote, --database <name> | --config <wrangler.toml>, --as <owner id>`;

/** argv after the command words: { positional, options }. */
export function parseArgs(argv) {
  const positional = [];
  const options = {};
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const [k, inline] = a.slice(2).split(/=(.*)/s);
      if (inline !== undefined) options[k] = inline;
      else if (argv[i + 1] !== undefined && !argv[i + 1].startsWith('--')) options[k] = argv[(i += 1)];
      else options[k] = true;
    } else positional.push(a);
  }
  return { positional, options };
}

/** The command `[group, verb, ...rest]` names: { verb, id, value, ...options }. */
export function commandOf(argv) {
  const [group, verb, ...rest] = argv;
  const { positional, options } = parseArgs(rest);
  const [id, value] = positional;
  if (group === 'participant' && ['add', 'level', 'caption', 'disable', 'enable', 'list'].includes(verb)) return { ...options, verb, id, value };
  if (group === 'token' && ['issue', 'revoke', 'list'].includes(verb)) return { ...options, verb: `token-${verb}`, id, value };
  if (group === 'invite' && ['create', 'list', 'revoke'].includes(verb)) return { ...options, verb: `invite-${verb}`, id, value };
  if (group === 'password' && verb === 'link') return { ...options, verb: 'password-link', id, value };
  if (group === 'migrate') {
    const all = parseArgs(argv.slice(1));
    if (all.positional.length) throw new CliError(USAGE);
    return { ...all.options, verb: 'migrate' };
  }
  throw new CliError(USAGE);
}

/** The database of the first [[d1_databases]] in a wrangler.toml's text, or null. */
export function databaseOf(toml) {
  const block = /\[\[\s*d1_databases\s*\]\]([\s\S]*?)(?=\n\s*\[|$)/.exec(toml);
  const name = block && /^\s*database_name\s*=\s*"([^"]+)"/m.exec(block[1]);
  return name ? name[1] : null;
}

/** The wrangler to run: [command, ...leading args], never through a shell, so the SQL reaches it as one argument. */
export function wranglerCommand({ env = process.env, cwd = process.cwd() } = {}) {
  const given = env.WRANGLER;
  if (given && /\.(cmd|bat)$/i.test(given)) {
    throw new CliError('WRANGLER names a .cmd or .bat, which runs only through a shell, and this CLI starts none: set it to the script of wrangler, node_modules/wrangler/bin/wrangler.js, which runs with node.');
  }
  if (given) return /\.[cm]?js$/.test(given) ? [process.execPath, resolve(given)] : [given];
  try {
    const require = createRequire(join(cwd, 'package.json'));
    const pkg = require.resolve('wrangler/package.json');
    const { bin } = require(pkg);
    return [process.execPath, join(pkg, '..', typeof bin === 'string' ? bin : bin.wrangler)];
  } catch {
    throw new CliError('wrangler is not installed here: npm install --save-dev wrangler, or set WRANGLER to its script.');
  }
}

/**
 * The JSON array in what `wrangler d1 execute --json` printed: the first line
 * that opens an array and parses from there, so a notice printed before it,
 * such as a [WARNING] line, is passed over.
 */
export function wranglerJson(stdout) {
  const text = String(stdout ?? '');
  for (const at of text.matchAll(/^[ \t]*\[/gm)) {
    try {
      const parsed = JSON.parse(text.slice(at.index));
      if (Array.isArray(parsed)) return parsed;
    } catch {
      // a line such as [WARNING] opens no array; try the next
    }
  }
  const first = text.trim().split('\n')[0] ?? '';
  throw new CliError(`wrangler answered no JSON${first ? `: ${first.slice(0, 200)}` : ''}`);
}

/** A runner over wrangler: (sql) -> the rows of each statement, or throws with wrangler's message. */
export function wranglerRunner({ database, where, command = wranglerCommand() }) {
  const [cmd, ...pre] = command;
  return (sql) => {
    const args = [...pre, 'd1', 'execute', database, `--${where}`, '--json', '--command', sql];
    const out = spawnSync(cmd, args, { encoding: 'utf8', shell: false, windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
    if (out.error) throw new CliError(`wrangler could not run: ${out.error.message}`);
    if (out.status !== 0) throw new CliError(`wrangler d1 execute failed: ${(out.stderr || out.stdout || '').trim().split('\n').slice(-3).join(' ')}`);
    return wranglerJson(out.stdout).map((r) => r.results ?? []);
  };
}

/** Runs one command; `run(sql)` answers the rows of each statement. Answers the lines to print. */
export async function main(argv, { run, now = () => new Date().toISOString(), random = (n) => randomBytes(n), secret = newToken, files } = {}) {
  const command = commandOf(argv);
  if (command.verb === 'migrate') return migrate({ run, nonAdditive: typeof command['non-additive'] === 'string' ? command['non-additive'] : null, ...(files ? { files } : {}) });
  const [participants, tokens] = await Promise.all(readState().map(async (sql) => (await run(sql))[0]));
  const context = { now: now(), by: typeof command.as === 'string' ? command.as : null };
  if (command.verb === 'token-issue') {
    context.token = tokenOf(random(64));
    context.hash = await sha256Hex(context.token);
  }
  if (isAccountCommand(command.verb)) {
    context.secret = secret();
    context.hash = await sha256Hex(context.secret);
    const invites = command.verb === 'password-link' ? [] : (await run(readInvites()))[0];
    return send(planAccounts(command, { participants, tokens, invites }, context), run);
  }
  return send(plan(command, { participants, tokens }, context), run);
}

/** Sends a plan's SQL; answers what it prints. */
async function send({ sql, print }, run) {
  if (sql.length) await run(sql.join(';\n'));
  return print;
}

function where(options) {
  if (Boolean(options.local) === Boolean(options.remote)) throw new CliError('say where: --local or --remote.');
  return options.local ? 'local' : 'remote';
}

async function cli(argv) {
  try {
    const { options } = parseArgs(argv);
    const database = typeof options.database === 'string' ? options.database : databaseOf(readFileSync(typeof options.config === 'string' ? options.config : 'wrangler.toml', 'utf8'));
    if (!database) throw new CliError('no database: --database <name>, or a [[d1_databases]] in wrangler.toml.');
    const lines = await main(argv, { run: wranglerRunner({ database, where: where(options) }) });
    for (const line of lines) console.log(line);
    return 0;
  } catch (err) {
    if (!(err instanceof CliError) && err?.code !== 'ENOENT') throw err;
    console.error(err instanceof CliError ? err.message : `no wrangler.toml here: --database <name> or --config <file>.`);
    return 1;
  }
}

const self = (path) => {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
};
if (process.argv[1] && self(process.argv[1]) === self(fileURLToPath(import.meta.url))) process.exitCode = await cli(process.argv.slice(2));
