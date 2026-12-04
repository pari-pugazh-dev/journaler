import type { JournalSecurityStatus } from "../../shared/types/journal-security.ts";
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  randomUUID,
  scrypt,
  timingSafeEqual
} from "node:crypto";
import { constants } from "node:fs";
import {
  copyFile,
  mkdir,
  open,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  stat,
  unlink
} from "node:fs/promises";
import path from "node:path";

const recordOverhead = 28;
const manifestName = "vault.json";
const migrationIndex = "migrated-originals";
const protectedFolder = ".journaler-vault";
const stagingFolder = ".journaler-vault-migration";
const cleanupSuffix = ".journaler-original-";
const idPattern = /^[0-9a-f-]{36}$/;
const lockedMessage = "The journal library is locked.";

export class IncorrectJournalCredential extends Error {
  constructor() {
    super("Incorrect PIN or passphrase.");
  }
}

export function parseEntryFile(name: string) {
  const match = /^(\d{4})-(\d{1,2})-(\d{1,2})\.md$/.exec(name);
  if (!match) return;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(0);
  date.setFullYear(year, month - 1, day);
  date.setHours(0, 0, 0, 0);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day)
    return;
  const canonicalName = `${match[1]}-${match[2].padStart(2, "0")}-${match[3].padStart(2, "0")}.md`;
  return { date, canonicalName };
}

export interface DeviceSecretStore {
  available(): boolean;
  unprotect(encrypted: string): Buffer | undefined;
  protect(secret: Buffer): string;
  loadUnlockKey(id: string): Promise<Buffer | undefined>;
  saveUnlockKey(id: string, key?: Buffer): Promise<void>;
}

interface Credential {
  salt: string;
  wrappedKey: string;
  deviceSecret?: string;
}

interface Manifest {
  version: 1 | 2;
  id: string;
  credential: Credential;
  recovery: string;
  integrity?: string;
}

function envelopePurpose(purpose: "credential" | "recovery", version: Manifest["version"]) {
  return version === 1 ? purpose : `${purpose}-v2`;
}

function manifestIntegrity(manifest: Manifest, key: Buffer) {
  return createHmac("sha256", key)
    .update(
      JSON.stringify([
        "journaler-manifest",
        manifest.version,
        manifest.id,
        manifest.credential.salt,
        manifest.credential.wrappedKey,
        manifest.credential.deviceSecret ?? null,
        manifest.recovery
      ])
    )
    .digest();
}

function verifyManifest(manifest: Manifest, key: Buffer) {
  if (manifest.version === 1) return;
  const integrity = Buffer.from(manifest.integrity ?? "", "hex");
  const expected = manifestIntegrity(manifest, key);
  if (integrity.length !== expected.length || !timingSafeEqual(integrity, expected)) {
    throw new Error("The encrypted journal manifest failed authentication.");
  }
}

export function createRecoveryKey() {
  return randomBytes(32).toString("base64url");
}

export async function writeAtomically(destination: string, content: string | Buffer) {
  const temporary = `${destination}.${randomUUID()}.tmp`;
  try {
    const file = await open(temporary, "wx", 0o600);
    try {
      await file.writeFile(content);
      await file.sync();
    } finally {
      await file.close();
    }
    await rename(temporary, destination);
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => {});
    throw error;
  }
}

async function syncDirectory(directory: string) {
  // Node exposes directory fsync on POSIX. Windows does not open directories via fs.open.
  if (process.platform === "win32") return;
  const handle = await open(directory, "r");
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

function missing(error: unknown) {
  return (error as NodeJS.ErrnoException).code === "ENOENT";
}

function associatedData(id: string, purpose: string) {
  return Buffer.from(JSON.stringify([1, id, purpose]));
}

function seal(key: Buffer, id: string, purpose: string, content: Buffer) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce, { authTagLength: 16 });
  cipher.setAAD(associatedData(id, purpose));
  const payload = Buffer.concat([cipher.update(content), cipher.final()]);
  return Buffer.concat([nonce, cipher.getAuthTag(), payload]);
}

