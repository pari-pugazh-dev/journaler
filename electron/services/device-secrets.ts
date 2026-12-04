import { type DeviceSecretStore, writeAtomically } from "./journal-vault";
import { app, safeStorage } from "electron";
import { mkdir, readFile, rm } from "node:fs/promises";
import path from "node:path";

function unlockPath(id: string) {
  return path.join(app.getPath("userData"), "journal-unlock", id);
}

export const deviceSecrets: DeviceSecretStore = {
  available() {
    if (!safeStorage.isEncryptionAvailable()) return false;
    if (process.platform !== "linux") return true;
    const backend = safeStorage.getSelectedStorageBackend();
    return backend !== "basic_text" && backend !== "unknown";
  },

  unprotect(encrypted) {
    if (!this.available()) return;
    try {
      const secret = Buffer.from(
        safeStorage.decryptString(Buffer.from(encrypted, "base64url")),
        "base64url"
      );
      if (secret.length === 32) return secret;
      secret.fill(0);
    } catch {
      // The recovery key also works when the OS credential store has changed.
    }
  },

  protect(secret) {
    if (!this.available()) throw new Error("The device credential store is unavailable.");
    return safeStorage.encryptString(secret.toString("base64url")).toString("base64url");
  },

  async loadUnlockKey(id) {
    if (!this.available()) return;
    try {
      const value = safeStorage.decryptString(await readFile(unlockPath(id)));
      const prefix = `${id}:`;
      if (!value.startsWith(prefix)) return;
      const key = Buffer.from(value.slice(prefix.length), "base64url");
      if (key.length === 32) return key;
      key.fill(0);
    } catch {
      // A missing or inaccessible device key falls back to the journal credential.
    }
  },

  async saveUnlockKey(id, key) {
    const destination = unlockPath(id);
    if (!key) {
      await rm(destination, { force: true });
      return;
    }
    if (!this.available()) throw new Error("The device credential store is unavailable.");
    await mkdir(path.dirname(destination), { recursive: true, mode: 0o700 });
    await writeAtomically(
      destination,
      safeStorage.encryptString(`${id}:${key.toString("base64url")}`)
    );
  }
};
