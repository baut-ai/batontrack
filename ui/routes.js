// The tracker's pages over HTTP: read the request, call the tracker binding,
// answer a page or a 303. `handleUi(request, { client, viewer, ui })`: client
// is the tracker binding (client.js), viewer { email, level, actor, owner },
// ui the host's (host.js). The host gates who reaches this;
// the owner gate on every write is here, before any tracker call. Paths are
// under the host's base (`ui.chrome.base`); a host's own pages (its avatars,
// its extra nav entries) are the host's to answer before this.
import { linkCandidates, LINK_DIRS } from "./links.js";
import {
  planAccept, planAck, planChecklist, planComment, planCreate, planFields, planFlag, planLink, planMove, planReturn, planUnlink, readCreateValues, verdictOf,
} from "./forms.js";
import {
  fetchDesk, fetchIssue, fetchLinkRows, fetchOpenEpics, fetchProjects, fetchRoadmap, fetchSummaries, fetchView, fetchWholeView, resolveKeys, runSteps,
} from "./client.js";
import { loadMarks, uiHost } from "./host.js";
import { boardViewArgs, buildCounts, buildDesk, buildKanban, DONE_DAYS, readBoardFilters, readProject } from "./model.js";
import { renderTrackerError } from "./page.js";
import { renderShowcase } from "./showcase.js";
import { renderDeskPage } from "./desk.js";
import { renderBoardPage } from "./board.js";
import { renderRoadmapPage } from "./roadmap.js";
import { renderHistoryPage, renderIssuePage } from "./issue.js";
import { createDefaults, renderCreatePage } from "./create.js";
import { renderArchivePage, renderSearchPage } from "./archive.js";

