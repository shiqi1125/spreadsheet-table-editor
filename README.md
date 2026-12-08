# Collaborative Spreadsheet Table Editor

A spreadsheet-style table editor for large sheets that several people edit at the same time. The client is React and TypeScript. The server is Java and Spring Boot, with PostgreSQL for storage.

## Features

**Grid**
- Virtualized rendering. Only the rows and columns inside the viewport, plus a small overscan, are mounted. The DOM stays the same size whether the sheet has a hundred rows or a hundred thousand.
- Rows have a fixed height, so the visible row range is plain arithmetic. Column offsets are prefix sums, so finding the columns under the viewport is a binary search, even with very wide sheets.
- Keyboard navigation and editing:
  - Arrow keys move the selection; Enter or F2 starts editing, or you can just start typing.
  - Tab moves right; Delete clears a cell; Space toggles a checkbox.
  - Ctrl/Cmd+Z undoes and Ctrl/Cmd+Shift+Z (or Ctrl+Y) redoes.
- Resizable columns, and a sticky header and row gutter.

**Typed columns**
- Column types: text, number, date, checkbox and dropdown (with a list of options).
- Input is parsed by column type: thousands separators are stripped from numbers, dates are normalized to `YYYY-MM-DD`, and `yes`/`x`/`1` count as checked.
- Sorting compares by type and keeps blanks last in both directions.

**Parent-child rows**
- Tab on the first column indents a row under the row above it; Shift+Tab outdents it.
- Parents can be collapsed and expanded.
- Sorting reorders siblings within each parent, so children never leave their parent.
- Filters keep every ancestor of a matching row, so a match deep in the tree is shown in context.
- Filter operators: contains, equals, greater/less than, checked/unchecked, empty/not empty. Multiple filters are combined with AND, and they apply to computed formula values.

