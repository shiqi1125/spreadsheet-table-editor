package com.tableeditor.ws;

import com.fasterxml.jackson.annotation.JsonSubTypes;
import com.fasterxml.jackson.annotation.JsonTypeInfo;
import com.tableeditor.model.Op;

/** Messages the server sends over the sheet WebSocket. */
@JsonTypeInfo(use = JsonTypeInfo.Id.NAME, include = JsonTypeInfo.As.PROPERTY, property = "type")
@JsonSubTypes({
    @JsonSubTypes.Type(value = ServerMessage.Ack.class, name = "ack"),
    @JsonSubTypes.Type(value = ServerMessage.Applied.class, name = "op"),
    @JsonSubTypes.Type(value = ServerMessage.Presence.class, name = "presence"),
    @JsonSubTypes.Type(value = ServerMessage.Error.class, name = "error"),
})
public sealed interface ServerMessage {

    record Ack(String opId, long version, boolean dropped, boolean overwrote) implements ServerMessage {
    }

    record Applied(String opId, long version, Op op, String clientId) implements ServerMessage {
    }

    record Presence(String clientId, String name, String rowId, String colId) implements ServerMessage {
    }

    record Error(String opId, String message) implements ServerMessage {
    }
}
