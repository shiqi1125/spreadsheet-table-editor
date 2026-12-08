import { useEffect, useState } from "react";

import { SheetList } from "./components/SheetList";
import { SheetView } from "./components/SheetView";

const route = () => /^#\/sheets\/([\w-]+)/.exec(location.hash)?.[1] ?? null;

function userName(): string {
  const stored = localStorage.getItem("sheet-user");
  if (stored) return stored;
  const name = `Guest ${Math.floor(Math.random() * 900 + 100)}`;
  localStorage.setItem("sheet-user", name);
  return name;
}

export function App() {
  const [sheetId, setSheetId] = useState<string | null>(route());
  useEffect(() => {
    const onHash = () => setSheetId(route());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  return sheetId ? (
    <SheetView key={sheetId} sheetId={sheetId} userName={userName()} />
  ) : (
    <SheetList onOpen={(id) => (location.hash = `#/sheets/${id}`)} />
  );
}