function unseal(key: Buffer, id: string, purpose: string, record: Buffer) {
  if (record.length < recordOverhead) throw new Error("The encrypted record is incomplete.");
  const decipher = createDecipheriv("aes-256-gcm", key, record.subarray(0, 12), {
    authTagLength: 16
  });
  decipher.setAAD(associatedData(id, purpose));
  decipher.setAuthTag(record.subarray(12, recordOverhead));
  return Buffer.concat([decipher.update(record.subarray(recordOverhead)), decipher.final()]);
}

function decodeRecoveryKey(value: string) {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(value.trim())) {
    throw new Error("Enter the 43-character recovery key for this library.");
  }
  return Buffer.from(value.trim(), "base64url");
}

function entryPath(directory: string, name: string) {
  if (!parseEntryFile(name)) throw new Error("Invalid journal entry filename.");
  return path.join(directory, name);
}

function fingerprint(key: Buffer, text: Buffer) {
  return createHmac("sha256", key).update(text).digest("base64url");
}

function validateCredential(value: string, usePin: boolean) {
  if (typeof value !== "string" || value.length > 256) throw new Error("Invalid credential.");
  if (usePin && !/^\d{6,12}$/.test(value)) throw new Error("Choose a PIN with 6 to 12 digits.");
  if (!usePin && value.length < 16) throw new Error("Use a passphrase of at least 16 characters.");
}

async function credentialKey(value: string, salt: string, secret?: Buffer) {
  const input = secret ? createHmac("sha256", secret).update(value, "utf8").digest() : value;
  try {
    return await new Promise<Buffer>((resolve, reject) => {
      const options = { N: 65536, r: 8, p: 1, maxmem: 96 * 1024 * 1024 };
      scrypt(input, Buffer.from(salt, "base64url"), 32, options, (error, key) => {
        if (error) reject(error);
        else resolve(key);
      });
    });
  } finally {
    if (Buffer.isBuffer(input)) input.fill(0);
  }
}

async function readManifest(directory: string): Promise<Manifest | undefined> {
  let file: string;
  try {
    file = await readFile(path.join(directory, manifestName), "utf8");
  } catch (error) {
    if (missing(error)) return;
    throw error;
  }

  const manifest = JSON.parse(file) as Manifest;
  if (
    (manifest?.version !== 1 && manifest?.version !== 2) ||
    (manifest.version === 2 &&
      (typeof manifest.integrity !== "string" || !/^[0-9a-f]{64}$/.test(manifest.integrity))) ||
    typeof manifest.id !== "string" ||
    !idPattern.test(manifest.id) ||
    typeof manifest.credential?.salt !== "string" ||
    !/^[A-Za-z0-9_-]{22}$/.test(manifest.credential.salt) ||
    typeof manifest.credential.wrappedKey !== "string" ||
    (manifest.credential.deviceSecret !== undefined &&
      typeof manifest.credential.deviceSecret !== "string") ||
    typeof manifest.recovery !== "string"
  ) {
    throw new Error("This journal library has an unsupported or damaged encryption manifest.");
  }
  return manifest;
}

export class JournalVault {
  private readonly root: string;
  private readonly protectedDirectory: string;
  private readonly stagingDirectory: string;
  private readonly device: DeviceSecretStore;
  private initialization?: Promise<void>;
  private manifest?: Manifest;
  private key?: Buffer;
  private migrating = false;
  private busy = false;
  private lockVersion = 0;
  private deviceUnlock = false;

  constructor(root: string, device: DeviceSecretStore) {
    this.root = root;
    this.protectedDirectory = path.join(root, protectedFolder);
    this.stagingDirectory = path.join(root, stagingFolder);
    this.device = device;
  }

