package com.tableeditor.collab;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Deque;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;

import com.tableeditor.model.Cell;
import com.tableeditor.model.Op;
import com.tableeditor.model.SheetState;

/**
 * Live state of one sheet. All methods are synchronized: ops are applied one
 * at a time, which gives every op a unique version and a single total order.
 */
public class CollabSession {

    private static final int REMEMBERED_OP_IDS = 50_000;

    private final SheetState state;
    private final int logCapacity;
    private final Deque<LogEntry> log = new ArrayDeque<>();
    private long logStart; // log holds every op with version > logStart
    private final Map<String, String> lastWriter = new HashMap<>();
    private final Map<String, Long> appliedIds = new LinkedHashMap<>(16, 0.75f, false) {
        @Override
        protected boolean removeEldestEntry(Map.Entry<String, Long> eldest) {
            return size() > REMEMBERED_OP_IDS;
        }
    };
    private long opsSinceSnapshot;

    public CollabSession(SheetState loaded, List<LogEntry> replayed, int logCapacity) {
        this.state = loaded;
        this.logCapacity = logCapacity;
        this.logStart = loaded.getVersion();
        for (LogEntry e : replayed) {
            state.apply(e.op(), e.version());
            remember(e);
            opsSinceSnapshot++;
        }
    }

    public synchronized SubmitResult submit(String clientId, String opId, long baseVersion, Op op) {
        Long seen = appliedIds.get(opId);
        if (seen != null) {
            return new SubmitResult(opId, seen, null, true, false);
        }
        if (baseVersion < logStart) {
            throw new StaleBaseException(baseVersion, logStart);
        }

        List<Op> concurrent = new ArrayList<>();
        for (LogEntry e : log) {
            if (e.version() > baseVersion && !e.clientId().equals(clientId)) {
                concurrent.add(e.op());
            }
        }
        Op transformed = Transform.transformAgainst(op, concurrent);
        if (transformed == null) {
            appliedIds.put(opId, state.getVersion());
            return new SubmitResult(opId, state.getVersion(), null, false, false);
        }

        boolean overwrote = false;
        if (transformed instanceof Op.SetCell set) {
            String key = SheetState.cellKey(set.rowId(), set.colId());
            Cell cell = state.getCells().get(key);
            overwrote = cell != null
                    && cell.version() > baseVersion
                    && !Objects.equals(lastWriter.get(key), clientId);
        }

        long version = state.getVersion() + 1;
        state.apply(transformed, version);
        LogEntry entry = new LogEntry(version, opId, clientId, transformed);
        remember(entry);
        opsSinceSnapshot++;
        return new SubmitResult(opId, version, transformed, false, overwrote);
    }

    private void remember(LogEntry e) {
        log.addLast(e);
        while (log.size() > logCapacity) {
            logStart = log.removeFirst().version();
        }
        appliedIds.put(e.opId(), e.version());
        if (e.op() instanceof Op.SetCell set) {
            lastWriter.put(SheetState.cellKey(set.rowId(), set.colId()), e.clientId());
        }
    }

    /** Ops after {@code version}, for a client catching up after a reconnect. */
    public synchronized List<LogEntry> since(long version) {
        if (version < logStart) {
            throw new StaleBaseException(version, logStart);
        }
        List<LogEntry> out = new ArrayList<>();
        for (LogEntry e : log) {
            if (e.version() > version) {
                out.add(e);
            }
        }
        return out;
    }

    public synchronized SheetState snapshot() {
        return state.copy();
    }

    /**
     * Copy of the state if enough ops accumulated since the last snapshot, else
     * null. Large sheets wait proportionally longer, so the cost of copying
     * the state stays small relative to the ops it covers.
     */
    public synchronized SheetState snapshotIfDue(int every) {
        long threshold = Math.max(every, (state.getCells().size() + state.getRows().size()) / 4);
        if (opsSinceSnapshot < threshold) {
            return null;
        }
        opsSinceSnapshot = 0;
        return state.copy();
    }

    public synchronized void rename(String name) {
        state.setName(name);
    }

    public synchronized long version() {
        return state.getVersion();
    }
}
