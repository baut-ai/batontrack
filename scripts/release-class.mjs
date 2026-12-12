#!/usr/bin/env node
// The release class of the package against its last release (tag
// core-v<X.Y.Z>): major, minor, patch, or none when nothing `npm pack` packs
// has changed.
//
//   major  a migration added since is not additive (classifyMigration, the
//          planner's own classifier); contract.json loses or narrows anything;
//          or a pull request merged since carries the label release:major
//   minor  contract.json gains anything, or a migration is added
//   patch  anything else that changes the packed files
//
// Narrowing is a removal, an argument made required, a dropped enum value or
// field, a changed type. Descriptions are words, not contract: never compared.
//
// Usage (in a clone with its tags): node scripts/release-class.mjs [--major-label]
// prints { tag, class, version, reasons } as JSON; with no tag yet it prints
// class null and says the first release is published by hand.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { classifyMigration } from '../migrations.js';

const TAG = /^core-v(\d+)\.(\d+)\.(\d+)$/;
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** What `b` loses and gains against `a`: { lost: [path], gained: [path] }. */
export function contractDiff(a, b, path = '') {
  const out = { lost: [], gained: [] };
  const add = (d) => { out.lost.push(...d.lost); out.gained.push(...d.gained); };
  if (path === 'policy.api') {
    const [ma, mi] = String(a).split('.').map(Number);
    const [mb, mj] = String(b).split('.').map(Number);
    if (ma !== mb || mj < mi) out.lost.push(path);
    else if (mj > mi) out.gained.push(path);
    return out;
  }
  if (isObject(a) && isObject(b)) {
    for (const k of Object.keys(a)) {
      if (k === 'description') continue;
      const at = path ? `${path}.${k}` : k;
      if (!(k in b)) out.lost.push(at);
      else add(contractDiff(a[k], b[k], at));
    }
    for (const k of Object.keys(b)) if (k !== 'description' && !(k in a)) out.gained.push(path ? `${path}.${k}` : k);
    return out;
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    const required = path.endsWith('.required');
    const sa = new Set(a.map((x) => JSON.stringify(x)));
    const sb = new Set(b.map((x) => JSON.stringify(x)));
    for (const x of sa) if (!sb.has(x)) (required ? out.gained : out.lost).push(`${path}[${x}]`);
    for (const x of sb) if (!sa.has(x)) (required ? out.lost : out.gained).push(`${path}[${x}]`);
    return out;
  }
  // A field that was a leaf and now has fields of its own gains; the other way, or any other change, narrows.
  if (a === true && isObject(b)) out.gained.push(path);
  else if (JSON.stringify(a) !== JSON.stringify(b)) out.lost.push(path);
  return out;
}

/** The class from what changed: { class, reasons }. */
export function releaseClass({ packedChanged, oldContract, newContract, added = [], majorLabel = false }) {
  if (!packedChanged) return { class: null, reasons: ['nothing npm pack packs has changed'] };
  const reasons = [];
  const { lost, gained } = contractDiff(oldContract, newContract);
  const nonAdditive = added.filter((m) => !classifyMigration(m.text, { name: m.name }).additive).map((m) => m.name);
  if (majorLabel) reasons.push('a merged pull request carries release:major');
  if (nonAdditive.length) reasons.push(`a migration that is not additive: ${nonAdditive.join(', ')}`);
  if (lost.length) reasons.push(`the contract loses or narrows: ${lost.join(', ')}`);
  if (reasons.length) return { class: 'major', reasons };
  if (gained.length) reasons.push(`the contract gains: ${gained.join(', ')}`);
  if (added.length) reasons.push(`a migration added: ${added.map((m) => m.name).join(', ')}`);
  if (reasons.length) return { class: 'minor', reasons };
  return { class: 'patch', reasons: ['the packed files change, the contract does not'] };
}

/** The next version from a tag and a class. */
export function nextVersion(tag, cls) {
  const [, x, y, z] = TAG.exec(tag).map(Number);
  if (cls === 'major') return `${x + 1}.0.0`;
  if (cls === 'minor') return `${x}.${y + 1}.0`;
  return `${x}.${y}.${z + 1}`;
}

const git = (args, cwd) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();

/** The newest release tag reachable from HEAD, or null. */
export function lastTag(cwd) {
  try {
    return git(['describe', '--tags', '--abbrev=0', '--match', 'core-v*'], cwd);
  } catch {
    return null;
  }
}

/** The shasum of the tarball npm pack makes of `dir`, the version set to 0.0.0 so only the contents count. */
function packedSum(dir) {
  const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  if (pkg.version !== '0.0.0') throw new Error('package.json must hold version 0.0.0 in a commit');
  const opts = { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] };
  // npm is npm.cmd on Windows, which runs only through a shell.
  const out = process.platform === 'win32'
    ? execFileSync('npm pack --dry-run --json --ignore-scripts', { ...opts, shell: true })
    : execFileSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], opts);
  return JSON.parse(out)[0].shasum;
}

function main() {
  const cwd = process.cwd();
  const tag = lastTag(cwd);
  if (!tag) {
    console.log(JSON.stringify({ tag: null, class: null, version: null, reasons: ['no release tag yet: the first release is published by hand'] }));
    return;
  }
  const old = mkdtempSync(join(tmpdir(), 'release-'));
  try {
    execFileSync('git', ['worktree', 'add', '--detach', old, tag], { cwd, stdio: 'ignore' });
    const oldContract = JSON.parse(readFileSync(join(old, 'contract.json'), 'utf8'));
    const newContract = JSON.parse(readFileSync(join(cwd, 'contract.json'), 'utf8'));
    const known = new Set(oldContract.migrations);
    const added = newContract.migrations.filter((n) => !known.has(n)).map((name) => ({ name, text: readFileSync(join(cwd, 'migrations', name), 'utf8') }));
    const packedChanged = packedSum(old) !== packedSum(cwd);
    const result = releaseClass({ packedChanged, oldContract, newContract, added, majorLabel: process.argv.includes('--major-label') });
    console.log(JSON.stringify({ tag, ...result, version: result.class ? nextVersion(tag, result.class) : null }));
  } finally {
    try { execFileSync('git', ['worktree', 'remove', '--force', old], { cwd, stdio: 'ignore' }); } catch { /* already gone */ }
    rmSync(old, { recursive: true, force: true });
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
