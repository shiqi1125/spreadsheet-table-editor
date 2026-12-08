/**
 * What the grid shows: live rows in hierarchy order, with sorting,
 * filtering and collapsed parents applied.
 *
 * Sorting reorders siblings under each parent, so children always stay
 * under their parent. Filtering keeps a matching row together with all of
 * its ancestors, so a match deep in the tree is still shown in context.
 */

import { Column, Row, SheetState, cellKey } from "./types";

export interface SortSpec {
  colId: string;
  dir: "asc" | "desc";
}

export type FilterOp = "contains" | "equals" | "gt" | "lt" | "checked" | "unchecked" | "empty" | "notEmpty";

export interface FilterSpec {
  colId: string;
  op: FilterOp;
  value?: string;
}

export interface ViewOptions {
  sort?: SortSpec | null;
  filters?: FilterSpec[];
  collapsed?: Set<string>;
  display?: (rowId: string, colId: string) => unknown; // evaluated value (formulas), defaults to raw
}

export interface VisibleRow {
  row: Row;
  depth: number;
  hasChildren: boolean;
}

export const liveColumns = (s: SheetState): Column[] => s.columns.filter((c) => !c.deleted);

/** Live rows in document order; a row under a deleted ancestor is hidden too. */
export function liveRows(s: SheetState): Row[] {
  const byId = new Map(s.rows.map((r) => [r.id, r]));
  const alive = (r: Row): boolean => {
    const seen = new Set<string>();
    let cur: Row | undefined = r;
    while (cur) {
      if (cur.deleted) return false;
      if (seen.has(cur.id)) return true; // guards against a malformed parent loop
      seen.add(cur.id);
      cur = cur.parentId ? byId.get(cur.parentId) : undefined;
    }
    return true;
  };
  return s.rows.filter(alive);
}

function compareValues(a: unknown, b: unknown, type: Column["type"]): number {
  const empty = (v: unknown) => v === null || v === undefined || v === "";
  if (empty(a) && empty(b)) return 0;
  if (empty(a)) return 1; // blanks last in either direction
  if (empty(b)) return -1;
  if (type === "number") return Number(a) - Number(b);
  if (type === "date") return Date.parse(String(a)) - Date.parse(String(b));
  if (type === "checkbox") return Number(Boolean(a)) - Number(Boolean(b));
  return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: "base" });
}

function matches(v: unknown, f: FilterSpec, type: Column["type"]): boolean {
  const text = v === null || v === undefined ? "" : String(v);
  switch (f.op) {
    case "contains":
      return text.toLowerCase().includes((f.value ?? "").toLowerCase());
    case "equals":
      return text.toLowerCase() === (f.value ?? "").toLowerCase();
    case "gt":
      return type === "date" ? Date.parse(text) > Date.parse(f.value ?? "") : Number(v) > Number(f.value);
    case "lt":
      return type === "date" ? Date.parse(text) < Date.parse(f.value ?? "") : Number(v) < Number(f.value);
    case "checked":
      return v === true || text === "true";
    case "unchecked":
      return !(v === true || text === "true");
    case "empty":
      return text === "";
    case "notEmpty":
      return text !== "";
  }
}

export function visibleRows(s: SheetState, opts: ViewOptions = {}): VisibleRow[] {
  const rows = liveRows(s);
  const ids = new Set(rows.map((r) => r.id));
  const cols = new Map(s.columns.map((c) => [c.id, c]));
  const valueOf = opts.display ?? ((r: string, c: string) => s.cells[cellKey(r, c)]?.raw ?? null);

  const children = new Map<string | null, Row[]>();
  for (const r of rows) {
    const parent = r.parentId && ids.has(r.parentId) ? r.parentId : null;
    if (!children.has(parent)) children.set(parent, []);
    children.get(parent)!.push(r);
  }

  let keep: Set<string> | null = null;
  const filters = (opts.filters ?? []).filter((f) => cols.has(f.colId));
  if (filters.length) {
    keep = new Set<string>();
    const parentOf = new Map(rows.map((r) => [r.id, r.parentId]));
    for (const r of rows) {
      const ok = filters.every((f) => matches(valueOf(r.id, f.colId), f, cols.get(f.colId)!.type));
      if (!ok) continue;
      for (let cur: string | null | undefined = r.id; cur && ids.has(cur); cur = parentOf.get(cur)) keep.add(cur);
    }
  }

  const sort = opts.sort && cols.has(opts.sort.colId) ? opts.sort : null;
  const out: VisibleRow[] = [];
  const walk = (parent: string | null, depth: number) => {
    let kids = children.get(parent) ?? [];
    if (keep) kids = kids.filter((k) => keep!.has(k.id));
    if (sort) {
      const type = cols.get(sort.colId)!.type;
      const sign = sort.dir === "asc" ? 1 : -1;
      kids = [...kids].sort((a, b) => {
        const c = compareValues(valueOf(a.id, sort.colId), valueOf(b.id, sort.colId), type);
        // blanks stay last regardless of direction
        const blankA = valueOf(a.id, sort.colId) === null || valueOf(a.id, sort.colId) === "";
        const blankB = valueOf(b.id, sort.colId) === null || valueOf(b.id, sort.colId) === "";
        return blankA || blankB ? c : sign * c;
      });
    }
    for (const k of kids) {
      const hasChildren = (children.get(k.id) ?? []).length > 0;
      out.push({ row: k, depth, hasChildren });
      if (!opts.collapsed?.has(k.id)) walk(k.id, depth + 1);
    }
  };
  walk(null, 0);
  return out;
}

/** Where a row lands when indented: under the sibling just above it, as its last child. */
export function indentTarget(s: SheetState, rowId: string): { parentId: string; afterRowId: string | null } | null {
  const rows = liveRows(s);
  const row = rows.find((r) => r.id === rowId);
  if (!row) return null;
  const siblings = rows.filter((r) => r.parentId === row.parentId);
  const i = siblings.findIndex((r) => r.id === rowId);
  if (i <= 0) return null;
  const newParent = siblings[i - 1];
  const lastChild = [...rows].reverse().find((r) => r.parentId === newParent.id);
  return { parentId: newParent.id, afterRowId: lastChild ? lastChild.id : newParent.id };
}

/** Outdent: become a sibling of the current parent, right after it. */
export function outdentTarget(s: SheetState, rowId: string): { parentId: string | null; afterRowId: string } | null {
  const row = s.rows.find((r) => r.id === rowId);
  if (!row?.parentId) return null;
  const parent = s.rows.find((r) => r.id === row.parentId);
  return parent ? { parentId: parent.parentId, afterRowId: parent.id } : null;
}
