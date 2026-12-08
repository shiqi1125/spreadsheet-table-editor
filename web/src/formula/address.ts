/** A1-style cell addresses: column letters plus a 1-based row number. */

export interface Addr {
  row: number; // 0-based
  col: number; // 0-based
}

export function colToLetters(col: number): string {
  let s = "";
  let n = col + 1;
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

export function lettersToCol(letters: string): number {
  let n = 0;
  for (const ch of letters.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

export function toA1(a: Addr): string {
  return `${colToLetters(a.col)}${a.row + 1}`;
}

const A1 = /^\$?([A-Za-z]{1,3})\$?(\d{1,7})$/;

export function parseA1(ref: string): Addr | null {
  const m = A1.exec(ref);
  if (!m) return null;
  const row = Number(m[2]) - 1;
  return row < 0 ? null : { row, col: lettersToCol(m[1]) };
}