**Formulas**
- A recursive-descent parser covers arithmetic (`+ - * / ^`), unary minus, string concatenation (`&`), comparisons, A1 references, `$` absolute references and ranges (`A1:C10`).
- Built-in functions: `SUM`, `AVERAGE`, `MIN`, `MAX`, `COUNT`, `COUNTA`, `IF`, `AND`, `OR`, `NOT`, `ROUND`, `ABS`, `CONCAT`, `LEN`, `UPPER` and `LOWER`.
- Each formula records the cells it reads, and those reverse edges form a dependency graph. Editing a cell recomputes only the cells that depend on it, directly or indirectly. They are recomputed in topological order (Kahn's algorithm), so each one is evaluated once, after all of its inputs.
- Circular references are detected (the cells that cannot be ordered) and shown as `#CIRC!`. They recover as soon as the cycle is broken.
- Spreadsheet error values propagate through formulas: `#DIV/0!`, `#VALUE!`, `#REF!`, `#NAME?` and `#ERROR!`.
- A value edit only recalculates the affected cells. Inserting, deleting or moving a row or column shifts A1 positions, so it rebuilds the dependency graph.

**Real-time collaboration**
- Every change is a small operation, such as `setCell`, `insertRow`, `moveRow`, `moveColumn` or `updateColumn`. Rows and columns are addressed by stable ids, never by position. Deleted rows and columns stay in the sheet as tombstones, so any row or column an operation refers to still exists on every copy.
- Edits are applied locally right away and sent over a WebSocket.
- The server gives each operation a version. An operation made against an older version is transformed against the operations other people made in the meantime, using operational transformation:
  - Two rows or columns inserted or moved to the same spot keep a stable order.
  - Two moves that would nest rows under each other are resolved.
  - A cell written by two people at once ends with the later write.
- The client keeps the last state the server confirmed. When a remote operation arrives, the client applies it to that state, then transforms and replays its own unconfirmed operations on top, using the same transform function as the server. Every copy therefore ends in the same state.
- Each cell stores the version of its last write. If your edit replaced a value someone else wrote at the same time, the server says so and the toolbar shows it.
- Undo and redo use a per-user command stack. Each step records the inverse of what it did, and undo sends that inverse as a new operation, so it never reverts other people's later edits. A paste or other group of operations is undone as one step.
- Collaborators' selected cells are shown with a colored outline, and their initials appear in the header.
- After a reconnect, the client asks for the operations it missed and resends its unconfirmed ones. The server ignores operation ids it has already applied.

**Server and storage**
- Each open sheet is held in memory, and its operations are applied one at a time to give a single total order. The acknowledgement to the sender and the broadcast to everyone else are sent under the same lock, so every connection receives messages in version order.
- Operations are appended to an op log in PostgreSQL. They are buffered in memory and written in batches with JDBC batch inserts, off the editing path. Inserts are idempotent on the operation id, so a failed batch is simply retried.
- The server writes periodic snapshots, so loading a sheet means reading the latest snapshot plus the operations recorded after it. Larger sheets are snapshotted less often, to keep the copy cost in proportion.
- The schema is managed with Flyway migrations.
- The REST API covers creating, listing, renaming and soft-deleting sheets, the current sheet state, operation history and batch import.
- WebSocket connections are only accepted from the configured origins.

## Layout

```
web/                     React + TypeScript client (Vite)
  src/model/             sheet types, operations, applyOp and inverses, hierarchy view (sort/filter)
  src/formula/           lexer, recursive-descent parser, evaluator, dependency-graph engine
  src/collab/            operational transformation and the WebSocket collaboration client
  src/grid/              virtualization math, the grid and the cell editor
  src/history/           undo/redo stack
  src/components/        sheet list, sheet view, toolbar
  tests/                 Jest + React Testing Library
  e2e/                   Playwright end-to-end tests
  scripts/seed-sheet.mjs generates a large sheet through the import API
server/                  Java 21 + Spring Boot
  model/                 operations (shared JSON format with the client) and SheetState
  collab/                transform, per-sheet session, collaboration service
  ws/                    WebSocket protocol and handler
  persistence/           JDBC repository and the batched op writer
  api/                   REST controller
  resources/db/migration Flyway schema
```

## Running locally

Start PostgreSQL and the server:

```bash
docker compose up -d db
cd server && mvn spring-boot:run
```

or run both in containers with `docker compose up --build`.

Start the client. The dev server proxies `/api` and `/ws` to `localhost:8080`:

```bash
cd web
npm install
npm run dev      # http://localhost:5173
```

To try a large sheet, generate one with mixed column types and, optionally, formula columns:

```bash
npm run seed -- --rows 100000 --cols 50 --formulas
```

## Configuration

| Setting | Default | |
| --- | --- | --- |
| `DATABASE_URL`, `DATABASE_USER`, `DATABASE_PASSWORD` | `jdbc:postgresql://localhost:5432/sheets`, `sheets`, `sheets` | PostgreSQL connection |
| `ALLOWED_ORIGINS` | `http://localhost:5173,http://localhost:4173` | origins allowed to open the WebSocket |
| `sheets.persistence.flush-interval-ms` | `100` | how often buffered ops are written |
| `sheets.persistence.batch-size` | `500` | ops per batch insert |
| `sheets.persistence.snapshot-every` | `500` | minimum ops between snapshots |
| `sheets.collab.log-capacity` | `10000` | ops kept in memory per sheet for late ops and reconnects |

## API

| Method | Path | |
| --- | --- | --- |
| `GET` | `/api/sheets` | recent sheets |
| `POST` | `/api/sheets` | create `{ "name": "..." }` |
| `GET` | `/api/sheets/{id}` | current state: columns, rows, cells, version |
| `PATCH` | `/api/sheets/{id}` | rename |
| `DELETE` | `/api/sheets/{id}` | soft delete |
| `GET` | `/api/sheets/{id}/ops?since=N` | operations after version N |
| `POST` | `/api/sheets/{id}/ops` | apply a batch of operations `{ "ops": [...] }` |
| `WS` | `/ws/sheets/{id}?name=...` | collaboration channel |

WebSocket messages are JSON with a `type` field:

- **Client to server:** `hello` (with the last version the client has), `op` (with `opId`, `baseVersion` and the operation) and `presence` (the selected cell).
- **Server to client:** `ack` (the version given to your op, plus `dropped` and `overwrote` flags), `op` (someone else's operation), `presence` and `error`.

## Tests

```bash
cd web && npm test              # Jest: parser, formula engine, ops and inverses, OT convergence, view, virtualization, grid
cd web && npm run test:e2e      # Playwright against a running server
cd server && mvn verify         # JUnit 5, Mockito, MockMvc, Testcontainers (PostgreSQL)
```

The convergence tests on both sides run randomized interleavings of edits from several clients: inserts, moves, nesting, deletes, restores, column moves and cell writes. At the end, they check that every client's state equals the server's. CI runs the web and server suites with coverage reports, then the Playwright suite against the built client and a live server backed by PostgreSQL.
