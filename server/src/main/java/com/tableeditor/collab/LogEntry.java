package com.tableeditor.collab;

import com.tableeditor.model.Op;

/** An applied op with the version the server gave it. */
public record LogEntry(long version, String opId, String clientId, Op op) {
}
