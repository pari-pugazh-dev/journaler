import { createSaveQueue } from "../../save-queue.ts";
import { recheckMatch, searchEntries } from "../../search/search-entries.ts";
import assert from "node:assert/strict";
import test from "node:test";

test("saves drafts for both dates when navigation occurs during a write", async () => {
  const writes = [];
  let complete;
  const waiting = new Promise((resolve) => {
    complete = resolve;
  });
  const queue = createSaveQueue(async (date, text) => {
    writes.push([date, text]);
    return writes.length === 1 ? waiting : { success: true };
  });
  queue.schedule("2026-01-01", "Draft A");
  const save = queue.flush();
  await Promise.resolve();
  queue.schedule("2026-01-02", "Draft B");
  assert.equal(queue.flush(), save);
  complete({ success: true });
  assert.deepEqual(await save, { success: true });
  assert.deepEqual(writes, [
    ["2026-01-01", "Draft A"],
    ["2026-01-02", "Draft B"]
  ]);
});

test("keeps the latest settings snapshot across a failed in-flight write", async () => {
  const writes = [];
  let complete;
  const waiting = new Promise((resolve) => {
    complete = resolve;
  });
  const queue = createSaveQueue(async (_key, snapshot) => {
    writes.push(snapshot);
    return writes.length === 1 ? waiting : { success: true };
  });
  queue.schedule("settings", { fontSize: 17, theme: "light" });
  const save = queue.flush();
  await Promise.resolve();
  queue.schedule("settings", { fontSize: 17, theme: "dark" });
  complete({ success: false, error: "Disk unavailable" });
  assert.equal((await save).success, false);
  assert.deepEqual(queue.drafts.get("settings"), { fontSize: 17, theme: "dark" });
  assert.deepEqual(await queue.flush(), { success: true });
  assert.deepEqual(writes[1], { fontSize: 17, theme: "dark" });
  assert.equal(queue.drafts.size, 0);
});

test("finds source offsets after Unicode case expansion and rechecks a changed draft", () => {
  const entry = { date: new Date(2026, 0, 1), content: "İ plan" };
  const [match] = searchEntries([entry], "PLAN");
  assert.equal(entry.content.slice(match.startOffset, match.endOffset), "plan");
  const changed = { ...entry, content: "new " + entry.content };
  const rechecked = recheckMatch(changed, "PLAN", match);
  assert.equal(changed.content.slice(rechecked.startOffset, rechecked.endOffset), "plan");
  assert.equal(recheckMatch({ ...entry, content: "cancelled" }, "PLAN", match), undefined);
});
