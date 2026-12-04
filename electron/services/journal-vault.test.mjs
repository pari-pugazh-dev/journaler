import { createRecoveryKey, JournalVault } from "./journal-vault.ts";
import assert from "node:assert/strict";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

test("opens a fixture written in the original vault format", async (t) => {
  const library = await mkdtemp(path.join(tmpdir(), "journaler-vault-v1-"));
  t.after(() => rm(library, { recursive: true, force: true }));
  const directory = path.join(library, ".journaler-vault");
  await mkdir(directory);
  // Fixed test-only ciphertext for an original-format passphrase vault.
  const manifest = {
    version: 1,
    id: "6a43bf30-f05b-4565-b918-52d71a0d7ac7",
    credential: {
      salt: "R0dHR0dHR0dHR0dHR0dHRw",
      wrappedKey: "AQEBAQEBAQEBAQEBuk75bZALzy4PqrG7Y0ec3pw18rqW5TxGZhSF4v82m-7r1V9TFt-43hwnKtisNMxa"
    },
    recovery: "AgICAgICAgICAgICuKGBte0ULKqnkH2Fwz_BM6DTUfGnD6EiBCGSoIbfqAME7VGFlaBtcR_CTDifQX0Q"
  };
  const name = "2020-06-01.md";
  const ciphertext = Buffer.from(
    "AwMDAwMDAwMDAwMDJh8-IAGr2x6AgkB5ZNyD2jQLiz6B59ZEWV9QRvl1Qsmhj9g4UV-jYTENbXg2zZOtBA",
    "base64url"
  );
  await writeFile(path.join(directory, "vault.json"), JSON.stringify(manifest));
  await writeFile(path.join(directory, name), ciphertext);

  const vault = new JournalVault(library, { available: () => false });
  await vault.unlock("portable fixture for compatibility");
  assert.equal(await vault.read(name), "A legacy encrypted journal entry.");
  assert.deepEqual(await vault.readBackupEntry(name), ciphertext);
});

test("disables the lock for one device and restores the PIN prompt when turned back on", async (t) => {
  const library = await mkdtemp(path.join(tmpdir(), "journaler-device-unlock-"));
  t.after(() => rm(library, { recursive: true, force: true }));
  const wrapped = new Map();
  const keys = new Map();
  const device = {
    available: () => true,
    protect(secret) {
      const id = String(wrapped.size);
      wrapped.set(id, Buffer.from(secret));
      return id;
    },
    unprotect: (id) => Buffer.from(wrapped.get(id)),
    loadUnlockKey: async (id) => (keys.has(id) ? Buffer.from(keys.get(id)) : undefined),
    saveUnlockKey: async (id, key) => {
      if (key) keys.set(id, Buffer.from(key));
      else keys.delete(id);
    }
  };
  const name = "2026-01-01.md";
  const pin = "604391";
  const recovery = createRecoveryKey();
  const content = "Encrypted on every device.";
  const first = new JournalVault(library, device);
  await first.enable(pin, recovery);
  await first.write(name, content);
  await assert.rejects(first.setDeviceUnlock(true, "604392"), /incorrect/i);
  await first.setDeviceUnlock(true, pin);
  assert.equal((await first.status()).deviceUnlock, true);

  const restored = path.join(library, "restored");
  await cp(await first.entryDirectory(), path.join(restored, ".journaler-vault"), {
    recursive: true
  });
  const restoredVault = new JournalVault(restored, device);
  await restoredVault.tryDeviceUnlock();
  await assert.rejects(restoredVault.read(name), /locked/i);
  await restoredVault.unlock(pin);
  assert.notEqual(await restoredVault.backupId(), await first.backupId());

  const moved = new JournalVault(library, { ...device, loadUnlockKey: async () => undefined });
  await moved.tryDeviceUnlock();
  await assert.rejects(moved.read(name), /locked/i);
  const reopened = new JournalVault(library, device);
  await reopened.tryDeviceUnlock();
  assert.equal(await reopened.read(name), content);
  assert.equal(
    (await readFile(path.join(await reopened.entryDirectory(), name))).includes(content),
    false
  );

  await reopened.setDeviceUnlock(false);
  const locked = new JournalVault(library, device);
  await locked.tryDeviceUnlock();
  await assert.rejects(locked.read(name), /locked/i);
  await locked.unlock(pin);
  assert.equal(await locked.read(name), content);
  await locked.setDeviceUnlock(true, pin);
  await locked.recover(recovery, "542691");

  const recovered = new JournalVault(library, device);
  await recovered.tryDeviceUnlock();
  await assert.rejects(recovered.read(name), /locked/i);
  await recovered.unlock("542691");
  assert.equal(await recovered.read(name), content);
});

