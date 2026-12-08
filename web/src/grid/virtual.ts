/**
 * Virtualization math. Only the rows and columns that intersect the
 * viewport (plus a small overscan margin) are rendered, so the DOM size stays
 * constant no matter how big the sheet is.
 */

export interface Range {
  start: number; // first index to render
  end: number; // one past the last index
}

/** Rows have a fixed height, so the visible range is pure arithmetic. */
export function rowRange(scrollTop: number, viewport: number, rowHeight: number, count: number, overscan = 6): Range {
  if (count === 0) return { start: 0, end: 0 };
  const first = Math.floor(Math.max(0, scrollTop) / rowHeight);
  const visible = Math.ceil(viewport / rowHeight) + 1;
  return {
    start: Math.max(0, first - overscan),
    end: Math.min(count, first + visible + overscan),
  };
}

/** Left edge of every column plus the total width at the end (prefix sums). */
export function columnOffsets(widths: number[]): number[] {
  const out = new Array<number>(widths.length + 1);
  out[0] = 0;
  for (let i = 0; i < widths.length; i++) out[i + 1] = out[i] + widths[i];
  return out;
}

/** Index of the column containing x (binary search over the offsets). */
export function columnAt(offsets: number[], x: number): number {
  let lo = 0;
  let hi = offsets.length - 2;
  if (hi < 0) return 0;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (offsets[mid] <= x) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** Columns intersecting [scrollLeft, scrollLeft + viewport). */
export function columnRange(offsets: number[], scrollLeft: number, viewport: number, overscan = 2): Range {
  const count = offsets.length - 1;
  if (count <= 0) return { start: 0, end: 0 };
  const first = columnAt(offsets, Math.max(0, scrollLeft));
  const last = columnAt(offsets, scrollLeft + viewport);
  return { start: Math.max(0, first - overscan), end: Math.min(count, last + 1 + overscan) };
}
