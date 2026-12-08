package com.tableeditor.model;

import com.fasterxml.jackson.annotation.JsonSubTypes;
import com.fasterxml.jackson.annotation.JsonTypeInfo;

/**
 * One edit to a sheet. The JSON form ({@code {"kind": "setCell", ...}}) is
 * shared with the web client.
 */
@JsonTypeInfo(use = JsonTypeInfo.Id.NAME, include = JsonTypeInfo.As.PROPERTY, property = "kind")
@JsonSubTypes({
    @JsonSubTypes.Type(value = Op.SetCell.class, name = "setCell"),
    @JsonSubTypes.Type(value = Op.InsertRow.class, name = "insertRow"),
    @JsonSubTypes.Type(value = Op.DeleteRow.class, name = "deleteRow"),
    @JsonSubTypes.Type(value = Op.RestoreRow.class, name = "restoreRow"),
    @JsonSubTypes.Type(value = Op.MoveRow.class, name = "moveRow"),
    @JsonSubTypes.Type(value = Op.InsertColumn.class, name = "insertColumn"),
    @JsonSubTypes.Type(value = Op.DeleteColumn.class, name = "deleteColumn"),
    @JsonSubTypes.Type(value = Op.RestoreColumn.class, name = "restoreColumn"),
    @JsonSubTypes.Type(value = Op.MoveColumn.class, name = "moveColumn"),
    @JsonSubTypes.Type(value = Op.UpdateColumn.class, name = "updateColumn"),
})
public sealed interface Op {

    record SetCell(String rowId, String colId, Object value) implements Op {
    }

    record InsertRow(Row row, String afterRowId) implements Op {
    }

    record DeleteRow(String rowId) implements Op {
    }

    record RestoreRow(String rowId) implements Op {
    }

    record MoveRow(String rowId, String afterRowId, String parentId) implements Op {
    }

    record InsertColumn(Column column, String afterColId) implements Op {
    }

    record DeleteColumn(String colId) implements Op {
    }

    record RestoreColumn(String colId) implements Op {
    }

    record MoveColumn(String colId, String afterColId) implements Op {
    }

    record UpdateColumn(String colId, ColumnChanges changes) implements Op {
    }
}
