package com.tableeditor;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.net.URI;
import java.util.List;
import java.util.Map;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.client.TestRestTemplate;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.socket.TextMessage;
import org.springframework.web.socket.WebSocketHttpHeaders;
import org.springframework.web.socket.WebSocketSession;
import org.springframework.web.socket.client.standard.StandardWebSocketClient;
import org.springframework.web.socket.handler.TextWebSocketHandler;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.tableeditor.persistence.OpBatcher;

/** The whole server against a real PostgreSQL: REST, WebSocket collaboration and batched persistence. */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
        properties = "sheets.allowed-origins=http://localhost:4173")
@Testcontainers(disabledWithoutDocker = true)
class SheetsIntegrationTest {

    @Container
    @ServiceConnection
    static PostgreSQLContainer<?> postgres = new PostgreSQLContainer<>("postgres:16-alpine");

    @LocalServerPort
    int port;

    @Autowired
    TestRestTemplate rest;

    @Autowired
    JdbcTemplate jdbc;

    @Autowired
    OpBatcher batcher;

    @Autowired
    ObjectMapper mapper;

    final class Client extends TextWebSocketHandler {
        final BlockingQueue<JsonNode> inbox = new LinkedBlockingQueue<>();
        WebSocketSession session;

        @Override
        protected void handleTextMessage(WebSocketSession s, TextMessage message) throws Exception {
            inbox.add(mapper.readTree(message.getPayload()));
        }

        Client open(String sheetId, String clientId) throws Exception {
            WebSocketHttpHeaders headers = new WebSocketHttpHeaders();
            headers.setOrigin("http://localhost:4173");
            session = new StandardWebSocketClient()
                    .execute(this, headers, URI.create("ws://localhost:" + port + "/ws/sheets/" + sheetId + "?name=" + clientId))
                    .get(5, TimeUnit.SECONDS);
            send(Map.of("type", "hello", "sheetId", sheetId, "lastVersion", 0, "clientId", clientId));
            return this;
        }

        void send(Object message) throws Exception {
            send(mapper.writeValueAsString(message));
        }

        void send(String json) throws Exception {
            session.sendMessage(new TextMessage(json));
        }

        JsonNode next() throws InterruptedException {
            JsonNode n = inbox.poll(5, TimeUnit.SECONDS);
            assertThat(n).as("message from server").isNotNull();
            return n;
        }
    }

    @Test
    void editsFlowBetweenClientsAndArePersisted() throws Exception {
        JsonNode created = mapper.readTree(rest.postForObject("/api/sheets", Map.of("name", "Launch plan"), String.class));
        String id = created.get("id").asText();

        Client alice = new Client().open(id, "alice");
        Client bob = new Client().open(id, "bob");

        alice.send("""
                {"type":"op","opId":"a1","baseVersion":0,"op":{"kind":"insertColumn","afterColId":null,
                 "column":{"id":"c1","name":"Task","type":"text","width":160}}}""");
        assertThat(alice.next().get("type").asText()).isEqualTo("ack");
        assertThat(bob.next().get("op").get("column").get("name").asText()).isEqualTo("Task");

        bob.send("""
                {"type":"op","opId":"b1","baseVersion":1,"op":{"kind":"insertRow","row":{"id":"r1","parentId":null},"afterRowId":null}}""");
        bob.send("""
                {"type":"op","opId":"b2","baseVersion":1,"op":{"kind":"setCell","rowId":"r1","colId":"c1","value":"Write spec"}}""");
        assertThat(bob.next().get("version").asLong()).isEqualTo(2);
        assertThat(bob.next().get("version").asLong()).isEqualTo(3);
        assertThat(alice.next().get("op").get("kind").asText()).isEqualTo("insertRow");
        assertThat(alice.next().get("op").get("value").asText()).isEqualTo("Write spec");

        JsonNode state = mapper.readTree(rest.getForObject("/api/sheets/" + id, String.class));
        assertThat(state.get("version").asLong()).isEqualTo(3);
        assertThat(state.get("cells").get("r1:c1").get("raw").asText()).isEqualTo("Write spec");

        batcher.flush();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM sheet_ops WHERE sheet_id = ?", Long.class, id)).isEqualTo(3);
        assertThat(jdbc.queryForObject("SELECT version FROM sheets WHERE id = ?", Long.class, id)).isEqualTo(3);

        List<?> history = rest.getForObject("/api/sheets/" + id + "/ops?since=1", List.class);
        assertThat(history).hasSize(2);
        alice.session.close();
        bob.session.close();
    }

    @Test
    void rejectsWebSocketsFromOtherOrigins() throws Exception {
        String id = mapper.readTree(rest.postForObject("/api/sheets", Map.of("name", "x"), String.class)).get("id").asText();
        WebSocketHttpHeaders headers = new WebSocketHttpHeaders();
        headers.setOrigin("http://evil.example");
        var future = new StandardWebSocketClient()
                .execute(new TextWebSocketHandler(), headers, URI.create("ws://localhost:" + port + "/ws/sheets/" + id));
        assertThatThrownBy(() -> future.get(5, TimeUnit.SECONDS)).isInstanceOf(ExecutionException.class);
    }

    @Test
    void healthEndpointIsUp() {
        String body = rest.getForObject("/actuator/health", String.class);
        assertThat(body).contains("UP");
    }
}
