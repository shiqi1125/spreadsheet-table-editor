package com.tableeditor.model;

import java.util.List;

import com.fasterxml.jackson.annotation.JsonInclude;

/** Partial column update; only the fields that are set change. */
@JsonInclude(JsonInclude.Include.NON_NULL)
public record ColumnChanges(String name, ColumnType type, Integer width, List<String> options) {
}
