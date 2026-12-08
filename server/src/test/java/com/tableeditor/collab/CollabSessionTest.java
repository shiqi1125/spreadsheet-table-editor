package com.tableeditor.collab;

import static com.tableeditor.TestSheets.order;
import static com.tableeditor.TestSheets.sheet;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.ArrayList;
import java.util.List;
import java.util.Random;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import com.tableeditor.model.Column;
import com.tableeditor.model.Op;
import com.tableeditor.model.Row;
import com.tableeditor.model.SheetState;

class CollabSessionTest {

    private CollabSession session(int capacity) {
        return new CollabSession(sheet(List.of("a", "b", "c"), List.of("c1", "c2")), List.of(), capacity);
    }

    @Test
    void assignsConsecutiveVersions() {
        CollabSession s = session(100);
        assertThat(s.submit("u1", "o1", 0, new Op.SetCell("a", "c1", 1)).version()).isEqualTo(1);
        assertThat(s.submit("u2", "o2", 1, new Op.SetCell("b", "c1", 2)).version()).isEqualTo(2);
        assertThat(s.version()).isEqualTo(2);
    }

    @Test
    void ignoresAResentOpId() {
        CollabSession s = session(100);
        s.submit("u1", "o1", 0, new Op.InsertRow(Row.of("x", null), "a"));
        SubmitResult again = s.submit("u1", "o1", 0, new Op.InsertRow(Row.of("x", null), "a"));
        assertThat(again.duplicate()).isTrue();
        assertThat(again.version()).isEqualTo(1);
        assertThat(again.dropped()).isFalse();
        assertThat(s.version()).isEqualTo(1);
    }

    @Test
    void transformsAgainstConcurrentOpsFromOtherClientsOnly() {
        CollabSession s = session(100);
        s.submit("u1", "o1", 0, new Op.InsertRow(Row.of("x", null), "a"));
        SubmitResult y = s.submit("u2", "o2", 0, new Op.InsertRow(Row.of("y", null), "a"));
        assertThat(y.applied()).isEqualTo(new Op.InsertRow(Row.of("y", null), "x"));

        // u1 made this after its own insert, so only u2's op counts as concurrent
        SubmitResult z = s.submit("u1", "o3", 0, new Op.InsertRow(Row.of("z", null), "a"));
        assertThat(z.applied()).isEqualTo(new Op.InsertRow(Row.of("z", null), "a"));

        // a third client that saw none of them is transformed against all three
        SubmitResult w = s.submit("u3", "o4", 0, new Op.InsertRow(Row.of("w", null), "a"));
        assertThat(w.applied()).isEqualTo(new Op.InsertRow(Row.of("w", null), "y"));
        assertThat(order(s.snapshot())).containsExactly("a", "z", "x", "y", "w", "b", "c");
    }

    @Test
    void reportsADroppedOp() {
        CollabSession s = session(100);
        s.submit("u1", "o1", 0, new Op.MoveRow("a", "b", "b"));
        SubmitResult r = s.submit("u2", "o2", 0, new Op.MoveRow("b", "a", "a"));
        assertThat(r.dropped()).isTrue();
        assertThat(r.version()).isEqualTo(1);
    }

    @Test
    void flagsAWriteThatReplacedSomeoneElsesConcurrentValue() {
        CollabSession s = session(100);
        s.submit("u1", "o1", 0, new Op.SetCell("a", "c1", "first"));
        assertThat(s.submit("u2", "o2", 0, new Op.SetCell("a", "c1", "second")).overwrote()).isTrue();
        assertThat(s.submit("u2", "o3", 0, new Op.SetCell("a", "c1", "third")).overwrote()).isFalse();
        assertThat(s.submit("u1", "o4", 3, new Op.SetCell("a", "c1", "fourth")).overwrote()).isFalse();
    }

    @Test
    void trimsTheLogAndRejectsBasesOlderThanIt() {
        CollabSession s = session(3);
        for (int i = 0; i < 5; i++) {
            s.submit("u1", "o" + i, i, new Op.SetCell("a", "c1", i));
        }
        assertThat(s.since(2)).extracting(LogEntry::version).containsExactly(3L, 4L, 5L);
        assertThatThrownBy(() -> s.since(1)).isInstanceOf(StaleBaseException.class);
        assertThatThrownBy(() -> s.submit("u2", "late", 1, new Op.SetCell("b", "c1", 0)))
                .isInstanceOf(StaleBaseException.class);
    }

    @Test
    void replaysStoredOpsOnLoad() {
        List<LogEntry> stored = List.of(
                new LogEntry(1, "o1", "u1", new Op.InsertRow(Row.of("x", null), "a")),
                new LogEntry(2, "o2", "u1", new Op.SetCell("x", "c1", "hi")));
        CollabSession s = new CollabSession(sheet(List.of("a"), List.of("c1")), stored, 100);
        assertThat(s.version()).isEqualTo(2);
        assertThat(order(s.snapshot())).containsExactly("a", "x");
        assertThat(s.submit("u1", "o2", 0, new Op.SetCell("x", "c1", "dup")).duplicate()).isTrue();
    }

    @Test
    void snapshotsAfterEnoughOps() {
        CollabSession s = session(100);
        s.submit("u1", "o1", 0, new Op.SetCell("a", "c1", 1));
        assertThat(s.snapshotIfDue(2)).isNull();
        s.submit("u1", "o2", 1, new Op.SetCell("a", "c1", 2));
        assertThat(s.snapshotIfDue(2)).isNotNull().extracting(SheetState::getVersion).isEqualTo(2L);
        assertThat(s.snapshotIfDue(2)).isNull();
    }

