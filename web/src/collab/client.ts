/**
 * Client side of real-time collaboration.
 *
 * Local edits are applied immediately (no waiting for the network) and kept
 * in a pending queue until the server acknowledges them with a version. The
 * client also keeps the last state confirmed by the server. A remote op is
 * applied to that confirmed state, pending ops are transformed against it
 * exactly as the server will transform them, and the pending ops are
 * replayed on top, so every replica ends up in the server's state.
 *
 * After a reconnect the client asks for everything since its confirmed
 * version and resends its pending ops in their original form; the server
 * ignores op ids it has already applied.
 */

import { Op, applyOp } from "../model/ops";
import { SheetState, cellKey } from "../model/types";
import { transform } from "./ot";

export type ClientMessage =
  | { type: "hello"; sheetId: string; lastVersion: number; clientId: string }
  | { type: "op"; opId: string; baseVersion: number; op: Op }
  | { type: "presence"; rowId: string | null; colId: string | null };

export type ServerMessage =
  | { type: "ack"; opId: string; version: number; dropped?: boolean; overwrote?: boolean }
  | { type: "op"; opId: string; version: number; op: Op; clientId: string }
  | { type: "presence"; clientId: string; name: string; rowId: string | null; colId: string | null }
  | { type: "error"; opId?: string; message: string };

export interface Transport {
  send(msg: ClientMessage): void;
  onMessage(handler: (msg: ServerMessage) => void): void;
  onOpen(handler: () => void): void;
}

interface Pending {
  opId: string;
  original: Op; // as first submitted; resent after a reconnect
  base: number; // confirmed version when it was submitted
  op: Op | null; // after transforming against remote ops received since
}

/**
 * Called after the visible state changes. `changedCells` lists the cell keys
 * whose values may differ, or is null when rows or columns changed too.
 */
export type Listener = (s: SheetState, remote: boolean, changedCells: string[] | null) => void;

const touchedCells = (op: Op | null): string[] | null =>
  op === null ? [] : op.kind === "setCell" ? [cellKey(op.rowId, op.colId)] : null;

let counter = 0;
const newOpId = (clientId: string) => `${clientId}-${Date.now().toString(36)}-${(counter++).toString(36)}`;

export class CollabClient {
  private confirmed: SheetState;
  private state: SheetState;
  private pending: Pending[] = [];
  private listeners = new Set<Listener>();
  private conflictListeners = new Set<(opId: string) => void>();
  private presenceListeners = new Set<(p: Extract<ServerMessage, { type: "presence" }>) => void>();

  constructor(
    initial: SheetState,
    private readonly transport: Transport,
    readonly clientId: string,
  ) {
    this.confirmed = initial;
    this.state = initial;
    transport.onMessage((m) => this.receive(m));
    transport.onOpen(() => this.resync());
  }

  /** The state shown to the user: confirmed server state plus local pending edits. */
  get sheet(): SheetState {
    return this.state;
  }

  get version(): number {
    return this.confirmed.version;
  }

  get pendingCount(): number {
    return this.pending.length;
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  onConflict(fn: (opId: string) => void): () => void {
    this.conflictListeners.add(fn);
    return () => this.conflictListeners.delete(fn);
  }

  onPresence(fn: (p: Extract<ServerMessage, { type: "presence" }>) => void): () => void {
    this.presenceListeners.add(fn);
    return () => this.presenceListeners.delete(fn);
  }

  /** Share the current selection with other editors; not part of the document. */
  sendPresence(rowId: string | null, colId: string | null): void {
    this.transport.send({ type: "presence", rowId, colId });
  }

  /** Apply a local edit now and send it to the server. */
  submit(op: Op): string {
    const opId = newOpId(this.clientId);
    const base = this.confirmed.version;
    this.pending.push({ opId, original: op, base, op });
    this.state = applyOp(this.state, op, this.state.version);
    this.transport.send({ type: "op", opId, baseVersion: base, op });
    this.emit(false, touchedCells(op));
    return opId;
  }

  receive(m: ServerMessage): void {
    switch (m.type) {
      case "presence":
        if (m.clientId !== this.clientId) this.presenceListeners.forEach((fn) => fn(m));
        return;
      case "ack": {
        const i = this.pending.findIndex((p) => p.opId === m.opId);
        if (i < 0) return; // duplicate ack after a resend
        const [p] = this.pending.splice(i, 1);
        if (p.op && !m.dropped) this.confirmed = applyOp(this.confirmed, p.op, m.version);
        else this.confirmed = { ...this.confirmed, version: Math.max(this.confirmed.version, m.version) };
        if (m.overwrote) this.conflictListeners.forEach((fn) => fn(m.opId));
        this.rebase([]); // values unchanged; listeners still see the shorter pending queue
        return;
      }
      case "op": {
        if (m.version <= this.confirmed.version) return; // already seen
        this.confirmed = applyOp(this.confirmed, m.op, m.version);
        let changed = touchedCells(m.op);
        for (const p of this.pending) {
          p.op = p.op && transform(p.op, m.op);
          const t = touchedCells(p.op);
          changed = changed && t && [...changed, ...t];
        }
        this.rebase(changed);
        return;
      }
      default:
        return;
    }
  }

  /** Rebuild the visible state from the confirmed state plus pending ops. */
  private rebase(changed: string[] | null): void {
    let s = this.confirmed;
    for (const p of this.pending) if (p.op) s = applyOp(s, p.op, s.version);
    this.state = s;
    this.emit(true, changed);
  }

  private resync(): void {
    this.transport.send({
      type: "hello",
      sheetId: this.confirmed.id,
      lastVersion: this.confirmed.version,
      clientId: this.clientId,
    });
    for (const p of this.pending) {
      this.transport.send({ type: "op", opId: p.opId, baseVersion: p.base, op: p.original });
    }
  }

  private emit(remote: boolean, changedCells: string[] | null): void {
    this.listeners.forEach((fn) => fn(this.state, remote, changedCells));
  }
}

/** WebSocket transport with automatic reconnect and backoff. */
export class WebSocketTransport implements Transport {
  private ws: WebSocket | null = null;
  private queue: ClientMessage[] = [];
  private messageHandler: (m: ServerMessage) => void = () => {};
  private openHandler: () => void = () => {};
  private retry = 0;
  private closed = false;

  constructor(private readonly url: string) {
    this.connect();
  }

  send(msg: ClientMessage): void {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
    else if (msg.type === "op") this.queue.push(msg); // resent by the client on open anyway
  }

  onMessage(handler: (msg: ServerMessage) => void): void {
    this.messageHandler = handler;
  }

  onOpen(handler: () => void): void {
    this.openHandler = handler;
  }

  close(): void {
    this.closed = true;
    this.ws?.close();
  }

  private connect(): void {
    const ws = new WebSocket(this.url);
    this.ws = ws;
    ws.onopen = () => {
      this.retry = 0;
      this.queue = [];
      this.openHandler();
    };
    ws.onmessage = (e) => this.messageHandler(JSON.parse(e.data as string) as ServerMessage);
    ws.onclose = () => {
      if (this.closed) return;
      const delay = Math.min(10_000, 250 * 2 ** this.retry++);
      setTimeout(() => this.connect(), delay);
    };
  }
}
