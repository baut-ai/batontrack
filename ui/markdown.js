// The tracker pages' Markdown renderer: descriptions and comments, whoever
// wrote them, are untrusted input. Pure. Every character is escaped first and the
// few constructs below are recognised on the escaped text, so raw HTML, an
// image or a link with any scheme but http, https and mailto stays text.
//
// Blocks: paragraphs (a single newline is a line break), headings shown as
// h4-h6, bullet and numbered lists (a task-list line keeps its "[ ]" as text),
// fenced code. Inline: code, strong, emphasis, links, bare URLs.
import { escapeHtml } from "./escape.js";

const REL = 'rel="noopener noreferrer nofollow"';
const SAFE_HREF = /^(https?:\/\/|mailto:)/i;
// Placeholders for the finished pieces of a line: \u0000 is stripped from the
// input first, so no input can forge one.
const HOLE = /\u0000(\d+)\u0000/g;
const HOLE_MARK = "\u0000";
// An address never runs into a placeholder: one restored inside an href would
// put a finished tag, quotes and all, into the attribute.
const ESCAPED_STOP = "(?:(?!&lt;|&gt;|&quot;|&#39;)[^\\s\\u0000])";
const BARE_URL = new RegExp("https?:\\/\\/" + ESCAPED_STOP + "+", "g");

function anchor(href, text) {
  return '<a href="' + href + '" ' + REL + ">" + text + "</a>";
}

// A bare URL ends before trailing punctuation a sentence puts after it.
function bareUrl(match) {
  const tail = match.match(/[.,;:!?)]+$/);
  const url = tail ? match.slice(0, -tail[0].length) : match;
  return { url, rest: tail ? tail[0] : "" };
}

function emphasis(s) {
  return s
    .replace(/(^|[^*\w])\*([^*\s](?:[^*]*?[^*\s])?)\*(?![*\w])/g, "$1<em>$2</em>")
    .replace(/(^|[^_\w])_([^_\s](?:[^_]*?[^_\s])?)_(?![_\w])/g, "$1<em>$2</em>");
}

/** One line of escaped text as inline markup. */
export function renderInline(escaped) {
  const holes = [];
  const hold = (html) => "\u0000" + (holes.push(html) - 1) + "\u0000";
  let s = escaped.replace(/`([^`]+)`/g, (_, code) => hold("<code>" + code + "</code>"));
  // An image is text: held whole so the link rule below does not take its tail.
  s = s.replace(/!\[[^\]]*\]\([^)\s]*\)/g, (image) => hold(image));
  s = s.replace(/\[([^\]]+)\]\(([^)\s\u0000]+)\)/g, (whole, text, href) =>
    hold(SAFE_HREF.test(href) ? anchor(href, text) : whole));
  s = s.replace(BARE_URL, (match) => {
    const { url, rest } = bareUrl(match);
    return hold(anchor(url, url)) + rest;
  });
  // Strong is held whole with its emphasis inside, so the two always nest.
  s = s.replace(/\*\*(?=\S)(.+?)(?<=\S)\*\*/g, (_, inner) => hold("<strong>" + emphasis(inner) + "</strong>"));
  s = emphasis(s);
  // A hole can sit inside another (code inside a link's text): restore until none is left.
  while (s.includes(HOLE_MARK)) s = s.replace(HOLE, (_, i) => holes[Number(i)]);
  return s;
}

const HEADING = /^(#{1,6})\s+(.*)$/;
const ITEM = /^\s*([-*+]|\d+[.)])\s+(.*)$/;
const FENCE = /^\s*```/;

function headingTag(hashes) {
  return "h" + Math.min(6, hashes.length + 3);
}

// Fenced code: the lines up to the closing fence (or the end), escaped, as is.
function readFence(lines, start) {
  let end = start + 1;
  while (end < lines.length && !FENCE.test(lines[end])) end += 1;
  const body = lines.slice(start + 1, end).map(escapeHtml).join("\n");
  return { html: "<pre><code>" + body + "</code></pre>", next: end + 1 };
}

// A run of list items; the first item's marker decides bullet or numbered.
function readList(lines, start) {
  const ordered = /\d/.test(lines[start].match(ITEM)[1]);
  const items = [];
  let i = start;
  for (; i < lines.length && ITEM.test(lines[i]); i += 1) {
    items.push("<li>" + renderInline(escapeHtml(lines[i].match(ITEM)[2])) + "</li>");
  }
  const tag = ordered ? "ol" : "ul";
  return { html: "<" + tag + ">" + items.join("") + "</" + tag + ">", next: i };
}

function startsBlock(line) {
  return !line.trim() || HEADING.test(line) || ITEM.test(line) || FENCE.test(line);
}

function readParagraph(lines, start) {
  let i = start;
  const parts = [];
  for (; i < lines.length && (i === start || !startsBlock(lines[i])); i += 1) {
    parts.push(renderInline(escapeHtml(lines[i].trim())));
  }
  return { html: "<p>" + parts.join("<br>") + "</p>", next: i };
}

function readBlock(lines, i) {
  const line = lines[i];
  if (FENCE.test(line)) return readFence(lines, i);
  const heading = line.match(HEADING);
  if (heading) {
    const tag = headingTag(heading[1]);
    return { html: "<" + tag + ">" + renderInline(escapeHtml(heading[2].trim())) + "</" + tag + ">", next: i + 1 };
  }
  if (ITEM.test(line)) return readList(lines, i);
  return readParagraph(lines, i);
}

/** Markdown text to HTML that holds no markup of the input's own. */
export function renderMarkdown(text) {
  const lines = String(text ?? "").replace(/\u0000/g, "").replace(/\r\n?/g, "\n").split("\n");
  const out = [];
  let i = 0;
  while (i < lines.length) {
    if (!lines[i].trim()) {
      i += 1;
      continue;
    }
    const block = readBlock(lines, i);
    out.push(block.html);
    i = block.next;
  }
  return out.join("");
}
