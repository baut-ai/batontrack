// handleUi with a fake host and a fake binding: the pages answer under the
// host's base, a viewer writes nothing, an owner's write runs its plan and
// answers 303, a host's marks show where they are drawn and a failed load is
// a note, never "none".
import assert from "node:assert/strict";
import test from "node:test";

import { createTracker, definePolicy } from "../index.js";
import { FakeD1 } from "../testing.js";
import { ownerMethods } from "../worker.js";
import { handleUi } from "./index.js";

const ROW = { key: "t1", kind: "task", summary: "First", status: "Selected", priority: "High", assignee: "ann", labels: [], blocked_by_open: 0 };

function fakeClient() {
  const calls = [];
  return {
    calls,
    query: async (args) => ({ items: args.view === "epics" ? [] : [ROW], total: 1, cursor: null }),
    get: async (key) => (key === "t1" ? { ...ROW, comments: { items: [] }, events: [], checklist: [], blocks: [], blocked_by: [], moves: [] } : { error: { rule: "K1", text: "No issue " + key + "." } }),
    comment: async (args) => { calls.push(["comment", args]); return { id: 1 }; },
  };
}

const ui = (load = async () => "state") => ({
  marks: {
    kinds: [{ id: "go", label: "Go now", tone: "go", column: "Go", first: true }],
    load,
    of: () => ({ kind: "go" }),
    tags: () => [{ kind: "go", title: "a host's tag" }],
    cells: () => new Map([["ann", { n: 1 }]]),
    bar: () => '<div class="hostbar"></div>',
  },
  chrome: { base: "/t", actors: () => ["ann", "bob"], deskViews: { blocking: { view: "b" }, flagged: { view: "f" }, reviews: { view: "r" } } },
});

const viewer = (owner) => ({ email: "a@example.com", level: owner ? "owner" : "viewer", actor: "ann", owner });
const call = (path, { owner = false, method = "GET", body, client = fakeClient(), load } = {}) =>
  handleUi(new Request("https://x.test" + path, { method, body }), { client, viewer: viewer(owner), ui: ui(load) });

test("the desk and the board draw under the base, the host's marks where the pages draw them", async () => {
  const desk = await (await call("/t")).text();
  assert.match(desk, /<div class="row go">.*<span class="badge go">Go now<\/span>/s);
  assert.match(desk, /<th>Go<\/th>/);
  assert.match(desk, /<span class="go-n">1<\/span>/);
  const board = await (await call("/t/board")).text();
  assert.match(board, /<div class="card go">/);
  assert.match(board, /href="\/t\/board\?view=list"/);
});

test("a failed load is a note, never an empty mark", async () => {
  const html = await (await call("/t/board", { load: async () => { throw new Error("down"); } })).text();
  assert.match(html, /Marks unknown: down/);
  assert.doesNotMatch(html, /card go/);
});

test("the issue page carries the host's bar; an unknown path or key is a 404", async () => {
  assert.match(await (await call("/t/t1")).text(), /<div class="hostbar"><\/div>/);
  assert.equal((await call("/t/t2")).status, 404);
  assert.equal((await call("/elsewhere")).status, 404);
});

test("a viewer's write is refused before any call; an owner's runs its plan and answers 303 to the issue", async () => {
  const client = fakeClient();
  const form = () => new URLSearchParams([["body", "Hello"]]);
  assert.equal((await call("/t/t1/comment", { method: "POST", body: form(), client })).status, 403);
  assert.deepEqual(client.calls, []);
  const res = await call("/t/t1/comment", { owner: true, method: "POST", body: form(), client });
  assert.equal(res.status, 303);
  assert.equal(res.headers.get("location"), "/t/t1");
  assert.deepEqual(client.calls, [["comment", { key: "t1", body: "Hello" }]]);
});

