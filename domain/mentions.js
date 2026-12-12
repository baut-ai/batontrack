/**
 * Mentions in a Markdown body (the comment_mentions table): `@<name>` for each
 * name the policy says one can mention, case-insensitive, at a word boundary,
 * outside code spans and fenced blocks. A name is letters only, as the policy
 * gives it, lower-case; the body's spelling is matched without case. Pure.
 * The names are a list, or a test of one name: the tracker asks whether an
 * actor is a person or an agent (tracker.js).
 */

/** The body with fenced blocks and inline code spans blanked out. */
function withoutCode(body) {
  return String(body)
    .replace(/^(```|~~~)[^\n]*\n[\s\S]*?(^\1[^\n]*$|$(?![\s\S]))/gm, ' ')
    .replace(/(`+)[^`]*?\1/g, ' ');
}

/** The names among `names` (a list, or a test of one lower-case name) a body mentions, each once, in order of first mention. */
export function mentionsIn(body, names) {
  const listed = typeof names === 'function' ? null : new Set(names);
  const known = { has: (name) => (listed ? listed.has(name) : Boolean(names(name))) };
  const out = [];
  const re = /(^|[^A-Za-z0-9_@.])@([A-Za-z]+)\b/g;
  let m;
  const text = withoutCode(body);
  while ((m = re.exec(text))) {
    const name = m[2].toLowerCase();
    if (known.has(name) && !out.includes(name)) out.push(name);
  }
  return out;
}
