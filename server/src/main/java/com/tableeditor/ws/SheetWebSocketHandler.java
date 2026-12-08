package com.tableeditor.ws;

import java.io.IOException;
import java.net.URI;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Component;
import org.springframework.web.socket.CloseStatus;
import org.springframework.web.socket.TextMessage;
import org.springframework.web.socket.WebSocketSession;
import org.springframework.web.socket.handler.ConcurrentWebSocketSessionDecorator;
import org.springframework.web.socket.handler.TextWebSocketHandler;
import org.springframework.web.util.UriComponentsBuilder;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.tableeditor.collab.CollabService;
import com.tableeditor.collab.LogEntry;
import com.tableeditor.collab.OpAppliedEvent;
import com.tableeditor.collab.SheetNotFoundException;
import com.tableeditor.collab.StaleBaseException;

/**
 * One WebSocket per open sheet tab, at {@code /ws/sheets/{sheetId}}.
 *
 * A connection only receives live ops after its hello has been answered with
 * the ops it missed; both happen under the sheet's lock, so the catch-up and
 * the live stream neither overlap nor leave a gap.
 */
@Component
public class SheetWebSocketHandler extends TextWebSocketHandler {

    private static final Logger log = LoggerFactory.getLogger(SheetWebSocketHandler.class);
    static final String SHEET = "sheetId";
    static final String CLIENT = "clientId";
    static final String NAME = "name";

    private final CollabService collab;
    private final ObjectMapper mapper;
    private final Map<String, Set<WebSocketSession>> live = new ConcurrentHashMap<>();
    private final Map<String, WebSocketSession> outbound = new ConcurrentHashMap<>();

    public SheetWebSocketHandler(CollabService collab, ObjectMapper mapper) {
        this.collab = collab;
        this.mapper = mapper;
    }

    static String sheetIdFrom(URI uri) {
        if (uri == null) {
            return null;
        }
        String path = uri.getPath();
        String id = path.substring(path.lastIndexOf('/') + 1);
        return id.isBlank() ? null : id;
    }

    @Override
    public void afterConnectionEstablished(WebSocketSession session) throws IOException {
        String sheetId = sheetIdFrom(session.getUri());
        try {
            if (sheetId == null) {
                throw new SheetNotFoundException("(none)");
            }
            collab.session(sheetId);
        } catch (SheetNotFoundException e) {
            session.close(CloseStatus.POLICY_VIOLATION.withReason("unknown sheet"));
            return;
        }
        String name = UriComponentsBuilder.fromUri(session.getUri()).build().getQueryParams().getFirst(NAME);
        session.getAttributes().put(SHEET, sheetId);
        session.getAttributes().put(NAME,
                name == null ? "Guest" : URLDecoder.decode(name, StandardCharsets.UTF_8));
        outbound.put(session.getId(), new ConcurrentWebSocketSessionDecorator(session, 5_000, 1 << 20));
    }

    @Override
    protected void handleTextMessage(WebSocketSession session, TextMessage message) {
        WebSocketSession out = outbound.get(session.getId());
        String sheetId = (String) session.getAttributes().get(SHEET);
        if (out == null || sheetId == null) {
            return;
        }
        ClientMessage msg;
        try {
            msg = mapper.readValue(message.getPayload(), ClientMessage.class);
        } catch (JsonProcessingException e) {
            send(out, new ServerMessage.Error(null, "malformed message"));
            return;
        }

        switch (msg) {
            case ClientMessage.Hello hello -> onHello(out, sheetId, hello);
            case ClientMessage.Submit submit -> onSubmit(out, sheetId, submit);
            case ClientMessage.Presence p -> {
                String clientId = (String) out.getAttributes().get(CLIENT);
                if (clientId != null) {
                    broadcast(sheetId, clientId, new ServerMessage.Presence(
                            clientId, (String) out.getAttributes().get(NAME), p.rowId(), p.colId()));
                }
            }
        }
    }

    private void onHello(WebSocketSession out, String sheetId, ClientMessage.Hello hello) {
        out.getAttributes().put(CLIENT, hello.clientId());
        try {
            collab.join(sheetId, hello.lastVersion(), missed -> {
                for (LogEntry e : missed) {
                    send(out, new ServerMessage.Applied(e.opId(), e.version(), e.op(), e.clientId()));
                }
                live.computeIfAbsent(sheetId, k -> ConcurrentHashMap.newKeySet()).add(out);
            });
        } catch (StaleBaseException e) {
            send(out, new ServerMessage.Error(null, "reload"));
        }
    }

    private void onSubmit(WebSocketSession out, String sheetId, ClientMessage.Submit submit) {
        String clientId = (String) out.getAttributes().get(CLIENT);
        if (clientId == null) {
            send(out, new ServerMessage.Error(submit.opId(), "send hello first"));
            return;
        }
        try {
            collab.submit(sheetId, clientId, submit.opId(), submit.baseVersion(), submit.op(), r -> send(out,
                    new ServerMessage.Ack(r.opId(), r.version(), r.dropped(), r.overwrote())));
        } catch (StaleBaseException e) {
            send(out, new ServerMessage.Error(submit.opId(), "reload"));
        } catch (RuntimeException e) {
            log.warn("op {} on {} failed", submit.opId(), sheetId, e);
            send(out, new ServerMessage.Error(submit.opId(), "op rejected"));
        }
    }

    /** Runs synchronously inside {@link CollabService#submit}, under the sheet's lock. */
    @EventListener
    public void onOpApplied(OpAppliedEvent event) {
        LogEntry e = event.entry();
        broadcast(event.sheetId(), e.clientId(), new ServerMessage.Applied(e.opId(), e.version(), e.op(), e.clientId()));
    }

    private void broadcast(String sheetId, String exceptClient, ServerMessage message) {
        for (WebSocketSession s : live.getOrDefault(sheetId, Set.of())) {
            if (!exceptClient.equals(s.getAttributes().get(CLIENT))) {
                send(s, message);
            }
        }
    }

    @Override
    public void afterConnectionClosed(WebSocketSession session, CloseStatus status) {
        WebSocketSession out = outbound.remove(session.getId());
        String sheetId = (String) session.getAttributes().get(SHEET);
        String clientId = (String) session.getAttributes().get(CLIENT);
        if (sheetId == null || out == null) {
            return;
        }
        Set<WebSocketSession> sessions = live.get(sheetId);
        if (sessions != null) {
            sessions.remove(out);
        }
        if (clientId != null) {
            broadcast(sheetId, clientId, new ServerMessage.Presence(
                    clientId, (String) session.getAttributes().get(NAME), null, null));
        }
    }

    int liveConnections(String sheetId) {
        return live.getOrDefault(sheetId, Set.of()).size();
    }

    private void send(WebSocketSession s, ServerMessage message) {
        try {
            s.sendMessage(new TextMessage(mapper.writerFor(ServerMessage.class).writeValueAsString(message)));
        } catch (IOException | IllegalStateException e) {
            log.debug("dropping message to closed session {}: {}", s.getId(), e.getMessage());
        }
    }
}