test("a host that gives nothing (ui: {}) gets every page, nothing throws", async () => {
  const client = fakeClient();
  const bare = (path, init = {}) => handleUi(new Request("https://x.test" + path, init), { client, viewer: { owner: true }, ui: {} });
  for (const path of ["/", "/board", "/board?view=list", "/search?q=First", "/design", "/new", "/t1", "/t1/history", "/archive/t9"]) {
    const res = await bare(path);
    assert.ok(res.status < 500, path + " answered " + res.status);
  }
  const res = await bare("/t1/comment", { method: "POST", body: new URLSearchParams([["body", "Hi"]]) });
  assert.equal(res.status, 303);
  assert.equal(res.headers.get("location"), "/t1");
});

test("the issue page notes a failed marks load", async () => {
  assert.match(await (await call("/t/t1", { load: async () => { throw new Error("down"); } })).text(), /Marks unknown: down/);
});

const ROADMAP = {
  epics: [{
    key: "e3", keys: ["e1", "e2", "e3"], summary: "Spring", status: "In Progress", progress: { done: 1, cancelled: 1, total: 3, share: 0.5 },
    items: [
      { key: "t1", summary: "Dig", status: "Done", resolution: "done", state: "done", assignee: "ann", reviewer: "bob", blockers_cut: false, next: null, blockers: [] },
      { key: "t2", summary: "Seed", status: "Done", resolution: "cancelled", state: "cancelled", assignee: "ann", reviewer: "bob", blockers_cut: false, next: null, blockers: [] },
      { key: "t3", summary: "Water <now>", status: "QA", resolution: null, state: "in-acceptance", assignee: "ann", reviewer: "bob", blockers_cut: true,
        next: { actor: "bob", key: "t4", as: "reviewer" }, blockers: [{ key: "t4", summary: "Pump", status: "QA", assignee: "ann", reviewer: "bob", blocked_by: [] }] },
    ],
  }],
  completed: [{ key: "e5", keys: ["e5"], summary: "Winter", status: "Done", progress: { done: 1, cancelled: 0, total: 1, share: 1 },
    items: [{ key: "t6", summary: "Rest", status: "Done", resolution: "done", state: "done", assignee: "bob", reviewer: "ann", blockers_cut: false, next: null, blockers: [] }] }],
};

const roadmapCall = (path, { on = undefined, owner = false, client = { ...fakeClient(), roadmap: async () => ROADMAP } } = {}) => {
  const host = ui();
  if (on !== undefined) host.chrome = { ...host.chrome, roadmap: on };
  return handleUi(new Request("https://x.test" + path), { client, viewer: viewer(owner), ui: host });
};

test("the Roadmap: in the nav and at /roadmap by default, for a viewer as for an owner; a host that sets it false has no such page", async () => {
  for (const owner of [false, true]) {
    const res = await roadmapCall("/t/roadmap", { owner });
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.match(html, /<a href="\/t\/roadmap" aria-current="page">Roadmap<\/a>/);
    assert.match(html, /e1 → e2 → e3/);
    assert.match(html, /<span class="badge s-cancelled">Cancelled<\/span>/);
    assert.match(html, /<span class="badge s-in-review">In acceptance<\/span>/);
    assert.match(html, /Water &lt;now&gt;/);
    assert.match(html, /on<\/span> <a class="key" href="\/t\/t4">t4<\/a> <span class="dim">to accept<\/span>/);
    assert.match(html, /and more/);
    assert.match(html, /1 of 2 done · 1 cancelled/);
    assert.match(html, /<details class="fold"><summary>Completed <span class="count">1<\/span>/);
  }
  const desk = await (await roadmapCall("/t")).text();
  assert.match(desk, /href="\/t\/roadmap">Roadmap<\/a>/);
  const off = await roadmapCall("/t/roadmap", { on: false });
  assert.equal(off.status, 404);
  assert.doesNotMatch(await (await roadmapCall("/t", { on: false })).text(), /Roadmap/);
});

test("the Roadmap empty, and unavailable: says which", async () => {
  const empty = await (await roadmapCall("/t/roadmap", { client: { ...fakeClient(), roadmap: async () => ({ epics: [], completed: [] }) } })).text();
  assert.match(empty, /No epic has a task on the roadmap yet\./);
  const failed = await (await roadmapCall("/t/roadmap", { client: { ...fakeClient(), roadmap: async () => { throw new Error("down"); } } })).text();
  assert.match(failed, /Roadmap unavailable: the tracker is unavailable: down/);
});

