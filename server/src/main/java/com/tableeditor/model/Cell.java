package com.tableeditor.model;

/**
 * A stored cell. {@code raw} is what the user typed (formulas start with "=")
 * and {@code version} is the sheet version of the last write to this cell.
 */
public record Cell(Object raw, long version) {
}
