/**
 * Per-user undo and redo. Each local edit is stored with its inverse,
 * computed before the edit was applied. Undo submits the inverse as a new
 * operation, so collaborators see it like any other change and their own
 * later edits to other cells are left alone.
 */

import { Op, applyOp, inverseOf } from "../model/ops";
import { SheetState } from "../model/types";

interface Entry {
  forward: Op[];
  inverse: Op[];
}

export class UndoStack {
  private undoStack: Entry[] = [];
  private redoStack: Entry[] = [];

  constructor(private readonly limit = 200) {}

  /** Record a group of ops applied together (e.g. a paste) as one undo step. */
  record(before: SheetState, ops: Op[]): void {
    const inverse: Op[] = [];
    let s = before;
    for (const op of ops) {
      const inv = inverseOf(s, op);
      if (inv) inverse.unshift(inv);
      s = applyOp(s, op, s.version);
    }
    if (!inverse.length) return;
    this.undoStack.push({ forward: ops, inverse });
    if (this.undoStack.length > this.limit) this.undoStack.shift();
    this.redoStack = [];
  }

  undo(): Op[] | null {
    const e = this.undoStack.pop();
    if (!e) return null;
    this.redoStack.push(e);
    return e.inverse;
  }

  redo(): Op[] | null {
    const e = this.redoStack.pop();
    if (!e) return null;
    this.undoStack.push(e);
    return e.forward;
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }
}
