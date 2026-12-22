// What a host hands the tracker's pages, and the one
// object the pages read it through, `h`: the viewer, the actors, the labels,
// the time zone, the marks and the chrome. The pages name no host: whatever
// differs between hosts comes from here.
//
// ui: {
//   marks: { kinds, load(), of(row, state, today), tags(row, state),
//            cells(kind, rows, state, today), bar(row, state, h) },
//   avatar(id),           a URL, or null for a letter
//   chrome: { base, back, head, css, script, timeZone, actors(), actorParam,
//             labels: { names(), fitsKind(label, kind), byHand(label) },
//             legacyKey, keyPattern, text, today(now),
//             deskViews: { blocking, flagged, reviews },  each a view's arguments, or none for an empty list
//             nav: [{ id, path, title }],                  after Desk, Board and Roadmap
//             roadmap,                                     false hides the Roadmap page and its nav entry; on otherwise
//             verdicts: { read(request, url), redirect(verdict, params, location), clear() } },
// }
// Everything is optional: a missing part reads as its default here, so
// `uiHost({}, {})` draws every page, the Roadmap's too, with no marks, no extra nav, no verdicts.
// viewer: { email, level, actor, owner, account }: account, the address of the viewer's account page.
import { escapeHtml } from "./escape.js";

const NO_MARKS = {
  kinds: [],
  load: async () => null,
  of: () => null,
  tags: () => [],
  cells: () => new Map(),
  bar: () => "",
};

const TEXT = {
  searchLabel: "Key or text",
  searchPlaceholder: "Search a key or text",
  searchHint: "Search by a key or words of a summary.",
  archived: "Archived, read-only.",
  createNote: "The tracker checks every rule and names the one a refusal comes from.",
  byActor: "By assignee",
  actor: "Assignee",
  unknownMarks: "Marks unknown",
  countsWithoutMarks: "Counted without marks",
  noRoadmap: "No epic has a task on the roadmap yet.",
};

const REVIEW_STATUSES = ["In Review", "QA"];

/** "YYYY-MM-DD HH:MM" of a stored UTC time in `timeZone`; "" for none or an unreadable one. */
export function formatTime(iso, timeZone = "UTC") {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false,
  }).formatToParts(date);
  const get = (type) => parts.find((p) => p.type === type)?.value || "";
  return get("year") + "-" + get("month") + "-" + get("day") + " " + get("hour") + ":" + get("minute");
}

// The host's labels with their defaults: every label by hand, any kind.
function labelsOf(labels = {}) {
  return {
    labelNames: () => (labels.names ? labels.names() : []),
    fitsKind: (label, kind) => (labels.fitsKind ? labels.fitsKind(label, kind) : true),
    byHand: (label) => (labels.byHand ? labels.byHand(label) : true),
  };
}

// The chrome's settings with their defaults.
function settingsOf(chrome) {
  return {
    base: chrome.base || "",
    timeZone: chrome.timeZone || "UTC",
    actorParam: chrome.actorParam || "assignee",
    keyPattern: chrome.keyPattern || /^[te]\d+$/i,
    actors: chrome.actors || (() => []),
    today: chrome.today || ((now) => String(now).slice(0, 10)),
    deskViews: chrome.deskViews || {},
    nav: chrome.nav || [],
    roadmap: chrome.roadmap !== false,
    verdicts: { ...NO_VERDICTS, ...(chrome.verdicts || {}) },
  };
}

// Without a verdict store a write's verdict is not kept: a plain 303.
const NO_VERDICTS = {
  read: () => null,
  redirect: (_verdict, _params, location) => new Response(null, { status: 303, headers: { location } }),
  clear: () => null,
};

/** The host's marks state, or the reason it could not be read: never "none". */
export async function loadMarks(h) {
  try {
    return { state: await h.marks.load(), marksError: null };
  } catch (error) {
    return { state: null, marksError: error.message };
  }
}

/** The pages' view of a host's `ui` and the viewer. */
export function uiHost(ui = {}, viewer = {}) {
  const chrome = ui.chrome || {};
  const marks = { ...NO_MARKS, ...(ui.marks || {}) };
  const { base, timeZone, actorParam, keyPattern, actors, today, deskViews, nav, roadmap, verdicts } = settingsOf(chrome);
  const me = viewer.actor || null;
  const avatar = ui.avatar || (() => null);
  return {
    base,
    chrome,
    marks,
    viewer,
    me,
    owner: Boolean(viewer.owner),
    text: { ...TEXT, ...(chrome.text || {}) },
    actors,
    actorParam,
    deskViews,
    nav,
    roadmap,
    verdicts,
    ...labelsOf(chrome.labels),
    isLegacyKey: (key) => Boolean(chrome.legacyKey && chrome.legacyKey.test(String(key))),
    keyPattern,
    today,
    avatarUrl: (id) => avatar(id),
    kind: (id) => marks.kinds.find((k) => k.id === id) || { id, label: id, tone: id },
    /** A stored time in the host's zone, escaped. */
    when: (iso) => escapeHtml(formatTime(iso, timeZone) || iso || ""),
    time: (iso) => formatTime(iso, timeZone),
    /** Whether an issue with `reviewer` in `status` waits on the viewer. */
    isYourTurn: (reviewer, status) => Boolean(me) && reviewer === me && REVIEW_STATUSES.includes(status),
    href: (path) => base + path,
    issueHref: (key) => escapeHtml(base + "/" + encodeURIComponent(key)),
  };
}
