package com.tableeditor.model;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.function.Function;

/**
 * Server copy of a sheet. {@link #apply} follows exactly the same rules as
 * {@code applyOp} in the web client, so both sides compute the same state
 * from the same sequence of ops.
 */
public class SheetState {

    private String id;
    private String name;
    private long version;
    private List<Column> columns = new ArrayList<>();
    private List<Row> rows = new ArrayList<>();
    private Map<String, Cell> cells = new LinkedHashMap<>();

    public SheetState() {
    }

    public SheetState(String id, String name) {
        this.id = id;
        this.name = name;
    }

    public static String cellKey(String rowId, String colId) {
        return rowId + ":" + colId;
    }

    public void apply(Op op, long newVersion) {
        version = newVersion;
        switch (op) {
            case Op.SetCell o -> cells.put(cellKey(o.rowId(), o.colId()), new Cell(o.value(), newVersion));
            case Op.InsertRow o -> {
                if (indexOf(rows, o.row().id(), Row::id) < 0) {
                    insertAfter(rows, o.row(), o.afterRowId(), Row::id);
                }
            }
            case Op.DeleteRow o -> replace(rows, o.rowId(), Row::id, r -> r.withDeleted(true));
            case Op.RestoreRow o -> replace(rows, o.rowId(), Row::id, r -> r.withDeleted(false));
            case Op.MoveRow o -> {
                int i = indexOf(rows, o.rowId(), Row::id);
                if (i >= 0 && !Objects.equals(o.afterRowId(), o.rowId()) && !isInSubtree(o.rowId(), o.parentId())) {
                    insertAfter(rows, rows.get(i).withParent(o.parentId()), o.afterRowId(), Row::id);
                }
            }
            case Op.InsertColumn o -> {
                if (indexOf(columns, o.column().id(), Column::id) < 0) {
                    insertAfter(columns, o.column(), o.afterColId(), Column::id);
                }
            }
            case Op.DeleteColumn o -> replace(columns, o.colId(), Column::id, c -> c.withDeleted(true));
            case Op.RestoreColumn o -> replace(columns, o.colId(), Column::id, c -> c.withDeleted(false));
            case Op.MoveColumn o -> {
                int i = indexOf(columns, o.colId(), Column::id);
                if (i >= 0 && !Objects.equals(o.afterColId(), o.colId())) {
                    insertAfter(columns, columns.get(i), o.afterColId(), Column::id);
                }
            }
            case Op.UpdateColumn o -> replace(columns, o.colId(), Column::id, c -> c.with(o.changes()));
        }
    }

    /** True if {@code candidate} is {@code rowId} itself or one of its descendants. */
    public boolean isInSubtree(String rowId, String candidate) {
        Map<String, String> parent = new HashMap<>();
        for (Row r : rows) {
            parent.put(r.id(), r.parentId());
        }
        Set<String> seen = new HashSet<>();
        String cur = candidate;
        while (cur != null && seen.add(cur)) {
            if (cur.equals(rowId)) {
                return true;
            }
            cur = parent.get(cur);
        }
        return false;
    }

    /** Remove {@code item} if present, then insert it right after {@code afterId} (front if null, end if unknown). */
    private static <T> void insertAfter(List<T> list, T item, String afterId, Function<T, String> id) {
        String itemId = id.apply(item);
        list.removeIf(x -> id.apply(x).equals(itemId));
        if (afterId == null) {
            list.add(0, item);
            return;
        }
        int i = indexOf(list, afterId, id);
        if (i < 0) {
            list.add(item);
        } else {
            list.add(i + 1, item);
        }
    }

    private static <T> int indexOf(List<T> list, String target, Function<T, String> id) {
        for (int i = 0; i < list.size(); i++) {
            if (id.apply(list.get(i)).equals(target)) {
                return i;
            }
        }
        return -1;
    }

    private static <T> void replace(List<T> list, String target, Function<T, String> id, Function<T, T> change) {
        int i = indexOf(list, target, id);
        if (i >= 0) {
            list.set(i, change.apply(list.get(i)));
        }
    }

    /** Independent copy; rows, columns and cells are immutable records, so copying the containers is enough. */
    public SheetState copy() {
        SheetState c = new SheetState(id, name);
        c.version = version;
        c.columns = new ArrayList<>(columns);
        c.rows = new ArrayList<>(rows);
        c.cells = new LinkedHashMap<>(cells);
        return c;
    }

    public String getId() {
        return id;
    }

    public void setId(String id) {
        this.id = id;
    }

    public String getName() {
        return name;
    }

    public void setName(String name) {
        this.name = name;
    }

    public long getVersion() {
        return version;
    }

    public void setVersion(long version) {
        this.version = version;
    }

    public List<Column> getColumns() {
        return columns;
    }

    public void setColumns(List<Column> columns) {
        this.columns = new ArrayList<>(columns);
    }

    public List<Row> getRows() {
        return rows;
    }

    public void setRows(List<Row> rows) {
        this.rows = new ArrayList<>(rows);
    }

    public Map<String, Cell> getCells() {
        return cells;
    }

    public void setCells(Map<String, Cell> cells) {
        this.cells = new LinkedHashMap<>(cells);
    }
}
