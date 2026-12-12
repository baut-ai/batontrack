#!/usr/bin/env node
// The token check: every colour, length and font family
// the tracker's pages use is a design token, in ui/tokens.json. A style module
// or a markup template under ui/ writes var(--<name>) and bp(<name>), never the
// value. The check reads the string literals of every JavaScript file under the
// directory it is given (ui/ by default), comments aside, and refuses in them:
//   colour   a hex colour (#abc, #aabbcc, with alpha too), a colour function
//            (rgb, rgba, hsl, hsla, hwb, lab, lch, oklab, oklch, color), or a
//            named colour as a CSS value or an SVG paint; transparent and
//            currentColor pass;
//   length   a px, rem or em length other than 0;
//   font     a font family: a font-family value, or a font shorthand's, that
//            is not var(--<name>) or inherit, a quoted family name in either,
//            or a generic family (serif, monospace, system-ui and the rest).
// Percentages, unitless numbers, keywords and calc() over variables pass.
// tokens.json is where the values live and is not read. A template literal's
// substitutions are code: their own strings are read as strings.
//
// Each finding prints `path:line: <rule>: <text>` and fails the run.
// Its cases are in check-tokens.test.mjs.
//
// Usage: node check-tokens.mjs [<dir>]       default: the package's ui/
// Exit: 0 none, 1 findings, 2 the directory could not be read.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const NAMED = (
  "aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood " +
  "cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod darkgray " +
  "darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen " +
  "darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue " +
  "firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green greenyellow grey honeydew " +
  "hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan " +
  "lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray " +
  "lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine mediumblue " +
  "mediumorchid mediumpurple mediumseagreen mediumslateblue mediumspringgreen mediumturquoise mediumvioletred " +
  "midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid " +
  "palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru pink plum powderblue purple " +
  "rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue " +
  "slateblue slategray slategrey snow springgreen steelblue tan teal thistle tomato turquoise violet wheat white " +
  "whitesmoke yellow yellowgreen"
).split(" ");
const GENERIC = ["serif", "sans-serif", "monospace", "cursive", "fantasy", "system-ui", "ui-serif", "ui-sans-serif", "ui-monospace", "ui-rounded", "math", "emoji", "fangsong"];
// The properties whose value may hold a colour: a named colour is refused there.
const PAINTED = /^(color|background(-color)?|border(-(top|right|bottom|left|block|inline)(-(start|end))?)?(-color)?|outline(-color)?|fill|stroke|box-shadow|text-shadow|text-decoration(-color)?|caret-color|accent-color|column-rule(-color)?|stop-color|flood-color|lighting-color)$/;

