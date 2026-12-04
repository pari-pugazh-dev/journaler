import type { FileService } from "./file-service";
import { writeAtomically } from "./journal-vault";
import type { JournalBackupPreparation, JournalBackupStatus } from "@shared/types/journal-backup";
import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { copyFile, mkdir, readdir, readFile, rename, rm } from "node:fs/promises";
import path from "node:path";

const day = 24 * 60 * 60 * 1000;
const backupName = /^Journaler-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z-[0-9a-f]{8}\.zip$/;
const defaults: JournalBackupStatus = { enabled: false, folder: null, lastBackupAt: null };

interface PreparedBackup {
  id: string;
  library: FileService;
  folder: string;
  status: JournalBackupStatus;
  localZip: string;
  publishing: boolean;
}

export class JournalBackup {
  private readonly settingsDirectory: string;
  private readonly pending = new Map<string, PreparedBackup>();

  constructor(settingsDirectory: string) {
    this.settingsDirectory = settingsDirectory;
  }

  private configPath(id: string) {
    return path.join(this.settingsDirectory, `${id}.json`);
  }

  private async readConfig(id: string): Promise<JournalBackupStatus> {
    try {
      const config = JSON.parse(await readFile(this.configPath(id), "utf8"));
      return {
        enabled: config.enabled === true,
        folder:
          typeof config.folder === "string" && path.isAbsolute(config.folder)
            ? config.folder
            : null,
        lastBackupAt: typeof config.lastBackupAt === "number" ? config.lastBackupAt : null
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return { ...defaults };
      throw error;
    }
  }

  private async save(id: string, status: JournalBackupStatus) {
    await mkdir(this.settingsDirectory, { recursive: true, mode: 0o700 });
    await writeAtomically(this.configPath(id), JSON.stringify(status));
    return status;
  }

  async status(library: FileService) {
    return this.readConfig(await library.vault.backupId());
  }

  private requireIdle(id: string) {
    if ([...this.pending.values()].some((backup) => backup.id === id)) {
      throw new Error("A backup is already in progress.");
    }
  }

  async chooseFolder(library: FileService, folder: string) {
    const id = await library.vault.backupId();
    this.requireIdle(id);
    const status = await this.readConfig(id);
    const destination = await library.resolveBackupFolder(folder);
    if (destination === status.folder) return status;
    return this.save(id, { ...status, folder: destination, lastBackupAt: null });
  }

  async setEnabled(library: FileService, enabled: boolean) {
    const id = await library.vault.backupId();
    this.requireIdle(id);
    const status = await this.readConfig(id);
    if (enabled && !status.folder) throw new Error("Choose a backup folder first.");
    return this.save(id, { ...status, enabled });
  }

  async prepare(library: FileService, manual: boolean): Promise<JournalBackupPreparation> {
    const id = await library.vault.backupId();
    this.requireIdle(id);
    const status = await this.readConfig(id);
    if (
      !manual &&
      (!status.enabled || (status.lastBackupAt && Date.now() - status.lastBackupAt < day))
    ) {
      return { status };
    }
    if (!status.folder) throw new Error("Choose a backup folder first.");

    const stage = path.join(this.settingsDirectory, "staging");
    await mkdir(stage, { recursive: true, mode: 0o700 });
    const localZip = path.join(stage, `${id}.zip`);
    const result = await library.exportEntries(localZip);
    if (!result.success) throw new Error(result.error);
    const ticket = randomUUID();
    this.pending.set(ticket, {
      id,
      library,
      folder: status.folder,
      status,
      localZip,
      publishing: false
    });
    return { ticket };
  }

  async publish(ticket: string): Promise<JournalBackupStatus> {
    const prepared = this.pending.get(ticket);
    if (!prepared || prepared.publishing) throw new Error("This backup is no longer available.");
    prepared.publishing = true;
    try {
      return await this.copySnapshot(prepared);
    } finally {
      await rm(prepared.localZip, { force: true }).catch(() => {});
      this.pending.delete(ticket);
    }
  }

  private async copySnapshot({ id, library, folder: target, status, localZip }: PreparedBackup) {
    const chosen = await library.resolveBackupFolder(target);
    const name = `Journaler Backups - ${id}`;
    const folder = path.join(chosen, name);
    await mkdir(folder).catch((error: unknown) => {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    });
    if ((await library.resolveBackupFolder(folder)) !== folder) {
      throw new Error("The backup folder was moved. Choose a new destination.");
    }
    const now = Date.now();
    const timestamp = new Date(now).toISOString().replace(/[:.]/g, "-");
    const destination = path.join(folder, `Journaler-${timestamp}-${randomUUID().slice(0, 8)}.zip`);
    const incomplete = `${destination}.tmp`;
    try {
      await copyFile(localZip, incomplete, constants.COPYFILE_EXCL);
      await rename(incomplete, destination);
    } catch (error) {
      await rm(incomplete, { force: true }).catch(() => {});
      throw error;
    }
    const updated = await this.save(id, { ...status, lastBackupAt: now });

    try {
      const snapshots = (await readdir(folder, { withFileTypes: true }))
        .filter((file) => file.isFile() && backupName.test(file.name))
        .map((file) => file.name)
        .sort()
        .reverse();
      const older = snapshots.filter((file) => file !== path.basename(destination)).slice(6);
      const removed = await Promise.allSettled(
        older.map((file) => rm(path.join(folder, file), { force: true }))
      );
      if (removed.every((result) => result.status === "fulfilled")) return updated;
    } catch {
      // The new ZIP is already published even if the folder cannot be listed now.
    }
    return {
      ...updated,
      retentionWarning: "The backup was saved. Some older copies could not be removed."
    };
  }
}
