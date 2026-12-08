/**
 * Everything a sheet view needs: the collaborative state, evaluated
 * formula values, edit commands, undo/redo and other users' cursors.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { getSheet, sheetSocketUrl } from "./api/sheets";
import { CollabClient, WebSocketTransport } from "./collab/client";
import { colToLetters } from "./formula/address";
import { FormulaEngine } from "./formula/engine";
import { FormulaError, Value } from "./formula/evaluate";
import { UndoStack } from "./history/undo";
import { newId } from "./model/ids";
import { ColumnChanges, Op } from "./model/ops";
import { Column, ColumnType, SheetState, cellKey } from "./model/types";
import { indentTarget, liveColumns, liveRows, outdentTarget } from "./model/view";

export interface Presence {
  clientId: string;
  name: string;
  rowId: string | null;
  colId: string | null;
}

/**
 * Row and column positions used by formulas (A1 = first live row, first live
 * column). Only depends on the structure, so editing a value does not
 * rebuild it.
 */
export interface Positions {
  key: string;
  rowIndex: Map<string, number>;
  colIndex: Map<string, number>;
}

export function positionsOf(s: SheetState): Positions {
  const rows = liveRows(s);
  const cols = liveColumns(s);
  return {
    key: rows.map((r) => r.id).join(",") + "|" + cols.map((c) => c.id).join(","),
    rowIndex: new Map(rows.map((r, i) => [r.id, i])),
    colIndex: new Map(cols.map((c, i) => [c.id, i])),
  };
}

export function a1Of(p: Positions, key: string): string | null {
  const sep = key.indexOf(":");
  const r = p.rowIndex.get(key.slice(0, sep));
  const c = p.colIndex.get(key.slice(sep + 1));
  return r === undefined || c === undefined ? null : `${colToLetters(c)}${r + 1}`;
}

export function formatValue(v: Value, col?: Column): string {
  if (v === null || v === undefined) return "";
  if (v instanceof FormulaError) return v.code;
  if (typeof v === "number") return col?.type === "number" || Number.isInteger(v) ? String(+v.toFixed(10)) : String(v);
  if (typeof v === "boolean") return v ? "TRUE" : "FALSE";
  return v;
}

