package com.tableeditor.ws;

import com.fasterxml.jackson.annotation.JsonSubTypes;
import com.fasterxml.jackson.annotation.JsonTypeInfo;
import com.tableeditor.model.Op;

/** Messages sent by the web client over the sheet WebSocket. */
@JsonTypeInfo(use = JsonTypeInfo.Id.NAME, include = JsonTypeInfo.As.PROPERTY, property = "type")
@JsonSubTypes({
    @JsonSubTypes.Type(value = ClientMessage.Hello.class, name = "hello"),
    @JsonSubTypes.Type(value = ClientMessage.Submit.class, name = "op"),
    @JsonSubTypes.Type(value = ClientMessage.Presence.class, name = "presence"),
})
public sealed interface ClientMessage {

    /** Sent on every (re)connect; the server replies with the ops after {@code lastVersion}. */
    record Hello(String sheetId, long lastVersion, String clientId) implements ClientMessage {
    }

    record Submit(String opId, long baseVersion, Op op) implements ClientMessage {
    }

    record Presence(String rowId, String colId) implements ClientMessage {
    }
}
