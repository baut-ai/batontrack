// The issue page's Add link search: the rows two tracker reads gave, ranked
// against what was typed. Pure.
//
// The rows are the open issues (view board) and the view search's matches
// (an exact key or legacy key in any status, the summary containing the
// text). A key-shaped text also finds every open key it starts, the shorter
// numbers first. A closed task is found by its whole key or its
// summary only. The issue itself and what it is already linked to are left
// out: a link to either is never a new one.

export const LINK_RESULTS = 10;
export const LINK_DIRS = ["blocks", "blocked_by"];

const KEY_TEXT = /^[te]\d+$/;
const keyNumber = (key) => Number(String(key).slice(1)) || 0;

// The rank of a row against the text, lower first; null when it does not match.
function rankOf(row, text) {
  const key = String(row.key).toLowerCase();
  const summary = String(row.summary || "").toLowerCase();
  if (key === text || String(row.legacy_key || "").toLowerCase() === text) return 0;
  if (KEY_TEXT.test(text) && key.startsWith(text)) return 1;
  if (summary.startsWith(text)) return 2;
  if (summary.includes(text)) return 3;
  return null;
}

/**
 * At most LINK_RESULTS candidates for a link of `issue`, best first: { key,
 * kind, summary, status, assignee, marks } where marks names what the tracker
 * will refuse or what reads closed (epic, done). `total` counts every match.
 */
export function linkCandidates(issue, text, rows) {
  const wanted = String(text || "").trim().toLowerCase();
  if (!wanted) return { items: [], total: 0 };
  const skip = new Set([issue.key, ...(issue.blocks || []).map((l) => l.key), ...(issue.blocked_by || []).map((l) => l.key)]);
  const seen = new Map();
  for (const row of rows) {
    if (skip.has(row.key) || seen.has(row.key)) continue;
    const rank = rankOf(row, wanted);
    if (rank !== null) seen.set(row.key, { row, rank });
  }
  const ranked = [...seen.values()].sort((a, b) => a.rank - b.rank || (a.rank === 1 ? keyNumber(a.row.key) - keyNumber(b.row.key) : 0));
  return { items: ranked.slice(0, LINK_RESULTS).map(({ row }) => candidate(row)), total: ranked.length };
}

const candidate = (row) => ({
  key: row.key,
  kind: row.kind,
  summary: row.summary,
  status: row.status,
  assignee: row.assignee || null,
  marks: [...(row.kind === "epic" ? ["epic"] : []), ...(row.status === "Done" ? ["done"] : [])],
});
