// The tracker pages' calls over a tracker binding (a service binding to the
// tracker's Worker, or any object with its methods: get, query, board,
// resolve, done and the writes), and the shaping of their answers, nothing
// else. No rendering, no HTTP status codes, no SQL.
//
// Every call answers { ok: true, data } or { ok: false, error, refusal? }.
// A refused write comes back as { error: { rule, name, text } } instead of a
// thrown exception (an exception crosses a service binding as its message
// alone); that object is `refusal` here, and its text is shown unchanged.
//
// A write is called only for an owner: the gate runs before anything here.

// The largest page a view gives, and how many pages one read follows.
export const PAGE_LIMIT = 200;
const MAX_PAGES = 10;

async function call(tracker, method, ...args) {
  if (!tracker) return { ok: false, error: "the TRACKER binding is missing" };
  try {
    const data = await tracker[method](...args);
    if (data && typeof data === "object" && data.error) {
      const refusal = typeof data.error === "object" ? data.error : { text: String(data.error) };
      return { ok: false, refusal, error: refusal.text };
    }
    return { ok: true, data };
  } catch (error) {
    return { ok: false, error: "the tracker is unavailable: " + error.message };
  }
}

/** One issue, live or archived, with the caller's moves (task_get with moves). */
export const fetchIssue = (tracker, key) => call(tracker, "get", key);

/** One page of a named view. */
export const fetchView = (tracker, args) => call(tracker, "query", { limit: PAGE_LIMIT, ...args });

/**
 * Every page of a named view, up to MAX_PAGES: { ok, data: { total, items,
 * truncated } }. Past the cap `truncated` is true and the caller says so: a
 * count drawn from a cut list must never read as the whole.
 */
export async function fetchWholeView(tracker, args) {
  const items = [];
  let cursor = null;
  let total = 0;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const result = await fetchView(tracker, { ...args, ...(cursor ? { cursor } : {}) });
    if (!result.ok) return result;
    items.push(...result.data.items);
    total = result.data.total;
    cursor = result.data.cursor;
    if (!cursor) break;
  }
  return { ok: true, data: { total, items, truncated: Boolean(cursor) } };
}

const NO_VIEW = { ok: true, data: { items: [] } };

/** The desk's three views, each the view's arguments or none for an empty list: { blocking, flagged, reviews }. */
export async function fetchDesk(tracker, views = {}) {
  const read = (args) => (args ? fetchView(tracker, args) : NO_VIEW);
  const [blocking, flagged, reviews] = await Promise.all([read(views.blocking), read(views.flagged), read(views.reviews)]);
  const failed = [blocking, flagged, reviews].find((r) => !r.ok);
  if (failed) return failed;
  return { ok: true, data: { blocking: blocking.data.items, flagged: flagged.data.items, reviews: reviews.data.items } };
}

/** Open epics, for the create form's picker and the board's filter. */
export const fetchOpenEpics = (tracker) => fetchWholeView(tracker, { view: "epics", status: "Selected" });

/** Every open issue in the Issue shape: the dependency board's input. */
export const fetchBoard = (tracker) => call(tracker, "board");

/** The roadmap: { epics, completed }. */
export const fetchRoadmap = (tracker, args = {}) => call(tracker, "roadmap", args);

/**
 * The projects, as [{ id, name, org, status }] by organization, `org` its
 * name: what the switcher and the create form offer. Empty when the tracker
 * has none, and when they cannot be read: the pages then draw no switcher.
 */
export async function fetchProjects(tracker) {
  const read = await call(tracker, "projects");
  if (!read.ok) return [];
  return ((read.data && read.data.organizations) || []).flatMap((o) => o.projects.map((p) => ({ id: p.id, name: p.name, org: o.name, status: p.status })));
}

/** What each key resolves to: { "<input>": { key, status, archived } | null }. */
export const resolveKeys = (tracker, keys) => call(tracker, "resolve", keys);

