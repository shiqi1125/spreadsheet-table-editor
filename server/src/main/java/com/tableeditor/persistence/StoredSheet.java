package com.tableeditor.persistence;

import com.tableeditor.model.SheetState;

/** The latest snapshot of a sheet; ops after {@code snapshot.getVersion()} are replayed on top. */
public record StoredSheet(SheetState snapshot) {
}
