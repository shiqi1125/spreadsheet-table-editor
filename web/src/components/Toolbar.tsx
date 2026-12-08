import { useState } from "react";

import { Column, ColumnType } from "../model/types";
import { FilterOp, FilterSpec, SortSpec } from "../model/view";

export interface ToolbarProps {
  columns: Column[];
  sort: SortSpec | null;
  filters: FilterSpec[];
  canUndo: boolean;
  canRedo: boolean;
  pending: number;
  conflicts: number;
  onAddRow: () => void;
  onAddColumn: (name: string, type: ColumnType, options?: string[]) => void;
  onSort: (sort: SortSpec | null) => void;
  onFilters: (filters: FilterSpec[]) => void;
  onUndo: () => void;
  onRedo: () => void;
}

const TYPES: ColumnType[] = ["text", "number", "date", "checkbox", "dropdown"];
const FILTER_OPS: FilterOp[] = ["contains", "equals", "gt", "lt", "checked", "unchecked", "empty", "notEmpty"];

export function Toolbar(p: ToolbarProps) {
  const [name, setName] = useState("");
  const [type, setType] = useState<ColumnType>("text");
  const [options, setOptions] = useState("");
  const [filterCol, setFilterCol] = useState("");
  const [filterOp, setFilterOp] = useState<FilterOp>("contains");
  const [filterValue, setFilterValue] = useState("");

  return (
    <div className="toolbar" role="toolbar">
      <button onClick={p.onUndo} disabled={!p.canUndo} aria-label="undo">
        Undo
      </button>
      <button onClick={p.onRedo} disabled={!p.canRedo} aria-label="redo">
        Redo
      </button>
      <span className="sep" />
      <button onClick={p.onAddRow}>+ Row</button>
      <form
        className="inline"
        onSubmit={(e) => {
          e.preventDefault();
          if (!name.trim()) return;
          const opts =
            type === "dropdown"
              ? options
                  .split(",")
                  .map((s) => s.trim())
                  .filter(Boolean)
              : undefined;
          p.onAddColumn(name.trim(), type, opts);
          setName("");
          setOptions("");
        }}
      >
        <input placeholder="Column name" value={name} onChange={(e) => setName(e.target.value)} aria-label="column name" />
        <select value={type} onChange={(e) => setType(e.target.value as ColumnType)} aria-label="column type">
          {TYPES.map((t) => (
            <option key={t}>{t}</option>
          ))}
        </select>
        {type === "dropdown" && (
          <input placeholder="a, b, c" value={options} onChange={(e) => setOptions(e.target.value)} aria-label="options" />
        )}
        <button type="submit">+ Column</button>
      </form>
      <span className="sep" />
      <label>
        Sort{" "}
        <select
          aria-label="sort column"
          value={p.sort ? `${p.sort.colId}:${p.sort.dir}` : ""}
          onChange={(e) => {
            const [colId, dir] = e.target.value.split(":");
            p.onSort(colId ? { colId, dir: dir as "asc" | "desc" } : null);
          }}
        >
          <option value="">none</option>
          {p.columns.flatMap((c) => [
            <option key={`${c.id}a`} value={`${c.id}:asc`}>
              {c.name} ↑
            </option>,
            <option key={`${c.id}d`} value={`${c.id}:desc`}>
              {c.name} ↓
            </option>,
          ])}
        </select>
      </label>
      <form
        className="inline"
        onSubmit={(e) => {
          e.preventDefault();
          if (!filterCol) return;
          p.onFilters([...p.filters, { colId: filterCol, op: filterOp, value: filterValue }]);
          setFilterValue("");
        }}
      >
        <select aria-label="filter column" value={filterCol} onChange={(e) => setFilterCol(e.target.value)}>
          <option value="">Filter…</option>
          {p.columns.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        <select aria-label="filter operator" value={filterOp} onChange={(e) => setFilterOp(e.target.value as FilterOp)}>
          {FILTER_OPS.map((o) => (
            <option key={o}>{o}</option>
          ))}
        </select>
        <input aria-label="filter value" value={filterValue} onChange={(e) => setFilterValue(e.target.value)} />
        <button type="submit">Apply</button>
      </form>
      {p.filters.map((f, i) => (
        <span key={i} className="chip">
          {p.columns.find((c) => c.id === f.colId)?.name} {f.op} {f.value}
          <button aria-label="remove filter" onClick={() => p.onFilters(p.filters.filter((_, j) => j !== i))}>
            ×
          </button>
        </span>
      ))}
      <span className="status" aria-live="polite">
        {p.pending > 0 ? `Saving ${p.pending}…` : "Saved"}
        {p.conflicts > 0 && ` · ${p.conflicts} edit${p.conflicts > 1 ? "s" : ""} overwritten by others`}
      </span>
    </div>
  );
}