  private async initialize() {
    const resolved = await realpath(this.root);
    const folderName = path.basename(resolved).toLowerCase();
    if (folderName === protectedFolder || folderName === stagingFolder) {
      throw new Error("Choose the journal library folder that contains the encrypted files.");
    }
    if (!(await stat(this.root)).isDirectory())
      throw new Error("The journal library is unavailable.");
    const rootManifest = await stat(path.join(this.root, manifestName)).catch((error: unknown) => {
      if (!missing(error)) throw error;
    });
    if (rootManifest?.isFile())
      throw new Error("Choose the parent folder of this encrypted journal.");
    this.manifest = await readManifest(this.protectedDirectory);
    if (this.manifest) return;
    // A published vault directory is authoritative, even if its manifest was lost.
    const published = await readdir(this.protectedDirectory).catch((error: unknown) => {
      if (!missing(error)) throw error;
    });
    if (published) throw new Error("The encryption manifest is missing from this journal library.");
    this.manifest = await readManifest(this.stagingDirectory);
    this.migrating = Boolean(this.manifest);
  }

  private ready() {
    if (this.manifest) return Promise.resolve();
    // A previously plain folder can receive an encrypted backup while the app is open.
    return (this.initialization ??= this.initialize().finally(() => {
      this.initialization = undefined;
    }));
  }

  private async originalEntries() {
    const items = await readdir(this.root, { withFileTypes: true }).catch((error: unknown) => {
      if (missing(error)) return [];
      throw error;
    });
    return items.flatMap((item) => {
      const entry = item.isFile() && parseEntryFile(item.name);
      return entry ? [{ name: item.name, target: entry.canonicalName }] : [];
    });
  }

  private async quarantinedOriginals() {
    const items = await readdir(this.root, { withFileTypes: true });
    return items.flatMap((item) => {
      const separator = item.name.lastIndexOf(cleanupSuffix);
      if (!item.isFile() || separator === -1) return [];
      const name = item.name.slice(0, separator);
      const entry = parseEntryFile(name);
      const suffix = item.name.slice(separator + cleanupSuffix.length);
      return entry && idPattern.test(suffix)
        ? [{ name, target: entry.canonicalName, quarantined: item.name }]
        : [];
    });
  }

  private async originalCount() {
    return (await this.originalEntries()).length + (await this.quarantinedOriginals()).length;
  }

  async status(): Promise<JournalSecurityStatus> {
    await this.ready();
    const state = this.migrating
      ? "migrating"
      : !this.manifest
        ? "unprotected"
        : this.key
          ? "unlocked"
          : "locked";
    const canSetPin = this.device.available();
    const usePin = this.manifest ? Boolean(this.manifest.credential.deviceSecret) : canSetPin;
    return {
      state,
      credential: usePin ? "pin" : "passphrase",
      setupCredential: canSetPin ? "pin" : "passphrase",
      deviceUnlock: this.deviceUnlock,
      deviceUnlockAvailable: canSetPin,
      originalCount: state === "unlocked" ? await this.originalCount() : 0
    };
  }

  async entryDirectory() {
    await this.ready();
    if (this.migrating || this.busy || (this.manifest && !this.key)) throw new Error(lockedMessage);
    return this.manifest ? this.protectedDirectory : this.root;
  }

  async backupId() {
    await this.entryDirectory();
    if (!this.manifest)
      throw new Error("Enable journal encryption before setting up online backups.");
    return this.localBinding(this.manifest.id);
  }

  async credentialId() {
    await this.ready();
    if (!this.manifest) throw new Error("This journal library has no PIN or passphrase.");
    return this.manifest.id;
  }

  private async localBinding(id: string) {
    return createHash("sha256")
      .update(JSON.stringify([id, await realpath(this.root)]))
      .digest("hex")
      .slice(0, 32);
  }

  private async exclusive<T>(operation: () => Promise<T>) {
    await this.ready();
    if (this.busy) throw new Error("A journal security operation is already in progress.");
    this.busy = true;
    try {
      return await operation();
    } finally {
      this.busy = false;
    }
  }