const HEX = /(^|[\s:(,=])#([0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})(?![0-9a-zA-Z_-])/g;
const FUNCTION = /(?<![\w-])(rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(/gi;
const LENGTH = /(?<![\w.#-])-?(\d+\.?\d*|\.\d+)(px|rem|em)(?![\w-])/g;
const DECLARATION = /(?:^|[;{\s"'(])([a-z-]+)\s*:\s*([^;{}"']*)/g;
const ATTRIBUTE = /(?<![\w-])(fill|stroke|color|stop-color)\s*=\s*["']?([a-zA-Z]+)/g;
// A font family: a font or font-family value, or a variable's that names one.
const FAMILY = /(?:^|[;{\s"'(])(font|font-family|--[\w-]+)\s*:\s*([^;{}]*)/g;
// An empty value is code's: the string ends at `font-family:` and the value is
// concatenated after it, a string the check reads on its own.
const FAMILY_OK = /^\s*(|var\(--[\w-]+\)|inherit|initial|unset|revert)\s*$/;

// A small lexer: comments are skipped, a quoted string or a template's text
// part is kept with its first line, and a template's substitutions are read
// as code. Each reader takes the state { source, i, line, out, braces } and
// moves i; braces counts the open braces of each substitution entered.
const lineBreaks = (source, from, to) => {
  let n = 0;
  for (let k = from; k < to; k += 1) if (source[k] === "\n") n += 1;
  return n;
};

function skipComment(st) {
  const block = st.source[st.i + 1] === "*";
  const end = st.source.indexOf(block ? "*/" : "\n", st.i + 2);
  const stop = end < 0 ? st.source.length : end + (block ? 2 : 0);
  st.line += lineBreaks(st.source, st.i, stop);
  st.i = stop;
}

function readQuoted(st) {
  const quote = st.source[st.i];
  let k = st.i + 1;
  while (k < st.source.length && st.source[k] !== quote && st.source[k] !== "\n") k += st.source[k] === "\\" ? 2 : 1;
  st.out.push({ text: st.source.slice(st.i + 1, k), line: st.line });
  st.i = k + 1;
}

// From a backtick or a substitution's closing brace to the next substitution or the closing backtick.
function readTemplatePart(st) {
  const { source } = st;
  let k = st.i + 1;
  while (k < source.length && source[k] !== "`" && !(source[k] === "$" && source[k + 1] === "{")) k += source[k] === "\\" ? 2 : 1;
  st.out.push({ text: source.slice(st.i + 1, k), line: st.line });
  st.line += lineBreaks(source, st.i, k);
  if (source[k] === "$") {
    st.braces.push(0);
    st.i = k + 2;
  } else st.i = k + 1;
}

function readCode(st) {
  const c = st.source[st.i];
  const depth = st.braces.length - 1;
  if (c === "\n") st.line += 1;
  if (depth >= 0 && c === "{") st.braces[depth] += 1;
  if (depth >= 0 && c === "}") st.braces[depth] -= 1;
  st.i += 1;
}

function readerAt(st) {
  const c = st.source[st.i];
  if (c === "/" && (st.source[st.i + 1] === "/" || st.source[st.i + 1] === "*")) return skipComment;
  if (c === '"' || c === "'") return readQuoted;
  if (c === "`") return readTemplatePart;
  if (c === "}" && st.braces.length && st.braces[st.braces.length - 1] === 0) {
    st.braces.pop();
    return readTemplatePart;
  }
  return readCode;
}

/** The string literals of a JavaScript source, comments aside: [{ text, line }]. */
export function stringsOf(source) {
  const st = { source, i: 0, line: 1, out: [], braces: [] };
  while (st.i < source.length) readerAt(st)(st);
  return st.out;
}

function colours(text) {
  const out = [];
  for (const m of text.matchAll(HEX)) out.push({ rule: "colour", text: "#" + m[2] });
  for (const m of text.matchAll(FUNCTION)) out.push({ rule: "colour", text: m[1] + "(" });
  for (const [, prop, value] of text.matchAll(DECLARATION)) {
    if (!PAINTED.test(prop)) continue;
    for (const word of value.toLowerCase().match(/[a-z]+/g) || []) if (NAMED.includes(word)) out.push({ rule: "colour", text: prop + ":" + word });
  }
  for (const m of text.matchAll(ATTRIBUTE)) if (NAMED.includes(m[2].toLowerCase())) out.push({ rule: "colour", text: m[1] + "=" + m[2] });
  return out;
}

function lengths(text) {
  // var(--sp-8) and the like name a token: what follows -- is a name, not a length.
  const bare = text.replace(/var\(--[\w-]+/g, "var(");
  return [...bare.matchAll(LENGTH)].filter((m) => Number(m[1]) !== 0).map((m) => ({ rule: "length", text: m[0] }));
}

function isFamily(prop, value) {
  if (prop === "font-family") return !FAMILY_OK.test(value);
  const generic = value.toLowerCase().split(/[\s,]+/).some((word) => GENERIC.includes(word));
  return generic || (prop === "font" && /['"]/.test(value));
}

function families(text) {
  return [...text.matchAll(FAMILY)].filter(([, prop, value]) => isFamily(prop, value)).map(([, prop, value]) => ({ rule: "font", text: prop + ":" + value.trim() }));
}

/** The findings in one string: [{ rule, text }]. */
export function findingsIn(text) {
  return [...colours(text), ...lengths(text), ...families(text)];
}

/** The findings in a source: [{ line, rule, text }]. */
export function findingsInSource(source) {
  const out = [];
  for (const { text, line } of stringsOf(source)) for (const f of findingsIn(text)) out.push({ line, ...f });
  return out;
}

function filesUnder(dir) {
  const out = [];
  for (const name of readdirSync(dir).sort()) {
    if (name === "node_modules") continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...filesUnder(path));
    else if (/\.(js|mjs)$/.test(name) && !/\.test\.mjs$/.test(name)) out.push(path);
  }
  return out;
}

function main() {
  const dir = process.argv[2] || fileURLToPath(new URL("../ui/", import.meta.url));
  let files;
  try {
    files = filesUnder(dir);
  } catch (error) {
    console.error("check-tokens: cannot read " + dir + ": " + error.message);
    process.exitCode = 2;
    return;
  }
  let findings = 0;
  for (const file of files) {
    for (const f of findingsInSource(readFileSync(file, "utf8"))) {
      findings += 1;
      console.log(relative(process.cwd(), file).split("\\").join("/") + ":" + f.line + ": " + f.rule + ": " + f.text);
    }
  }
  console.log("check-tokens: " + files.length + " files, " + findings + " findings");
  process.exitCode = findings ? 1 : 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
