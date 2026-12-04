import { JournalCredentialAttempts } from "./journal-credential-attempts.ts";
import { writeAtomically } from "./journal-vault.ts";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

test("persists a growing PIN cooldown and clears it after a successful unlock", async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), "journaler-pin-attempts-"));
  t.after(() => rm(directory, { force: true, recursive: true }));
  let now = 0;
  const clock = () => now;
  const id = "test-library";
  let attempts = new JournalCredentialAttempts(directory, writeAtomically, clock);
  for (let i = 0; i < 4; i++) {
    const state = await attempts.check(id);
    await attempts.recordFailure(id, state);
  }
  await attempts.recordFailure(id, await attempts.check(id));
  await assert.rejects(attempts.check(id), /30 seconds/);

  attempts = new JournalCredentialAttempts(directory, writeAtomically, clock);
  await assert.rejects(attempts.check(id), /30 seconds/);
  assert.equal((await attempts.check("another-library")).failures, 0);
  for (const seconds of [30, 60, 120, 240, 480, 900, 900]) {
    await assert.rejects(attempts.check(id), new RegExp(`${seconds} seconds`));
    now += seconds * 1000;
    await attempts.recordFailure(id, await attempts.check(id));
  }
  await attempts.reset(id);
  assert.equal((await attempts.check(id)).failures, 0);
});