/** Every task closed in [since, until), live and archived (the binding's done). */
export const fetchDone = (tracker, window) => call(tracker, "done", window);

/**
 * The rows the Add link search ranks (links.js): every open
 * issue (view board) and the view search's matches for `text`, in one list.
 * A failed read is the search's error, never an empty result.
 */
export async function fetchLinkRows(tracker, text) {
  const [open, found] = await Promise.all([fetchWholeView(tracker, { view: "board" }), fetchView(tracker, { view: "search", text })]);
  const failed = [open, found].find((r) => !r.ok);
  if (failed) return failed;
  return { ok: true, data: [...open.data.items, ...found.data.items] };
}

// How many epics a list may name that the epics view does not hold
// (archived ones), each read on its own.
const ARCHIVED_EPIC_READS = 10;

/**
 * The titles of the epics a list names, as { "<key as stored>": summary },
 * for keys and legacy keys alike: one read of the epics view, which carries
 * each live epic's key and legacy key, then task_get for a key it does not
 * hold (an archived epic). A key that reads nothing is left out.
 */
export async function fetchEpicTitles(tracker, keys) {
  const wanted = [...new Set((keys || []).filter(Boolean).map(String))];
  if (!wanted.length) return { ok: true, data: {} };
  const epics = await fetchWholeView(tracker, { view: "epics" });
  if (!epics.ok) return epics;
  const byKey = new Map();
  for (const epic of epics.data.items) {
    byKey.set(epic.key.toLowerCase(), epic.summary);
    if (epic.legacy_key) byKey.set(epic.legacy_key.toLowerCase(), epic.summary);
  }
  const titles = {};
  const rest = [];
  for (const key of wanted) {
    const summary = byKey.get(key.toLowerCase());
    if (summary) titles[key] = summary;
    else rest.push(key);
  }
  const reads = await Promise.all(rest.slice(0, ARCHIVED_EPIC_READS).map((key) => fetchIssue(tracker, key)));
  reads.forEach((read, i) => {
    if (read.ok && read.data.summary) titles[rest[i]] = read.data.summary;
  });
  return { ok: true, data: titles };
}

// The binding's write methods by the step names forms.js plans in.
const WRITE_METHODS = {
  comment: "comment",
  update: "update",
  epicUpdate: "epicUpdate",
  reviewerSet: "reviewerSet",
  descriptionSet: "descriptionSet",
  transition: "transition",
  checklistSet: "checklistSet",
  ack: "ack",
  create: "create",
  epicCreate: "epicCreate",
  linkSet: "linkSet",
  linkRemove: "linkRemove",
};

/**
 * A planned write: its steps in order, stopping at the first that fails, so a
 * refused comment never lets the flag clear or the move behind it run.
 * Answers { ok, done: [step names], failed?: step name, error?, refusal?, last }.
 */
export async function runSteps(tracker, steps) {
  const done = [];
  let last = null;
  for (const step of steps) {
    const method = WRITE_METHODS[step.call];
    if (!method) return { ok: false, done, failed: step.call, error: "no tracker write named " + step.call };
    const result = await call(tracker, method, step.args);
    if (!result.ok) return { ok: false, done, failed: step.call, error: result.error, refusal: result.refusal || null };
    done.push(step.call);
    last = result.data;
  }
  return { ok: true, done, last };
}

/**
 * Summary and status of each key, for the issue page's link cards and its
 * epic chip: { key: { summary, status } }. At most `limit` reads; a key that
 * fails to read is left out and its card shows the link's own status.
 */
export async function fetchSummaries(tracker, keys, limit = 20) {
  const unique = [...new Set(keys.filter(Boolean))].slice(0, limit);
  const reads = await Promise.all(unique.map((key) => fetchIssue(tracker, key)));
  const out = {};
  reads.forEach((read, i) => {
    if (read.ok) out[unique[i]] = { summary: read.data.summary, status: read.data.status };
  });
  return out;
}
