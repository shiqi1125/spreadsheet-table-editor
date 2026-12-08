package com.tableeditor.model;

import com.fasterxml.jackson.annotation.JsonInclude;

/** A row in the parent-child hierarchy. Deleted rows stay in the list as tombstones. */
public record Row(
        String id,
        String parentId,
        @JsonInclude(JsonInclude.Include.NON_NULL) Boolean collapsed,
        @JsonInclude(JsonInclude.Include.NON_NULL) Boolean deleted) {

    public static Row of(String id, String parentId) {
        return new Row(id, parentId, null, null);
    }

    /** Named without a get/is prefix so Jackson does not treat it as a second "deleted" property. */
    public boolean tombstone() {
        return Boolean.TRUE.equals(deleted);
    }

    public Row withDeleted(boolean value) {
        return new Row(id, parentId, collapsed, value);
    }

    public Row withParent(String parent) {
        return new Row(id, parent, collapsed, deleted);
    }
}
