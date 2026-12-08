import { colToLetters, lettersToCol, parseA1 } from "../src/formula/address";
import { FormulaSyntaxError, tokenize } from "../src/formula/lexer";
import { parseFormula, references } from "../src/formula/parser";

describe("addresses", () => {
  it("round-trips column letters", () => {
    for (const n of [0, 1, 25, 26, 27, 51, 52, 701, 702, 16383]) expect(lettersToCol(colToLetters(n))).toBe(n);
    expect(colToLetters(0)).toBe("A");
    expect(colToLetters(26)).toBe("AA");
    expect(colToLetters(701)).toBe("ZZ");
  });

  it("parses A1 references, including absolute ones", () => {
    expect(parseA1("B3")).toEqual({ row: 2, col: 1 });
    expect(parseA1("$AA$10")).toEqual({ row: 9, col: 26 });
    expect(parseA1("A0")).toBeNull();
    expect(parseA1("hello")).toBeNull();
  });
});

describe("lexer", () => {
  it("splits operators, refs and strings", () => {
    const types = tokenize('SUM(A1:B2) >= 3 & "x""y"').map((t) => t.type);
    expect(types).toEqual(["ident", "lparen", "ref", "colon", "ref", "rparen", "op", "number", "op", "string"]);
  });

  it("unescapes doubled quotes", () => {
    expect(tokenize('"say ""hi"""')[0].value).toBe('say "hi"');
  });

  it("rejects stray characters", () => {
    expect(() => tokenize("1 # 2")).toThrow(FormulaSyntaxError);
  });
});

describe("parser", () => {
  it("respects precedence and associativity", () => {
    expect(parseFormula("1+2*3")).toEqual({
      t: "bin",
      op: "+",
      l: { t: "num", v: 1 },
      r: { t: "bin", op: "*", l: { t: "num", v: 2 }, r: { t: "num", v: 3 } },
    });
    const sub = parseFormula("10-4-3");
    expect(sub).toMatchObject({ op: "-", l: { op: "-" }, r: { v: 3 } });
  });

  it("binds unary minus tighter than power operands", () => {
    expect(parseFormula("-2^2")).toMatchObject({ t: "bin", op: "^", l: { t: "unary" } });
  });

  it("normalizes ranges regardless of corner order", () => {
    expect(parseFormula("SUM(B3:A1)")).toMatchObject({
      t: "call",
      args: [{ t: "range", from: { row: 0, col: 0 }, to: { row: 2, col: 1 } }],
    });
  });

  it("parses nested calls with no arguments", () => {
    expect(parseFormula("IF(AND(A1>0, B1<>\"\"), CONCAT(), 0)")).toMatchObject({ t: "call", name: "IF" });
  });

  it.each(["1+", "SUM(1,", "(1", "1 2", "A1:", "FOO"])("reports a syntax error for %s", (src) => {
    expect(() => parseFormula(src)).toThrow(FormulaSyntaxError);
  });

  it("lists referenced cells with ranges expanded", () => {
    const refs = references(parseFormula("A1 + SUM(B1:C2)"));
    expect(refs).toHaveLength(5);
    expect(refs).toContainEqual({ row: 1, col: 2 });
  });
});
