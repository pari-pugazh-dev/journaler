import { deviceSecrets } from "./device-secrets";
import { JournalVault, parseEntryFile, writeAtomically } from "./journal-vault";
import type { JournalEntry } from "@shared/types/journal-entry";
import type { Result, VoidResult } from "@shared/types/result";
import type { SettingsConfig } from "@shared/types/settings-config";
import { convertDateToFile } from "@shared/utils/date-utils";
import archiver from "archiver";
import { randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdir, readdir, readFile, realpath, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";

function failure(error: unknown) {
  return {
    success: false as const,
    error: error instanceof Error ? error.message : "Unknown error"
  };
}

function missing(error: unknown) {
  return (error as NodeJS.ErrnoException).code === "ENOENT";
}

export class FileService {
  private readonly rootPath: string;
  private readonly settingsPath: string;
  readonly vault: JournalVault;

  constructor(rootPath: string, settingsPath: string) {
    this.rootPath = path.normalize(rootPath);
    this.settingsPath = path.normalize(settingsPath);
    this.vault = new JournalVault(this.rootPath, deviceSecrets);
  }

  async createDirectory(): Promise<VoidResult> {
    try {
      await mkdir(this.rootPath, { recursive: true });
      return { success: true };
    } catch (error) {
      return failure(error);
    }
  }

  private async readEntryFiles(directory: string) {
    const files = await readdir(directory, { withFileTypes: true });
    const entries: { fileName: string; date: Date }[] = [];
    for (const file of files) {
      if (!file.isFile()) continue;
      const entry = parseEntryFile(file.name);
      if (entry) entries.push({ fileName: file.name, date: entry.date });
    }
    return entries;
  }

  async readEntryDates(): Promise<Result<Date[]>> {
    try {
      const directory = await this.vault.entryDirectory();
      const entries = await this.readEntryFiles(directory);
      const dates: Date[] = [];
      for (let offset = 0; offset < entries.length; offset += 32) {
        const batch = await Promise.all(
          entries.slice(offset, offset + 32).map(async ({ fileName, date }) => {
            const info = await stat(path.join(directory, fileName)).catch((error: unknown) => {
              if (!missing(error)) throw error;
            });
            return info?.isFile() && this.vault.hasContent(info.size) ? [date] : [];
          })
        );
        dates.push(...batch.flat());
      }
      return { success: true, data: dates };
    } catch (error) {
      return failure(error);
    }
  }

  async readAllEntries(): Promise<Result<JournalEntry[]>> {
    try {
      const directory = await this.vault.entryDirectory();
      const protectedLibrary = directory !== this.rootPath;
      const entries: JournalEntry[] = [];
      for (const { fileName, date } of await this.readEntryFiles(directory)) {
        try {
          const content = protectedLibrary
            ? await this.vault.read(fileName)
            : await readFile(path.join(directory, fileName), "utf8");
          entries.push({ date, content });
        } catch (error) {
          if (protectedLibrary || !missing(error)) throw error;
        }
      }
      return { success: true, data: entries };
    } catch (error) {
      return failure(error);
    }
  }

  async writeFile(fileName: string, contents: string): Promise<VoidResult> {
    try {
      await this.vault.write(fileName, contents);
      return { success: true };
    } catch (error) {
      return failure(error);
    }
  }

  async saveSettings(settings: SettingsConfig): Promise<VoidResult> {
    try {
      await mkdir(path.dirname(this.settingsPath), { recursive: true });
      await writeAtomically(this.settingsPath, JSON.stringify(settings, null, 2));
      return { success: true };
    } catch (error) {
      return failure(error);
    }
  }

  async loadSettings(): Promise<Result<SettingsConfig | null>> {
    try {
      const content = await readFile(this.settingsPath, "utf8");
      return { success: true, data: JSON.parse(content) as SettingsConfig };
    } catch (error) {
      return missing(error) ? { success: true, data: null } : failure(error);
    }
  }

  async getEntry(date: Date): Promise<Result<JournalEntry>> {
    const fileName = convertDateToFile(date);
    if (!fileName) return { success: false, error: "Data received is not a Date" };
    try {
      const directory = await this.vault.entryDirectory();
      const content = await this.vault.read(fileName).catch(async (error: unknown) => {
        if (!missing(error)) throw error;
        await stat(directory);
        return "";
      });
      return { success: true, data: { date, content } };
    } catch (error) {
      return failure(error);
    }
  }

  async exportEntries(savePath: string): Promise<VoidResult> {
    const temporary = `${savePath}.${randomUUID()}.tmp`;
    try {
      const directory = await this.vault.entryDirectory();
      const entries =
        directory === this.rootPath ? undefined : await this.readEntryFiles(directory);
      const archive = archiver("zip", { store: Boolean(entries), zlib: { level: 9 } });
      archive.on("warning", (error) => archive.destroy(error));
      const output = pipeline(archive, createWriteStream(temporary, { flags: "wx", mode: 0o600 }));
      // Observe write errors even while verifying the next entry.
      void output.catch(() => {});
      try {
        if (entries) {
          archive.append(await this.vault.readBackupManifest(), {
            name: ".journaler-vault/vault.json"
          });
          for (const { fileName } of entries) {
            archive.append(await this.vault.readBackupEntry(fileName), {
              name: `.journaler-vault/${fileName}`
            });
          }
        } else {
          archive.directory(directory, false);
        }
        await Promise.all([output, archive.finalize()]);
      } catch (error) {
        archive.destroy();
        await output.catch(() => {});
        throw error;
      }
      await rename(temporary, savePath);
      return { success: true };
    } catch (error) {
      await rm(temporary, { force: true }).catch(() => {});
      return failure(error);
    }
  }

  async resolveBackupFolder(folder: string) {
    const [root, destination] = await Promise.all([realpath(this.rootPath), realpath(folder)]);
    const relative = path.relative(root, destination);
    if (
      !relative ||
      (!relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative))
    ) {
      throw new Error("Choose a backup folder outside the journal library.");
    }
    if (!(await stat(destination)).isDirectory())
      throw new Error("The backup folder is unavailable.");
    return destination;
  }
}
