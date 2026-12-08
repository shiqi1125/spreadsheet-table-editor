import { Addr } from "./address";
import { Node } from "./parser";

export type ErrorCode = "#DIV/0!" | "#VALUE!" | "#REF!" | "#NAME?" | "#CIRC!" | "#ERROR!" | "#N/A";

export class FormulaError {
  constructor(readonly code: ErrorCode) {}
  toString(): string {
    return this.code;
  }
}

export type Value = number | string | boolean | null | FormulaError;

export interface Scope {
  value(a: Addr): Value;
  inBounds(a: Addr): boolean;
}

const isErr = (v: unknown): v is FormulaError => v instanceof FormulaError;

function toNumber(v: Value): number | FormulaError {
  if (isErr(v)) return v;
  if (v === null || v === "") return 0;
  if (typeof v === "number") return v;
  if (typeof v === "boolean") return v ? 1 : 0;
  const n = Number(v);
  return Number.isFinite(n) ? n : new FormulaError("#VALUE!");
}

const toText = (v: Value): string => (v === null ? "" : typeof v === "boolean" ? (v ? "TRUE" : "FALSE") : String(v));
const truthy = (v: Value): boolean | FormulaError => {
  if (isErr(v)) return v;
  if (typeof v === "string") return v.length > 0 && v.toUpperCase() !== "FALSE";
  return Boolean(v);
};

/** Flattened argument values: ranges contribute every cell. */
function flatten(args: Node[], scope: Scope): Value[] {
  const out: Value[] = [];
  for (const a of args) {
    if (a.t === "range") {
      for (let r = a.from.row; r <= a.to.row; r++)
        for (let c = a.from.col; c <= a.to.col; c++) out.push(scope.value({ row: r, col: c }));
    } else out.push(evaluate(a, scope));
  }
  return out;
}

function numbersOf(vals: Value[]): number[] | FormulaError {
  const nums: number[] = [];
  for (const v of vals) {
    if (isErr(v)) return v;
    if (typeof v === "number") nums.push(v);
    else if (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v))) nums.push(Number(v));
  }
  return nums;
}

type Fn = (args: Node[], scope: Scope) => Value;

const aggregate = (f: (nums: number[]) => Value): Fn => (args, scope) => {
  const nums = numbersOf(flatten(args, scope));
  return isErr(nums) ? nums : f(nums);
};

const FUNCTIONS: Record<string, Fn> = {
  SUM: aggregate((n) => n.reduce((a, b) => a + b, 0)),
  AVERAGE: aggregate((n) => (n.length ? n.reduce((a, b) => a + b, 0) / n.length : new FormulaError("#DIV/0!"))),
  MIN: aggregate((n) => (n.length ? Math.min(...n) : 0)),
  MAX: aggregate((n) => (n.length ? Math.max(...n) : 0)),
  COUNT: aggregate((n) => n.length),
  COUNTA: (args, scope) => flatten(args, scope).filter((v) => v !== null && v !== "").length,
  IF: (args, scope) => {
    if (args.length < 2) return new FormulaError("#N/A");
    const c = truthy(evaluate(args[0], scope));
    if (isErr(c)) return c;
    return c ? evaluate(args[1], scope) : args[2] ? evaluate(args[2], scope) : false;
  },
  AND: (args, scope) => {
    for (const v of flatten(args, scope)) {
      const b = truthy(v);
      if (isErr(b) || !b) return b;
    }
    return true;
  },
  OR: (args, scope) => {
    for (const v of flatten(args, scope)) {
      const b = truthy(v);
      if (isErr(b) || b) return b;
    }
    return false;
  },
  NOT: (args, scope) => {
    const b = truthy(evaluate(args[0], scope));
    return isErr(b) ? b : !b;
  },
  ROUND: (args, scope) => {
    const n = toNumber(evaluate(args[0], scope));
    const d = args[1] ? toNumber(evaluate(args[1], scope)) : 0;
    if (isErr(n)) return n;
    if (isErr(d)) return d;
    const f = 10 ** d;
    return Math.round(n * f) / f;
  },
  ABS: (args, scope) => {
    const n = toNumber(evaluate(args[0], scope));
    return isErr(n) ? n : Math.abs(n);
  },
  CONCAT: (args, scope) => {
    const vals = flatten(args, scope);
    const err = vals.find(isErr);
    return err ?? vals.map(toText).join("");
  },
  LEN: (args, scope) => {
    const v = evaluate(args[0], scope);
    return isErr(v) ? v : toText(v).length;
  },
  UPPER: (args, scope) => {
    const v = evaluate(args[0], scope);
    return isErr(v) ? v : toText(v).toUpperCase();
  },
  LOWER: (args, scope) => {
    const v = evaluate(args[0], scope);
    return isErr(v) ? v : toText(v).toLowerCase();
  },
};

export const SUPPORTED_FUNCTIONS = Object.keys(FUNCTIONS);

function compare(op: string, l: Value, r: Value): boolean {
  const ln = typeof l === "number" ? l : null;
  const rn = typeof r === "number" ? r : null;
  const a: number | string = ln ?? toText(l).toLowerCase();
  const b: number | string = rn ?? toText(r).toLowerCase();
  switch (op) {
    case "=":
      return a === b;
    case "<>":
      return a !== b;
    case "<":
      return a < b;
    case ">":
      return a > b;
    case "<=":
      return a <= b;
    default:
      return a >= b;
  }
}

export function evaluate(node: Node, scope: Scope): Value {
  switch (node.t) {
    case "num":
      return node.v;
    case "str":
      return node.v;
    case "bool":
      return node.v;
    case "ref":
      return scope.inBounds(node.a) ? scope.value(node.a) : new FormulaError("#REF!");
    case "range":
      return new FormulaError("#VALUE!"); // a bare range outside a function
    case "call": {
      const fn = FUNCTIONS[node.name];
      return fn ? fn(node.args, scope) : new FormulaError("#NAME?");
    }
    case "unary": {
      const n = toNumber(evaluate(node.e, scope));
      return isErr(n) ? n : node.op === "-" ? -n : n;
    }
    case "bin": {
      const l = evaluate(node.l, scope);
      const r = evaluate(node.r, scope);
      if (isErr(l)) return l;
      if (isErr(r)) return r;
      if (node.op === "&") return toText(l) + toText(r);
      if (["=", "<>", "<", ">", "<=", ">="].includes(node.op)) return compare(node.op, l, r);
      const a = toNumber(l);
      const b = toNumber(r);
      if (isErr(a)) return a;
      if (isErr(b)) return b;
      switch (node.op) {
        case "+":
          return a + b;
        case "-":
          return a - b;
        case "*":
          return a * b;
        case "/":
          return b === 0 ? new FormulaError("#DIV/0!") : a / b;
        case "^":
          return a ** b;
        default:
          return new FormulaError("#ERROR!");
      }
    }
  }
}