test("the Roadmap: a next link nobody is assigned reads unassigned", async () => {
  const lone = { ...ROADMAP.epics[0], items: [{ ...ROADMAP.epics[0].items[2], next: { actor: null, key: "t4", as: "assignee" } }] };
  const client = { ...fakeClient(), roadmap: async () => ({ epics: [lone], completed: [] }) };
  const html = await (await roadmapCall("/t/roadmap", { client })).text();
  assert.match(html, /<td><span class="dim">unassigned<\/span> <span class="dim">on<\/span> <a class="key" href="\/t\/t4">t4<\/a><\/td>/);
});

// The pages over a tracker with two projects, an epic in each and one in none.
async function projectPages({ projects = true } = {}) {
  const t = createTracker({ db: new FakeD1(), policy: definePolicy({ api: "1.0", actors: () => ({ type: "human", level: "owner" }) }) });
  if (projects) {
    await t.orgCreate("ann", { id: "garden", name: "Garden <1>" });
    for (const [id, name] of [["beds", "Beds"], ["fence", "Fence"]]) await t.projectCreate("ann", { org: "garden", id, name });
    await t.projectCreate("ann", { org: "garden", id: "old", name: "Old", status: "closed" });
  }
  for (const project of projects ? ["beds", "fence", undefined] : [undefined]) {
    const { key } = await t.epicCreate("ann", { summary: "Epic of " + (project ?? "none"), priority: "High", ...(project ? { project } : {}) });
    await t.create("ann", { epic: key, summary: "Task of " + (project ?? "none"), priority: "Low", assignee: "ann", reviewer: "bob" });
  }
  const client = ownerMethods("ann")(t);
  const ask = (path, init) => handleUi(new Request("https://x.test" + path, init), { client, viewer: viewer(true), ui: { chrome: { base: "/t", actors: () => ["ann", "bob"] } } });
  return { t, ask, html: async (path) => (await ask(path)).text() };
}

test("the project switcher: on the board it narrows cards and the epic filter, drops the epic, and offers no closed project", async () => {
  const { html } = await projectPages();
  const all = await html("/t/board?epic=e2");
  assert.match(all, /href="\/t\/board\?project=beds">Garden &lt;1&gt; · Beds<\/a>/);
  assert.doesNotMatch(all, /project=old/);
  const beds = await html("/t/board?project=beds");
  assert.match(beds, /Task of beds/);
  assert.doesNotMatch(beds, /Task of (fence|none)|e2 · Epic/);
  assert.match(beds, /href="\/t\/board\?view=list&amp;project=beds"/);
  assert.match(await html("/t/board?project=nope"), /Board unavailable: No project nope\./);
});

test("the roadmap takes a project; an issue names its own", async () => {
  const { html } = await projectPages();
  assert.match(await html("/t/roadmap?project=beds"), /href="\/t\/roadmap\?project=fence"/);
  assert.match(await html("/t/t1"), /<dt>Project<\/dt><dd><a href="\/t\/board\?project=beds">beds<\/a>/);
});

test("the create form gives an epic its project", async () => {
  const { t, ask, html } = await projectPages();
  assert.match(await html("/t/new"), /<select name="project">/);
  const body = new URLSearchParams({ kind: "epic", summary: "New", priority: "High", project: "fence" });
  assert.equal((await ask("/t/new", { method: "POST", body })).headers.get("location"), "/t/e4");
  assert.equal((await t.get("ann", { key: "e4" })).project, "fence");
});

test("without a project the pages show no switcher and no field", async () => {
  const { html } = await projectPages({ projects: false });
  for (const path of ["/t/board", "/t/roadmap", "/t/new", "/t/t1"]) assert.doesNotMatch(await html(path), /[Pp]roject/, path);
});
