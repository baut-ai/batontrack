/**
 * Issue keys. `t<n>` (a task) and `e<n>` (an epic) are live keys, stored
 * lower-case and matched without regard to case. A policy may add one more
 * form, `legacyKeys`: keys an issue carried in another tracker before it came
 * here. Its `pattern` is matched against the trimmed argument, and
 * `canonical(match)` is the key the match stands for. With none, only live
 * keys parse.
 */

const LIVE = /^([te])([1-9]\d*)$/i;

/**
 * Throws unless `legacyKeys` is a usable legacy form: a RegExp without the g
 * or y flag, and a canonical function. Such a pattern keeps `lastIndex`
 * between calls, so the same key would parse once and then not. parseKey
 * checks on every call; the policy's builder will check once, at start.
 *
 * @param {unknown} legacyKeys
 */
export function checkLegacyKeys(legacyKeys) {
  const { pattern, canonical } = legacyKeys ?? {};
  if (!(pattern instanceof RegExp)) throw new TypeError('legacyKeys.pattern is a RegExp.');
  if (pattern.global || pattern.sticky) {
    throw new TypeError(`legacyKeys.pattern carries the ${pattern.global ? 'g' : 'y'} flag, which keeps state between calls; drop it.`);
  }
  if (typeof canonical !== 'function') throw new TypeError('legacyKeys.canonical is a function of the match.');
}

/**
 * What a key argument names: { form: 'live', kind, num, key },
 * { form: 'legacy', key } when `legacyKeys` matches it, or null when it is
 * neither. A `legacyKeys` that checkLegacyKeys refuses throws.
 *
 * @param {unknown} input
 * @param {{ pattern: RegExp, canonical: (match: RegExpExecArray) => string } | null} [legacyKeys]
 */
export function parseKey(input, legacyKeys = null) {
  if (legacyKeys !== null) checkLegacyKeys(legacyKeys);
  const s = String(input ?? '').trim();
  const m = LIVE.exec(s);
  if (m) {
    const prefix = m[1].toLowerCase();
    return { form: 'live', kind: prefix === 'e' ? 'epic' : 'task', num: Number(m[2]), key: `${prefix}${m[2]}` };
  }
  const legacy = legacyKeys ? legacyKeys.pattern.exec(s) : null;
  if (legacy) return { form: 'legacy', key: legacyKeys.canonical(legacy) };
  return null;
}

export const keyOf = (kind, num) => `${kind === 'epic' ? 'e' : 't'}${num}`;

export const sequenceOf = (kind) => (kind === 'epic' ? 'e' : 't');
