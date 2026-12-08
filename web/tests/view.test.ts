import { applyOp } from "../src/model/ops";
import { indentTarget, liveRows, outdentTarget, visibleRows } from "../src/model/view";
import { SheetState } from "../src/model/types";
import { sheet } from "./helpers";

function build(): SheetState {
  // p1 ─ k1, k2 ; p2 ─ k3
  let s = sheet(["p1", "k1", "k2", "p2", "k3"], [{ id: "name" }, { id: "qty", type: "number" }, { id: "done", type: "checkbox" }]);
  for (const [k, p] of [["k1", "p1"], ["k2", "p1"], ["k3", "p2"]]) {
    const r = s.rows.find((x) => x.id === k)!;
    s = { ...s, rows: s.rows.map((x) => (x === r ? { ...x, parentId: p } : x)) };
  }
  const values: [string, string, string | number | boolean][] = [
    ["p1", "name", "Launch"],
    ["k1", "name", "Design"],
    ["k1", "qty", 5],
    ["k2", "name", "Build"],
    ["k2", "qty", 2],
    ["k2", "done", true],
    ["p2", "name", "Follow-up"],
    ["k3", "name", "Survey"],
    ["k3", "qty", 9],
  ];
  for (const [rowId, colId, value] of values) s = applyOp(s, { kind: "setCell", rowId, colId, value });
  return s;
}

const ids = (rows: ReturnType<typeof visibleRows>) => rows.map((r) => r.row.id);

describe("visibleRows", () => {
  it("lists rows depth-first with depth and child flags", () => {
    const rows = visibleRows(build());
    expect(ids(rows)).toEqual(["p1", "k1", "k2", "p2", "k3"]);
    expect(rows.map((r) => r.depth)).toEqual([0, 1, 1, 0, 1]);
    expect(rows[0].hasChildren).toBe(true);
    expect(rows[1].hasChildren).toBe(false);
  });

  it("hides children of collapsed rows", () => {
    expect(ids(visibleRows(build(), { collapsed: new Set(["p1"]) }))).toEqual(["p1", "p2", "k3"]);
  });

  it("sorts siblings without separating children from parents", () => {
    const rows = visibleRows(build(), { sort: { colId: "qty", dir: "asc" } });
    expect(ids(rows)).toEqual(["p1", "k2", "k1", "p2", "k3"]);
    const byName = visibleRows(build(), { sort: { colId: "name", dir: "desc" } });
    expect(ids(byName)).toEqual(["p1", "k1", "k2", "p2", "k3"]);
  });

  it("keeps blanks last in both directions", () => {
    let s = build();
    s = applyOp(s, { kind: "insertRow", row: { id: "blank", parentId: "p1" }, afterRowId: "k2" });
    for (const dir of ["asc", "desc"] as const) {
      const kids = ids(visibleRows(s, { sort: { colId: "qty", dir } })).filter((x) => x.startsWith("k") || x === "blank");
      expect(kids.indexOf("blank")).toBe(2);
    }
  });

  it("keeps ancestors of filter matches", () => {
    expect(ids(visibleRows(build(), { filters: [{ colId: "qty", op: "gt", value: "4" }] }))).toEqual([
      "p1",
      "k1",
      "p2",
      "k3",
    ]);
    expect(ids(visibleRows(build(), { filters: [{ colId: "done", op: "checked" }] }))).toEqual(["p1", "k2"]);
    expect(ids(visibleRows(build(), { filters: [{ colId: "name", op: "contains", value: "SURV" }] }))).toEqual([
      "p2",
      "k3",
    ]);
  });

  it("combines filters with AND", () => {
    const rows = visibleRows(build(), {
      filters: [
        { colId: "qty", op: "notEmpty" },
        { colId: "name", op: "equals", value: "build" },
      ],
    });
    expect(ids(rows)).toEqual(["p1", "k2"]);
  });

  it("filters on evaluated values when given a display function", () => {
    const rows = visibleRows(build(), {
      filters: [{ colId: "name", op: "equals", value: "x" }],
      display: (r, c) => (r === "k3" && c === "name" ? "x" : ""),
    });
    expect(ids(rows)).toEqual(["p2", "k3"]);
  });

  it("hides rows under a deleted parent", () => {
    const s = applyOp(build(), { kind: "deleteRow", rowId: "p1" });
    expect(liveRows(s).map((r) => r.id)).toEqual(["p2", "k3"]);
  });
});

describe("indent and outdent", () => {
  it("indents under the previous sibling as its last child", () => {
    const s = build();
    expect(indentTarget(s, "p2")).toEqual({ parentId: "p1", afterRowId: "k2" });
    expect(indentTarget(s, "p1")).toBeNull();
  });

  it("outdents to just after the former parent", () => {
    const s = build();
    expect(outdentTarget(s, "k1")).toEqual({ parentId: null, afterRowId: "p1" });
    expect(outdentTarget(s, "p1")).toBeNull();
  });
});
