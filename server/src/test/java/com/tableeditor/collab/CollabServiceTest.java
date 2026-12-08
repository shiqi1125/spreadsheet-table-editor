package com.tableeditor.collab;

import static com.tableeditor.TestSheets.order;
import static com.tableeditor.TestSheets.props;
import static com.tableeditor.TestSheets.sheet;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.context.ApplicationEventPublisher;

import com.tableeditor.model.Op;
import com.tableeditor.model.Row;
import com.tableeditor.model.SheetState;
import com.tableeditor.persistence.OpBatcher;
import com.tableeditor.persistence.SheetRepository;
import com.tableeditor.persistence.SheetSummary;
import com.tableeditor.persistence.StoredSheet;

@ExtendWith(MockitoExtension.class)
class CollabServiceTest {

    @Mock
    SheetRepository repository;
    @Mock
    OpBatcher batcher;
    @Mock
    ApplicationEventPublisher events;

    CollabService service;

    @BeforeEach
    void setUp() {
        service = new CollabService(repository, batcher, events, props());
    }

    private void stored(String id, SheetState snapshot, List<LogEntry> ops) {
        when(repository.find(id)).thenReturn(Optional.of(new StoredSheet(snapshot)));
        when(repository.opsAfter(id, snapshot.getVersion())).thenReturn(ops);
    }

    @Test
    void loadsSnapshotPlusLaterOpsOnce() {
        stored("s1", sheet(List.of("a"), List.of("c1")), List.of(
                new LogEntry(1, "o1", "u1", new Op.InsertRow(Row.of("b", null), "a"))));
        assertThat(order(service.snapshot("s1"))).containsExactly("a", "b");
        service.snapshot("s1");
        verify(repository, times(1)).find("s1");
    }

    @Test
    void unknownSheetIsNotFound() {
        when(repository.find("nope")).thenReturn(Optional.empty());
        assertThatThrownBy(() -> service.snapshot("nope")).isInstanceOf(SheetNotFoundException.class);
    }

    @Test
    void submitRepliesThenQueuesAndPublishes() {
        stored("s1", sheet(List.of("a"), List.of("c1")), List.of());
        List<String> order = new ArrayList<>();
        SubmitResult r = service.submit("s1", "u1", "o1", 0, new Op.SetCell("a", "c1", 5), res -> order.add("reply"));

        assertThat(r.version()).isEqualTo(1);
        assertThat(order).containsExactly("reply");
        ArgumentCaptor<LogEntry> entry = ArgumentCaptor.forClass(LogEntry.class);
        verify(batcher).enqueue(eq("s1"), entry.capture());
        assertThat(entry.getValue().version()).isEqualTo(1);
        verify(events).publishEvent(new OpAppliedEvent("s1", entry.getValue()));
    }

    @Test
    void duplicatesAreNotStoredTwice() {
        stored("s1", sheet(List.of("a"), List.of("c1")), List.of());
        service.submit("s1", "u1", "o1", 0, new Op.SetCell("a", "c1", 5), null);
        SubmitResult again = service.submit("s1", "u1", "o1", 0, new Op.SetCell("a", "c1", 5), null);
        assertThat(again.duplicate()).isTrue();
        verify(batcher, times(1)).enqueue(eq("s1"), any());
    }

    @Test
    void queuesASnapshotEverySoManyOps() {
        stored("s1", sheet(List.of("a"), List.of("c1")), List.of());
        for (int i = 0; i < 3; i++) {
            service.submit("s1", "u1", "o" + i, i, new Op.SetCell("a", "c1", i), null);
        }
        ArgumentCaptor<SheetState> snap = ArgumentCaptor.forClass(SheetState.class);
        verify(batcher).enqueueSnapshot(snap.capture());
        assertThat(snap.getValue().getVersion()).isEqualTo(3);
    }

    @Test
    void joinHandsOverMissedOps() {
        stored("s1", sheet(List.of("a"), List.of("c1")), List.of());
        service.submit("s1", "u1", "o1", 0, new Op.SetCell("a", "c1", 1), null);
        service.submit("s1", "u1", "o2", 1, new Op.SetCell("a", "c1", 2), null);
        List<LogEntry> got = new ArrayList<>();
        service.join("s1", 1, got::addAll);
        assertThat(got).extracting(LogEntry::opId).containsExactly("o2");
    }

    @Test
    void importAppliesOpsInOrder() {
        stored("s1", sheet(List.of(), List.of("c1")), List.of());
        long version = service.importOps("s1", List.of(
                new Op.InsertRow(Row.of("x", null), null),
                new Op.InsertRow(Row.of("y", null), "x"),
                new Op.SetCell("y", "c1", "hello")));
        assertThat(version).isEqualTo(3);
        assertThat(order(service.snapshot("s1"))).containsExactly("x", "y");
    }

    @Test
    void createRenameAndDelete() {
        when(repository.create(any())).thenAnswer(inv -> {
            SheetState s = inv.getArgument(0);
            return new SheetSummary(s.getId(), s.getName(), 0, Instant.now());
        });
        SheetSummary created = service.create("Budget");
        assertThat(created.id()).startsWith("sh_");
        assertThat(created.name()).isEqualTo("Budget");

        stored(created.id(), new SheetState(created.id(), "Budget"), List.of());
        service.snapshot(created.id());
        when(repository.rename(created.id(), "Plan"))
                .thenReturn(Optional.of(new SheetSummary(created.id(), "Plan", 0, Instant.now())));
        service.rename(created.id(), "Plan");
        assertThat(service.snapshot(created.id()).getName()).isEqualTo("Plan");

        when(repository.softDelete(created.id())).thenReturn(true);
        service.delete(created.id());
        when(repository.softDelete("gone")).thenReturn(false);
        assertThatThrownBy(() -> service.delete("gone")).isInstanceOf(SheetNotFoundException.class);
        verify(repository, never()).saveSnapshot(any());
    }

    @Test
    void historyFallsBackToStorageOnceTrimmedFromMemory() {
        stored("s1", sheet(List.of("a"), List.of("c1")), List.of());
        service.snapshot("s1");
        List<LogEntry> fromDb = List.of(new LogEntry(1, "o1", "u1", new Op.SetCell("a", "c1", 1)));
        assertThat(service.opsSince("s1", 0)).isEmpty();

        CollabService small = new CollabService(repository, batcher, events, new com.tableeditor.SheetsProperties(
                props().persistence(), new com.tableeditor.SheetsProperties.Collab(1), props().allowedOrigins()));
        small.submit("s1", "u1", "x1", 0, new Op.SetCell("a", "c1", 1), null);
        small.submit("s1", "u1", "x2", 1, new Op.SetCell("a", "c1", 2), null);
        when(repository.opsAfter("s1", 0)).thenReturn(fromDb);
        assertThat(small.opsSince("s1", 0)).isEqualTo(fromDb);
    }
}
