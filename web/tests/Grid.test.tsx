import { fireEvent, render, screen } from "@testing-library/react";

import { coerce } from "../src/grid/CellEditor";
import { Grid, GridProps } from "../src/grid/Grid";
import { Column } from "../src/model/types";
import { VisibleRow } from "../src/model/view";

const columns: Column[] = [
  { id: "name", name: "Task", type: "text", width: 160 },
  { id: "qty", name: "Qty", type: "number", width: 80 },
  { id: "done", name: "Done", type: "checkbox", width: 60 },
];

function rows(n: number): VisibleRow[] {
  return Array.from({ length: n }, (_, i) => ({ row: { id: `r${i}`, parentId: null }, depth: 0, hasChildren: false }));
}

function renderGrid(overrides: Partial<GridProps> = {}) {
  const data = new Map<string, unknown>();
  const onEdit = jest.fn((r: string, c: string, v: unknown) => data.set(`${r}:${c}`, v));
  const props: GridProps = {
    rows: rows(100_000),
    columns,
    raw: (r, c) => data.get(`${r}:${c}`) ?? null,
    display: (r, c) => String(data.get(`${r}:${c}`) ?? (c === "name" ? `task ${r}` : "")),
    onEdit,
    height: 400,
    width: 600,
    ...overrides,
  };
  render(<Grid {...props} />);
  return { onEdit, grid: screen.getByRole("grid") };
}

describe("Grid", () => {
  it("mounts only the visible window of a large sheet", () => {
    renderGrid();
    const cells = screen.getAllByRole("gridcell");
    expect(cells.length).toBeLessThan(100);
    expect(screen.getByText("task r0")).toBeInTheDocument();
    expect(screen.queryByText("task r5000")).not.toBeInTheDocument();
  });

  it("renders rows further down after scrolling", () => {
    const { grid } = renderGrid();
    fireEvent.scroll(grid, { target: { scrollTop: 28 * 5000 } });
    expect(screen.getByText("task r5000")).toBeInTheDocument();
    expect(screen.queryByText("task r0")).not.toBeInTheDocument();
  });

  it("edits a cell by typing and commits on Enter", () => {
    const { grid, onEdit } = renderGrid();
    fireEvent.keyDown(grid, { key: "ArrowRight" });
    fireEvent.keyDown(grid, { key: "4" });
    const editor = screen.getByLabelText("cell editor");
    fireEvent.change(editor, { target: { value: "42" } });
    fireEvent.keyDown(editor, { key: "Enter" });
    expect(onEdit).toHaveBeenCalledWith("r0", "qty", 42);
  });

  it("cancels an edit with Escape", () => {
    const { grid, onEdit } = renderGrid();
    fireEvent.keyDown(grid, { key: "x" });
    fireEvent.keyDown(screen.getByLabelText("cell editor"), { key: "Escape" });
    expect(onEdit).not.toHaveBeenCalled();
    expect(screen.queryByLabelText("cell editor")).not.toBeInTheDocument();
  });

  it("toggles checkboxes and clears cells from the keyboard", () => {
    const { grid, onEdit } = renderGrid();
    fireEvent.keyDown(grid, { key: "ArrowRight" });
    fireEvent.keyDown(grid, { key: "ArrowRight" });
    fireEvent.keyDown(grid, { key: " " });
    expect(onEdit).toHaveBeenLastCalledWith("r0", "done", true);
    fireEvent.keyDown(grid, { key: "Delete" });
    expect(onEdit).toHaveBeenLastCalledWith("r0", "done", null);
  });

  it("routes undo, redo and indent shortcuts", () => {
    const onUndo = jest.fn();
    const onRedo = jest.fn();
    const onIndent = jest.fn();
    const { grid } = renderGrid({ onUndo, onRedo, onIndent });
    fireEvent.keyDown(grid, { key: "z", ctrlKey: true });
    fireEvent.keyDown(grid, { key: "z", ctrlKey: true, shiftKey: true });
    fireEvent.keyDown(grid, { key: "ArrowDown" });
    fireEvent.keyDown(grid, { key: "Tab" });
    fireEvent.keyDown(grid, { key: "Tab", shiftKey: true });
    expect(onUndo).toHaveBeenCalledTimes(1);
    expect(onRedo).toHaveBeenCalledTimes(1);
    expect(onIndent.mock.calls).toEqual([
      ["r1", false],
      ["r1", true],
    ]);
  });

  it("shows other users' cursors", () => {
    renderGrid({ peers: [{ clientId: "b", name: "Bea", rowId: "r1", colId: "name", color: "red" }] });
    expect(screen.getByTitle("Bea")).toHaveTextContent("task r1");
  });

  it("marks formula errors", () => {
    renderGrid({ display: (r, c) => (r === "r0" && c === "qty" ? "#DIV/0!" : "") });
    expect(screen.getByText("#DIV/0!")).toHaveClass("error");
  });
});

describe("coerce", () => {
  const col = (type: Column["type"]): Column => ({ id: "x", name: "x", type, width: 10 });

  it("parses input by column type", () => {
    expect(coerce("1,234.5", col("number"))).toBe(1234.5);
    expect(coerce("abc", col("number"))).toBe("abc");
    expect(coerce("yes", col("checkbox"))).toBe(true);
    expect(coerce("2027-06-15", col("date"))).toBe("2027-06-15");
    expect(coerce("", col("text"))).toBeNull();
    expect(coerce("=SUM(A1:A3)", col("number"))).toBe("=SUM(A1:A3)");
  });
});
