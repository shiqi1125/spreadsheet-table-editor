import { useEffect, useState } from "react";

import { SheetSummary, createSheet, deleteSheet, listSheets } from "../api/sheets";

export function SheetList({ onOpen }: { onOpen: (id: string) => void }) {
  const [sheets, setSheets] = useState<SheetSummary[]>([]);
  const [name, setName] = useState("");
  const refresh = () =>
    listSheets()
      .then(setSheets)
      .catch(() => setSheets([]));

  useEffect(() => {
    refresh();
  }, []);

  return (
    <div className="sheet-list">
      <h1>Sheets</h1>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          const s = await createSheet(name.trim() || "Untitled sheet");
          setName("");
          onOpen(s.id);
        }}
      >
        <input
          aria-label="new sheet name"
          placeholder="New sheet name"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <button type="submit">Create</button>
      </form>
      <ul>
        {sheets.map((s) => (
          <li key={s.id}>
            <a href={`#/sheets/${s.id}`} onClick={() => onOpen(s.id)}>
              {s.name}
            </a>
            <small>updated {new Date(s.updatedAt).toLocaleString()}</small>
            <button
              aria-label={`delete ${s.name}`}
              onClick={async () => {
                await deleteSheet(s.id);
                refresh();
              }}
            >
              Delete
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
