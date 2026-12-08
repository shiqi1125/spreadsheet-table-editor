package com.tableeditor.persistence;

import java.util.List;
import java.util.Optional;

import com.tableeditor.collab.LogEntry;
import com.tableeditor.model.SheetState;

public interface SheetRepository {

    List<SheetSummary> list();

    SheetSummary create(SheetState initial);

    Optional<StoredSheet> find(String id);

    List<LogEntry> opsAfter(String id, long version);

    /** Append ops in one batch; ops already stored (same op id or version) are skipped. */
    void appendOps(List<OpRecord> ops);

    void saveSnapshot(SheetState snapshot);

    Optional<SheetSummary> rename(String id, String name);

    boolean softDelete(String id);
}
