package com.tableeditor.ws;

import static com.tableeditor.TestSheets.props;
import static com.tableeditor.TestSheets.sheet;
import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.net.URI;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.web.socket.CloseStatus;
import org.springframework.web.socket.TextMessage;
import org.springframework.web.socket.WebSocketMessage;
import org.springframework.web.socket.WebSocketSession;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.tableeditor.collab.CollabService;
import com.tableeditor.collab.OpAppliedEvent;
import com.tableeditor.persistence.OpBatcher;
import com.tableeditor.persistence.SheetRepository;
import com.tableeditor.persistence.StoredSheet;

class SheetWebSocketHandlerTest {

    private final ObjectMapper mapper = new ObjectMapper();
    private SheetWebSocketHandler handler;

    /** A fake connection that records what the server sends. */
    static final class FakeSocket {
        final WebSocketSession session = mock(WebSocketSession.class);
        final List<JsonNode> received = new ArrayList<>();
        final Map<String, Object> attributes = new HashMap<>();

        FakeSocket(String id, String uri, ObjectMapper mapper) throws Exception {
            when(session.getId()).thenReturn(id);
            when(session.getUri()).thenReturn(URI.create(uri));
            when(session.getAttributes()).thenReturn(attributes);
            when(session.isOpen()).thenReturn(true);
            org.mockito.Mockito.doAnswer(inv -> {
                WebSocketMessage<?> m = inv.getArgument(0);
                received.add(mapper.readTree((String) m.getPayload()));
                return null;
            }).when(session).sendMessage(org.mockito.ArgumentMatchers.any());
        }

        List<String> types() {
            return received.stream().map(n -> n.get("type").asText()).toList();
        }
    }

    @BeforeEach
    void setUp() {
        SheetRepository repository = mock(SheetRepository.class);
        when(repository.find("s1")).thenReturn(Optional.of(new StoredSheet(sheet(List.of("a", "b"), List.of("c1")))));
        when(repository.find("missing")).thenReturn(Optional.empty());
        OpBatcher batcher = new OpBatcher(repository, props());
        // deliver events straight to the handler, like Spring's synchronous publisher
        CollabService collab = new CollabService(
                repository, batcher, event -> handler.onOpApplied((OpAppliedEvent) event), props());
        handler = new SheetWebSocketHandler(collab, mapper);
    }

    private FakeSocket connect(String id, String clientId, long lastVersion) throws Exception {
        FakeSocket s = new FakeSocket(id, "ws://localhost/ws/sheets/s1?name=Ana%20B", mapper);
        handler.afterConnectionEstablished(s.session);
        send(s, "{\"type\":\"hello\",\"sheetId\":\"s1\",\"lastVersion\":" + lastVersion + ",\"clientId\":\"" + clientId + "\"}");
        return s;
    }

    private void send(FakeSocket s, String json) throws Exception {
        handler.handleTextMessage(s.session, new TextMessage(json));
    }

    @Test
    void acksTheSenderAndBroadcastsToOthers() throws Exception {
        FakeSocket alice = connect("1", "alice", 0);
        FakeSocket bob = connect("2", "bob", 0);
        send(alice, """
                {"type":"op","opId":"a1","baseVersion":0,"op":{"kind":"setCell","rowId":"a","colId":"c1","value":7}}""");

        assertThat(alice.types()).containsExactly("ack");
        assertThat(alice.received.get(0).get("version").asLong()).isEqualTo(1);
        assertThat(bob.types()).containsExactly("op");
        JsonNode op = bob.received.get(0);
        assertThat(op.get("clientId").asText()).isEqualTo("alice");
        assertThat(op.get("op").get("kind").asText()).isEqualTo("setCell");
        assertThat(op.get("op").get("value").asInt()).isEqualTo(7);
    }

    @Test
    void catchesUpAReconnectingClientBeforeLiveOps() throws Exception {
        FakeSocket alice = connect("1", "alice", 0);
        for (int i = 0; i < 3; i++) {
            send(alice, "{\"type\":\"op\",\"opId\":\"a" + i + "\",\"baseVersion\":" + i
                    + ",\"op\":{\"kind\":\"setCell\",\"rowId\":\"a\",\"colId\":\"c1\",\"value\":" + i + "}}");
        }
        FakeSocket bob = connect("2", "bob", 1);
        assertThat(bob.received).extracting(n -> n.get("version").asLong()).containsExactly(2L, 3L);
        assertThat(handler.liveConnections("s1")).isEqualTo(2);
    }

    @Test
    void transformsAnOpMadeAgainstAnOlderVersion() throws Exception {
        FakeSocket alice = connect("1", "alice", 0);
        FakeSocket bob = connect("2", "bob", 0);
        send(alice, """
                {"type":"op","opId":"a1","baseVersion":0,"op":{"kind":"insertRow","row":{"id":"x","parentId":null},"afterRowId":"a"}}""");
        send(bob, """
                {"type":"op","opId":"b1","baseVersion":0,"op":{"kind":"insertRow","row":{"id":"y","parentId":null},"afterRowId":"a"}}""");
        JsonNode seenByAlice = alice.received.get(1);
        assertThat(seenByAlice.get("op").get("afterRowId").asText()).isEqualTo("x");
    }

    @Test
    void requiresHelloBeforeOps() throws Exception {
        FakeSocket s = new FakeSocket("9", "ws://localhost/ws/sheets/s1", mapper);
        handler.afterConnectionEstablished(s.session);
        send(s, """
                {"type":"op","opId":"z","baseVersion":0,"op":{"kind":"deleteRow","rowId":"a"}}""");
        assertThat(s.types()).containsExactly("error");
    }

    @Test
    void rejectsMalformedMessages() throws Exception {
        FakeSocket alice = connect("1", "alice", 0);
        send(alice, "{not json");
        assertThat(alice.types()).containsExactly("error");
    }

    @Test
    void relaysPresenceWithTheDisplayName() throws Exception {
        FakeSocket alice = connect("1", "alice", 0);
        FakeSocket bob = connect("2", "bob", 0);
        send(alice, "{\"type\":\"presence\",\"rowId\":\"b\",\"colId\":\"c1\"}");
        assertThat(alice.received).isEmpty();
        assertThat(bob.received.get(0).get("name").asText()).isEqualTo("Ana B");
        assertThat(bob.received.get(0).get("rowId").asText()).isEqualTo("b");

        handler.afterConnectionClosed(alice.session, CloseStatus.NORMAL);
        assertThat(bob.received.get(1).get("rowId").isNull()).isTrue();
        assertThat(handler.liveConnections("s1")).isEqualTo(1);
    }

    @Test
    void closesConnectionsToUnknownSheets() throws Exception {
        FakeSocket s = new FakeSocket("3", "ws://localhost/ws/sheets/missing", mapper);
        handler.afterConnectionEstablished(s.session);
        verify(s.session).close(CloseStatus.POLICY_VIOLATION.withReason("unknown sheet"));
    }

    @Test
    void extractsTheSheetIdFromThePath() {
        assertThat(SheetWebSocketHandler.sheetIdFrom(URI.create("ws://h/ws/sheets/sh_123?name=x"))).isEqualTo("sh_123");
        assertThat(SheetWebSocketHandler.sheetIdFrom(URI.create("ws://h/ws/sheets/"))).isNull();
        assertThat(SheetWebSocketHandler.sheetIdFrom(null)).isNull();
    }
}
