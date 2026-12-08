import { Op, applyOp, inverseOf, isInSubtree } from "../src/model/ops";
import { cellKey } from "../src/model/types";
import { colOrder, order, sheet } from "./helpers";

describe("applyOp", () => {
  it("writes cells with a per-cell version", () => {
    const s = applyOp(sheet(["a"]), { kind: "setCell", rowId: "a", colId: "c1", value: "x" }, 42);
    expect(s.cells[cellKey("a", "c1")]).toEqual({ raw: "x", version: 42 });
  });

  it("inserts rows after an anchor and at the front", () => {
    let s = sheet(["a", "b"]);
    s = applyOp(s, { kind: "insertRow", row: { id: "x", parentId: null }, afterRowId: "a" });
    s = applyOp(s, { kind: "insertRow", row: { id: "y", parentId: null }, afterRowId: null });
    expect(order(s)).toEqual(["y", "a", "x", "b"]);
  });

  it("is idempotent for inserts", () => {
    const op: Op = { kind: "insertRow", row: { id: "x", parentId: null }, afterRowId: "a" };
    const once = applyOp(sheet(["a", "b"]), op);
    expect(order(applyOp(once, op))).toEqual(order(once));
  });

  it("keeps deleted rows as tombstones so anchors survive", () => {
    let s = applyOp(sheet(["a", "b"]), { kind: "deleteRow", rowId: "a" });
    s = applyOp(s, { kind: "insertRow", row: { id: "x", parentId: null }, afterRowId: "a" });
    expect(order(s)).toEqual(["x", "b"]);
    s = applyOp(s, { kind: "restoreRow", rowId: "a" });
    expect(order(s)).toEqual(["a", "x", "b"]);
  });

  it("refuses to move a row into its own subtree", () => {
    let s = sheet(["a", "b", "c"]);
    s = applyOp(s, { kind: "moveRow", rowId: "b", afterRowId: "a", parentId: "a" });
    expect(isInSubtree(s.rows, "a", "b")).toBe(true);
    const before = s.rows;
    s = applyOp(s, { kind: "moveRow", rowId: "a", afterRowId: "b", parentId: "b" });
    expect(s.rows).toEqual(before);
  });

  it("moves and updates columns", () => {
    let s = sheet(["a"], [{ id: "c1" }, { id: "c2" }, { id: "c3" }]);
    s = applyOp(s, { kind: "moveColumn", colId: "c3", afterColId: null });
    s = applyOp(s, { kind: "updateColumn", colId: "c1", changes: { name: "Status", width: 200 } });
    expect(colOrder(s)).toEqual(["c3", "c1", "c2"]);
    expect(s.columns.find((c) => c.id === "c1")).toMatchObject({ name: "Status", width: 200 });
  });
});

describe("inverseOf", () => {
  const ops: Op[] = [
    { kind: "setCell", rowId: "b", colId: "c1", value: "new" },
    { kind: "insertRow", row: { id: "z", parentId: null }, afterRowId: "a" },
    { kind: "deleteRow", rowId: "b" },
    { kind: "moveRow", rowId: "c", afterRowId: null, parentId: null },
    { kind: "moveRow", rowId: "c", afterRowId: "a", parentId: "a" },
    { kind: "insertColumn", column: { id: "c9", name: "n", type: "number", width: 80 }, afterColId: "c1" },
    { kind: "deleteColumn", colId: "c2" },
    { kind: "moveColumn", colId: "c2", afterColId: null },
    { kind: "updateColumn", colId: "c1", changes: { name: "Renamed", type: "number" } },
  ];

  it.each(ops.map((op) => [op.kind, op] as const))("undoes %s", (_kind, op) => {
    let s = sheet(["a", "b", "c"], [{ id: "c1" }, { id: "c2" }]);
    s = applyOp(s, { kind: "setCell", rowId: "b", colId: "c1", value: "old" });
    const inv = inverseOf(s, op)!;
    expect(inv).not.toBeNull();
    const undone = applyOp(applyOp(s, op), inv);
    expect(order(undone)).toEqual(order(s));
    expect(colOrder(undone)).toEqual(colOrder(s));
    const parents = (x: typeof s) => x.rows.filter((r) => !r.deleted).map((r) => [r.id, r.parentId]);
    expect(parents(undone)).toEqual(parents(s));
    expect(undone.cells[cellKey("b", "c1")]?.raw).toBe("old");
    expect(undone.columns.find((c) => c.id === "c1")).toMatchObject({ name: "c1", type: "text" });
  });
});