  private async wrapCredential(
    id: string,
    key: Buffer,
    value: string,
    version: Manifest["version"]
  ): Promise<Credential> {
    const usePin = this.device.available();
    validateCredential(value, usePin);
    const salt = randomBytes(16).toString("base64url");
    const secret = usePin ? randomBytes(32) : undefined;
    try {
      const wrappingKey = await credentialKey(value, salt, secret);
      try {
        const wrappedKey = seal(
          wrappingKey,
          id,
          envelopePurpose("credential", version),
          key
        ).toString("base64url");
        const deviceSecret = secret && this.device.protect(secret);
        return { salt, wrappedKey, deviceSecret };
      } finally {
        wrappingKey.fill(0);
      }
    } finally {
      secret?.fill(0);
    }
  }

  async enable(value: string, recoveryValue: string) {
    await this.exclusive(async () => {
      const lockVersion = this.lockVersion;
      if (this.manifest) throw new Error("This journal library already has encryption configured.");
      const recoveryKey = decodeRecoveryKey(recoveryValue);
      const key = randomBytes(32);
      try {
        const id = randomUUID();
        const manifest: Manifest = {
          version: 2,
          id,
          credential: await this.wrapCredential(id, key, value, 2),
          recovery: seal(recoveryKey, id, envelopePurpose("recovery", 2), key).toString("base64url")
        };
        manifest.integrity = manifestIntegrity(manifest, key).toString("hex");
        await mkdir(this.stagingDirectory, { recursive: true, mode: 0o700 });
        await writeAtomically(
          path.join(this.stagingDirectory, manifestName),
          JSON.stringify(manifest)
        );
        this.manifest = manifest;
        this.migrating = true;
        await this.open(manifest, Buffer.from(key), lockVersion);
      } finally {
        key.fill(0);
        recoveryKey.fill(0);
      }
    });
  }

  private async finishMigration(manifest: Manifest, key: Buffer) {
    const fingerprints: Record<string, string> = {};
    const entries = await this.originalEntries();
    if (new Set(entries.map(({ target }) => target)).size !== entries.length) {
      throw new Error(
        "More than one original file uses the same date. Resolve the duplicate dates and retry."
      );
    }
    for (const { name, target } of entries) {
      const original = await readFile(path.join(this.root, name));
      const destination = path.join(this.stagingDirectory, target);
      try {
        await writeAtomically(destination, seal(key, manifest.id, target, original));
        const verified = unseal(key, manifest.id, target, await readFile(destination));
        const matches = verified.equals(original);
        verified.fill(0);
        if (!matches) throw new Error("An entry failed verification during migration.");
        fingerprints[name] = fingerprint(key, original);
      } finally {
        original.fill(0);
      }
    }
    const destinations = new Set(entries.map(({ target }) => target));
    for (const file of await readdir(this.stagingDirectory, { withFileTypes: true })) {
      if (file.isFile() && parseEntryFile(file.name) && !destinations.has(file.name)) {
        await unlink(path.join(this.stagingDirectory, file.name));
      }
    }
    await writeAtomically(
      path.join(this.stagingDirectory, migrationIndex),
      seal(key, manifest.id, migrationIndex, Buffer.from(JSON.stringify(fingerprints)))
    );
    await syncDirectory(this.stagingDirectory);
    await rename(this.stagingDirectory, this.protectedDirectory);
    this.migrating = false;
    await syncDirectory(this.root);
  }

  async unlock(value: string) {
    await this.exclusive(async () => {
      const lockVersion = this.lockVersion;
      const manifest = this.manifest;
      if (!manifest) throw new Error("This journal library has no PIN or passphrase.");
      await this.open(manifest, await this.unwrapCredential(manifest, value), lockVersion);
    });
  }

