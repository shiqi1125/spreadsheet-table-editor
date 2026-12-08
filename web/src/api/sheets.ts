import { SheetState } from "../model/types";

export interface SheetSummary {
  id: string;
  name: string;
  version: number;
  updatedAt: string;
}

async function json<T>(res: Response): Promise<T> {
  if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
  return (await res.json()) as T;
}

export const listSheets = () => fetch("/api/sheets").then((r) => json<SheetSummary[]>(r));

export const createSheet = (name: string) =>
  fetch("/api/sheets", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name }),
  }).then((r) => json<SheetSummary>(r));

export const getSheet = (id: string) => fetch(`/api/sheets/${id}`).then((r) => json<SheetState>(r));

export const renameSheet = (id: string, name: string) =>
  fetch(`/api/sheets/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name }),
  }).then((r) => json<SheetSummary>(r));

export const deleteSheet = (id: string) => fetch(`/api/sheets/${id}`, { method: "DELETE" });

export function sheetSocketUrl(id: string): string {
  const proto = location.protocol === "https:" ? "wss" : "ws";
  return `${proto}://${location.host}/ws/sheets/${id}`;
}
