package com.tableeditor.collab;

/** Published (synchronously, under the sheet's lock) after an op is applied. */
public record OpAppliedEvent(String sheetId, LogEntry entry) {
}
