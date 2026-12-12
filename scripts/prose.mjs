// What the name check reads as prose, where its rule K applies: Markdown
// outside fenced blocks and code spans, and the comments of JavaScript,
// TypeScript and JSX (by a tokenizer just deep enough to tell a comment from a
// string, a template or a regular expression), SQL (-- and /* */), CSS
// (/* */), HTML (<!-- -->), YAML, TOML and shell (#). Each reader gives
// [line, text] pairs. Known limits: HTML text between tags and a script
// inside an HTML page are not read as prose.

/** A text's lines, a carriage return before each break dropped. */
export const linesOf = (text) => String(text ?? '').split('\n').map((line) => line.replace(/\r$/, ''));

const MARKDOWN = /\.(?:md|markdown)$/i;
const SCRIPT = /\.(?:js|mjs|cjs|jsx|ts|mts|cts|tsx)$/i;
const SQL = /\.sql$/i;
const CSS = /\.css$/i;
const HTML = /\.html?$/i;
const HASH = /\.(?:ya?ml|toml|sh)$/i;

/** A line with its code spans blanked: a run of backticks up to the next run of the same length. */
export function withoutCodeSpans(line) {
  return line.replace(/(?<!`)(`+)(?!`)[\s\S]*?(?<!`)\1(?!`)/g, ' ');
}

const FENCE = /^\s*(`{3,}|~{3,})/;

/** The prose lines of a Markdown text, as [line, text]: fenced blocks left out, code spans blanked. */
export function markdownProse(text) {
  const out = [];
  let fence = null;
  linesOf(text).forEach((line, i) => {
    const mark = FENCE.exec(line)?.[1];
    if (fence) {
      if (mark && mark[0] === fence[0] && mark.length >= fence.length && line.trim() === mark) fence = null;
    } else if (mark && !(mark[0] === '`' && line.slice(line.indexOf(mark) + mark.length).includes('`'))) {
      fence = mark;
    } else {
      out.push([i + 1, withoutCodeSpans(line)]);
    }
  });
  return out;
}

// The JavaScript comment reader: a tokenizer just deep enough to tell a comment
// from the strings, templates and regular expressions that may hold // or /*.
// A slash starts a regular expression where a value cannot end before it: a
// value ends with a name, a number, a closing bracket, a literal, a postfix
// ++ or --, or a property, whose name may be a keyword (obj.in).
const WORD = /[\w$]|[^\x00-\x7f]/;
const BEFORE_REGEX = new Set(['return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'throw', 'case', 'do', 'else', 'yield', 'await']);
const VALUE_END = new Set([')', ']', '"', '++', '--']);

function regexAllowed(last) {
  if (!last) return true;
  if (WORD.test(last[0])) return BEFORE_REGEX.has(last);
  return !VALUE_END.has(last);
}

/** Moves past one character, counting lines. */
function advance(s) {
  if (s.text[s.i] === '\n') s.line += 1;
  s.i += 1;
}

function lineComment(s) {
  const end = s.text.indexOf('\n', s.i);
  const stop = end === -1 ? s.text.length : end;
  s.comments.push([s.line, s.text.slice(s.i + 2, stop)]);
  s.i = stop;
}

function blockComment(s) {
  const end = s.text.indexOf('*/', s.i + 2);
  const stop = end === -1 ? s.text.length : end;
  s.text.slice(s.i + 2, stop).split('\n').forEach((part, k) => s.comments.push([s.line + k, part]));
  while (s.i < stop) advance(s);
  s.i = Math.min(stop + 2, s.text.length);
}

function quoted(s, quote) {
  advance(s);
  while (s.i < s.text.length && s.text[s.i] !== quote && s.text[s.i] !== '\n') {
    if (s.text[s.i] === '\\') advance(s);
    advance(s);
  }
  if (s.text[s.i] === quote) s.i += 1;
  s.last = '"';
}

/** A template's text up to its end or to an interpolation, which pushes a brace depth. */
function templateText(s) {
  while (s.i < s.text.length) {
    const c = s.text[s.i];
    if (c === '\\') {
      advance(s);
      advance(s);
    } else if (c === '`') {
      s.i += 1;
      s.last = '"';
      return;
    } else if (c === '$' && s.text[s.i + 1] === '{') {
      s.i += 2;
      s.depths.push(0);
      s.last = '{';
      return;
    } else {
      advance(s);
    }
  }
}

/** Where a regular expression's body ends, from past its opening slash: at its closing slash, which a class may hold, or at the line's end. */
function regexEnd(text, from) {
  let inClass = false;
  let i = from;
  for (; i < text.length && text[i] !== '\n'; i += 1) {
    const c = text[i];
    if (c === '\\') i += 1;
    else if (c === '[' || c === ']') inClass = c === '[';
    else if (c === '/' && !inClass) break;
  }
  return i;
}

function regex(s) {
  s.i = regexEnd(s.text, s.i + 1);
  if (s.text[s.i] === '/') s.i += 1;
  while (s.i < s.text.length && /[a-z]/i.test(s.text[s.i])) s.i += 1;
  s.last = '"';
}

/** A brace inside an interpolation: the one closing it resumes the template. */
function brace(s, c) {
  const top = s.depths.length - 1;
  if (top >= 0 && c === '}' && s.depths[top] === 0) {
    s.depths.pop();
    s.i += 1;
    templateText(s);
    return;
  }
  if (top >= 0) s.depths[top] += c === '{' ? 1 : -1;
  s.last = c;
  s.i += 1;
}

function word(s) {
  const property = s.last === '.';
  const start = s.i;
  while (s.i < s.text.length && WORD.test(s.text[s.i])) s.i += 1;
  s.last = property ? '"' : s.text.slice(start, s.i);
}

/** A punctuator: ++ and -- as one token, any other character alone. */
function punctuator(s, c) {
  const twin = (c === '+' || c === '-') && s.text[s.i + 1] === c;
  s.last = twin ? c + c : c;
  s.i += twin ? 2 : 1;
}

function slash(s) {
  const next = s.text[s.i + 1];
  if (next === '/') lineComment(s);
  else if (next === '*') blockComment(s);
  else if (regexAllowed(s.last)) regex(s);
  else {
    s.last = '/';
    s.i += 1;
  }
}

function step(s) {
  const c = s.text[s.i];
  if (/\s/.test(c)) advance(s);
  else if (c === '/') slash(s);
  else if (c === '"' || c === "'") quoted(s, c);
  else if (c === '`') {
    s.i += 1;
    templateText(s);
  } else if (c === '{' || c === '}') brace(s, c);
  else if (WORD.test(c)) word(s);
  else punctuator(s, c);
}

const reader = (text) => ({ text: String(text ?? ''), i: 0, line: 1, last: '', depths: [], comments: [] });

/** The comments of a JavaScript or TypeScript text by line, as [line, text]; a hashbang line is one too. */
export function jsComments(text) {
  const s = reader(text);
  if (s.text.startsWith('#!')) lineComment(s);
  while (s.i < s.text.length) step(s);
  return s.comments;
}

/**
 * A quoted SQL string or name, which may span lines. A doubled quote inside it
 * reads as a close and an open, which leaves every comment where it is.
 */
function sqlQuoted(s, quote) {
  advance(s);
  while (s.i < s.text.length && s.text[s.i] !== quote) advance(s);
  s.i += 1;
}

/** The comments of an SQL text by line: -- to the end of the line and /* *\/ blocks, outside quoted strings and names. */
export function sqlComments(text) {
  const s = reader(text);
  while (s.i < s.text.length) {
    const pair = s.text.slice(s.i, s.i + 2);
    if (pair === '--') lineComment(s);
    else if (pair === '/*') blockComment(s);
    else if ("'\"`".includes(s.text[s.i])) sqlQuoted(s, s.text[s.i]);
    else advance(s);
  }
  return s.comments;
}

/** The comments of a CSS text by line: /* *\/ blocks outside strings. */
export function cssComments(text) {
  const s = reader(text);
  while (s.i < s.text.length) {
    if (s.text.startsWith('/*', s.i)) blockComment(s);
    else if (s.text[s.i] === '"' || s.text[s.i] === "'") quoted(s, s.text[s.i]);
    else advance(s);
  }
  return s.comments;
}

/** The line breaks of `text` from `from` up to `to`. */
function breaks(text, from, to) {
  let n = 0;
  for (let i = text.indexOf('\n', from); i !== -1 && i < to; i = text.indexOf('\n', i + 1)) n += 1;
  return n;
}

/** The comments of an HTML text by line: <!-- --> blocks, the next sought past the last one's end, lines counted as it goes. */
export function htmlComments(text) {
  const out = [];
  const source = String(text ?? '');
  let line = 1;
  let counted = 0;
  for (let at = source.indexOf('<!--'); at !== -1; at = source.indexOf('<!--', source.indexOf('-->', at + 4) + 3)) {
    line += breaks(source, counted, at);
    counted = at;
    const end = source.indexOf('-->', at + 4);
    source.slice(at + 4, end === -1 ? source.length : end).split('\n').forEach((part, k) => out.push([line + k, part]));
    if (end === -1) break;
  }
  return out;
}

/** The index of the quote closing the one at `j`, a backslash escaping inside double quotes; the line's length if none. */
function quoteEnd(line, j) {
  const quote = line[j];
  for (let k = j + 1; k < line.length; k += 1) {
    if (quote === '"' && line[k] === '\\') k += 1;
    else if (line[k] === quote) return k;
  }
  return line.length;
}

/** Where a # comment starts on a YAML, TOML or shell line: at the start or after a blank, outside quotes; -1 for none. */
export function hashStart(line) {
  for (let j = 0; j < line.length; j += 1) {
    const before = j === 0 ? ' ' : line[j - 1];
    if (line[j] === '#' && /\s/.test(before)) return j;
    if ((line[j] === '"' || line[j] === "'") && /[\s[{,=:]/.test(before)) j = quoteEnd(line, j);
  }
  return -1;
}

/** The # comments of a YAML, TOML or shell text by line. */
export function hashComments(text) {
  return linesOf(text).flatMap((line, i) => {
    const at = hashStart(line);
    return at === -1 ? [] : [[i + 1, line.slice(at + 1)]];
  });
}

const PROSE = [[MARKDOWN, markdownProse], [SCRIPT, jsComments], [SQL, sqlComments], [CSS, cssComments], [HTML, htmlComments], [HASH, hashComments]];

/** The prose lines of a file by its kind, as [line, text]; a file of another kind has none. */
export function proseOf(path, text) {
  const kind = PROSE.find(([re]) => re.test(path));
  return kind ? kind[1](text) : [];
}
