package com.tableeditor.collab;

import java.util.List;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.Consumer;

import org.springframework.context.ApplicationEventPublisher;
import org.springframework.stereotype.Service;

import com.tableeditor.SheetsProperties;
import com.tableeditor.model.Op;
import com.tableeditor.model.SheetState;
import com.tableeditor.persistence.OpBatcher;
import com.tableeditor.persistence.SheetRepository;
import com.tableeditor.persistence.SheetSummary;

/**
 * Entry point for reading and editing sheets. Each open sheet has one
 * {@link CollabSession} in memory, loaded from its latest snapshot plus the
 * ops stored after it.
 *
 * Everything that has to reach clients in version order (the ack to the
 * sender, the broadcast to everyone else, the catch-up for a reconnecting
 * client) happens while holding the session's lock, so each connection
 * receives messages in exactly the order the ops were applied.
 */
@Service
public class CollabService {

    private final SheetRepository repository;
    private final OpBatcher batcher;
    private final ApplicationEventPublisher events;
    private final SheetsProperties props;
    private final ConcurrentHashMap<String, CollabSession> sessions = new ConcurrentHashMap<>();

    public CollabService(SheetRepository repository, OpBatcher batcher, ApplicationEventPublisher events,
            SheetsProperties props) {
        this.repository = repository;
        this.batcher = batcher;
        this.events = events;
        this.props = props;
    }

    public CollabSession session(String sheetId) {
        return sessions.computeIfAbsent(sheetId, this::load);
    }

    private CollabSession load(String sheetId) {
        SheetState snapshot = repository.find(sheetId)
                .orElseThrow(() -> new SheetNotFoundException(sheetId))
                .snapshot();
        List<LogEntry> ops = repository.opsAfter(sheetId, snapshot.getVersion());
        return new CollabSession(snapshot, ops, props.collab().logCapacity());
    }

    /**
     * Apply one op. {@code reply} runs under the sheet's lock before the op is
     * broadcast, so the sender's ack is ordered with the other messages it gets.
     */
    public SubmitResult submit(String sheetId, String clientId, String opId, long baseVersion, Op op,
            Consumer<SubmitResult> reply) {
        CollabSession session = session(sheetId);
        synchronized (session) {
            SubmitResult result = session.submit(clientId, opId, baseVersion, op);
            if (reply != null) {
                reply.accept(result);
            }
            if (result.applied() != null) {
                LogEntry entry = new LogEntry(result.version(), opId, clientId, result.applied());
                batcher.enqueue(sheetId, entry);
                events.publishEvent(new OpAppliedEvent(sheetId, entry));
                SheetState snapshot = session.snapshotIfDue(props.persistence().snapshotEvery());
                if (snapshot != null) {
                    batcher.enqueueSnapshot(snapshot);
                }
            }
            return result;
        }
    }

    /**
     * Hand a reconnecting client the ops it missed and register it for live
     * updates in one step, so no op falls between the two.
     */
    public void join(String sheetId, long lastVersion, Consumer<List<LogEntry>> catchUpAndRegister) {
        CollabSession session = session(sheetId);
        synchronized (session) {
            catchUpAndRegister.accept(session.since(lastVersion));
        }
    }

    /** Apply a list of ops from a REST client (imports, scripts) as one sender. */
    public long importOps(String sheetId, List<Op> ops) {
        CollabSession session = session(sheetId);
        String clientId = "import-" + UUID.randomUUID();
        long version = session.version();
        for (Op op : ops) {
            SubmitResult r = submit(sheetId, clientId, clientId + "-" + UUID.randomUUID(), session.version(), op, null);
            version = r.version();
        }
        return version;
    }

    public SheetState snapshot(String sheetId) {
        return session(sheetId).snapshot();
    }

    public List<LogEntry> opsSince(String sheetId, long version) {
        try {
            return session(sheetId).since(version);
        } catch (StaleBaseException e) {
            return repository.opsAfter(sheetId, version);
        }
    }

    public List<SheetSummary> list() {
        return repository.list();
    }

    public SheetSummary create(String name) {
        String id = "sh_" + UUID.randomUUID().toString().replace("-", "").substring(0, 16);
        return repository.create(new SheetState(id, name));
    }

    public SheetSummary rename(String sheetId, String name) {
        SheetSummary summary = repository.rename(sheetId, name).orElseThrow(() -> new SheetNotFoundException(sheetId));
        CollabSession live = sessions.get(sheetId);
        if (live != null) {
            live.rename(name);
        }
        return summary;
    }

    public void delete(String sheetId) {
        if (!repository.softDelete(sheetId)) {
            throw new SheetNotFoundException(sheetId);
        }
        sessions.remove(sheetId);
    }
}
