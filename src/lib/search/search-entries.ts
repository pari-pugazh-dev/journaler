import { journalVisibleText } from "../../../shared/utils/journal-emphasis.ts";
import type { JournalEntry } from "@shared/types/journal-entry";

export interface SearchMatch {
  date: Date;
  matchIndex: number;
  startOffset: number;
  endOffset: number;
  snippet: string;
  snippetHighlightStart: number;
  snippetHighlightEnd: number;
}

const SNIPPET_PAD = 60;

function buildSnippet(
  content: string,
  startOffset: number,
  endOffset: number
): Pick<SearchMatch, "snippet" | "snippetHighlightStart" | "snippetHighlightEnd"> {
  const snippetStart = Math.max(0, startOffset - SNIPPET_PAD);
  const snippetEnd = Math.min(content.length, endOffset + SNIPPET_PAD);

  const prefix = snippetStart > 0 ? "…" : "";
  const suffix = snippetEnd < content.length ? "…" : "";
  const core = content.slice(snippetStart, snippetEnd);

  return {
    snippet: `${prefix}${core}${suffix}`,
    snippetHighlightStart: prefix.length + (startOffset - snippetStart),
    snippetHighlightEnd: prefix.length + (endOffset - snippetStart)
  };
}

/**
 * Case-insensitive substring search across journal entry bodies.
 * Empty query → []; empty-content entries skipped; newest dates first.
 */
export function searchEntries(entries: JournalEntry[], query: string): SearchMatch[] {
  const trimmed = query.trim();

  if (!trimmed) return [];

  const needle = trimmed.toLowerCase();
  const matches: SearchMatch[] = [];

  for (const entry of entries) {
    const { text: content, offsets } = journalVisibleText(entry.content);

    if (content.trim() === "") continue;

    const haystack = content.toLowerCase();
    const originalPositions: { start: number; end: number }[] = [];
    if (haystack.length !== content.length) {
      let offset = 0;
      for (const character of content) {
        const next = offset + character.length;
        for (let i = 0; i < character.toLowerCase().length; i++) {
          originalPositions.push({ start: offset, end: next });
        }
        offset = next;
      }
    }

    let from = 0;
    let matchIndex = 0;

    while (from <= haystack.length) {
      const start = haystack.indexOf(needle, from);
      if (start === -1) break;
      const end = start + needle.length;
      const plainStart = originalPositions[start]?.start ?? start;
      const plainEnd = originalPositions[end - 1]?.end ?? end;
      const startOffset = offsets?.[plainStart] ?? plainStart;
      const endOffset = offsets ? (offsets[plainEnd - 1] ?? plainEnd - 1) + 1 : plainEnd;
      const snippetParts = buildSnippet(content, plainStart, plainEnd);

      matches.push({
        date: entry.date,
        matchIndex,
        startOffset,
        endOffset,
        ...snippetParts
      });

      matchIndex += 1;
      from = start + 1;
    }
  }

  matches.sort((a, b) => {
    const dateDiff = b.date.getTime() - a.date.getTime();

    if (dateDiff !== 0) return dateDiff;

    return a.startOffset - b.startOffset;
  });

  return matches;
}

export function recheckMatch(entry: JournalEntry, query: string, previous: SearchMatch) {
  const matches = searchEntries([entry], query);
  return (
    matches.find(
      ({ startOffset, endOffset }) =>
        startOffset === previous.startOffset && endOffset === previous.endOffset
    ) ?? matches[previous.matchIndex]
  );
}
