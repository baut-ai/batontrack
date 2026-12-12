/**
 * `batontrack migrate`: the engine's migrations a team's database still
 * needs, applied through wrangler. It reads the tables and the ledger, plans
 * with planMigrations, and sends each file with its ledger row as one
 * `--command`, which D1 runs as one batch, all or nothing. On a database
 * that already has the ledger, a file that does more than add schema is
 * refused until it is named with `--non-additive <file>`, and nothing after
 * it is applied; a fresh database (no ledger, no engine table) has nothing
 * to lose and takes every file.
 */
import { readFileSync } from 'node:fs';
import { LEDGER, MIGRATIONS, planMigrations } from '../migrations.js';
import { CliError } from './participants.js';

/** The engine's files with their text. */
export const engineFiles = (read = (name) => readFileSync(new URL(`../migrations/${name}`, import.meta.url), 'utf8')) =>
  MIGRATIONS.map((name) => ({ name, text: read(name) }));

/** Applies what the database needs; answers the lines to print. `run(sql)` answers the rows of each statement. */
export async function migrate({ run, nonAdditive = null, files = engineFiles() }) {
  const [tables] = await run("SELECT name FROM sqlite_master WHERE type = 'table'");
  const names = tables.map((t) => t.name);
  const fresh = !names.includes(LEDGER);
  const applied = !fresh ? { [LEDGER]: (await run(`SELECT name FROM ${LEDGER}`))[0].map((r) => r.name) } : {};
  const { apply, refusals } = planMigrations({ applied, engine: files, tables: names });
  if (refusals.length) throw new CliError(`nothing applied: ${refusals.join('; ')}`);
  if (nonAdditive && !apply.some((m) => m.name === nonAdditive)) throw new CliError(`--non-additive names ${nonAdditive}, which this database does not need`);
  const lines = [];
  for (const m of apply) {
    if (!fresh && !m.additive && m.name !== nonAdditive) {
      lines.push(`${m.name} does more than add schema: read it, then run again with --non-additive ${m.name}`);
      throw new CliError(lines.join('\n'));
    }
    await run(m.statements.join(';\n'));
    lines.push(`applied ${m.name}`);
  }
  return lines.length ? lines : ['the database has every migration of this version'];
}