test("migrates a Markdown entry and recovers it after moving to a new device", async (t) => {
  const library = await mkdtemp(path.join(tmpdir(), "journaler-vault-test-"));
  t.after(() => rm(library, { recursive: true, force: true }));
  const secrets = new Map();
  const device = {
    available: () => true,
    unprotect: (id) => {
      const secret = secrets.get(id);
      return secret && Buffer.from(secret);
    },
    protect: (secret) => {
      const id = String(secrets.size);
      secrets.set(id, Buffer.from(secret));
      return id;
    },
    saveUnlockKey: async () => {}
  };
  const name = "2026-01-01.md";
  const content = "A private entry.\n";
  await writeFile(path.join(library, name), content);
  const recoveryKey = createRecoveryKey();
  const vault = new JournalVault(library, device);
  await vault.enable("604391", recoveryKey);
  assert.equal(await vault.read(name), content);
  assert.equal(await readFile(path.join(library, name), "utf8"), content);
  const encrypted = await readFile(path.join(await vault.entryDirectory(), name));
  assert.equal(encrypted.includes(content), false);
  await vault.removeOriginals();
  await assert.rejects(readFile(path.join(library, name)), { code: "ENOENT" });

  const reopened = new JournalVault(library, device);
  await assert.rejects(reopened.read(name), /locked/i);
  await assert.rejects(reopened.recover("retro", "250196"), /recovery key/i);
  await assert.rejects(reopened.unlock("604392"), /incorrect/i);
  await reopened.unlock("604391");
  assert.equal(await reopened.read(name), content);

  const manifestPath = path.join(await reopened.entryDirectory(), "vault.json");
  const validManifest = await readFile(manifestPath, "utf8");
  const damaged = JSON.parse(validManifest);
  damaged.recovery = damaged.recovery.replace(/^[A-Za-z0-9_-]/, (first) =>
    first === "A" ? "B" : "A"
  );
  await writeFile(manifestPath, JSON.stringify(damaged));
  const corrupt = new JournalVault(library, device);
  await assert.rejects(corrupt.unlock("604391"), /manifest/i);
  await writeFile(manifestPath, validManifest);

  secrets.clear();
  const moved = new JournalVault(library, device);
  await assert.rejects(moved.unlock("604391"), /recovery key/i);
  await moved.recover(recoveryKey, "250196");
  assert.equal(await moved.read(name), content);
  moved.lock();
  await moved.unlock("250196");
  assert.equal(await moved.read(name), content);
});

test("resumes an interrupted migration without exposing entries before unlock", async (t) => {
  const library = await mkdtemp(path.join(tmpdir(), "journaler-vault-resume-"));
  t.after(() => rm(library, { recursive: true, force: true }));
  const device = { available: () => false };
  const passphrase = "fifteen tiny glass birds";
  const name = "2026-01-02.md";
  const content = "An original retained until migration is verified.";
  const blockedDestination = path.join(library, ".journaler-vault-migration", name);
  await mkdir(blockedDestination, { recursive: true });
  const removedEntry = path.join(library, "2026-01-01.md");
  await writeFile(removedEntry, "Removed before resuming.");
  await writeFile(path.join(library, name), content);

  const vault = new JournalVault(library, device);
  await assert.rejects(vault.enable(passphrase, createRecoveryKey()));
  const reopened = new JournalVault(library, device);
  assert.equal((await reopened.status()).state, "migrating");
  await assert.rejects(reopened.read(name), /locked/i);
  assert.equal(await readFile(path.join(library, name), "utf8"), content);

  await rm(blockedDestination, { recursive: true });
  await rm(removedEntry);
  await reopened.unlock(passphrase);
  assert.equal(await reopened.read(name), content);
  await assert.rejects(reopened.read("2026-01-01.md"), { code: "ENOENT" });
  const encryptedFile = path.join(await reopened.entryDirectory(), name);
  const encrypted = await readFile(encryptedFile);
  encrypted[encrypted.length - 1] ^= 1;
  await writeFile(encryptedFile, encrypted);
  await assert.rejects(reopened.read(name));
  await assert.rejects(reopened.readBackupEntry(name), /backup verification/i);
  await assert.rejects(reopened.removeOriginals());
  assert.equal(await readFile(path.join(library, name), "utf8"), content);
});

test("recognizes protection added after a plain library was opened and locks pending unlocks", async (t) => {
  const library = await mkdtemp(path.join(tmpdir(), "journaler-vault-restored-"));
  t.after(() => rm(library, { recursive: true, force: true }));
  const device = { available: () => false };
  const passphrase = "fifteen tiny glass birds";
  const alreadyOpen = new JournalVault(library, device);
  assert.equal((await alreadyOpen.status()).state, "unprotected");
  const legacy = path.join(library, "2026-1-3.md");
  await writeFile(legacy, "A legacy unpadded filename.");

  const setup = new JournalVault(library, device);
  await setup.enable(passphrase, createRecoveryKey());
  assert.equal(await setup.read("2026-01-03.md"), "A legacy unpadded filename.");
  assert.equal(await setup.removeOriginals(), 0);
  await assert.rejects(alreadyOpen.write("2026-01-03.md", "Plaintext"), /locked/i);
  await assert.rejects(readFile(legacy), { code: "ENOENT" });

  const wrongFolder = new JournalVault(await setup.entryDirectory(), device);
  await assert.rejects(wrongFolder.status(), /library folder/i);
  const pending = alreadyOpen.unlock(passphrase);
  await new Promise(setImmediate);
  alreadyOpen.lock();
  await assert.rejects(pending, /locked/i);
  assert.equal((await alreadyOpen.status()).state, "locked");
});
