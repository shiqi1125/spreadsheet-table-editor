package com.tableeditor.collab;

import java.util.List;
import java.util.Objects;

import com.tableeditor.model.Op;

/**
 * Operational transformation, identical to {@code transform} in the web
 * client (web/src/collab/ot.ts). An op made against an older version is
 * transformed against every op other clients got in since then, in version
 * order. Clients run the same function on their pending ops, so both sides
 * agree on what each op does.
 */
public final class Transform {

    private Transform() {
    }

    private record Placed(String id, String after) {
    }

    /** Transform {@code incoming} to apply after {@code applied}; null means drop it. */
    public static Op transform(Op incoming, Op applied) {
        // Moving A under B while someone else moved B under A would create a loop.
        if (incoming instanceof Op.MoveRow in
                && applied instanceof Op.MoveRow ap
                && Objects.equals(in.parentId(), ap.rowId())
                && Objects.equals(ap.parentId(), in.rowId())) {
            return null;
        }

        // Two items placed after the same anchor: the earlier one keeps its spot.
        Placed ir = placedRow(incoming);
        Placed ar = placedRow(applied);
        if (ir != null && ar != null && !ir.id().equals(ar.id()) && Objects.equals(ir.after(), ar.after())) {
            return withRowAnchor(incoming, ar.id());
        }
        Placed ic = placedColumn(incoming);
        Placed ac = placedColumn(applied);
        if (ic != null && ac != null && !ic.id().equals(ac.id()) && Objects.equals(ic.after(), ac.after())) {
            return withColumnAnchor(incoming, ac.id());
        }

        // Same-cell writes, repeated moves, delete/restore and column updates
        // are resolved by applying the later op last.
        return incoming;
    }

    public static Op transformAgainst(Op incoming, List<Op> applied) {
        Op op = incoming;
        for (Op a : applied) {
            if (op == null) {
                return null;
            }
            op = transform(op, a);
        }
        return op;
    }

    private static Placed placedRow(Op op) {
        return switch (op) {
            case Op.InsertRow o -> new Placed(o.row().id(), o.afterRowId());
            case Op.MoveRow o -> new Placed(o.rowId(), o.afterRowId());
            default -> null;
        };
    }

    private static Placed placedColumn(Op op) {
        return switch (op) {
            case Op.InsertColumn o -> new Placed(o.column().id(), o.afterColId());
            case Op.MoveColumn o -> new Placed(o.colId(), o.afterColId());
            default -> null;
        };
    }

    private static Op withRowAnchor(Op op, String after) {
        return switch (op) {
            case Op.InsertRow o -> new Op.InsertRow(o.row(), after);
            case Op.MoveRow o -> new Op.MoveRow(o.rowId(), after, o.parentId());
            default -> op;
        };
    }

    private static Op withColumnAnchor(Op op, String after) {
        return switch (op) {
            case Op.InsertColumn o -> new Op.InsertColumn(o.column(), after);
            case Op.MoveColumn o -> new Op.MoveColumn(o.colId(), after);
            default -> op;
        };
    }
}
