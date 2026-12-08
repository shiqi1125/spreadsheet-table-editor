package com.tableeditor.persistence;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentLinkedQueue;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.DataAccessException;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import com.tableeditor.SheetsProperties;
import com.tableeditor.collab.LogEntry;
import com.tableeditor.model.SheetState;

import jakarta.annotation.PreDestroy;

/**
 * Buffers applied ops and writes them to PostgreSQL in batches, off the
 * editing path. Edits are acknowledged as soon as they are applied in
 * memory; this flushes them on a short interval (and on shutdown) with one
 * batched insert per flush instead of one round trip per keystroke. Inserts
 * are idempotent on op id, so a batch that failed half way is simply retried.
 */
@Component
public class OpBatcher {

    private static final Logger log = LoggerFactory.getLogger(OpBatcher.class);

    private final SheetRepository repository;
    private final int batchSize;
    private final ConcurrentLinkedQueue<OpRecord> queue = new ConcurrentLinkedQueue<>();
    private final Map<String, SheetState> snapshots = new ConcurrentHashMap<>();
    private final List<OpRecord> retry = new ArrayList<>();

    public OpBatcher(SheetRepository repository, SheetsProperties props) {
        this.repository = repository;
        this.batchSize = props.persistence().batchSize();
    }

    public void enqueue(String sheetId, LogEntry entry) {
        queue.add(new OpRecord(sheetId, entry));
    }

    /** Keep only the newest pending snapshot per sheet. */
    public void enqueueSnapshot(SheetState snapshot) {
        snapshots.merge(snapshot.getId(), snapshot, (a, b) -> b.getVersion() >= a.getVersion() ? b : a);
    }

    public int backlog() {
        return queue.size() + retry.size();
    }

    @Scheduled(fixedDelayString = "${sheets.persistence.flush-interval-ms:100}")
    public synchronized void flush() {
        while (true) {
            List<OpRecord> batch = new ArrayList<>(retry);
            retry.clear();
            OpRecord r;
            while (batch.size() < batchSize && (r = queue.poll()) != null) {
                batch.add(r);
            }
            if (batch.isEmpty()) {
                break;
            }
            try {
                repository.appendOps(batch);
            } catch (DataAccessException e) {
                log.warn("writing {} ops failed, will retry: {}", batch.size(), e.getMessage());
                retry.addAll(batch);
                return; // keep snapshots until their ops are stored
            }
        }
        for (String id : List.copyOf(snapshots.keySet())) {
            SheetState s = snapshots.remove(id);
            if (s == null) {
                continue;
            }
            try {
                repository.saveSnapshot(s);
            } catch (DataAccessException e) {
                log.warn("writing snapshot of {} failed, will retry: {}", id, e.getMessage());
                enqueueSnapshot(s);
            }
        }
    }

    @PreDestroy
    public void drainOnShutdown() {
        flush();
    }
}