    @Test
    void parallelSubmitsGetUniqueVersions() throws Exception {
        CollabSession s = session(100_000);
        ExecutorService pool = Executors.newFixedThreadPool(8);
        for (int t = 0; t < 8; t++) {
            String client = "u" + t;
            pool.submit(() -> {
                for (int i = 0; i < 500; i++) {
                    s.submit(client, client + "-" + i, s.version(), new Op.SetCell("a", "c1", i));
                }
            });
        }
        pool.shutdown();
        assertThat(pool.awaitTermination(30, TimeUnit.SECONDS)).isTrue();
        assertThat(s.version()).isEqualTo(4000);
        assertThat(s.since(0)).extracting(LogEntry::version).doesNotHaveDuplicates().hasSize(4000);
    }

    /** Same algorithm as CollabClient in the web client: confirmed state plus rebased pending ops. */
    static final class SimClient {
        final String id;
        SheetState confirmed;
        final List<Object[]> pending = new ArrayList<>(); // {opId, original, base, transformed}
        final List<Object> inbox = new ArrayList<>(); // acks and remote ops, in the order the server sent them
        int seq;

        SimClient(String id, SheetState initial) {
            this.id = id;
            this.confirmed = initial.copy();
        }

        SheetState view() {
            SheetState s = confirmed.copy();
            for (Object[] p : pending) {
                if (p[3] != null) {
                    s.apply((Op) p[3], s.getVersion());
                }
            }
            return s;
        }

        Object[] submit(Op op) {
            Object[] p = {id + "-" + seq++, op, confirmed.getVersion(), op};
            pending.add(p);
            return p;
        }

        void receiveOne() {
            if (inbox.isEmpty()) {
                return;
            }
            Object m = inbox.remove(0);
            if (m instanceof SubmitResult ack) {
                Object[] p = pending.remove(0);
                if (ack.applied() != null && p[3] != null) {
                    confirmed.apply((Op) p[3], ack.version());
                }
            } else {
                LogEntry e = (LogEntry) m;
                confirmed.apply(e.op(), e.version());
                for (Object[] p : pending) {
                    p[3] = p[3] == null ? null : Transform.transform((Op) p[3], e.op());
                }
            }
        }
    }

    @ParameterizedTest
    @ValueSource(longs = {1, 7, 42, 2024, 99991})
    void clientsConvergeOnTheServerState(long seed) {
        Random rnd = new Random(seed);
        SheetState initial = sheet(List.of("r0", "r1", "r2", "r3"), List.of("c1", "c2", "c3"));
        CollabSession server = new CollabSession(initial.copy(), List.of(), 100_000);
        List<SimClient> clients = List.of(new SimClient("u0", initial), new SimClient("u1", initial),
                new SimClient("u2", initial));
        List<Object[]> network = new ArrayList<>(); // {client, pending}
        int next = 0;

        for (int step = 0; step < 600; step++) {
            SimClient c = clients.get(rnd.nextInt(3));
            SheetState v = c.view();
            List<String> rows = v.getRows().stream().map(Row::id).toList();
            List<String> cols = v.getColumns().stream().map(Column::id).toList();
            String row = rows.get(rnd.nextInt(rows.size()));
            String other = rows.get(rnd.nextInt(rows.size()));
            String col = cols.get(rnd.nextInt(cols.size()));
            Op op = switch (rnd.nextInt(9)) {
                case 0, 1 -> new Op.SetCell(row, col, step);
                case 2 -> new Op.InsertRow(Row.of("n" + next++, rnd.nextInt(4) == 0 ? other : null), row);
                case 3 -> new Op.MoveRow(row, rnd.nextBoolean() ? other : null, rnd.nextInt(3) == 0 ? other : null);
                case 4 -> rnd.nextBoolean() ? new Op.DeleteRow(row) : new Op.RestoreRow(row);
                case 5 -> new Op.MoveColumn(col, rnd.nextBoolean() ? cols.get(rnd.nextInt(cols.size())) : null);
                default -> null;
            };
            if (op != null) {
                network.add(new Object[] {c, c.submit(op)});
            } else if (rnd.nextBoolean() && !network.isEmpty()) {
                deliverToServer(server, network.remove(0), clients);
            } else {
                clients.get(rnd.nextInt(3)).receiveOne();
            }
        }
        while (!network.isEmpty()) {
            deliverToServer(server, network.remove(0), clients);
        }
        for (SimClient c : clients) {
            while (!c.inbox.isEmpty()) {
                c.receiveOne();
            }
            assertThat(c.pending).isEmpty();
            assertThat(c.view().getRows()).isEqualTo(server.snapshot().getRows());
            assertThat(c.view().getColumns()).isEqualTo(server.snapshot().getColumns());
            assertThat(c.view().getCells().keySet()).isEqualTo(server.snapshot().getCells().keySet());
        }
    }

    private static void deliverToServer(CollabSession server, Object[] msg, List<SimClient> clients) {
        SimClient from = (SimClient) msg[0];
        Object[] p = (Object[]) msg[1];
        SubmitResult r = server.submit(from.id, (String) p[0], (long) p[2], (Op) p[1]);
        from.inbox.add(r);
        if (r.applied() != null) {
            for (SimClient c : clients) {
                if (c != from) {
                    c.inbox.add(new LogEntry(r.version(), r.opId(), from.id, r.applied()));
                }
            }
        }
    }
}
