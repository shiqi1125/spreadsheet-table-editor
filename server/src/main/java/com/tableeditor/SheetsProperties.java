package com.tableeditor;

import java.util.List;

import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

@ConfigurationProperties(prefix = "sheets")
public record SheetsProperties(
        @DefaultValue Persistence persistence,
        @DefaultValue Collab collab,
        @DefaultValue("http://localhost:5173") List<String> allowedOrigins) {

    public record Persistence(
            @DefaultValue("100") long flushIntervalMs,
            @DefaultValue("500") int batchSize,
            @DefaultValue("500") int snapshotEvery) {
    }

    public record Collab(@DefaultValue("10000") int logCapacity) {
    }
}
