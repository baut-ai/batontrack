#!/usr/bin/env node
/**
 * create-batontrack: writes a team's tracker project into a new directory.
 *
 *   npm create @batontrack <directory> [-- --name <worker name>]
 *
 * The template is copied as it is, but for three things: `{{name}}` becomes
 * the Worker's name (the directory's, lower-cased, unless --name gives one),
 * `_gitignore` becomes `.gitignore` and `github/` becomes `.github/` (npm
 * leaves a package's .gitignore out, and a dot directory is easy to lose).
 * The directory must not exist, or be empty. Nothing is installed and
 * nothing runs; the project's README says what comes next.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { basename, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const TEMPLATE = fileURLToPath(new URL('../template/', import.meta.url));
const NAME = /^[a-z][a-z0-9-]{0,62}$/;

export class CreateError extends Error {}

/** The template's files, as paths relative to it, in order. */
export function templateFiles(dir = TEMPLATE) {
  const out = [];
  const walk = (at) => {
    for (const entry of readdirSync(at).sort()) {
      const path = join(at, entry);
      if (statSync(path).isDirectory()) walk(path);
      else out.push(relative(dir, path).split(sep).join('/'));
    }
  };
  walk(dir);
  return out;
}

/** Where a template path lands in the project. */
export const targetOf = (path) => path.replace(/^github\//, '.github/').replace(/(^|\/)_gitignore$/, '$1.gitignore');

/** The Worker's name for a directory, or the one given; refused when it is no Worker name. */
export function nameFor(directory, given) {
  const name = given ?? basename(resolve(directory)).toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '');
  if (!NAME.test(name)) throw new CreateError(`"${name}" is no Worker name: a lower-case letter, then letters, digits and dashes, up to 63; give one with --name`);
  return name;
}

/** Writes the project; answers the files written, as project paths. */
export function create(directory, { name, template = TEMPLATE } = {}) {
  const target = resolve(directory);
  if (existsSync(target) && readdirSync(target).length) throw new CreateError(`${directory} is not empty`);
  const worker = nameFor(directory, name);
  const written = [];
  for (const path of templateFiles(template)) {
    const to = join(target, targetOf(path));
    mkdirSync(join(to, '..'), { recursive: true });
    writeFileSync(to, readFileSync(join(template, path), 'utf8').replaceAll('{{name}}', worker));
    written.push(targetOf(path));
  }
  return { name: worker, written };
}

/** argv as { directory, name }. */
export function argsOf(argv) {
  const out = { directory: null, name: undefined };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--name') out.name = argv[(i += 1)];
    else if (argv[i].startsWith('--name=')) out.name = argv[i].slice(7);
    else if (!argv[i].startsWith('-') && out.directory === null) out.directory = argv[i];
    else throw new CreateError(`what is ${argv[i]}? usage: npm create @batontrack <directory> [-- --name <worker name>]`);
  }
  if (!out.directory) throw new CreateError('usage: npm create @batontrack <directory> [-- --name <worker name>]');
  return out;
}

function cli(argv) {
  try {
    const { directory, name } = argsOf(argv);
    const made = create(directory, { name });
    console.log(`Wrote ${made.written.length} files for the Worker ${made.name} in ${directory}.`);
    console.log(`Next: cd ${directory}, npm install, then follow README.md to create its database and deploy it.`);
    return 0;
  } catch (err) {
    if (!(err instanceof CreateError)) throw err;
    console.error(err.message);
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
if (process.argv[1] && self(process.argv[1]) === self(fileURLToPath(import.meta.url))) process.exitCode = cli(process.argv.slice(2));
