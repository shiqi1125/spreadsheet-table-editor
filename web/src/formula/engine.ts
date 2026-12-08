/**
 * Formula engine with incremental recalculation.
 *
 * Every formula cell records the cells it reads (its precedents); the
 * reverse edges (dependents) form the dependency graph. When a cell changes,
 * only the cells that transitively depend on it are recomputed, in
 * topological order, so each is evaluated once after all of its inputs.
 * Cells that are part of a cycle cannot be ordered and get #CIRC!.
 */

import { Addr, parseA1, toA1 } from "./address";
import { FormulaSyntaxError } from "./lexer";
import { Node, parseFormula, references } from "./parser";
import { FormulaError, Value, evaluate } from "./evaluate";

type Raw = string | number | boolean | null;

interface Entry {
  raw: Raw;
  ast: Node | null; // set for formulas that parsed
  parseError: boolean;
  value: Value;
}

export class FormulaEngine {
  private cells = new Map<string, Entry>();
  private precedents = new Map<string, Set<string>>();
  private dependents = new Map<string, Set<string>>();

  constructor(
    private rows: number,
    private cols: number,
  ) {}

  resize(rows: number, cols: number): void {
    this.rows = rows;
    this.cols = cols;
  }

  /** Load many cells at once and compute everything (used after structural changes). */
  load(cells: Iterable<[string, Raw]>): void {
    this.cells.clear();
    this.precedents.clear();
    this.dependents.clear();
    const keys: string[] = [];
    for (const [key, raw] of cells) {
      this.store(key, raw);
      keys.push(key);
    }
    this.recalc(keys.filter((k) => this.cells.get(k)?.ast || this.cells.get(k)?.parseError));
  }

  value(a1: string): Value {
    return this.cells.get(a1)?.value ?? null;
  }

  /** Set one cell; returns every address whose value was recomputed. */
  set(a1: string, raw: Raw): string[] {
    this.store(a1, raw);
    return this.recalc([a1]);
  }

  private store(key: string, raw: Raw): void {
    for (const p of this.precedents.get(key) ?? []) this.dependents.get(p)?.delete(key);
    this.precedents.delete(key);

    const entry: Entry = { raw, ast: null, parseError: false, value: literal(raw) };
    if (typeof raw === "string" && raw.startsWith("=")) {
      try {
        entry.ast = parseFormula(raw.slice(1));
        const refs = new Set(references(entry.ast).map(toA1));
        this.precedents.set(key, refs);
        for (const r of refs) {
          if (!this.dependents.has(r)) this.dependents.set(r, new Set());
          this.dependents.get(r)!.add(key);
        }
      } catch (e) {
        if (!(e instanceof FormulaSyntaxError)) throw e;
        entry.parseError = true;
        entry.value = new FormulaError("#ERROR!");
      }
    }
    if (raw === null || raw === "") this.cells.delete(key);
    else this.cells.set(key, entry);
  }

  /** Recompute `changed` and everything downstream of it. */
  private recalc(changed: string[]): string[] {
    // collect the affected subgraph
    const affected = new Set<string>();
    const stack = [...changed];
    while (stack.length) {
      const k = stack.pop()!;
      if (affected.has(k)) continue;
      affected.add(k);
      for (const d of this.dependents.get(k) ?? []) stack.push(d);
    }

    // Kahn's algorithm restricted to the affected cells
    const indegree = new Map<string, number>();
    for (const k of affected) indegree.set(k, 0);
    for (const k of affected)
      for (const d of this.dependents.get(k) ?? []) if (affected.has(d)) indegree.set(d, indegree.get(d)! + 1);
    const queue = [...affected].filter((k) => indegree.get(k) === 0);
    const order: string[] = [];
    while (queue.length) {
      const k = queue.shift()!;
      order.push(k);
      for (const d of this.dependents.get(k) ?? []) {
        if (!affected.has(d)) continue;
        indegree.set(d, indegree.get(d)! - 1);
        if (indegree.get(d) === 0) queue.push(d);
      }
    }

    const scope = {
      value: (a: Addr) => this.cells.get(toA1(a))?.value ?? null,
      inBounds: (a: Addr) => a.row < this.rows && a.col < this.cols,
    };
    for (const k of order) {
      const e = this.cells.get(k);
      if (e?.ast) e.value = evaluate(e.ast, scope);
    }
    // whatever was never ordered sits on (or behind) a cycle
    const evaluated = new Set(order);
    for (const k of affected) {
      if (evaluated.has(k)) continue;
      const e = this.cells.get(k);
      if (e?.ast) e.value = new FormulaError("#CIRC!");
    }
    return [...affected];
  }

  dependentsOf(a1: string): string[] {
    return [...(this.dependents.get(a1) ?? [])];
  }

  isFormula(a1: string): boolean {
    return Boolean(this.cells.get(a1)?.ast || this.cells.get(a1)?.parseError);
  }
}

function literal(raw: Raw): Value {
  if (typeof raw !== "string") return raw;
  if (raw.trim() !== "" && Number.isFinite(Number(raw))) return Number(raw);
  return raw;
}

export function validAddress(a1: string): boolean {
  return parseA1(a1) !== null;
}
