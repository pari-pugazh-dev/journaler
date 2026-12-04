import { searchEntries } from "../../search/search-entries.ts";
import { mapJournalOffset, serializeJournal, textToHtml } from "../journal-content.ts";
import { getSchema } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import assert from "node:assert/strict";
import test from "node:test";

const schema = getSchema([StarterKit]);
const paragraph = (text) => ({
  type: "paragraph",
  content: text ? [{ type: "text", text }] : []
});
const item = (...content) => ({ type: "listItem", content });

test("preserves a numbering restart in an adjacent list", () => {
  const doc = schema.nodeFromJSON({
    type: "doc",
    content: [
      { type: "orderedList", content: [item(paragraph("First")), item(paragraph("Second"))] },
      { type: "orderedList", content: [item(paragraph("Restart"))] }
    ]
  });

  const saved = serializeJournal(doc);
  assert.equal(saved, "1. First\n2. Second\n1) Restart");
  assert.equal(
    textToHtml(saved),
    '<ol start="1"><li><p>First</p></li><li><p>Second</p></li></ol><ol start="1"><li><p>Restart</p></li></ol>'
  );
});

test("saves list markers and restores list structure from a Markdown entry", () => {
  const doc = schema.nodeFromJSON({
    type: "doc",
    content: [
      paragraph("Plan <today>"),
      {
        type: "orderedList",
        attrs: { start: 9 },
        content: [
          item(paragraph("First"), { type: "bulletList", content: [item(paragraph("Detail"))] }),
          item(paragraph("Second"), paragraph("Continued"))
        ]
      },
      paragraph(""),
      paragraph("Done")
    ]
  });

  const saved = serializeJournal(doc);
  assert.equal(saved, "Plan <today>\n9. First\n   - Detail\n10. Second\n    Continued\n\nDone");
  assert.equal(
    textToHtml(saved),
    '<p>Plan &lt;today&gt;</p><ol start="9"><li><p>First</p><ul><li><p>Detail</p></li></ul></li><li><p>Second</p><p>Continued</p></li></ol><p></p><p>Done</p>'
  );

  for (const word of ["First", "Detail", "Second", "Continued", "Done"]) {
    const offset = saved.indexOf(word);
    const from = mapJournalOffset(doc, saved, offset);
    const to = mapJournalOffset(doc, saved, offset + word.length);
    assert.ok(from !== null && to !== null);
    assert.equal(doc.textBetween(from, to), word);
  }
});

test("keeps italics after saving and reopening, including inside a numbered list", () => {
  const emphasized = (text) => ({ type: "text", text, marks: [{ type: "italic" }] });
  const doc = schema.nodeFromJSON({
    type: "doc",
    content: [
      {
        type: "paragraph",
        content: [{ type: "text", text: "A " }, emphasized("private note")]
      },
      {
        type: "orderedList",
        content: [item({ type: "paragraph", content: [emphasized("For tomorrow")] })]
      }
    ]
  });

  const saved = serializeJournal(doc);
  assert.equal(saved, "A *private note*\n1. *For tomorrow*");
  assert.equal(
    textToHtml(saved),
    '<p>A <em>private note</em></p><ol start="1"><li><p><em>For tomorrow</em></p></li></ol>'
  );
  const start = saved.indexOf("tomorrow");
  const from = mapJournalOffset(doc, saved, start);
  const to = mapJournalOffset(doc, saved, start + "tomorrow".length);
  assert.equal(doc.textBetween(from, to), "tomorrow");
  const [match] = searchEntries([{ date: new Date(2026, 0, 1), content: saved }], "A private note");
  assert.equal(match.snippet, "A private note\n1. For tomorrow");
  assert.equal(
    doc.textBetween(
      mapJournalOffset(doc, saved, match.startOffset),
      mapJournalOffset(doc, saved, match.endOffset)
    ),
    "A private note"
  );
});

test("round-trips literal asterisks and backslashes next to italics", () => {
  const doc = schema.nodeFromJSON({
    type: "doc",
    content: [
      {
        type: "paragraph",
        content: [
          { type: "text", text: "* " },
          { type: "text", text: "note* \\", marks: [{ type: "italic" }] }
        ]
      },
      paragraph("\\\\server\\notes")
    ]
  });
  assert.equal(
    textToHtml(serializeJournal(doc)),
    "<p>* <em>note* \\</em></p><p>\\\\server\\notes</p>"
  );
});