export function useSheet(sheetId: string, userName: string) {
  const [state, setState] = useState<SheetState | null>(null);
  const [presence, setPresence] = useState<Presence[]>([]);
  const [conflicts, setConflicts] = useState(0);
  const [, force] = useState(0);
  const clientRef = useRef<CollabClient | null>(null);
  const undoRef = useRef(new UndoStack());
  const engineRef = useRef(new FormulaEngine(0, 0));
  const changedRef = useRef<string[] | null>(null); // cells changed since the last render; null = reload all
  const posRef = useRef<Positions | null>(null);
  const shapeRef = useRef<{ rows: unknown; cols: unknown } | null>(null);
  const syncedRef = useRef<SheetState | null>(null);

  useEffect(() => {
    let transport: WebSocketTransport | null = null;
    let cancelled = false;
    getSheet(sheetId).then((snapshot) => {
      if (cancelled) return;
      transport = new WebSocketTransport(sheetSocketUrl(sheetId) + `?name=${encodeURIComponent(userName)}`);
      const client = new CollabClient(snapshot, transport, newId("c"));
      clientRef.current = client;
      client.subscribe((s, _remote, changed) => {
        if (changedRef.current !== null) changedRef.current = changed === null ? null : [...changedRef.current, ...changed];
        setState(s);
      });
      client.onConflict(() => setConflicts((n) => n + 1));
      client.onPresence((m) => setPresence((p) => [...p.filter((x) => x.clientId !== m.clientId), m]));
      changedRef.current = null;
      setState(snapshot);
    });
    return () => {
      cancelled = true;
      transport?.close();
    };
  }, [sheetId, userName]);

  // Positions only change with the structure (row/column ids in order).
  if (state && (shapeRef.current?.rows !== state.rows || shapeRef.current?.cols !== state.columns)) {
    shapeRef.current = { rows: state.rows, cols: state.columns };
    const next = positionsOf(state);
    if (next.key !== posRef.current?.key) {
      posRef.current = next;
      changedRef.current = null;
    }
  }
  const positions = posRef.current;

  // Keep formula values in sync: a structural change reloads the engine,
  // a value edit recalculates only the edited cells and their dependents.
  if (state && positions && syncedRef.current !== state) {
    const engine = engineRef.current;
    engine.resize(positions.rowIndex.size, positions.colIndex.size);
    const changed = changedRef.current;
    if (changed === null) {
      const entries: [string, string | number | boolean | null][] = [];
      for (const [k, cell] of Object.entries(state.cells)) {
        const a1 = cell.raw === null || cell.raw === "" ? null : a1Of(positions, k);
        if (a1) entries.push([a1, cell.raw]);
      }
      engine.load(entries);
    } else {
      for (const k of new Set(changed)) {
        const a1 = a1Of(positions, k);
        if (a1) engine.set(a1, state.cells[k]?.raw ?? null);
      }
    }
    changedRef.current = [];
    syncedRef.current = state;
  }

  const submit = useCallback((ops: Op[]) => {
    const client = clientRef.current;
    if (!client || !ops.length) return;
    undoRef.current.record(client.sheet, ops);
    ops.forEach((op) => client.submit(op));
    force((n) => n + 1);
  }, []);

  const replay = useCallback((ops: Op[] | null) => {
    const client = clientRef.current;
    if (!client || !ops) return;
    ops.forEach((op) => client.submit(op));
    force((n) => n + 1);
  }, []);

  const commands = useMemo(
    () => ({
      setCell: (rowId: string, colId: string, value: string | number | boolean | null) =>
        submit([{ kind: "setCell", rowId, colId, value }]),
      insertRow: (afterRowId: string | null, parentId: string | null = null) => {
        const id = newId("r");
        submit([{ kind: "insertRow", row: { id, parentId }, afterRowId }]);
        return id;
      },
      deleteRow: (rowId: string) => submit([{ kind: "deleteRow", rowId }]),
      moveRow: (rowId: string, afterRowId: string | null, parentId: string | null) =>
        submit([{ kind: "moveRow", rowId, afterRowId, parentId }]),
      indent: (rowId: string) => {
        const s = clientRef.current?.sheet;
        const t = s && indentTarget(s, rowId);
        if (t) submit([{ kind: "moveRow", rowId, afterRowId: t.afterRowId, parentId: t.parentId }]);
      },
      outdent: (rowId: string) => {
        const s = clientRef.current?.sheet;
        const t = s && outdentTarget(s, rowId);
        if (t) submit([{ kind: "moveRow", rowId, afterRowId: t.afterRowId, parentId: t.parentId }]);
      },
      addColumn: (name: string, type: ColumnType, afterColId: string | null, options?: string[]) =>
        submit([{ kind: "insertColumn", column: { id: newId("col"), name, type, width: 140, options }, afterColId }]),
      deleteColumn: (colId: string) => submit([{ kind: "deleteColumn", colId }]),
      moveColumn: (colId: string, afterColId: string | null) => submit([{ kind: "moveColumn", colId, afterColId }]),
      updateColumn: (colId: string, changes: ColumnChanges) => submit([{ kind: "updateColumn", colId, changes }]),
      paste: (ops: Op[]) => submit(ops),
      undo: () => replay(undoRef.current.undo()),
      redo: () => replay(undoRef.current.redo()),
      select: (rowId: string | null, colId: string | null) => clientRef.current?.sendPresence(rowId, colId),
    }),
    [submit, replay],
  );

  const display = useCallback(
    (rowId: string, colId: string, col?: Column) => {
      const a1 = positions && a1Of(positions, cellKey(rowId, colId));
      return a1 ? formatValue(engineRef.current.value(a1), col) : "";
    },
    // values live in the engine; a new state means some of them changed
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [positions, state],
  );

  const raw = useCallback((rowId: string, colId: string) => state?.cells[cellKey(rowId, colId)]?.raw ?? null, [state]);

  return {
    state,
    display,
    raw,
    commands,
    presence,
    conflicts,
    canUndo: undoRef.current.canUndo,
    canRedo: undoRef.current.canRedo,
    pending: clientRef.current?.pendingCount ?? 0,
  };
}
