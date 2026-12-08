package com.tableeditor.collab;

import static com.tableeditor.TestSheets.column;
import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;

import org.junit.jupiter.api.Test;

import com.tableeditor.model.ColumnChanges;
import com.tableeditor.model.Op;
import com.tableeditor.model.Row;

class TransformTest {

    @Test
    void laterWriteToACellPassesThrough() {
        Op applied = new Op.SetCell("a", "c1", 1);
        Op incoming = new Op.SetCell("a", "c1", 2);
        assertThat(Transform.transform(incoming, applied)).isEqualTo(incoming);
    }

    @Test
    void laterInsertAfterTheSameAnchorGoesBehindTheEarlierOne() {
        Op applied = new Op.InsertRow(Row.of("R", null), "a");
        Op incoming = new Op.InsertRow(Row.of("L", null), "a");
        assertThat(Transform.transform(incoming, applied)).isEqualTo(new Op.InsertRow(Row.of("L", null), "R"));

        Op move = new Op.MoveRow("m", "a", null);
        assertThat(Transform.transform(move, applied)).isEqualTo(new Op.MoveRow("m", "R", null));
    }

    @Test
    void columnPlacementsAreTransformedTheSameWay() {
        Op applied = new Op.InsertColumn(column("x"), null);
        assertThat(Transform.transform(new Op.MoveColumn("y", null), applied)).isEqualTo(new Op.MoveColumn("y", "x"));
        assertThat(Transform.transform(new Op.InsertColumn(column("z"), "q"), applied))
                .isEqualTo(new Op.InsertColumn(column("z"), "q"));
    }

    @Test
    void dropsAMoveThatWouldNestTwoRowsUnderEachOther() {
        Op applied = new Op.MoveRow("a", "b", "b");
        assertThat(Transform.transform(new Op.MoveRow("b", "a", "a"), applied)).isNull();
        assertThat(Transform.transform(new Op.MoveRow("b", "a", null), applied)).isNotNull();
    }

    @Test
    void unrelatedOpsPassThrough() {
        Op update = new Op.UpdateColumn("c1", new ColumnChanges("Name", null, null, null));
        assertThat(Transform.transform(update, new Op.DeleteColumn("c1"))).isSameAs(update);
        Op restore = new Op.RestoreRow("a");
        assertThat(Transform.transform(restore, new Op.DeleteRow("a"))).isSameAs(restore);
    }

    @Test
    void transformsThroughASequence() {
        List<Op> applied = List.of(
                new Op.InsertRow(Row.of("x", null), "a"),
                new Op.InsertRow(Row.of("y", null), "x"));
        assertThat(Transform.transformAgainst(new Op.InsertRow(Row.of("z", null), "a"), applied))
                .isEqualTo(new Op.InsertRow(Row.of("z", null), "y"));
        assertThat(Transform.transformAgainst(new Op.MoveRow("b", "a", "a"), List.of(new Op.MoveRow("a", "b", "b"),
                new Op.SetCell("a", "c", 1)))).isNull();
    }
}
