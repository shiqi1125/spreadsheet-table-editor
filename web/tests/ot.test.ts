import { CollabClient, ClientMessage, ServerMessage, Transport } from "../src/collab/client";
import { transform, transformAgainst } from "../src/collab/ot";
import { Op, applyOp } from "../src/model/ops";
import { SheetState, cellKey } from "../src/model/types";
import { order, sheet } from "./helpers";

/**
 * In-memory server with the same rules as the Java one: each op is
 * transformed against ops other clients got in since its base version, then
 * applied; the sender gets an ack and everyone else gets the transformed op.
 * Message delivery is manual, so tests choose the interleaving.
 */
class Hub {
  state: SheetState;
  log: { version: number; op: Op; clientId: string }[] = [];
  private seen = new Map<string, number>();
  private inbox: { from: string; msg: ClientMessage }[] = [];
  private outboxes = new Map<string, ServerMessage[]>();
  private handlers = new Map<string, (m: ServerMessage) => void>();
  private lastWriter = new Map<string, string>();

  constructor(initial: SheetState) {
    this.state = initial;
  }

  connect(clientId: string): Transport {
    this.outboxes.set(clientId, []);
    return {
      send: (msg) => this.inbox.push({ from: clientId, msg }),
      onMessage: (h) => this.handlers.set(clientId, h),
      onOpen: () => {},
    };
  }

  /** Server processes everything it has received so far. */
  process(): void {
    for (const { from, msg } of this.inbox.splice(0)) {
      if (msg.type !== "op") continue;
      if (this.seen.has(msg.opId)) {
        this.outboxes.get(from)!.push({ type: "ack", opId: msg.opId, version: this.seen.get(msg.opId)! });
        continue;
      }
      const concurrent = this.log.filter((e) => e.version > msg.baseVersion && e.clientId !== from).map((e) => e.op);
      const op = transformAgainst(msg.op, concurrent);
      if (!op) {
        this.seen.set(msg.opId, this.state.version);
        this.outboxes.get(from)!.push({ type: "ack", opId: msg.opId, version: this.state.version, dropped: true });
        continue;
      }
      const version = this.state.version + 1;
      let overwrote = false;
      if (op.kind === "setCell") {
        const key = cellKey(op.rowId, op.colId);
        const cell = this.state.cells[key];
        overwrote = Boolean(cell && cell.version > msg.baseVersion && this.lastWriter.get(key) !== from);
        this.lastWriter.set(key, from);
      }
      this.state = applyOp(this.state, op, version);
      this.log.push({ version, op, clientId: from });
      this.seen.set(msg.opId, version);
      for (const [id, box] of this.outboxes) {
        box.push(
          id === from
            ? { type: "ack", opId: msg.opId, version, overwrote }
            : { type: "op", opId: msg.opId, version, op, clientId: from },
        );
      }
    }
  }

  /** Deliver queued server messages to one client (or all). */
  deliver(clientId?: string): void {
    for (const [id, box] of this.outboxes) {
      if (clientId && id !== clientId) continue;
      for (const m of box.splice(0)) this.handlers.get(id)!(m);
    }
  }

  settle(): void {
    this.process();
    this.deliver();
  }
}

function setup(rows = ["a", "b", "c", "d"]) {
  const initial = sheet(rows, [{ id: "c1" }, { id: "c2" }]);
  const hub = new Hub(initial);
  const alice = new CollabClient(initial, hub.connect("alice"), "alice");
  const bob = new CollabClient(initial, hub.connect("bob"), "bob");
  return { hub, alice, bob };
}

function expectConverged(hub: Hub, ...clients: CollabClient[]) {
  for (const c of clients) {
    expect(order(c.sheet)).toEqual(order(hub.state));
    expect(c.sheet.rows.map((r) => r.parentId)).toEqual(hub.state.rows.map((r) => r.parentId));
    const raw = (s: SheetState) => Object.fromEntries(Object.entries(s.cells).map(([k, v]) => [k, v.raw]));
    expect(raw(c.sheet)).toEqual(raw(hub.state));
    expect(c.pendingCount).toBe(0);
  }
}

describe("transform", () => {
  it("lets the later write to a cell win", () => {
    const applied: Op = { kind: "setCell", rowId: "a", colId: "c1", value: 1 };
    const incoming: Op = { ...applied, value: 2 };
    expect(transform(incoming, applied)).toEqual(incoming);
  });

  it("places the later of two inserts after the same row behind the earlier one", () => {
    const applied: Op = { kind: "insertRow", row: { id: "R", parentId: null }, afterRowId: "a" };
    const incoming: Op = { kind: "insertRow", row: { id: "L", parentId: null }, afterRowId: "a" };
    expect(transform(incoming, applied)).toMatchObject({ afterRowId: "R" });
    const col: Op = { kind: "moveColumn", colId: "x", afterColId: null };
    expect(transform({ kind: "moveColumn", colId: "y", afterColId: null }, col)).toMatchObject({ afterColId: "x" });
  });

  it("drops a move that would nest two rows under each other", () => {
    const applied: Op = { kind: "moveRow", rowId: "a", afterRowId: "b", parentId: "b" };
    expect(transform({ kind: "moveRow", rowId: "b", afterRowId: "a", parentId: "a" }, applied)).toBeNull();
  });

  it("transforms through a sequence and stops once dropped", () => {
    const seq: Op[] = [
      { kind: "insertRow", row: { id: "x", parentId: null }, afterRowId: "a" },
      { kind: "insertRow", row: { id: "y", parentId: null }, afterRowId: "x" },
    ];
    const op = transformAgainst({ kind: "insertRow", row: { id: "z", parentId: null }, afterRowId: "a" }, seq);
    expect(op).toMatchObject({ afterRowId: "y" });
  });
});

