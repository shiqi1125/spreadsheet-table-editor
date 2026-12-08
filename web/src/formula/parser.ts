/**
 * Recursive-descent parser for spreadsheet formulas.
 *
 * Grammar, lowest precedence first:
 *   comparison := concat (("=" | "<>" | "<" | ">" | "<=" | ">=") concat)*
 *   concat     := additive ("&" additive)*
 *   additive   := term (("+" | "-") term)*
 *   term       := power (("*" | "/") power)*
 *   power      := unary ("^" unary)*
 *   unary      := ("-" | "+") unary | primary
 *   primary    := number | string | bool | ref (":" ref)? | ident "(" args ")" | "(" comparison ")"
 */

import { Addr, parseA1 } from "./address";
import { FormulaSyntaxError, Token, tokenize } from "./lexer";

export type Node =
  | { t: "num"; v: number }
  | { t: "str"; v: string }
  | { t: "bool"; v: boolean }
  | { t: "ref"; a: Addr }
  | { t: "range"; from: Addr; to: Addr }
  | { t: "call"; name: string; args: Node[] }
  | { t: "unary"; op: string; e: Node }
  | { t: "bin"; op: string; l: Node; r: Node };

const LEVELS: string[][] = [["=", "<>", "<", ">", "<=", ">="], ["&"], ["+", "-"], ["*", "/"]];

export function parseFormula(src: string): Node {
  const tokens = tokenize(src);
  let i = 0;
  const peek = (): Token | undefined => tokens[i];
  const next = (): Token => {
    const t = tokens[i++];
    if (!t) throw new FormulaSyntaxError("unexpected end of formula");
    return t;
  };
  const expect = (type: Token["type"]) => {
    const t = next();
    if (t.type !== type) throw new FormulaSyntaxError(`expected ${type} at ${t.pos}`);
    return t;
  };

  const binary = (level: number): Node => {
    if (level === LEVELS.length) return power();
    let left = binary(level + 1);
    for (;;) {
      const t = peek();
      if (!t || t.type !== "op" || !LEVELS[level].includes(t.value)) return left;
      i++;
      left = { t: "bin", op: t.value, l: left, r: binary(level + 1) };
    }
  };

  const power = (): Node => {
    let left = unary();
    while (peek()?.type === "op" && peek()!.value === "^") {
      i++;
      left = { t: "bin", op: "^", l: left, r: unary() };
    }
    return left;
  };

  const unary = (): Node => {
    const t = peek();
    if (t?.type === "op" && (t.value === "-" || t.value === "+")) {
      i++;
      return { t: "unary", op: t.value, e: unary() };
    }
    return primary();
  };

  const primary = (): Node => {
    const t = next();
    switch (t.type) {
      case "number":
        return { t: "num", v: Number(t.value) };
      case "string":
        return { t: "str", v: t.value };
      case "bool":
        return { t: "bool", v: t.value === "TRUE" };
      case "ref": {
        const a = parseA1(t.value);
        if (!a) throw new FormulaSyntaxError(`bad reference ${t.value}`);
        if (peek()?.type === "colon") {
          i++;
          const b = parseA1(expect("ref").value);
          if (!b) throw new FormulaSyntaxError("bad range");
          return {
            t: "range",
            from: { row: Math.min(a.row, b.row), col: Math.min(a.col, b.col) },
            to: { row: Math.max(a.row, b.row), col: Math.max(a.col, b.col) },
          };
        }
        return { t: "ref", a };
      }
      case "ident": {
        expect("lparen");
        const args: Node[] = [];
        if (peek()?.type !== "rparen") {
          args.push(binary(0));
          while (peek()?.type === "comma") {
            i++;
            args.push(binary(0));
          }
        }
        expect("rparen");
        return { t: "call", name: t.value, args };
      }
      case "lparen": {
        const e = binary(0);
        expect("rparen");
        return e;
      }
      default:
        throw new FormulaSyntaxError(`unexpected '${t.value}' at ${t.pos}`);
    }
  };

  const ast = binary(0);
  if (i < tokens.length) throw new FormulaSyntaxError(`unexpected '${tokens[i].value}' at ${tokens[i].pos}`);
  return ast;
}

/** Every cell a formula reads, with ranges expanded (capped to keep huge ranges cheap). */
export function references(node: Node, maxCells = 100_000): Addr[] {
  const out: Addr[] = [];
  const walk = (n: Node) => {
    switch (n.t) {
      case "ref":
        out.push(n.a);
        break;
      case "range":
        for (let r = n.from.row; r <= n.to.row; r++)
          for (let c = n.from.col; c <= n.to.col && out.length < maxCells; c++) out.push({ row: r, col: c });
        break;
      case "call":
        n.args.forEach(walk);
        break;
      case "unary":
        walk(n.e);
        break;
      case "bin":
        walk(n.l);
        walk(n.r);
        break;
      default:
        break;
    }
  };
  walk(node);
  return out;
}
