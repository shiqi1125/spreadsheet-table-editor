import { FormulaEngine } from "../src/formula/engine";
import { FormulaError } from "../src/formula/evaluate";

const code = (v: unknown) => (v instanceof FormulaError ? v.code : v);

describe("FormulaEngine", () => {
  let e: FormulaEngine;
  beforeEach(() => {
    e = new FormulaEngine(100, 26);
  });

  it("evaluates arithmetic, strings and comparisons", () => {
    e.set("A1", "=1+2*3^2");
    e.set("A2", '="a"&"b"&1');
    e.set("A3", "=(2+3)*4 >= 20");
    e.set("A4", '=IF(A1>10, "big", "small")');
    expect(e.value("A1")).toBe(19);
    expect(e.value("A2")).toBe("ab1");
    expect(e.value("A3")).toBe(true);
    expect(e.value("A4")).toBe("big");
  });

  it("supports the built-in functions", () => {
    e.set("A1", 4);
    e.set("A2", "6");
    e.set("A3", "text");
    e.set("A4", 10);
    const cases: [string, unknown][] = [
      ["=SUM(A1:A4)", 20],
      ["=AVERAGE(A1:A4)", 20 / 3],
      ["=MIN(A1:A4)", 4],
      ["=MAX(A1:A4)", 10],
      ["=COUNT(A1:A4)", 3],
      ["=COUNTA(A1:A5)", 4],
      ["=ROUND(2.345, 2)", 2.35],
      ["=ABS(-3)", 3],
      ["=AND(TRUE, A1>3)", true],
      ["=OR(FALSE, A1>30)", false],
      ["=NOT(FALSE)", true],
      ["=CONCAT(A1, \"-\", A3)", "4-text"],
      ["=LEN(A3)", 4],
      ["=UPPER(A3)", "TEXT"],
      ["=LOWER(\"ABC\")", "abc"],
    ];
    for (const [f, expected] of cases) {
      e.set("B1", f);
      if (typeof expected === "number") expect(e.value("B1")).toBeCloseTo(expected);
      else expect(e.value("B1")).toBe(expected);
    }
  });

  it("produces spreadsheet error values", () => {
    e.set("A1", "=1/0");
    e.set("A2", "=FOO(1)");
    e.set("A3", '="x"*2');
    e.set("A4", "=ZZ999");
    e.set("A5", "=1+");
    e.set("A6", "=A1+1");
    expect(code(e.value("A1"))).toBe("#DIV/0!");
    expect(code(e.value("A2"))).toBe("#NAME?");
    expect(code(e.value("A3"))).toBe("#VALUE!");
    expect(code(e.value("A4"))).toBe("#REF!");
    expect(code(e.value("A5"))).toBe("#ERROR!");
    expect(code(e.value("A6"))).toBe("#DIV/0!"); // errors propagate
  });

  it("recalculates only dependents, in topological order", () => {
    e.set("A1", 1);
    e.set("B1", "=A1*2");
    e.set("C1", "=B1+A1");
    e.set("D1", "=C1*10");
    e.set("Z1", 99);
    e.set("Z2", "=Z1+1");
    const touched = e.set("A1", 5);
    expect(new Set(touched)).toEqual(new Set(["A1", "B1", "C1", "D1"]));
    expect(e.value("D1")).toBe(150);
    expect(e.value("Z2")).toBe(100);
  });

  it("evaluates a diamond once with fresh inputs", () => {
    e.set("A1", 2);
    e.set("B1", "=A1+1");
    e.set("C1", "=A1*3");
    e.set("D1", "=B1+C1");
    e.set("A1", 10);
    expect(e.value("D1")).toBe(41);
  });

  it("detects circular references and recovers when broken", () => {
    e.set("A1", "=B1+1");
    e.set("B1", "=C1+1");
    e.set("C1", "=A1+1");
    e.set("D1", "=A1*2");
    for (const k of ["A1", "B1", "C1", "D1"]) expect(code(e.value(k))).toBe("#CIRC!");
    e.set("C1", 1);
    expect(e.value("B1")).toBe(2);
    expect(e.value("A1")).toBe(3);
    expect(e.value("D1")).toBe(6);
  });

  it("treats a self reference as a cycle", () => {
    e.set("A1", "=A1+1");
    expect(code(e.value("A1"))).toBe("#CIRC!");
  });

  it("drops old precedents when a formula changes", () => {
    e.set("A1", 1);
    e.set("B1", 2);
    e.set("C1", "=A1");
    e.set("C1", "=B1");
    expect(e.dependentsOf("A1")).toEqual([]);
    expect(e.dependentsOf("B1")).toEqual(["C1"]);
  });

  it("loads a whole sheet at once", () => {
    e.load([
      ["A1", 3],
      ["A2", "=A1*A1"],
      ["A3", "=SUM(A1:A2)"],
    ]);
    expect(e.value("A3")).toBe(12);
    expect(e.isFormula("A2")).toBe(true);
    expect(e.isFormula("A1")).toBe(false);
  });

  it("keeps a long chain cheap to update", () => {
    const n = 2000;
    e.resize(n + 1, 2);
    e.set("A1", 1);
    for (let i = 2; i <= n; i++) e.set(`A${i}`, `=A${i - 1}+1`);
    e.set(`B1`, 7);
    expect(e.set("B1", 8)).toEqual(["B1"]);
    expect(e.set("A1", 10)).toHaveLength(n);
    expect(e.value(`A${n}`)).toBe(n + 9);
  });
});
