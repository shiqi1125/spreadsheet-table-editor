package com.tableeditor.model;

import static com.tableeditor.TestSheets.order;
import static com.tableeditor.TestSheets.sheet;
import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;

import org.junit.jupiter.api.Test;

import com.fasterxml.jackson.databind.ObjectMapper;

class SheetStateTest {

    private final ObjectMapper mapper = new ObjectMapper();

    @Test
    void writesCellsWithPerCellVersion() {
        SheetState s = sheet(List.of("a"), List.of("c1"));
        s.apply(new Op.SetCell("a", "c1", "x"), 42);
        assertThat(s.getCells().get("a:c1")).isEqualTo(new Cell("x", 42));
        assertThat(s.getVersion()).isEqualTo(42);
    }

    @Test
    void insertsRowsAfterAnchorAtFrontAndAtEndForUnknownAnchor() {
        SheetState s = sheet(List.of("a", "b"), List.of("c1"));
        s.apply(new Op.InsertRow(Row.of("x", null), "a"), 1);
        s.apply(new Op.InsertRow(Row.of("y", null), null), 2);
        s.apply(new Op.InsertRow(Row.of("z", null), "missing"), 3);
        assertThat(order(s)).containsExactly("y", "a", "x", "b", "z");
    }

    @Test
    void insertIsIdempotent() {
        SheetState s = sheet(List.of("a", "b"), List.of("c1"));
        Op op = new Op.InsertRow(Row.of("x", null), "a");
        s.apply(op, 1);
        s.apply(op, 2);
        assertThat(order(s)).containsExactly("a", "x", "b");
    }

    @Test
    void deletedRowsStayAsAnchors() {
        SheetState s = sheet(List.of("a", "b"), List.of("c1"));
        s.apply(new Op.DeleteRow("a"), 1);
        s.apply(new Op.InsertRow(Row.of("x", null), "a"), 2);
        assertThat(order(s)).containsExactly("x", "b");
        s.apply(new Op.RestoreRow("a"), 3);
        assertThat(order(s)).containsExactly("a", "x", "b");
    }

    @Test
    void refusesToMoveARowIntoItsOwnSubtree() {
        SheetState s = sheet(List.of("a", "b", "c"), List.of("c1"));
        s.apply(new Op.MoveRow("b", "a", "a"), 1);
        assertThat(s.isInSubtree("a", "b")).isTrue();
        List<Row> before = List.copyOf(s.getRows());
        s.apply(new Op.MoveRow("a", "b", "b"), 2);
        s.apply(new Op.MoveRow("c", "c", null), 3);
        assertThat(s.getRows()).isEqualTo(before);
    }

    @Test
    void movesAndUpdatesColumns() {
        SheetState s = sheet(List.of("a"), List.of("c1", "c2", "c3"));
        s.apply(new Op.MoveColumn("c3", null), 1);
        s.apply(new Op.UpdateColumn("c1", new ColumnChanges("Status", ColumnType.DROPDOWN, null, List.of("todo", "done"))), 2);
        s.apply(new Op.DeleteColumn("c2"), 3);
        assertThat(s.getColumns()).extracting(Column::id).containsExactly("c3", "c1", "c2");
        Column c1 = s.getColumns().get(1);
        assertThat(c1.name()).isEqualTo("Status");
        assertThat(c1.type()).isEqualTo(ColumnType.DROPDOWN);
        assertThat(c1.width()).isEqualTo(100);
        assertThat(c1.options()).containsExactly("todo", "done");
        assertThat(s.getColumns().get(2).tombstone()).isTrue();
    }

    @Test
    void copyIsIndependent() {
        SheetState s = sheet(List.of("a"), List.of("c1"));
        SheetState c = s.copy();
        s.apply(new Op.SetCell("a", "c1", 1), 1);
        s.apply(new Op.InsertRow(Row.of("b", null), "a"), 2);
        assertThat(c.getCells()).isEmpty();
        assertThat(order(c)).containsExactly("a");
    }

    @Test
    void opsUseTheClientJsonFormat() throws Exception {
        String json = """
                {"kind":"moveRow","rowId":"r1","afterRowId":null,"parentId":"r0"}""";
        Op op = mapper.readValue(json, Op.class);
        assertThat(op).isEqualTo(new Op.MoveRow("r1", null, "r0"));

        String set = mapper.writerFor(Op.class).writeValueAsString(new Op.SetCell("r1", "c1", null));
        assertThat(set).contains("\"kind\":\"setCell\"").contains("\"value\":null");

        String update = mapper.writerFor(Op.class).writeValueAsString(
                new Op.UpdateColumn("c1", new ColumnChanges(null, null, 200, null)));
        assertThat(update).contains("\"changes\":{\"width\":200}");

        Op insert = mapper.readValue("""
                {"kind":"insertColumn","column":{"id":"c9","name":"Due","type":"date","width":140},"afterColId":"c1"}""",
                Op.class);
        assertThat(((Op.InsertColumn) insert).column().type()).isEqualTo(ColumnType.DATE);
    }

    @Test
    void snapshotRoundTripsThroughJson() throws Exception {
        SheetState s = sheet(List.of("a", "b"), List.of("c1"));
        s.apply(new Op.SetCell("a", "c1", 3.5), 1);
        s.apply(new Op.MoveRow("b", "a", "a"), 2);
        SheetState back = mapper.readValue(mapper.writeValueAsString(s), SheetState.class);
        assertThat(back.getRows()).isEqualTo(s.getRows());
        assertThat(back.getCells()).isEqualTo(s.getCells());
        assertThat(back.getVersion()).isEqualTo(2);
        assertThat(mapper.writeValueAsString(s.getRows().get(0))).isEqualTo("{\"id\":\"a\",\"parentId\":null}");
    }
}
