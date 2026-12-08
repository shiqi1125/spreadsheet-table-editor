/**
 * Virtualized grid. The scroll container has the full height and width of
 * the sheet, but only cells inside the viewport (plus overscan) are mounted,
 * each absolutely positioned. Scrolling updates two numbers in state; the
 * visible window is recomputed from them in O(log columns).
 */

import { KeyboardEvent, UIEvent, memo, useCallback, useEffect, useMemo, useRef, useState } from "react";

import { Column } from "../model/types";
import { VisibleRow } from "../model/view";
import { CellEditor } from "./CellEditor";
import { columnOffsets, columnRange, rowRange } from "./virtual";

export const ROW_HEIGHT = 28;
export const HEADER_HEIGHT = 32;
export const GUTTER_WIDTH = 56;

export interface Selection {
  row: number; // index into visible rows
  col: number; // index into columns
}

export interface PeerCursor {
  clientId: string;
  name: string;
  rowId: string | null;
  colId: string | null;
  color: string;
}

export interface GridProps {
  rows: VisibleRow[];
  columns: Column[];
  display: (rowId: string, colId: string, col: Column) => string;
  raw: (rowId: string, colId: string) => unknown;
  onEdit: (rowId: string, colId: string, value: string | number | boolean | null) => void;
  onSelect?: (rowId: string | null, colId: string | null) => void;
  onToggleCollapse?: (rowId: string) => void;
  onIndent?: (rowId: string, outdent: boolean) => void;
  onColumnResize?: (colId: string, width: number) => void;
  onHeaderClick?: (colId: string) => void;
  onUndo?: () => void;
  onRedo?: () => void;
  collapsed?: Set<string>;
  peers?: PeerCursor[];
  height?: number;
  width?: number;
}

const Cell = memo(function Cell({
  text,
  column,
  checked,
  style,
  selected,
  error,
  indent,
  toggle,
  peer,
}: {
  text: string;
  column: Column;
  checked: boolean;
  style: React.CSSProperties;
  selected: boolean;
  error: boolean;
  indent: number;
  toggle?: { collapsed: boolean; onClick: () => void };
  peer?: PeerCursor;
}) {
  return (
    <div
      role="gridcell"
      aria-selected={selected}
      className={`cell${selected ? " selected" : ""}${error ? " error" : ""} type-${column.type}`}
      style={{ ...style, paddingLeft: 6 + indent * 16, outline: peer ? `2px solid ${peer.color}` : undefined }}
      title={peer ? peer.name : undefined}
    >
      {toggle && (
        <button className="toggle" aria-label={toggle.collapsed ? "expand" : "collapse"} onClick={toggle.onClick}>
          {toggle.collapsed ? "▸" : "▾"}
        </button>
      )}
      {column.type === "checkbox" ? <input type="checkbox" readOnly checked={checked} tabIndex={-1} /> : text}
    </div>
  );
});