  private async unwrapCredential(manifest: Manifest, value: string) {
    const { deviceSecret, salt, wrappedKey } = manifest.credential;
    validateCredential(value, Boolean(deviceSecret));
    const secret = deviceSecret ? this.device.unprotect(deviceSecret) : undefined;
    if (deviceSecret && !secret) throw new Error("Use your recovery key to unlock on this device.");
    try {
      const wrappingKey = await credentialKey(value, salt, secret);
      try {
        return unseal(
          wrappingKey,
          manifest.id,
          envelopePurpose("credential", manifest.version),
          Buffer.from(wrappedKey, "base64url")
        );
      } catch {
        throw new IncorrectJournalCredential();
      } finally {
        wrappingKey.fill(0);
      }
    } finally {
      secret?.fill(0);
    }
  }

  async tryDeviceUnlock() {
    await this.exclusive(async () => {
      const manifest = this.manifest;
      if (!manifest || this.migrating || this.key || !this.device.available()) return;
      const lockVersion = this.lockVersion;
      const key = await this.device.loadUnlockKey(await this.localBinding(manifest.id));
      if (!key) return;
      await this.open(manifest, key, lockVersion);
      this.deviceUnlock = true;
    });
  }

  async setDeviceUnlock(enabled: boolean, value?: string) {
    await this.exclusive(async () => {
      const manifest = this.manifest;
      if (!manifest || !this.key) throw new Error(lockedMessage);
      const lockVersion = this.lockVersion;
      const binding = await this.localBinding(manifest.id);
      if (enabled) {
        if (!this.device.available())
          throw new Error("The device credential store is unavailable.");
        const key = await this.unwrapCredential(manifest, value ?? "");
        try {
          if (lockVersion !== this.lockVersion || !this.key || !key.equals(this.key)) {
            throw new Error(lockedMessage);
          }
          await this.device.saveUnlockKey(binding, key);
        } finally {
          key.fill(0);
        }
      } else {
        await this.device.saveUnlockKey(binding);
      }
      this.deviceUnlock = enabled;
    });
  }

  async recover(recoveryValue: string, newValue: string) {
    await this.exclusive(async () => {
      const lockVersion = this.lockVersion;
      const manifest = this.manifest;
      if (!manifest) throw new Error("This journal library has no recovery key.");
      const recoveryKey = decodeRecoveryKey(recoveryValue);
      let key: Buffer;
      try {
        key = unseal(
          recoveryKey,
          manifest.id,
          envelopePurpose("recovery", manifest.version),
          Buffer.from(manifest.recovery, "base64url")
        );
      } catch {
        throw new Error("This recovery key does not match the journal library.");
      } finally {
        recoveryKey.fill(0);
      }
      try {
        verifyManifest(manifest, key);
        const updated = {
          ...manifest,
          credential: await this.wrapCredential(manifest.id, key, newValue, manifest.version)
        };
        if (updated.version === 2)
          updated.integrity = manifestIntegrity(updated, key).toString("hex");
        await this.device.saveUnlockKey(await this.localBinding(manifest.id));
        this.deviceUnlock = false;
        await writeAtomically(
          path.join(this.migrating ? this.stagingDirectory : this.protectedDirectory, manifestName),
          JSON.stringify(updated)
        );
        this.manifest = updated;
        await this.open(updated, key, lockVersion);
      } catch (error) {
        key.fill(0);
        throw error;
      }
    });
  }

  private async open(manifest: Manifest, key: Buffer, lockVersion: number) {
    try {
      verifyManifest(manifest, key);
      if (this.migrating) await this.finishMigration(manifest, key);
      if (lockVersion !== this.lockVersion) throw new Error(lockedMessage);
    } catch (error) {
      key.fill(0);
      throw error;
    }
    this.key?.fill(0);
    this.key = key;
  }

  lock() {
    this.lockVersion++;
    this.key?.fill(0);
    this.key = undefined;
    this.deviceUnlock = false;
  }

  async read(name: string) {
    const directory = await this.entryDirectory();
    const content = await readFile(entryPath(directory, name));
    if (!this.manifest) return content.toString("utf8");
    if (!this.key) throw new Error(lockedMessage);
    const plaintext = unseal(this.key, this.manifest.id, name, content);
    try {
      return plaintext.toString("utf8");
    } finally {
      plaintext.fill(0);
    }
  }

