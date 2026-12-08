package com.tableeditor.persistence;

import java.time.Instant;

public record SheetSummary(String id, String name, long version, Instant updatedAt) {
}