export function Grid(props: GridProps) {
  const { rows, columns, display, raw, onEdit, collapsed, peers = [] } = props;
  const scroller = useRef<HTMLDivElement>(null);
  const [scroll, setScroll] = useState({ top: 0, left: 0 });
  const [size, setSize] = useState({ h: props.height ?? 600, w: props.width ?? 1000 });
  const [sel, setSel] = useState<Selection>({ row: 0, col: 0 });
  const [editing, setEditing] = useState<{ initial: string } | null>(null);

  useEffect(() => {
    const el = scroller.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(([e]) => setSize({ h: e.contentRect.height, w: e.contentRect.width }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const offsets = useMemo(() => columnOffsets(columns.map((c) => c.width)), [columns]);
  const rr = rowRange(scroll.top, size.h - HEADER_HEIGHT, ROW_HEIGHT, rows.length);
  const cr = columnRange(offsets, scroll.left, size.w - GUTTER_WIDTH);
  const totalW = offsets[offsets.length - 1] + GUTTER_WIDTH;
  const totalH = rows.length * ROW_HEIGHT + HEADER_HEIGHT;

  const onScroll = useCallback((e: UIEvent<HTMLDivElement>) => {
    const t = e.currentTarget;
    setScroll({ top: t.scrollTop, left: t.scrollLeft });
  }, []);

  const select = useCallback(
    (row: number, col: number) => {
      const r = Math.max(0, Math.min(rows.length - 1, row));
      const c = Math.max(0, Math.min(columns.length - 1, col));
      setSel({ row: r, col: c });
      props.onSelect?.(rows[r]?.row.id ?? null, columns[c]?.id ?? null);
      // keep the selection in view
      const el = scroller.current;
      if (!el) return;
      const top = r * ROW_HEIGHT;
      if (top < el.scrollTop) el.scrollTop = top;
      else if (top + ROW_HEIGHT > el.scrollTop + el.clientHeight - HEADER_HEIGHT)
        el.scrollTop = top + ROW_HEIGHT - el.clientHeight + HEADER_HEIGHT;
      const left = offsets[c];
      const right = offsets[c + 1];
      if (left < el.scrollLeft) el.scrollLeft = left;
      else if (right > el.scrollLeft + el.clientWidth - GUTTER_WIDTH)
        el.scrollLeft = right - el.clientWidth + GUTTER_WIDTH;
    },
    [rows, columns, offsets, props],
  );

  const current = rows[sel.row];
  const currentCol = columns[sel.col];

  const startEdit = (initial?: string) => {
    if (!current || !currentCol) return;
    if (currentCol.type === "checkbox") {
      onEdit(current.row.id, currentCol.id, !(raw(current.row.id, currentCol.id) === true));
      return;
    }
    const existing = raw(current.row.id, currentCol.id);
    setEditing({ initial: initial ?? (existing === null || existing === undefined ? "" : String(existing)) });
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (editing) return;
    const mod = e.metaKey || e.ctrlKey;
    if (mod && e.key.toLowerCase() === "z") {
      e.preventDefault();
      if (e.shiftKey) props.onRedo?.();
      else props.onUndo?.();
      return;
    }
    if (mod && e.key.toLowerCase() === "y") {
      e.preventDefault();
      props.onRedo?.();
      return;
    }
    const moves: Record<string, [number, number]> = {
      ArrowDown: [1, 0],
      ArrowUp: [-1, 0],
      ArrowRight: [0, 1],
      ArrowLeft: [0, -1],
    };
    if (moves[e.key]) {
      e.preventDefault();
      select(sel.row + moves[e.key][0], sel.col + moves[e.key][1]);
    } else if (e.key === "Tab" && current) {
      e.preventDefault();
      if (sel.col === 0) props.onIndent?.(current.row.id, e.shiftKey);
      else select(sel.row, sel.col + (e.shiftKey ? -1 : 1));
    } else if (e.key === "Enter" || e.key === "F2") {
      e.preventDefault();
      startEdit();
    } else if ((e.key === "Delete" || e.key === "Backspace") && current && currentCol) {
      e.preventDefault();
      onEdit(current.row.id, currentCol.id, null);
    } else if (e.key === " " && currentCol?.type === "checkbox") {
      e.preventDefault();
      startEdit();
    } else if (e.key.length === 1 && !mod) {
      e.preventDefault();
      startEdit(e.key);
    }
  };

  const peerAt = useMemo(() => {
    const m = new Map<string, PeerCursor>();
    for (const p of peers) if (p.rowId && p.colId) m.set(`${p.rowId}:${p.colId}`, p);
    return m;
  }, [peers]);

  const cells: JSX.Element[] = [];
  for (let r = rr.start; r < rr.end; r++) {
    const vr = rows[r];
    const top = HEADER_HEIGHT + r * ROW_HEIGHT;
    cells.push(
      <div key={`g${vr.row.id}`} className="gutter" style={{ top, height: ROW_HEIGHT, width: GUTTER_WIDTH }}>
        {r + 1}
      </div>,
    );
    for (let c = cr.start; c < cr.end; c++) {
      const col = columns[c];
      const text = display(vr.row.id, col.id, col);
      cells.push(
        <Cell
          key={`${vr.row.id}:${col.id}`}
          text={text}
          column={col}
          checked={raw(vr.row.id, col.id) === true}
          selected={r === sel.row && c === sel.col}
          error={text.startsWith("#") && text.endsWith("!") || text === "#NAME?"}
          indent={c === 0 ? vr.depth : 0}
          toggle={
            c === 0 && vr.hasChildren
              ? { collapsed: Boolean(collapsed?.has(vr.row.id)), onClick: () => props.onToggleCollapse?.(vr.row.id) }
              : undefined
          }
          peer={peerAt.get(`${vr.row.id}:${col.id}`)}
          style={{ top, left: GUTTER_WIDTH + offsets[c], width: col.width, height: ROW_HEIGHT }}
        />,
      );
    }
  }

  return (
    <div
      ref={scroller}
      className="grid"
      role="grid"
      aria-rowcount={rows.length}
      aria-colcount={columns.length}
      tabIndex={0}
      onScroll={onScroll}
      onKeyDown={onKeyDown}
      onMouseDown={(e) => {
        const target = (e.target as HTMLElement).closest(".cell") as HTMLElement | null;
        if (!target) return;
        const y = parseFloat(target.style.top) - HEADER_HEIGHT;
        const x = parseFloat(target.style.left) - GUTTER_WIDTH;
        const c = offsets.findIndex((o) => o === x);
        select(Math.round(y / ROW_HEIGHT), c);
      }}
      onDoubleClick={() => startEdit()}
    >
      <div className="canvas" style={{ height: totalH, width: totalW }}>
        <div className="header-row" style={{ width: totalW, height: HEADER_HEIGHT }}>
          {columns.slice(cr.start, cr.end).map((col, i) => (
            <div
              key={col.id}
              role="columnheader"
              className="header"
              style={{ left: GUTTER_WIDTH + offsets[cr.start + i], width: col.width, height: HEADER_HEIGHT }}
              onClick={() => props.onHeaderClick?.(col.id)}
            >
              {col.name}
              <span
                className="resize"
                onMouseDown={(e) => {
                  e.stopPropagation();
                  const startX = e.clientX;
                  const startW = col.width;
                  const move = (m: MouseEvent) =>
                    props.onColumnResize?.(col.id, Math.max(48, startW + m.clientX - startX));
                  const up = () => {
                    window.removeEventListener("mousemove", move);
                    window.removeEventListener("mouseup", up);
                  };
                  window.addEventListener("mousemove", move);
                  window.addEventListener("mouseup", up);
                }}
              />
            </div>
          ))}
        </div>
        {cells}
        {editing && current && currentCol && (
          <CellEditor
            column={currentCol}
            initial={editing.initial}
            style={{
              top: HEADER_HEIGHT + sel.row * ROW_HEIGHT,
              left: GUTTER_WIDTH + offsets[sel.col],
              width: Math.max(currentCol.width, 160),
              height: ROW_HEIGHT,
            }}
            onCommit={(value, move) => {
              const prev = raw(current.row.id, currentCol.id);
              if (prev !== value && !(prev == null && value == null)) onEdit(current.row.id, currentCol.id, value);
              setEditing(null);
              scroller.current?.focus();
              if (move === "down") select(sel.row + 1, sel.col);
              if (move === "right") select(sel.row, sel.col + 1);
            }}
            onCancel={() => {
              setEditing(null);
              scroller.current?.focus();
            }}
          />
        )}
      </div>
    </div>
  );
}
