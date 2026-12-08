package com.tableeditor.persistence;

import static com.tableeditor.TestSheets.props;
import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;

import java.util.ArrayList;
import java.util.List;

import org.junit.jupiter.api.Test;
import org.mockito.InOrder;
import org.springframework.dao.DataAccessResourceFailureException;

import com.tableeditor.collab.LogEntry;
import com.tableeditor.model.Op;
import com.tableeditor.model.SheetState;

class OpBatcherTest {

    private final SheetRepository repository = mock(SheetRepository.class);
    private final OpBatcher batcher = new OpBatcher(repository, props()); // batch size 2

    private static LogEntry entry(long v) {
        return new LogEntry(v, "o" + v, "u1", new Op.SetCell("a", "c1", v));
    }

    @Test
    void writesQueuedOpsInBatchesOfTheConfiguredSize() {
        List<Integer> sizes = new ArrayList<>();
        doAnswer(inv -> sizes.add(((List<?>) inv.getArgument(0)).size())).when(repository).appendOps(any());
        for (int i = 1; i <= 5; i++) {
            batcher.enqueue("s1", entry(i));
        }
        batcher.flush();
        assertThat(sizes).containsExactly(2, 2, 1);
        assertThat(batcher.backlog()).isZero();
    }

    @Test
    void doesNothingWhenIdle() {
        batcher.flush();
        verify(repository, never()).appendOps(any());
    }

    @Test
    void keepsFailedBatchesAndSnapshotsForTheNextFlush() {
        List<List<OpRecord>> calls = new ArrayList<>();
        doAnswer(inv -> {
            calls.add(List.copyOf(inv.getArgument(0)));
            if (calls.size() == 1) {
                throw new DataAccessResourceFailureException("db down");
            }
            return null;
        }).when(repository).appendOps(any());

        batcher.enqueue("s1", entry(1));
        SheetState snap = new SheetState("s1", "T");
        snap.setVersion(1);
        batcher.enqueueSnapshot(snap);
        batcher.flush();
        assertThat(batcher.backlog()).isEqualTo(1);
        verify(repository, never()).saveSnapshot(any());

        batcher.flush();
        assertThat(calls.get(1)).extracting(r -> r.entry().version()).containsExactly(1L);
        verify(repository).saveSnapshot(snap);
        assertThat(batcher.backlog()).isZero();
    }

    @Test
    void writesSnapshotsAfterTheOpsTheyContain() {
        SheetState older = new SheetState("s1", "T");
        older.setVersion(3);
        SheetState newer = older.copy();
        newer.setVersion(5);
        batcher.enqueue("s1", entry(5));
        batcher.enqueueSnapshot(newer);
        batcher.enqueueSnapshot(older); // stale snapshot is ignored
        batcher.flush();
        InOrder order = inOrder(repository);
        order.verify(repository).appendOps(any());
        order.verify(repository).saveSnapshot(newer);
        verify(repository, never()).saveSnapshot(older);
    }
}
