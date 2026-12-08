import { useMemo, useState } from "react";

import { Grid, PeerCursor } from "../grid/Grid";
import { FilterSpec, SortSpec, liveColumns, visibleRows } from "../model/view";
import { useSheet } from "../useSheet";
import { Toolbar } from "./Toolbar";

const PEER_COLORS = ["#e8590c", "#2f9e44", "#1971c2", "#9c36b5", "#c2255c", "#0c8599"];

export function SheetView({ sheetId, userName }: { sheetId: string; userName: string }) {
  const { state, display, raw, commands, presence, conflicts, canUndo, canRedo, pending } = useSheet(sheetId, userName);
  const [sort, setSort] = useState<SortSpec | null>(null);
  const [filters, setFilters] = useState<FilterSpec[]>([]);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());

  const columns = useMemo(() => (state ? liveColumns(state) : []), [state]);
  const rows = useMemo(() => {
    if (!state) return [];
    const byId = new Map(columns.map((c) => [c.id, c]));
    return visibleRows(state, { sort, filters, collapsed, display: (r, c) => display(r, c, byId.get(c)) });
  }, [state, sort, filters, collapsed, display, columns]);
  const peers: PeerCursor[] = presence.map((p, i) => ({ ...p, color: PEER_COLORS[i % PEER_COLORS.length] }));

  if (!state) return <div className="loading">Loading…</div>;

  return (
    <div className="sheet-view">
      <header>
        <a href="#/">← Sheets</a>
        <h2>{state.name}</h2>
        <div className="peers">
          {peers.map((p) => (
            <span key={p.clientId} className="peer" style={{ background: p.color }} title={p.name}>
              {p.name.slice(0, 1).toUpperCase()}
            </span>
          ))}
        </div>
      </header>
      <Toolbar
        columns={columns}
        sort={sort}
        filters={filters}
        canUndo={canUndo}
        canRedo={canRedo}
        pending={pending}
        conflicts={conflicts}
        onAddRow={() => commands.insertRow(state.rows.length ? state.rows[state.rows.length - 1].id : null)}
        onAddColumn={(name, type, options) =>
          commands.addColumn(name, type, columns.length ? columns[columns.length - 1].id : null, options)
        }
        onSort={setSort}
        onFilters={setFilters}
        onUndo={commands.undo}
        onRedo={commands.redo}
      />
      <Grid
        rows={rows}
        columns={columns}
        display={display}
        raw={raw}
        onEdit={commands.setCell}
        onSelect={commands.select}
        onUndo={commands.undo}
        onRedo={commands.redo}
        collapsed={collapsed}
        peers={peers}
        onToggleCollapse={(id) =>
          setCollapsed((s) => {
            const n = new Set(s);
            if (n.has(id)) n.delete(id);
            else n.add(id);
            return n;
          })
        }
        onIndent={(id, outdent) => (outdent ? commands.outdent(id) : commands.indent(id))}
        onColumnResize={(colId, width) => commands.updateColumn(colId, { width })}
        onHeaderClick={(colId) =>
          setSort((s) => (s?.colId !== colId ? { colId, dir: "asc" } : s.dir === "asc" ? { colId, dir: "desc" } : null))
        }
      />
    </div>
  );
}
