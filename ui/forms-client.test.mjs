// The write plans and the client over a binding, on their own: the host's
// actors bound the reviewer, a refusal crosses as data, a plan stops at the
// first refused step.
import assert from "node:assert/strict";
import test from "node:test";

import { fetchDesk, fetchIssue, planFields, runSteps } from "./index.js";

const form = (pairs) => new URLSearchParams(pairs);
const issue = { key: "t1", kind: "task", summary: "S", priority: "Low", reviewer: "a", labels: [], description: "" };

test("planFields sets a reviewer only from the host's actors", () => {
  assert.deepEqual(planFields(issue, form([["summary", "S"], ["reviewer", "b"]]), { actors: ["a", "b"] }).steps, [{ call: "reviewerSet", args: { key: "t1", reviewer: "b" } }]);
  assert.deepEqual(planFields(issue, form([["summary", "S"], ["reviewer", "z"]]), { actors: ["a", "b"] }), { invalid: "Nothing changed." });
  assert.deepEqual(planFields(issue, form([["summary", "S"], ["reviewer", "b"]])), { invalid: "Nothing changed." });
});

test("the client: a missing binding, a refusal as data, a thrown error, the desk's views as the host names them", async () => {
  assert.deepEqual(await fetchIssue(undefined, "t1"), { ok: false, error: "the TRACKER binding is missing" });
  const refusing = { get: async () => ({ error: { rule: "K3", name: "x", text: "No." } }) };
  assert.deepEqual(await fetchIssue(refusing, "t1"), { ok: false, refusal: { rule: "K3", name: "x", text: "No." }, error: "No." });
  const broken = { get: async () => { throw new Error("down"); } };
  assert.deepEqual(await fetchIssue(broken, "t1"), { ok: false, error: "the tracker is unavailable: down" });
  const asked = [];
  const tracker = { query: async (args) => { asked.push(args.view); return { items: [args.view], total: 1 }; } };
  const desk = await fetchDesk(tracker, { blocking: { view: "b" }, flagged: { view: "f" }, reviews: { view: "r" } });
  assert.deepEqual(desk, { ok: true, data: { blocking: ["b"], flagged: ["f"], reviews: ["r"] } });
  assert.deepEqual(asked, ["b", "f", "r"]);
});

test("runSteps stops at the first refused step and names what went through", async () => {
  const tracker = { comment: async () => ({ id: 1 }), update: async () => ({ error: { rule: "F1", text: "Refused." } }), transition: async () => ({}) };
  const out = await runSteps(tracker, [{ call: "comment", args: {} }, { call: "update", args: {} }, { call: "transition", args: {} }]);
  assert.deepEqual(out, { ok: false, done: ["comment"], failed: "update", error: "Refused.", refusal: { rule: "F1", text: "Refused." } });
});
