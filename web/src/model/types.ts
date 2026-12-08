/**
 * Sheet data model shared by the grid, the formula engine and the
 * collaboration layer.
 *
 * Rows and columns are addressed by stable ids, never by position. Edits
 * therefore keep pointing at the right cell while other people insert, move
 * or delete rows. Deleted rows and columns stay in the order lists as
 * tombstones, so every id that an operation mentions as an anchor still
 * exists on every replica.
 */

export type ColumnType = "text" | "number" | "date" | "checkbox" | "dropdown";

export interface Column {
  id: string;
  name: string;
  type: ColumnType;
  width: number;
  options?: string[]; // dropdown choices
  deleted?: boolean;
}

export interface Row {
  id: string;
  parentId: string | null; // parent-child hierarchy
  collapsed?: boolean;
  deleted?: boolean;
}

export type CellValue = string | number | boolean | null;

export interface Cell {
  /** What the user typed; formulas start with "=". */
  raw: CellValue;
  /** Sheet version at which this cell was last written (per-cell versioning). */
  version: number;
}

export interface SheetState {
  id: string;
  name: string;
  version: number;
  columns: Column[]; // in display order, tombstones included
  rows: Row[]; // in display order, tombstones included
  cells: Record<string, Cell>; // key: cellKey(rowId, colId)
}

export const cellKey = (rowId: string, colId: string): string => `${rowId}:${colId}`;

export function emptySheet(id: string, name: string): SheetState {
  return { id, name, version: 0, columns: [], rows: [], cells: {} };
}
