package com.tableeditor.collab;

import com.tableeditor.model.Op;

/**
 * Outcome of submitting one op.
 *
 * @param version   version the op was applied at, or the current version if it was dropped
 * @param applied   the op after transformation, null if it was dropped
 * @param duplicate the op id had already been applied (a resend after reconnect)
 * @param overwrote the op replaced a cell value another user wrote concurrently
 */
public record SubmitResult(String opId, long version, Op applied, boolean duplicate, boolean overwrote) {

    public boolean dropped() {
        return applied == null && !duplicate;
    }
}
