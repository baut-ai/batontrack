/**
 * The waiver comment: the line written for each checklist row that goes to
 * waived, and the reader of it. The format lives here: the checklist write
 * composes with waiverLine, and a read of the waived rows takes their grounds
 * back with waiverGrounds.
 */

/** The line for the row `id` at `position`, waived on `ground` (one line, spaces collapsed). */
export const waiverLine = (position, id, ground) => `Waived DoD item ${position} (#${id}): ${ground}`;

/** The comment that waives `rows` ([{ id, position }]) on `ground`: a line each, the ground's spaces collapsed. */
export const waiverComment = (rows, ground) => {
  const one = String(ground).trim().replace(/\s+/g, ' ');
  return rows.map((r) => waiverLine(r.position, r.id, one)).join('\n');
};

const LINE = /^Waived DoD item \d+ \(#(\d+)\): (.+)$/;

/** The grounds a comment body carries, Map(row id -> ground), one entry per waiver line. */
export function waiverGrounds(body) {
  const out = new Map();
  for (const line of String(body).split('\n')) {
    const m = LINE.exec(line);
    if (m) out.set(Number(m[1]), m[2]);
  }
  return out;
}
