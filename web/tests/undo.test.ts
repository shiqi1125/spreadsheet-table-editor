import { UndoStack } from "../src/history/undo";
import { Op, applyOp } from "../src/model/ops";
import { cellKey } from "../src/model/types";
import { order, sheet } from "./helpers";

describe("UndoStack", () => {
  it("undoes and redoes a cell edit", () => {
    const stack = new UndoStack();
    let s = applyOp(sheet(["a"]), { kind: "setCell", rowId: "a", colId: "c1", value: 1 });
    const edit: Op = { kind: "setCell", rowId: "a", colId: "c1", value: 2 };
    stack.record(s, [edit]);
    s = applyOp(s, edit);
    for (const op of stack.undo()!) s = applyOp(s, op);
    expect(s.cells[cellKey("a", "c1")].raw).toBe(1);
    for (const op of stack.redo()!) s = applyOp(s, op);
    expect(s.cells[cellKey("a", "c1")].raw).toBe(2);
  });

  it("undoes a group of ops as one step, in reverse order", () => {
    const stack = new UndoStack();
    let s = sheet(["a", "b"]);
    const group: Op[] = [
      { kind: "insertRow", row: { id: "x", parentId: null }, afterRowId: "a" },
      { kind: "setCell", rowId: "x", colId: "c1", value: "pasted" },
      { kind: "moveRow", rowId: "x", afterRowId: "b", parentId: null },
    ];
    const before = s;
    stack.record(s, group);
    for (const op of group) s = applyOp(s, op);
    expect(order(s)).toEqual(["a", "b", "x"]);
    for (const op of stack.undo()!) s = applyOp(s, op);
    expect(order(s)).toEqual(order(before));
    expect(stack.canUndo).toBe(false);
    expect(stack.canRedo).toBe(true);
  });

  it("clears redo after a new edit and respects the limit", () => {
    const stack = new UndoStack(3);
    const s = sheet(["a"]);
    for (let i = 0; i < 5; i++) stack.record(s, [{ kind: "setCell", rowId: "a", colId: "c1", value: i }]);
    stack.undo();
    stack.record(s, [{ kind: "setCell", rowId: "a", colId: "c1", value: 9 }]);
    expect(stack.canRedo).toBe(false);
    let n = 0;
    while (stack.undo()) n++;
    expect(n).toBe(3);
  });
});
