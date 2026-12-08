import { CollabClient, Transport } from "../src/collab/client";
import { FormulaError } from "../src/formula/evaluate";
import { applyOp } from "../src/model/ops";
import { a1Of, formatValue, positionsOf } from "../src/useSheet";
import { sheet } from "./helpers";

describe("positions", () => {
  it("maps cell keys to A1 addresses over live rows and columns", () => {
    let s = sheet(["a", "b", "c"], [{ id: "x" }, { id: "y" }]);
    let p = positionsOf(s);
    expect(a1Of(p, "c:y")).toBe("B3");
    s = applyOp(s, { kind: "deleteRow", rowId: "a" });
    p = positionsOf(s);
    expect(a1Of(p, "c:y")).toBe("B2");
    expect(a1Of(p, "a:x")).toBeNull();
  });

  it("keeps the same key when only values or widths change", () => {
    const s = sheet(["a"], [{ id: "x" }]);
    const edited = applyOp(applyOp(s, { kind: "setCell", rowId: "a", colId: "x", value: 1 }), {
      kind: "updateColumn",
      colId: "x",
      changes: { width: 300 },
    });
    expect(positionsOf(edited).key).toBe(positionsOf(s).key);
    expect(positionsOf(applyOp(s, { kind: "moveColumn", colId: "x", afterColId: null })).key).toBe(positionsOf(s).key);
  });
});

describe("formatValue", () => {
  it("renders values for display", () => {
    expect(formatValue(null)).toBe("");
    expect(formatValue(new FormulaError("#REF!"))).toBe("#REF!");
    expect(formatValue(0.1 + 0.2)).toBe("0.30000000000000004");
    expect(formatValue(0.1 + 0.2, { id: "n", name: "n", type: "number", width: 1 })).toBe("0.3");
    expect(formatValue(true)).toBe("TRUE");
    expect(formatValue("x")).toBe("x");
  });
});

describe("change reporting", () => {
  const transport: Transport = { send: () => {}, onMessage: () => {}, onOpen: () => {} };

  it("reports edited cells, and null for structural changes", () => {
    const client = new CollabClient(sheet(["a"], [{ id: "x" }]), transport, "me");
    const seen: (string[] | null)[] = [];
    client.subscribe((_s, _remote, changed) => seen.push(changed));
    client.submit({ kind: "setCell", rowId: "a", colId: "x", value: 1 });
    client.submit({ kind: "insertRow", row: { id: "b", parentId: null }, afterRowId: "a" });
    client.receive({
      type: "op",
      opId: "o",
      version: client.version + 1,
      clientId: "other",
      op: { kind: "setCell", rowId: "b", colId: "x", value: 2 },
    });
    expect(seen).toEqual([["a:x"], null, null]);
  });
});
