/**
 * The tracker's closed vocabulary: kinds, statuses, priorities, resolutions
 * and the bounds of a text. Pure; the baseline migration's CHECKs hold the
 * same lists. Who acts, and what a policy bounds more tightly, is the
 * policy's.
 */

export const KINDS = ['epic', 'task'];

/** Status order: what the views sort by. No backlog: `Selected` is the plan. */
export const STATUSES = ['Selected', 'In Progress', 'In Review', 'QA', 'Done'];

/** Highest first: the index is the rank. */
export const PRIORITIES = ['Highest', 'High', 'Medium', 'Low', 'Lowest'];

export const RESOLUTIONS = ['done', 'cancelled'];

export const priorityRank = (name) => PRIORITIES.indexOf(name);

/** Whether priority `a` stands above `b` (Highest is the top). */
export const above = (a, b) => priorityRank(a) < priorityRank(b);

export const statusRank = (name) => STATUSES.indexOf(name);

export const isOpen = (status) => status !== 'Done';

/** The bounds of a text, in characters: a comment, a summary, a description, a checklist item. */
export const COMMENT_MAX = 16000;
export const SUMMARY_MAX = 255;
export const DESCRIPTION_MAX = 32000;
export const CHECKLIST_TEXT_MAX = 2000;

/** ISO 8601 UTC with seconds and Z, so string comparison orders it. */
export const isoOf = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