const HTML = { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" };
const ISSUE_WRITES = {
  comment: planComment,
  flag: planFlag,
  move: planMove,
  accept: planAccept,
  return: planReturn,
  checklist: planChecklist,
  ack: planAck,
  unlink: planUnlink,
};
// What a verdict may carry back into a tracker page: anything else the host
// kept never reaches a render.
const VERDICT_KEYS = ["ok", "text", "rule", "done"];
const VALUE_KEYS = Object.keys(readCreateValues(new FormData()));

// A path segment as text, or null for a malformed percent-escape (a 404, not a URIError).
function decodeSegment(segment) {
  try {
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
}

// The posted form, or null for a body that is not one (answered 400 before any call).
async function readForm(request) {
  try {
    return await request.formData();
  } catch {
    return null;
  }
}

const issuePath = (ctx, key) => ctx.h.base + "/" + encodeURIComponent(key);
const page = (html, status = 200, headers = HTML) => new Response(html, { status, headers });
const redirect = (location) => new Response(null, { status: 303, headers: { location } });

function pick(source, keys) {
  const out = {};
  if (!source || typeof source !== "object") return out;
  for (const key of keys) if (Object.prototype.hasOwnProperty.call(source, key)) out[key] = source[key];
  return out;
}

// The route table, on the path under the base: [method, pattern, handler]; the first match wins.
const ROUTES = [
  ["GET", /^\/?$/, desk],
  ["GET", /^\/board$/, board],
  ["GET", /^\/roadmap$/, roadmapPage],
  ["GET", /^\/search$/, search],
  ["GET", /^\/design$/, design],
  ["GET", /^\/new$/, createForm],
  ["POST", /^\/new$/, create],
  ["GET", /^\/archive\/([^/]+)$/, archive],
  ["GET", /^\/([^/]+)\/history$/, history],
  ["POST", /^\/([^/]+)\/(comment|flag|move|accept|return|checklist|ack|fields|link|unlink)$/, issueWrite],
  ["GET", /^\/([^/]+)$/, issue],
];

/** Every page and form under the host's base; a 404 for any other path. */
export async function handleUi(request, { client, viewer = {}, ui = {} } = {}) {
  const url = new URL(request.url);
  const h = uiHost(ui, viewer);
  const ctx = { request, url, client, h, verdicts: h.verdicts };
  const path = url.pathname.startsWith(h.base) ? url.pathname.slice(h.base.length) : null;
  for (const [method, pattern, handler] of path === null ? [] : ROUTES) {
    const match = path.match(pattern);
    if (!match) continue;
    if (request.method !== method) continue;
    const key = match[1] ? decodeSegment(match[1]) : null;
    const refused = await refuseBefore(ctx, { method, segment: match[1], key, checkKey: handler !== archive });
    return refused || handler(ctx, key, match[2]);
  }
  return new Response("not found", { status: 404 });
}

// What a route answers before its handler, in order: an unreadable or unknown
// key (404), a write another site's page sent (403), a write from a level that
// has none (403), a body that is not a form (400). Null when the handler may
// run; a POST's form is then ctx.form.
async function refuseBefore(ctx, { method, segment, key, checkKey }) {
  const refuse = (status, text) => page(renderTrackerError(ctx.h, baseProps(ctx), text), status);
  if (segment && (key === null || (checkKey && !ctx.h.keyPattern.test(key)))) return refuse(404, "No issue " + (key ?? segment) + ".");
  if (method !== "POST") return null;
  if (isCrossSiteWrite(ctx.request, ctx.url)) return refuse(403, "A write from another site's page is refused.");
  if (!ctx.h.owner) return refuse(403, "This level writes nothing in the tracker.");
  ctx.form = await readForm(ctx.request);
  return ctx.form ? null : refuse(400, "The request carries no form.");
}

// A write the browser says another site's page sent. A sign-in cookie is
// attached to a cross-site form post, so the cookie's SameSite setting is not
// relied on: the browser sets Origin and Sec-Fetch-Site, and a page cannot
// forge either. A request with neither is not a browser page's form.
export function isCrossSiteWrite(request, url) {
  const origin = request.headers.get("origin");
  if (origin !== null && origin !== url.origin) return true;
  return request.headers.get("sec-fetch-site") === "cross-site";
}

// The props every tracker page takes, with the verdict a write left for it.
function baseProps(ctx) {
  const verdict = ctx.verdicts.read(ctx.request, ctx.url);
  return { verdict: verdict ? pick(verdict.tracker, VERDICT_KEYS) : null, rawVerdict: verdict };
}

// A rendered page, clearing the one-shot verdict cookie when it showed one.
function rendered(ctx, props, html, status = 200) {
  const headers = new Headers(HTML);
  const cleared = props.rawVerdict ? ctx.verdicts.clear() : null;
  if (cleared) headers.append("set-cookie", cleared);
  return page(html, status, headers);
}

// The showcase of the design tokens and components.
function design(ctx) {
  return page(renderShowcase({ base: ctx.h.base }));
}

async function desk(ctx) {
  const props = baseProps(ctx);
  const [deskRead, boardRead, { state, marksError }] = await Promise.all([
    fetchDesk(ctx.client, ctx.h.deskViews),
    fetchWholeView(ctx.client, { view: "board" }),
    loadMarks(ctx.h),
  ]);
  const live = { today: ctx.h.today(new Date().toISOString()), state };
  return rendered(ctx, props, renderDeskPage(ctx.h, props, {
    desk: deskRead.ok ? buildDesk(ctx.h, deskRead.data, live) : null,
    deskError: deskRead.ok ? null : deskRead.error,
    counts: boardRead.ok ? buildCounts(ctx.h, boardRead.data.items, live) : null,
    countsTruncated: boardRead.ok && boardRead.data.truncated ? { shown: boardRead.data.items.length, total: boardRead.data.total } : null,
    countsError: boardRead.ok ? null : boardRead.error,
    marksError,
  }));
}

// The board: the kanban (every open status, and Done of the last DONE_DAYS),
// or with ?view=list the table of the open issues the filters name.
async function board(ctx) {
  const props = baseProps(ctx);
  const filters = readBoardFilters(ctx.h, ctx.url.searchParams);
  const kanban = filters.view !== "list";
  const viewArgs = boardViewArgs(kanban ? { ...filters, status: null } : filters);
  const [rows, epics, done, { state, marksError }, projects] = await Promise.all([
    fetchView(ctx.client, viewArgs),
    fetchOpenEpics(ctx.client),
    kanban ? fetchView(ctx.client, { view: "done_recent", days: DONE_DAYS, ...(filters.project ? { project: filters.project } : {}) }) : null,
    loadMarks(ctx.h),
    fetchProjects(ctx.client),
  ]);
  return rendered(ctx, props, renderBoardPage(ctx.h, props, { ...boardData(filters, rows, epics, done), projects, state, marksError }));
}

// The board page's data from its three reads; a failed Done read leaves the column empty.
function boardData(filters, rows, epics, done) {
  if (!rows.ok) return { filters, error: rows.error };
  const doneRows = done && done.ok ? done.data.items : [];
  return {
    filters,
    rows: rows.data.items,
    total: rows.data.total,
    columns: filters.view === "list" ? null : buildKanban(rows.data.items, doneRows, filters),
    epics: epics.ok ? epics.data.items : [],
    doneDays: DONE_DAYS,
  };
}

// The Roadmap, unless the host turns it off: then no such page.
async function roadmapPage(ctx) {
  if (!ctx.h.roadmap) return new Response("not found", { status: 404 });
  const props = baseProps(ctx);
  const project = readProject(ctx.url.searchParams);
  const [result, projects] = await Promise.all([fetchRoadmap(ctx.client, project ? { project } : {}), fetchProjects(ctx.client)]);
  return rendered(ctx, props, renderRoadmapPage(ctx.h, props, { projects, project, ...(result.ok ? { roadmap: result.data } : { error: result.error }) }));
}

// A key, a legacy key, or text. A key that resolves opens its page; text searches.
async function search(ctx) {
  const props = baseProps(ctx);
  const query = String(ctx.url.searchParams.get("q") || "").trim();
  if (ctx.h.keyPattern.test(query)) {
    const resolved = await resolveKeys(ctx.client, [query]);
    const hit = resolved.ok ? resolved.data[query] : null;
    if (hit) return redirect(hit.archived ? ctx.h.base + "/archive/" + encodeURIComponent(hit.key) : issuePath(ctx, hit.key));
  }
  if (!query) return rendered(ctx, props, renderSearchPage(ctx.h, { ...props, query }, { query }));
  const result = await fetchView(ctx.client, { view: "search", text: query });
  return rendered(ctx, { ...props, query }, renderSearchPage(ctx.h, { ...props, query }, result.ok
    ? { query, rows: result.data.items, total: result.data.total, archived: result.data.archived || [] }
    : { query, error: result.error }));
}

async function createForm(ctx) {
  const props = baseProps(ctx);
  if (!ctx.h.owner) return rendered(ctx, props, renderTrackerError(ctx.h, props, "Creating is the owner's."), 403);
  const [epics, projects] = await Promise.all([fetchOpenEpics(ctx.client), fetchProjects(ctx.client)]);
  const posted = props.rawVerdict ? pick(props.rawVerdict.values, VALUE_KEYS) : null;
  const values = posted && Object.keys(posted).length ? posted : { ...createDefaults(ctx.h), epic: String(ctx.url.searchParams.get("epic") || "") };
  return rendered(ctx, props, renderCreatePage(ctx.h, props, {
    values,
    epics: epics.ok ? epics.data.items : [],
    epicsError: epics.ok ? null : epics.error,
    projects,
  }));
}

async function create(ctx) {
  const values = readCreateValues(ctx.form);
  const plan = planCreate(values);
  const outcome = plan.invalid ? plan : await runSteps(ctx.client, plan.steps);
  const verdict = verdictOf("create", outcome);
  if (outcome.ok) return ctx.verdicts.redirect({ tracker: verdict }, {}, issuePath(ctx, outcome.last.key));
  return ctx.verdicts.redirect({ tracker: verdict, values }, {}, ctx.h.base + "/new");
}

// The issue as the tracker answers it, or the response that replaces the page:
// the canonical address for a legacy key or an archived issue, a 404 for an unknown key.
async function canonicalIssue(ctx, props, key, { archivedPage }) {
  const read = await fetchIssue(ctx.client, key);
  if (!read.ok) {
    const status = read.refusal ? 404 : 502;
    return { response: rendered(ctx, props, renderTrackerError(ctx.h, props, read.error), status) };
  }
  const found = read.data;
  if (found.archived && !archivedPage) return { response: redirect(ctx.h.base + "/archive/" + encodeURIComponent(found.key)) };
  if (!found.archived && (archivedPage || found.key !== key)) return { response: redirect(issuePath(ctx, found.key)) };
  return { issue: found };
}

async function issue(ctx, key) {
  const props = baseProps(ctx);
  const got = await canonicalIssue(ctx, props, key, { archivedPage: false });
  if (got.response) return got.response;
  const found = got.issue;
  const linkKeys = [...(found.blocks || []), ...(found.blocked_by || [])].map((l) => l.key);
  const [children, linked, linkSearch, { state, marksError }] = await Promise.all([
    found.kind === "epic" ? fetchWholeView(ctx.client, { view: "epic_children", epic: found.key }) : null,
    fetchSummaries(ctx.client, [found.epic, ...linkKeys]),
    searchLinks(ctx, found),
    found.kind === "task" && found.status !== "Done" ? loadMarks(ctx.h) : { state: null },
  ]);
  return rendered(ctx, props, renderIssuePage(ctx.h, props, {
    issue: found,
    state,
    marksError,
    linked,
    epicName: found.epic && linked[found.epic] ? linked[found.epic].summary : "",
    linkSearch,
    ...childrenData(children),
  }));
}

// The Add link search of a task's page, from ?link_q=&link_dir=: what was
// typed, the direction, and the ranked candidates or the read's error. Null
// when nothing was asked, or for a viewer, who has no form.
async function searchLinks(ctx, found) {
  const query = String(ctx.url.searchParams.get("link_q") || "").trim();
  const dir = LINK_DIRS.includes(ctx.url.searchParams.get("link_dir")) ? ctx.url.searchParams.get("link_dir") : "blocks";
  if (!ctx.h.owner || found.kind !== "task" || !query) return null;
  const rows = await fetchLinkRows(ctx.client, query);
  if (!rows.ok) return { query, dir, error: rows.error };
  return { query, dir, ...linkCandidates(found, query, rows.data) };
}

// An epic's children read as the page takes it; nothing for a task.
function childrenData(read) {
  if (!read) return {};
  if (!read.ok) return { children: [], childrenError: read.error };
  return { children: read.data.items, childrenTruncated: Boolean(read.data.truncated) };
}

async function archive(ctx, key) {
  const props = baseProps(ctx);
  if (!ctx.h.keyPattern.test(key)) return rendered(ctx, props, renderTrackerError(ctx.h, props, "No issue " + key + "."), 404);
  const got = await canonicalIssue(ctx, props, key, { archivedPage: true });
  if (got.response) return got.response;
  return rendered(ctx, props, renderArchivePage(ctx.h, props, { issue: got.issue }));
}

async function history(ctx, key) {
  const props = baseProps(ctx);
  const cursor = ctx.url.searchParams.get("cursor");
  const read = await fetchView(ctx.client, { view: "events", key, ...(cursor ? { cursor } : {}) });
  return rendered(ctx, props, renderHistoryPage(ctx.h, props, read.ok
    ? { key, events: read.data.items, total: read.data.total, next: read.data.cursor }
    : { key, error: read.error }));
}

// One issue form: its plan, run until the first refusal, the verdict back on the issue.
async function issueWrite(ctx, key, name) {
  const form = ctx.form;
  let plan;
  if (name === "fields") {
    const current = await fetchIssue(ctx.client, key);
    plan = current.ok ? planFields(current.data, form, { actors: ctx.h.actors() }) : { invalid: current.error };
  } else if (name === "link") {
    // The picked key is resolved first: only a key the tracker holds live is linked.
    const other = String(form.get("other") ?? "").trim();
    const resolved = other ? await resolveKeys(ctx.client, [other]) : { ok: true, data: {} };
    plan = resolved.ok ? planLink(key, form, resolved.data[other] || null) : { invalid: resolved.error };
  } else {
    plan = ISSUE_WRITES[name](key, form);
  }
  const outcome = plan.invalid ? plan : await runSteps(ctx.client, plan.steps);
  return ctx.verdicts.redirect({ tracker: verdictOf(name, outcome) }, {}, issuePath(ctx, key));
}
