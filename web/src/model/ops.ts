/**
 * Edit operations and how they change a sheet.
 *
 * Every change, local or remote, is one of these operations. The server
 * applies them in a single total order and assigns each a version; clients
 * apply their own operations immediately and transform remote ones (see
 * collab/ot.ts). applyOp is deterministic and idempotent, which keeps
 * replicas identical when they apply the same sequence.
 */

import { CellValue, Column, ColumnType, Row, SheetState, cellKey } from "./types";

export type Op =
  | { kind: "setCell"; rowId: string; colId: string; value: CellValue }
  | { kind: "insertRow"; row: Row; afterRowId: string | null }
  | { kind: "deleteRow"; rowId: string }
  | { kind: "restoreRow"; rowId: string }
  | { kind: "moveRow"; rowId: string; afterRowId: string | null; parentId: string | null }
  | { kind: "insertColumn"; column: Column; afterColId: string | null }
  | { kind: "deleteColumn"; colId: string }
  | { kind: "restoreColumn"; colId: string }
  | { kind: "moveColumn"; colId: string; afterColId: string | null }
  | { kind: "updateColumn"; colId: string; changes: ColumnChanges };

export interface ColumnChanges {
  name?: string;
  type?: ColumnType;
  width?: number;
  options?: string[];
}

/** Insert `item` right after the element with id `afterId` (or at the front). */
function insertAfter<T extends { id: string }>(list: T[], item: T, afterId: string | null): T[] {
  const out = list.filter((x) => x.id !== item.id);
  if (afterId === null) return [item, ...out];
  const i = out.findIndex((x) => x.id === afterId);
  if (i < 0) return [...out, item]; // unknown anchor: append, same on every replica
  return [...out.slice(0, i + 1), item, ...out.slice(i + 1)];
}

/** True if `candidate` is `rowId` itself or one of its descendants. */
export function isInSubtree(rows: Row[], rowId: string, candidate: string | null): boolean {
  const parent = new Map(rows.map((r) => [r.id, r.parentId]));
  let cur = candidate;
  const seen = new Set<string>();
  while (cur !== null && !seen.has(cur)) {
    if (cur === rowId) return true;
    seen.add(cur);
    cur = parent.get(cur) ?? null;
  }
  return false;
}

export function applyOp(s: SheetState, op: Op, version: number = s.version + 1): SheetState {
  const next: SheetState = { ...s, version };
  switch (op.kind) {
    case "setCell": {
      next.cells = { ...s.cells, [cellKey(op.rowId, op.colId)]: { raw: op.value, version } };
      return next;
    }
    case "insertRow": {
      if (s.rows.some((r) => r.id === op.row.id)) return next; // already applied
      next.rows = insertAfter(s.rows, { ...op.row }, op.afterRowId);
      return next;
    }
    case "deleteRow":
    case "restoreRow": {
      const deleted = op.kind === "deleteRow";
      next.rows = s.rows.map((r) => (r.id === op.rowId ? { ...r, deleted } : r));
      return next;
    }
    case "moveRow": {
      const row = s.rows.find((r) => r.id === op.rowId);
      // a row can not move after itself or under its own subtree.
      if (!row || op.afterRowId === op.rowId || isInSubtree(s.rows, op.rowId, op.parentId)) return next;
      next.rows = insertAfter(s.rows, { ...row, parentId: op.parentId }, op.afterRowId);
      return next;
    }
    case "insertColumn": {
      if (s.columns.some((c) => c.id === op.column.id)) return next;
      next.columns = insertAfter(s.columns, { ...op.column }, op.afterColId);
      return next;
    }
    case "deleteColumn":
    case "restoreColumn": {
      const deleted = op.kind === "deleteColumn";
      next.columns = s.columns.map((c) => (c.id === op.colId ? { ...c, deleted } : c));
      return next;
    }
    case "moveColumn": {
      const col = s.columns.find((c) => c.id === op.colId);
      if (!col || op.afterColId === op.colId) return next;
      next.columns = insertAfter(s.columns, col, op.afterColId);
      return next;
    }
    case "updateColumn": {
      next.columns = s.columns.map((c) => (c.id === op.colId ? { ...c, ...op.changes } : c));
      return next;
    }
  }
}

/** The id right before `id` in a list, which is where an undo puts it back. */
function previousId<T extends { id: string }>(list: T[], id: string): string | null {
  const i = list.findIndex((x) => x.id === id);
  return i > 0 ? list[i - 1].id : null;
}

/**
 * The operation that undoes `op`, computed against the state before `op`
 * is applied. Undo is just another operation, so it is shared with
 * collaborators like any edit.
 */
export function inverseOf(s: SheetState, op: Op): Op | null {
  switch (op.kind) {
    case "setCell":
      return { ...op, value: s.cells[cellKey(op.rowId, op.colId)]?.raw ?? null };
    case "insertRow":
      return { kind: "deleteRow", rowId: op.row.id };
    case "deleteRow":
      return { kind: "restoreRow", rowId: op.rowId };
    case "restoreRow":
      return { kind: "deleteRow", rowId: op.rowId };
    case "moveRow": {
      const row = s.rows.find((r) => r.id === op.rowId);
      if (!row) return null;
      return { kind: "moveRow", rowId: op.rowId, afterRowId: previousId(s.rows, op.rowId), parentId: row.parentId };
    }
    case "insertColumn":
      return { kind: "deleteColumn", colId: op.column.id };
    case "deleteColumn":
      return { kind: "restoreColumn", colId: op.colId };
    case "restoreColumn":
      return { kind: "deleteColumn", colId: op.colId };
    case "moveColumn":
      return { kind: "moveColumn", colId: op.colId, afterColId: previousId(s.columns, op.colId) };
    case "updateColumn": {
      const col = s.columns.find((c) => c.id === op.colId);
      if (!col) return null;
      const before: ColumnChanges = {};
      for (const k of Object.keys(op.changes) as (keyof ColumnChanges)[]) {
        (before as Record<string, unknown>)[k] = col[k];
      }
      return { kind: "updateColumn", colId: op.colId, changes: before };
    }
  }
}
