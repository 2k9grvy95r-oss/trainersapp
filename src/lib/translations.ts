import { parse, TYPE, type MessageFormatElement } from "@formatjs/icu-messageformat-parser";

// Names a text must keep: {name} placeholders and <b>…</b> tags. A changed text needs the
// same names as the standard text of that reference, or the screen would break.
function collect(elements: MessageFormatElement[], out: Set<string>) {
  for (const el of elements) {
    if (el.type === TYPE.literal || el.type === TYPE.pound) continue;
    if (el.type === TYPE.tag) {
      out.add(`<${el.value}>`);
      collect(el.children, out);
      continue;
    }
    out.add(`{${el.value}}`);
    if (el.type === TYPE.plural || el.type === TYPE.select) {
      for (const option of Object.values(el.options)) collect(option.value, out);
    }
  }
}

export function placeholders(text: string): Set<string> | null {
  try {
    const out = new Set<string>();
    collect(parse(text), out);
    return out;
  } catch {
    return null;
  }
}

// null when the text is fine, otherwise a short Dutch-free reason code plus the names.
export function checkText(text: string, standard: string | null): { error: "syntax" | "names"; names: string[] } | null {
  const mine = placeholders(text);
  if (!mine) return { error: "syntax", names: [] };
  if (standard == null) return null;
  const wanted = placeholders(standard);
  if (!wanted) return null;
  const missing = [...wanted].filter((n) => !mine.has(n));
  const extra = [...mine].filter((n) => !wanted.has(n));
  if (missing.length || extra.length) return { error: "names", names: [...missing, ...extra] };
  return null;
}
