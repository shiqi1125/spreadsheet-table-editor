#!/usr/bin/env node
/**
 * Create a sheet filled with generated data through the import API.
 *
 *   node scripts/seed-sheet.mjs --rows 100000 --cols 50 [--formulas] [--url http://localhost:8080]
 *
 * Columns cycle through every column type; with --formulas every tenth
 * column holds a formula over the cells to its left.
 */

const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, a, i, all) => {
    if (a.startsWith("--")) acc.push([a.slice(2), all[i + 1]?.startsWith("--") || all[i + 1] === undefined ? "true" : all[i + 1]]);
    return acc;
  }, []),
);
const url = args.url ?? "http://localhost:8080";
const rows = Number(args.rows ?? 1000);
const cols = Number(args.cols ?? 10);
const formulas = args.formulas === "true";
const CHUNK = 10_000;

const TYPES = ["text", "number", "date", "checkbox", "dropdown"];
const STATUS = ["Not started", "In progress", "Blocked", "Done"];
const WORDS = ["alpha", "bravo", "charlie", "delta", "echo", "foxtrot", "golf", "hotel", "india", "juliet"];

function letters(n) {
  let s = "";
  for (n += 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

function value(type, r, c) {
  switch (type) {
    case "number":
      return Math.round(((r * 7919 + c * 104729) % 100000) / 10) / 10;
    case "date":
      return new Date(Date.UTC(2027, 0, 1 + ((r + c) % 365))).toISOString().slice(0, 10);
    case "checkbox":
      return (r + c) % 3 === 0;
    case "dropdown":
      return STATUS[(r + c) % STATUS.length];
    default:
      return `${WORDS[(r + c) % WORDS.length]} ${r + 1}`;
  }
}

async function post(path, body) {
  const res = await fetch(url + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`${path}: ${res.status} ${await res.text()}`);
  return res.json();
}

async function main() {
  const sheet = await post("/api/sheets", { name: args.name ?? `Generated ${rows}x${cols}` });
  const send = async (ops) => {
    for (let i = 0; i < ops.length; i += CHUNK) await post(`/api/sheets/${sheet.id}/ops`, { ops: ops.slice(i, i + CHUNK) });
  };

  const columns = Array.from({ length: cols }, (_, c) => {
    const type = formulas && c % 10 === 9 ? "number" : TYPES[c % TYPES.length];
    return { id: `c${c}`, name: `${letters(c)} ${type}`, type, width: type === "text" ? 160 : 110, options: type === "dropdown" ? STATUS : undefined };
  });
  await send(columns.map((column, c) => ({ kind: "insertColumn", column, afterColId: c ? `c${c - 1}` : null })));
  await send(Array.from({ length: rows }, (_, r) => ({ kind: "insertRow", row: { id: `r${r}`, parentId: null }, afterRowId: r ? `r${r - 1}` : null })));

  let batch = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const col = columns[c];
      const v = formulas && c % 10 === 9 ? `=SUM(${letters(c - 9)}${r + 1}:${letters(c - 1)}${r + 1})` : value(col.type, r, c);
      batch.push({ kind: "setCell", rowId: `r${r}`, colId: col.id, value: v });
      if (batch.length === CHUNK) {
        await send(batch);
        batch = [];
      }
    }
    if (r % 10_000 === 0) process.stdout.write(`\rrow ${r}/${rows}`);
  }
  await send(batch);
  console.log(`\nsheet ${sheet.id} ready: ${url.replace(":8080", ":5173")}/#/sheets/${sheet.id}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