describe("CollabClient convergence", () => {
  it("applies local edits immediately and remote ones after the server orders them", () => {
    const { hub, alice, bob } = setup();
    alice.submit({ kind: "setCell", rowId: "a", colId: "c1", value: "hi" });
    expect(alice.sheet.cells[cellKey("a", "c1")].raw).toBe("hi");
    expect(bob.sheet.cells[cellKey("a", "c1")]).toBeUndefined();
    hub.settle();
    expectConverged(hub, alice, bob);
  });

  it("resolves concurrent writes to one cell to the server's last write and flags the overwrite", () => {
    const { hub, alice, bob } = setup();
    const conflicts: string[] = [];
    bob.onConflict((id) => conflicts.push(id));
    alice.submit({ kind: "setCell", rowId: "a", colId: "c1", value: "alice" });
    bob.submit({ kind: "setCell", rowId: "a", colId: "c1", value: "bob" });
    hub.settle();
    expectConverged(hub, alice, bob);
    expect(hub.state.cells[cellKey("a", "c1")].raw).toBe("bob");
    expect(conflicts).toHaveLength(1);
  });

  it("converges when both users insert after the same row", () => {
    const { hub, alice, bob } = setup();
    alice.submit({ kind: "insertRow", row: { id: "A1", parentId: null }, afterRowId: "b" });
    bob.submit({ kind: "insertRow", row: { id: "B1", parentId: null }, afterRowId: "b" });
    hub.settle();
    expectConverged(hub, alice, bob);
    expect(order(hub.state)).toEqual(["a", "b", "A1", "B1", "c", "d"]);
  });

  it("converges when both users move the same row", () => {
    const { hub, alice, bob } = setup();
    alice.submit({ kind: "moveRow", rowId: "d", afterRowId: null, parentId: null });
    bob.submit({ kind: "moveRow", rowId: "d", afterRowId: "a", parentId: null });
    hub.settle();
    expectConverged(hub, alice, bob);
  });

  it("converges when a row is moved while another user edits it", () => {
    const { hub, alice, bob } = setup();
    alice.submit({ kind: "moveRow", rowId: "c", afterRowId: null, parentId: null });
    bob.submit({ kind: "setCell", rowId: "c", colId: "c2", value: 7 });
    bob.submit({ kind: "insertRow", row: { id: "n", parentId: null }, afterRowId: "c" });
    hub.settle();
    expectConverged(hub, alice, bob);
    expect(order(hub.state)).toEqual(["c", "n", "a", "b", "d"]);
  });

  it("converges with interleaved delivery and several pending ops", () => {
    const { hub, alice, bob } = setup();
    alice.submit({ kind: "insertRow", row: { id: "x", parentId: null }, afterRowId: "a" });
    hub.process();
    bob.submit({ kind: "insertRow", row: { id: "y", parentId: null }, afterRowId: "a" });
    bob.submit({ kind: "setCell", rowId: "y", colId: "c1", value: "B" });
    hub.deliver("alice");
    alice.submit({ kind: "deleteRow", rowId: "b" });
    hub.deliver("bob"); // bob sees x while y is still pending
    hub.settle();
    hub.settle();
    expectConverged(hub, alice, bob);
  });

  it.each([1, 7, 42, 99, 123, 2024, 31337, 65521])("converges on randomized edits from three users (seed %i)", (seed0) => {
    let seed = seed0;
    const rand = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2 ** 31;
      return seed % n;
    };
    const initial = sheet(["r0", "r1", "r2", "r3", "r4", "r5"], [{ id: "c1" }, { id: "c2" }, { id: "c3" }]);
    const hub = new Hub(initial);
    const clients = ["u0", "u1", "u2"].map((id) => new CollabClient(initial, hub.connect(id), id));
    let next = 0;
    for (let step = 0; step < 400; step++) {
      const c = clients[rand(3)];
      const ids = c.sheet.rows.map((r) => r.id);
      const cols = c.sheet.columns.map((x) => x.id);
      const pick = () => ids[rand(ids.length)];
      const pickCol = () => cols[rand(cols.length)];
      switch (rand(10)) {
        case 0:
        case 1:
          c.submit({ kind: "setCell", rowId: pick(), colId: pickCol(), value: step });
          break;
        case 2:
          c.submit({ kind: "insertRow", row: { id: `n${next++}`, parentId: rand(4) ? null : pick() }, afterRowId: pick() });
          break;
        case 3:
          c.submit({ kind: "moveRow", rowId: pick(), afterRowId: rand(3) ? pick() : null, parentId: rand(3) ? null : pick() });
          break;
        case 4:
          c.submit(rand(2) ? { kind: "deleteRow", rowId: pick() } : { kind: "restoreRow", rowId: pick() });
          break;
        case 5:
          c.submit({ kind: "moveColumn", colId: pickCol(), afterColId: rand(2) ? pickCol() : null });
          break;
        case 6:
          c.submit({ kind: "updateColumn", colId: pickCol(), changes: { width: 40 + rand(200) } });
          break;
        case 7:
          hub.process();
          break;
        default:
          hub.deliver(clients[rand(3)].clientId);
      }
    }
    for (let i = 0; i < 3; i++) hub.settle();
    expectConverged(hub, ...clients);
    for (const c of clients) {
      expect(c.sheet.columns).toEqual(hub.state.columns);
      expect(c.sheet.rows).toEqual(hub.state.rows);
    }
  });
});
