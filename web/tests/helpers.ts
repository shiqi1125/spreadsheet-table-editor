import { applyOp } from "../src/model/ops";
import { Column, SheetState, emptySheet } from "../src/model/types";

export function sheet(rowIds: string[], cols: Partial<Column>[] = [{ id: "c1" }]): SheetState {
  let s = emptySheet("s1", "Test");
  let prevCol: string | null = null;
  for (const c of cols) {
    const column: Column = { id: c.id!, name: c.name ?? c.id!, type: c.type ?? "text", width: 100, options: c.options };
    s = applyOp(s, { kind: "insertColumn", column, afterColId: prevCol });
    prevCol = column.id;
  }
  let prevRow: string | null = null;
  for (const id of rowIds) {
    s = applyOp(s, { kind: "insertRow", row: { id, parentId: null }, afterRowId: prevRow });
    prevRow = id;
  }
  return s;
}

export const order = (s: SheetState) => s.rows.filter((r) => !r.deleted).map((r) => r.id);
export const colOrder = (s: SheetState) => s.columns.filter((c) => !c.deleted).map((c) => c.id);
