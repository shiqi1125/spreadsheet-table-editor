/**
 * Operational transformation for concurrent edits.
 *
 * Every op carries the version it was made against (its base). When the
 * server receives an op whose base is older than its current version, it
 * transforms the op against each op applied since that base by other
 * clients, in version order, applies the result and broadcasts it.
 *
 * A client keeps the last server-confirmed state plus its own pending ops.
 * When a remote op arrives, it is applied to the confirmed state, every
 * pending op is transformed against it with the same function the server
 * uses, and the pending ops are replayed on top. Both sides therefore run
 * identical transforms on identical inputs and end in the same state.
 *
 * Rows and columns are addressed by id and deletions are tombstones, so most
 * pairs commute and pass through unchanged. The pairs that need care:
 *
 *   same cell written twice         the later write wins (it is applied last)
 *   same row/column moved twice     the later move wins
 *   delete vs restore of one row    the later one wins
 *   inserts/moves after one anchor  the earlier one keeps its spot right after
 *                                   the anchor; the later one goes after it
 *   moves that would nest two rows  a move that would put a row under its own
 *   under each other                descendant is dropped
 */

import { Op } from "../model/ops";

function placedRow(op: Op): { id: string; after: string | null } | null {
  if (op.kind === "insertRow") return { id: op.row.id, after: op.afterRowId };
  if (op.kind === "moveRow") return { id: op.rowId, after: op.afterRowId };
  return null;
}

function placedColumn(op: Op): { id: string; after: string | null } | null {
  if (op.kind === "insertColumn") return { id: op.column.id, after: op.afterColId };
  if (op.kind === "moveColumn") return { id: op.colId, after: op.afterColId };
  return null;
}

function withRowAnchor(op: Op, after: string | null): Op {
  if (op.kind === "insertRow") return { ...op, afterRowId: after };
  if (op.kind === "moveRow") return { ...op, afterRowId: after };
  return op;
}

function withColumnAnchor(op: Op, after: string | null): Op {
  if (op.kind === "insertColumn") return { ...op, afterColId: after };
  if (op.kind === "moveColumn") return { ...op, afterColId: after };
  return op;
}

/**
 * Transform `incoming` so it can be applied after `applied`, an op the server
 * ordered first. Returns null when the incoming op should be dropped.
 */
export function transform(incoming: Op, applied: Op): Op | null {
  // Moving A under B while someone else moved B under A would create a loop.
  if (
    incoming.kind === "moveRow" &&
    applied.kind === "moveRow" &&
    incoming.parentId === applied.rowId &&
    applied.parentId === incoming.rowId
  ) {
    return null;
  }

  const ir = placedRow(incoming);
  const ar = placedRow(applied);
  if (ir && ar && ir.id !== ar.id && ir.after === ar.after) return withRowAnchor(incoming, ar.id);

  const ic = placedColumn(incoming);
  const ac = placedColumn(applied);
  if (ic && ac && ic.id !== ac.id && ic.after === ac.after) return withColumnAnchor(incoming, ac.id);

  // Everything else commutes or is resolved by applying the later op last:
  // same-cell writes, repeated moves, delete/restore and column updates.
  return incoming;
}

/** Transform an op against a sequence of ops applied before it, in order. */
export function transformAgainst(incoming: Op, applied: Op[]): Op | null {
  let op: Op | null = incoming;
  for (const a of applied) {
    if (op === null) return null;
    op = transform(op, a);
  }
  return op;
}
