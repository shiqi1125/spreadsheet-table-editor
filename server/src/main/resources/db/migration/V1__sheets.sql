CREATE TABLE sheets (
    id               VARCHAR(40) PRIMARY KEY,
    name             TEXT        NOT NULL,
    version          BIGINT      NOT NULL DEFAULT 0,
    snapshot         JSONB       NOT NULL,
    snapshot_version BIGINT      NOT NULL DEFAULT 0,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    deleted_at       TIMESTAMPTZ
);

CREATE INDEX sheets_recent ON sheets (updated_at DESC) WHERE deleted_at IS NULL;

-- Append-only operation log. A sheet is the latest snapshot plus the ops
-- recorded after it; op_id makes retried writes idempotent.
CREATE TABLE sheet_ops (
    sheet_id   VARCHAR(40) NOT NULL REFERENCES sheets (id) ON DELETE CASCADE,
    version    BIGINT      NOT NULL,
    op_id      VARCHAR(80) NOT NULL,
    client_id  VARCHAR(80) NOT NULL,
    op         JSONB       NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (sheet_id, version)
);

CREATE UNIQUE INDEX sheet_ops_op_id ON sheet_ops (sheet_id, op_id);
