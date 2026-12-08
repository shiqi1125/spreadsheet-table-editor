package com.tableeditor.persistence;

import com.tableeditor.collab.LogEntry;

public record OpRecord(String sheetId, LogEntry entry) {
}
