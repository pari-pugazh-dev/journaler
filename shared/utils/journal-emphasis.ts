export interface InlineRun {
  text: string;
  italic: boolean;
}

function visitInline(
  source: string,
  visit: (text: string, offset: number, italic: boolean) => void
) {
  if (!source.includes("*")) {
    visit(source, 0, false);
    return;
  }

  const tokens = [...source.matchAll(/\\([\\*])|(\*+)|(\r?\n)|([^\\*\r\n]+|[\\\r])/g)];
  const markers = new Set<number>();
  let opening: number | undefined;
  for (const token of tokens) {
    if (token[3]) opening = undefined;
    if (token[2] !== "*") continue;
    const offset = token.index;
    const before = source[offset - 1] ?? " ";
    const after = source[offset + 1] ?? " ";
    if (opening !== undefined && !/\s/.test(before)) {
      markers.add(opening);
      markers.add(offset);
      opening = undefined;
    } else if (opening === undefined && !/\s/.test(after)) {
      opening = offset;
    }
  }

  let italic = false;
  for (const token of tokens) {
    if (markers.has(token.index)) {
      italic = !italic;
    } else {
      const escaped = token[1];
      visit(escaped ?? token[0], token.index + (escaped ? 1 : 0), italic);
    }
  }
}

export function renderJournalInline(source: string) {
  let html = "";
  let italic = false;
  visitInline(source, (text, _offset, nextItalic) => {
    if (nextItalic !== italic) html += nextItalic ? "<em>" : "</em>";
    italic = nextItalic;
    html += text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  });
  return italic ? html + "</em>" : html;
}

export function journalVisibleText(source: string) {
  if (!source.includes("*")) return { text: source };
  let text = "";
  let offsets: number[] | undefined;
  visitInline(source, (part, offset) => {
    if (!offsets && offset !== text.length) {
      offsets = Array.from({ length: text.length }, (_, index) => index);
    }
    text += part;
    if (offsets) {
      for (let index = 0; index < part.length; index++) offsets.push(offset + index);
    }
  });
  return { text, offsets };
}

export function writeJournalInline(runs: InlineRun[]) {
  // Plain paragraphs keep their original bytes unless they contain asterisks.
  const needsEscapes = runs.some(({ text, italic }) => italic || text.includes("*"));
  if (!needsEscapes) return runs.map(({ text }) => text).join("");

  return runs
    .map(({ text, italic }) => {
      const escaped = text.replace(/[\\*]/g, "\\$&");
      if (!italic || !escaped.trim()) return escaped;
      return escaped.replace(
        /^(\s*)(.*?\S)(\s*)$/u,
        (_, before, body, after) => before + "*" + body + "*" + after
      );
    })
    .join("");
}
