export type TokenType = "number" | "string" | "ref" | "ident" | "bool" | "op" | "lparen" | "rparen" | "comma" | "colon";

export interface Token {
  type: TokenType;
  value: string;
  pos: number;
}

export class FormulaSyntaxError extends Error {}

const OPS = ["<=", ">=", "<>", "+", "-", "*", "/", "^", "&", "=", "<", ">"];

export function tokenize(src: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    const start = i;
    if (/[0-9.]/.test(ch)) {
      const m = /^(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/.exec(src.slice(i));
      if (!m) throw new FormulaSyntaxError(`bad number at ${i}`);
      out.push({ type: "number", value: m[0], pos: start });
      i += m[0].length;
      continue;
    }
    if (ch === '"') {
      let j = i + 1;
      let s = "";
      while (j < src.length) {
        if (src[j] === '"' && src[j + 1] === '"') {
          s += '"';
          j += 2;
        } else if (src[j] === '"') break;
        else s += src[j++];
      }
      if (j >= src.length) throw new FormulaSyntaxError("unterminated string");
      out.push({ type: "string", value: s, pos: start });
      i = j + 1;
      continue;
    }
    if (/[A-Za-z$_]/.test(ch)) {
      const m = /^[A-Za-z$_][A-Za-z0-9$_.]*/.exec(src.slice(i))!;
      const word = m[0];
      const upper = word.toUpperCase();
      if (upper === "TRUE" || upper === "FALSE") out.push({ type: "bool", value: upper, pos: start });
      else if (/^\$?[A-Za-z]{1,3}\$?\d+$/.test(word)) out.push({ type: "ref", value: word.toUpperCase(), pos: start });
      else out.push({ type: "ident", value: upper, pos: start });
      i += word.length;
      continue;
    }
    const op = OPS.find((o) => src.startsWith(o, i));
    if (op) {
      out.push({ type: "op", value: op, pos: start });
      i += op.length;
      continue;
    }
    const single: Record<string, TokenType> = { "(": "lparen", ")": "rparen", ",": "comma", ":": "colon" };
    if (single[ch]) {
      out.push({ type: single[ch], value: ch, pos: start });
      i++;
      continue;
    }
    throw new FormulaSyntaxError(`unexpected '${ch}' at ${i}`);
  }
  return out;
}