  async readBackupManifest() {
    const directory = await this.entryDirectory();
    const manifest = await readManifest(directory);
    if (!this.key || !manifest || JSON.stringify(manifest) !== JSON.stringify(this.manifest)) {
      throw new Error(
        "The encrypted journal manifest changed. Reopen the library before backing it up."
      );
    }
    verifyManifest(manifest, this.key);
    return JSON.stringify(manifest);
  }

  async readBackupEntry(name: string) {
    const directory = await this.entryDirectory();
    const ciphertext = await readFile(entryPath(directory, name));
    const key = this.key;
    const manifest = this.manifest;
    if (!key || !manifest) throw new Error(lockedMessage);
    try {
      unseal(key, manifest.id, name, ciphertext).fill(0);
    } catch {
      throw new Error(`Backup verification failed for ${name}.`);
    }
    return ciphertext;
  }

  async write(name: string, text: string) {
    const directory = await this.entryDirectory();
    const destination = entryPath(directory, name);
    if (!this.manifest) return writeAtomically(destination, text);
    const manifest = await readManifest(directory);
    if (manifest?.id !== this.manifest.id) {
      this.lock();
      throw new Error("The encrypted journal changed on disk. Reopen the library to continue.");
    }
    if (!this.key) throw new Error(lockedMessage);
    const plaintext = Buffer.from(text, "utf8");
    try {
      await writeAtomically(destination, seal(this.key, this.manifest.id, name, plaintext));
    } finally {
      plaintext.fill(0);
    }
  }

  async removeOriginals() {
    return this.exclusive(async () => {
      const manifest = this.manifest;
      const key = this.key;
      if (!manifest || !key || this.migrating) throw new Error(lockedMessage);
      const index = await readFile(path.join(this.protectedDirectory, migrationIndex)).catch(
        (error: unknown) => {
          if (!missing(error)) throw error;
        }
      );
      const migrated = index
        ? (JSON.parse(unseal(key, manifest.id, migrationIndex, index).toString("utf8")) as Record<
            string,
            string
          >)
        : {};
      await syncDirectory(this.protectedDirectory);
      await syncDirectory(this.root);
      const originals = (await this.originalEntries()).map(({ name, target }) => ({
        name,
        target,
        quarantined: undefined
      }));
      const candidates = [...(await this.quarantinedOriginals()), ...originals];
      for (const { name, target, quarantined } of candidates) {
        const original = path.join(this.root, name);
        const encrypted = await readFile(path.join(this.protectedDirectory, target)).catch(
          (error: unknown) => {
            if (!missing(error)) throw error;
          }
        );
        if (!encrypted) continue;
        const verified = unseal(key, manifest.id, target, encrypted);
        try {
          await this.removeVerifiedOriginal(original, quarantined, (contents) =>
            migrated[name]
              ? fingerprint(key, contents) === migrated[name]
              : contents.equals(verified)
          );
        } finally {
          verified.fill(0);
        }
      }
      return this.originalCount();
    });
  }

  private async removeVerifiedOriginal(
    original: string,
    quarantined: string | undefined,
    matches: (contents: Buffer) => boolean
  ) {
    const verify = async (filename: string) => {
      const contents = await readFile(filename);
      try {
        return matches(contents);
      } finally {
        contents.fill(0);
      }
    };
    const moved = quarantined
      ? path.join(this.root, quarantined)
      : `${original}${cleanupSuffix}${randomUUID()}`;
    if (!quarantined) {
      if (!(await verify(original))) return;
      await rename(original, moved);
    }
    if (!(await verify(moved))) {
      try {
        await copyFile(moved, original, constants.COPYFILE_EXCL);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "EEXIST") return;
        throw error;
      }
    }
    await unlink(moved);
  }

  hasContent(size: number) {
    return size > (this.manifest ? recordOverhead : 0);
  }
}
