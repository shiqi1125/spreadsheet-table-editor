package com.tableeditor.model;

import com.fasterxml.jackson.annotation.JsonProperty;

public enum ColumnType {
    @JsonProperty("text") TEXT,
    @JsonProperty("number") NUMBER,
    @JsonProperty("date") DATE,
    @JsonProperty("checkbox") CHECKBOX,
    @JsonProperty("dropdown") DROPDOWN
}
