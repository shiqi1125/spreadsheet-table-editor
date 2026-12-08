package com.tableeditor.persistence;

import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.tableeditor.collab.LogEntry;
import com.tableeditor.model.Op;
import com.tableeditor.model.SheetState;

@Repository
public class JdbcSheetRepository implements SheetRepository {

    private final JdbcTemplate jdbc;
    private final ObjectMapper mapper;

    public JdbcSheetRepository(JdbcTemplate jdbc, ObjectMapper mapper) {
        this.jdbc = jdbc;
        this.mapper = mapper;
    }

    private static final RowMapper<SheetSummary> SUMMARY = (rs, i) -> new SheetSummary(
            rs.getString("id"),
            rs.getString("name"),
            rs.getLong("version"),
            rs.getTimestamp("updated_at").toInstant());

    @Override
    public List<SheetSummary> list() {
        return jdbc.query("""
                SELECT id, name, version, updated_at
                FROM sheets
                WHERE deleted_at IS NULL
                ORDER BY updated_at DESC
                LIMIT 200
                """, SUMMARY);
    }

    @Override
    public SheetSummary create(SheetState initial) {
        return jdbc.queryForObject("""
                INSERT INTO sheets (id, name, version, snapshot, snapshot_version)
                VALUES (?, ?, ?, ?::jsonb, ?)
                RETURNING id, name, version, updated_at
                """, SUMMARY,
                initial.getId(), initial.getName(), initial.getVersion(), json(initial), initial.getVersion());
    }

    @Override
    public Optional<StoredSheet> find(String id) {
        List<StoredSheet> found = jdbc.query("""
                SELECT name, snapshot, snapshot_version
                FROM sheets
                WHERE id = ? AND deleted_at IS NULL
                """, (rs, i) -> {
                    SheetState s = read(rs.getString("snapshot"), SheetState.class);
                    s.setId(id);
                    s.setName(rs.getString("name"));
                    s.setVersion(rs.getLong("snapshot_version"));
                    return new StoredSheet(s);
                }, id);
        return found.stream().findFirst();
    }

    @Override
    public List<LogEntry> opsAfter(String id, long version) {
        return jdbc.query("""
                SELECT version, op_id, client_id, op
                FROM sheet_ops
                WHERE sheet_id = ? AND version > ?
                ORDER BY version
                """, this::logEntry, id, version);
    }

    private LogEntry logEntry(ResultSet rs, int i) throws SQLException {
        return new LogEntry(
                rs.getLong("version"),
                rs.getString("op_id"),
                rs.getString("client_id"),
                read(rs.getString("op"), Op.class));
    }

    @Override
    @Transactional
    public void appendOps(List<OpRecord> ops) {
        if (ops.isEmpty()) {
            return;
        }
        jdbc.batchUpdate("""
                INSERT INTO sheet_ops (sheet_id, version, op_id, client_id, op)
                VALUES (?, ?, ?, ?, ?::jsonb)
                ON CONFLICT DO NOTHING
                """, ops, ops.size(), (PreparedStatement ps, OpRecord r) -> {
                    ps.setString(1, r.sheetId());
                    ps.setLong(2, r.entry().version());
                    ps.setString(3, r.entry().opId());
                    ps.setString(4, r.entry().clientId());
                    ps.setString(5, opJson(r.entry().op()));
                });

        Map<String, Long> latest = new HashMap<>();
        for (OpRecord r : ops) {
            latest.merge(r.sheetId(), r.entry().version(), Math::max);
        }
        jdbc.batchUpdate("""
                UPDATE sheets SET version = GREATEST(version, ?), updated_at = now()
                WHERE id = ?
                """, latest.entrySet(), latest.size(), (ps, e) -> {
                    ps.setLong(1, e.getValue());
                    ps.setString(2, e.getKey());
                });
    }

    @Override
    public void saveSnapshot(SheetState s) {
        jdbc.update("""
                UPDATE sheets SET snapshot = ?::jsonb, snapshot_version = ?
                WHERE id = ? AND snapshot_version < ?
                """, json(s), s.getVersion(), s.getId(), s.getVersion());
    }

    @Override
    public Optional<SheetSummary> rename(String id, String name) {
        return jdbc.query("""
                UPDATE sheets SET name = ?, updated_at = now()
                WHERE id = ? AND deleted_at IS NULL
                RETURNING id, name, version, updated_at
                """, SUMMARY, name, id).stream().findFirst();
    }

    @Override
    public boolean softDelete(String id) {
        return jdbc.update("UPDATE sheets SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL",
                java.sql.Timestamp.from(Instant.now()), id) > 0;
    }

    private String json(Object value) {
        try {
            return mapper.writeValueAsString(value);
        } catch (JsonProcessingException e) {
            throw new IllegalStateException(e);
        }
    }

    private String opJson(Op op) {
        try {
            return mapper.writerFor(Op.class).writeValueAsString(op);
        } catch (JsonProcessingException e) {
            throw new IllegalStateException(e);
        }
    }

    private <T> T read(String json, Class<T> type) {
        try {
            return mapper.readValue(json, type);
        } catch (JsonProcessingException e) {
            throw new IllegalStateException("corrupt " + type.getSimpleName() + " json", e);
        }
    }
}
