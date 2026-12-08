package com.tableeditor;

import java.util.List;

import com.tableeditor.model.Column;
import com.tableeditor.model.ColumnType;
import com.tableeditor.model.Op;
import com.tableeditor.model.Row;
import com.tableeditor.model.SheetState;

public final class TestSheets {

    private TestSheets() {
    }

    public static SheetsProperties props() {
        return new SheetsProperties(
                new SheetsProperties.Persistence(100, 2, 3),
                new SheetsProperties.Collab(1000),
                List.of("http://localhost:4173"));
    }

    public static Column column(String id) {
        return new Column(id, id, ColumnType.TEXT, 100, null, null);
    }

    /** A sheet with the given rows (top level) and columns, at version 0. */
    public static SheetState sheet(List<String> rows, List<String> cols) {
        SheetState s = new SheetState("s1", "Test");
        String prev = null;
        for (String c : cols) {
            s.apply(new Op.InsertColumn(column(c), prev), 0);
            prev = c;
        }
        prev = null;
        for (String r : rows) {
            s.apply(new Op.InsertRow(Row.of(r, null), prev), 0);
            prev = r;
        }
        s.setVersion(0);
        return s;
    }

    public static List<String> order(SheetState s) {
        return s.getRows().stream().filter(r -> !r.tombstone()).map(Row::id).toList();
    }
}
