import {
  type InlineRun,
  journalVisibleText,
  renderJournalInline,
  writeJournalInline
} from "../../../shared/utils/journal-emphasis.ts";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";

const listMarker = /^(\d{1,9}[.)]|[-+*]) (.*)$/;

function paragraph(text: string) {
  return `<p>${renderJournalInline(text)}</p>`;
}

// A journal entry is Markdown with lists and inline italics.
export function textToHtml(text: string): string {
  const lines = text.split(/\r?\n/);
  let next = 0;

  function readLine(indent: string) {
    const line = lines[next];
    return line?.startsWith(indent) ? line.slice(indent.length) : undefined;
  }

  function readBlocks(indent: string): string {
    const blocks: string[] = [];
    for (let line = readLine(indent); line !== undefined; line = readLine(indent)) {
      const [, marker = ""] = listMarker.exec(line) ?? [];
      if (!marker) {
        blocks.push(paragraph(line));
        next++;
        continue;
      }

      const delimiter = marker.slice(-1);
      const ordered = delimiter === "." || delimiter === ")";
      const tag = ordered ? "ol" : "ul";
      const start = ordered ? ` start="${parseInt(marker, 10)}"` : "";
      const items: string[] = [];
      for (let item: string | undefined = line; item !== undefined; item = readLine(indent)) {
        const [, itemMarker = "", text = ""] = listMarker.exec(item) ?? [];
        if (!itemMarker.endsWith(delimiter)) break;

        next++;
        const children = readBlocks(indent + " ".repeat(itemMarker.length + 1));
        items.push(`<li>${paragraph(text)}${children}</li>`);
      }
      blocks.push(`<${tag}${start}>${items.join("")}</${tag}>`);
    }
    return blocks.join("");
  }

  return readBlocks("");
}

function journalLines(doc: ProseMirrorNode) {
  const lines: { prefix: string; text: string; markdown: string; pos: number }[] = [];

  function visitBlocks(
    parent: ProseMirrorNode,
    start: number,
    indent: string,
    firstPrefix = indent
  ) {
    let previousDelimiter = "";
    parent.forEach((node, offset, index) => {
      const pos = start + offset + 1;
      const prefix = index === 0 ? firstPrefix : indent;
      const precedingDelimiter = previousDelimiter;
      previousDelimiter = "";
      if (node.type.name === "orderedList" || node.type.name === "bulletList") {
        const ordered = node.type.name === "orderedList";
        // Different marker styles keep adjacent lists separate in Markdown.
        const delimiters = ordered ? ([".", ")"] as const) : (["-", "+"] as const);
        const delimiter = precedingDelimiter === delimiters[0] ? delimiters[1] : delimiters[0];
        previousDelimiter = delimiter;
        node.forEach((item, itemOffset, itemIndex) => {
          const marker = ordered
            ? `${Number(node.attrs.start ?? 1) + itemIndex}${delimiter} `
            : `${delimiter} `;
          visitBlocks(
            item,
            pos + itemOffset + 1,
            indent + " ".repeat(marker.length),
            indent + marker
          );
        });
      } else if (node.isTextblock) {
        let runs: InlineRun[] = [];
        let linePos = pos;
        let linePrefix = prefix;
        const finishLine = () => {
          const text = runs.map((run) => run.text).join("");
          lines.push({
            prefix: linePrefix,
            text,
            markdown: writeJournalInline(runs),
            pos: linePos
          });
          linePos += text.length + 1;
          linePrefix = indent;
          runs = [];
        };
        node.forEach((child) => {
          const italic = child.marks.some((mark) => mark.type.name === "italic");
          (child.text ?? "\n").split("\n").forEach((text, index) => {
            if (index) finishLine();
            if (!text) return;
            const previous = runs[runs.length - 1];
            if (previous?.italic === italic) previous.text += text;
            else runs.push({ text, italic });
          });
        });
        finishLine();
      } else if (node.childCount) {
        visitBlocks(node, pos, indent, prefix);
      }
    });
  }

  visitBlocks(doc, 0, "");
  return lines;
}

export function serializeJournal(doc: ProseMirrorNode): string {
  return journalLines(doc)
    .map(({ prefix, markdown }) => prefix + markdown)
    .join("\n");
}

export function mapJournalOffset(
  doc: ProseMirrorNode,
  content: string,
  offset: number
): number | null {
  if (offset < 0) return null;

  const sourceLines = content.split("\n");
  const lines = journalLines(doc);
  for (const [index, line] of lines.entries()) {
    const source = sourceLines[index];
    if (source === undefined) break;
    if (offset <= source.length) {
      const visible = journalVisibleText(source.replace(/\r$/, ""));
      const mapped = visible.offsets?.findIndex((position) => position >= offset);
      const visibleOffset =
        mapped === undefined ? offset : mapped === -1 ? visible.text.length : mapped;
      // The source may use different list markers from our canonical form.
      const prefixLength = line.prefix ? Math.max(0, visible.text.length - line.text.length) : 0;
      return line.pos + Math.min(line.text.length, Math.max(0, visibleOffset - prefixLength));
    }
    offset -= source.length + 1;
  }
  return null;
}
