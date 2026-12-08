import { columnAt, columnOffsets, columnRange, rowRange } from "../src/grid/virtual";

describe("rowRange", () => {
  it("covers the viewport plus overscan", () => {
    expect(rowRange(0, 280, 28, 100_000, 5)).toEqual({ start: 0, end: 16 });
    expect(rowRange(28 * 1000, 280, 28, 100_000, 5)).toEqual({ start: 995, end: 1016 });
  });

  it("clamps at the end and handles empty sheets", () => {
    expect(rowRange(28 * 99_995, 280, 28, 100_000, 5).end).toBe(100_000);
    expect(rowRange(0, 280, 28, 0)).toEqual({ start: 0, end: 0 });
    expect(rowRange(-50, 280, 28, 10, 0).start).toBe(0);
  });

  it("renders a constant number of rows regardless of sheet size", () => {
    const small = rowRange(0, 600, 28, 1_000);
    const huge = rowRange(28 * 500_000, 600, 28, 1_000_000);
    expect(huge.end - huge.start).toBe(small.end - small.start + 6);
  });
});

describe("columns", () => {
  const offsets = columnOffsets([100, 50, 200, 80]);

  it("builds prefix sums", () => {
    expect(offsets).toEqual([0, 100, 150, 350, 430]);
  });

  it("finds the column under x", () => {
    expect(columnAt(offsets, 0)).toBe(0);
    expect(columnAt(offsets, 99)).toBe(0);
    expect(columnAt(offsets, 100)).toBe(1);
    expect(columnAt(offsets, 349)).toBe(2);
    expect(columnAt(offsets, 10_000)).toBe(3);
  });

  it("returns the columns intersecting the viewport", () => {
    expect(columnRange(offsets, 120, 100, 0)).toEqual({ start: 1, end: 3 });
    expect(columnRange(offsets, 0, 1000, 2)).toEqual({ start: 0, end: 4 });
  });

  it("scales to many columns", () => {
    const wide = columnOffsets(new Array(10_000).fill(120));
    expect(columnAt(wide, 120 * 5000 + 1)).toBe(5000);
  });
});
