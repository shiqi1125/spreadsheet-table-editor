import { KeyboardEvent, useEffect, useRef, useState } from "react";

import { Column } from "../model/types";

export interface CellEditorProps {
  column: Column;
  initial: string;
  style: React.CSSProperties;
  onCommit: (value: string | number | boolean | null, move: "down" | "right" | "none") => void;
  onCancel: () => void;
}

/** Parse editor text into the stored value for the column type. Formulas are kept as text. */
export function coerce(text: string, column: Column): string | number | boolean | null {
  if (text === "") return null;
  if (text.startsWith("=")) return text;
  switch (column.type) {
    case "number": {
      const n = Number(text.replace(/,/g, ""));
      return Number.isFinite(n) ? n : text;
    }
    case "checkbox":
      return ["true", "1", "yes", "x"].includes(text.toLowerCase());
    case "date": {
      const t = Date.parse(text);
      return Number.isNaN(t) ? text : new Date(t).toISOString().slice(0, 10);
    }
    default:
      return text;
  }
}

export function CellEditor({ column, initial, style, onCommit, onCancel }: CellEditorProps) {
  const [text, setText] = useState(initial);
  const ref = useRef<HTMLInputElement & HTMLSelectElement>(null);
  const done = useRef(false); // blur fires after Enter/Escape too; only finish once
  const commit = (value: string | number | boolean | null, move: "down" | "right" | "none") => {
    if (done.current) return;
    done.current = true;
    onCommit(value, move);
  };
  const cancel = () => {
    if (done.current) return;
    done.current = true;
    onCancel();
  };

  useEffect(() => {
    ref.current?.focus();
    if (ref.current instanceof HTMLInputElement) ref.current.setSelectionRange(text.length, text.length);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Enter") {
      e.preventDefault();
      commit(coerce(text, column), "down");
    } else if (e.key === "Tab") {
      e.preventDefault();
      commit(coerce(text, column), "right");
    } else if (e.key === "Escape") {
      e.preventDefault();
      cancel();
    }
  };

  if (column.type === "dropdown" && !text.startsWith("=")) {
    return (
      <select
        ref={ref}
        className="cell-editor"
        style={style}
        value={text}
        onChange={(e) => commit(e.target.value || null, "none")}
        onKeyDown={onKeyDown}
        onBlur={() => cancel()}
      >
        <option value="" />
        {(column.options ?? []).map((o) => (
          <option key={o} value={o}>
            {o}
          </option>
        ))}
      </select>
    );
  }

  return (
    <input
      ref={ref}
      className="cell-editor"
      aria-label="cell editor"
      style={style}
      type={column.type === "date" && !text.startsWith("=") ? "date" : "text"}
      value={text}
      onChange={(e) => setText(e.target.value)}
      onKeyDown={onKeyDown}
      onBlur={() => commit(coerce(text, column), "none")}
    />
  );
}
