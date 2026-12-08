package com.tableeditor.persistence;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.autoconfigure.ImportAutoConfiguration;
import org.springframework.boot.autoconfigure.jackson.JacksonAutoConfiguration;
import org.springframework.boot.test.autoconfigure.jdbc.AutoConfigureTestDatabase;
import org.springframework.boot.test.autoconfigure.jdbc.JdbcTest;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.JdbcTemplate;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import com.tableeditor.TestSheets;
import com.tableeditor.collab.LogEntry;
import com.tableeditor.model.ColumnChanges;
import com.tableeditor.model.Op;
import com.tableeditor.model.Row;
import com.tableeditor.model.SheetState;

@JdbcTest
@AutoConfigureTestDatabase(replace = AutoConfigureTestDatabase.Replace.NONE)
@ImportAutoConfiguration(JacksonAutoConfiguration.class)
@Import(JdbcSheetRepository.class)
@Testcontainers(disabledWithoutDocker = true)
class JdbcSheetRepositoryTest {

    @Container
    @ServiceConnection
    static PostgreSQLContainer<?> postgres = new PostgreSQLContainer<>("postgres:16-alpine");

    @Autowired
    JdbcSheetRepository repository;

    @Autowired
    JdbcTemplate jdbc;

    private SheetState created(String id) {
        SheetState s = new SheetState(id, "Sheet " + id);
        repository.create(s);
        return s;
    }

    @Test
    void createsListsAndFindsSheets() {
        created("r1");
        SheetSummary second = repository.create(TestSheets.sheet(List.of("a"), List.of("c1")).copy());
        assertThat(second.id()).isEqualTo("s1");
        assertThat(repository.list()).extracting(SheetSummary::id).contains("r1", "s1");
        SheetState loaded = repository.find("s1").orElseThrow().snapshot();
        assertThat(loaded.getRows()).extracting(Row::id).containsExactly("a");
        assertThat(loaded.getColumns()).hasSize(1);
        assertThat(repository.find("missing")).isEmpty();
    }

    @Test
    void appendsOpsIdempotentlyAndTracksTheVersion() {
        created("r2");
        List<OpRecord> batch = List.of(
                new OpRecord("r2", new LogEntry(1, "o1", "u1", new Op.InsertRow(Row.of("x", null), null))),
                new OpRecord("r2", new LogEntry(2, "o2", "u1", new Op.SetCell("x", "c1", 4.5))),
                new OpRecord("r2", new LogEntry(3, "o3", "u2",
                        new Op.UpdateColumn("c1", new ColumnChanges(null, null, 220, null)))));
        repository.appendOps(batch);
        repository.appendOps(batch.subList(1, 3)); // a retried batch

        List<LogEntry> ops = repository.opsAfter("r2", 1);
        assertThat(ops).extracting(LogEntry::version).containsExactly(2L, 3L);
        assertThat(ops.get(0).op()).isEqualTo(new Op.SetCell("x", "c1", 4.5));
        assertThat(jdbc.queryForObject("SELECT version FROM sheets WHERE id = 'r2'", Long.class)).isEqualTo(3L);
    }

    @Test
    void storesNewerSnapshotsOnly() {
        SheetState s = created("r3");
        s.apply(new Op.InsertRow(Row.of("x", null), null), 5);
        repository.saveSnapshot(s.copy());
        SheetState older = new SheetState("r3", "ignored");
        older.setVersion(2);
        repository.saveSnapshot(older);
        SheetState loaded = repository.find("r3").orElseThrow().snapshot();
        assertThat(loaded.getVersion()).isEqualTo(5);
        assertThat(loaded.getRows()).extracting(Row::id).containsExactly("x");
    }

    @Test
    void renamesAndSoftDeletes() {
        created("r4");
        assertThat(repository.rename("r4", "Renamed")).get().extracting(SheetSummary::name).isEqualTo("Renamed");
        assertThat(repository.find("r4").orElseThrow().snapshot().getName()).isEqualTo("Renamed");
        assertThat(repository.softDelete("r4")).isTrue();
        assertThat(repository.softDelete("r4")).isFalse();
        assertThat(repository.find("r4")).isEmpty();
        assertThat(repository.rename("r4", "x")).isEmpty();
        assertThat(repository.list()).extracting(SheetSummary::id).doesNotContain("r4");
    }
}
