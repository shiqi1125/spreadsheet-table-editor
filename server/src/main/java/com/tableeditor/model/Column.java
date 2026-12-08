package com.tableeditor.model;

import java.util.List;

import com.fasterxml.jackson.annotation.JsonInclude;

/** A typed column. Deleted columns stay in the list as tombstones. */
public record Column(
        String id,
        String name,
        ColumnType type,
        int width,
        @JsonInclude(JsonInclude.Include.NON_NULL) List<String> options,
        @JsonInclude(JsonInclude.Include.NON_NULL) Boolean deleted) {

    /** Named without a get/is prefix so Jackson does not treat it as a second "deleted" property. */
    public boolean tombstone() {
        return Boolean.TRUE.equals(deleted);
    }

    public Column withDeleted(boolean value) {
        return new Column(id, name, type, width, options, value);
    }

    public Column with(ColumnChanges c) {
        return new Column(
                id,
                c.name() != null ? c.name() : name,
                c.type() != null ? c.type() : type,
                c.width() != null ? c.width() : width,
                c.options() != null ? List.copyOf(c.options()) : options,
                deleted);
    }
}
