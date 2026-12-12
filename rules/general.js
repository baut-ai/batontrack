/**
 * The rules and argument checks every write shares: R0 (the writer is the
 * connection's actor), R3 (a value from a closed list), A0 (the archive is
 * read-only, the invariant V3), the answer for a key that names nothing, the
 * text arguments, and K4 (an acked comment exists). Pure: arguments and rows
 * in, a Refusal thrown or the checked value out.
 */
import { DESCRIPTION_MAX } from '../domain/vocab.js';
import { Refusal, argError } from '../domain/refusal.js';

/** Arguments that would name a writer other than the connection's actor. */
const WRITER_ARGS = ['actor', 'author', 'by'];

/** R0: the writer is the connection's actor, never an argument. */
export function checkNoWriterArg(args) {
  for (const name of WRITER_ARGS) {
    if (args && Object.prototype.hasOwnProperty.call(args, name)) {
      throw new Refusal('R0', 'actor-from-connection', `The writer is the connection's actor; the argument ${name} is not accepted.`);
    }
  }
}

/** R3: a value from a closed list. */
export function checkEnum(field, value, list) {
  if (!list.includes(value)) {
    throw new Refusal('R3', 'closed-vocabulary', `${field} "${value}" is not one of: ${list.join(', ')}.`);
  }
}

/** A0, the invariant V3: an archived issue is read-only. */
export const archivedRefusal = (key) => new Refusal('A0', 'archived-read-only', `${key} is archived and read-only.`);

export const unknownKey = (key) => new Refusal('ARG', 'unknown-key', `No issue ${key}.`);

/** A required string argument, trimmed; refuses a missing or empty one by name. */
export function requiredText(args, name) {
  const v = args?.[name];
  if (typeof v !== 'string' || !v.trim()) throw argError(`${name} is required.`);
  return v.trim();
}

export function oneLine(name, value, max) {
  if (/[\r\n]/.test(value)) throw argError(`${name} is one line.`);
  if (value.length > max) throw argError(`${name} is at most ${max} characters; this one is ${value.length}.`);
  return value;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

// null or an empty string clears the date: a client that sends only strings has no null.
export function checkDate(name, value) {
  if (value === null || value === '') return null;
  if (typeof value !== 'string' || !DATE.test(value) || Number.isNaN(Date.parse(`${value}T00:00:00Z`))) {
    throw argError(`${name} is a date, YYYY-MM-DD.`);
  }
  return value;
}

export function stringList(args, name) {
  const v = args?.[name];
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v) || v.some((x) => typeof x !== 'string' || !x.trim())) throw argError(`${name} is a list of strings.`);
  return [...new Set(v.map((x) => x.trim()))];
}

/** A description: Markdown text up to DESCRIPTION_MAX characters; none is the empty text. */
export function descriptionText(value) {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') throw argError('description is Markdown text.');
  if (value.length > DESCRIPTION_MAX) throw argError(`description is at most ${DESCRIPTION_MAX} characters; this one is ${value.length}.`);
  return value;
}

/** K4: every acked comment exists. `existing` is the set of ids found. Returns the ids, once each. */
export function checkAckIds(ids, existing) {
  if (!Array.isArray(ids) || !ids.length || ids.some((x) => !Number.isInteger(Number(x)) || Number(x) <= 0)) {
    throw argError('ids is a list of comment ids.');
  }
  for (const id of ids) {
    if (!existing.has(Number(id))) throw new Refusal('K4', 'ack-existing', `Comment ${id} does not exist.`);
  }
  return [...new Set(ids.map(Number))];
}
