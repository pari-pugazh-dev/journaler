import { mkdir, readFile, rm } from "node:fs/promises";
import path from "node:path";

interface AttemptState {
  failures: number;
  nextAttemptAt: number;
}

export class JournalCredentialAttempts {
  private readonly directory: string;
  private readonly write: (destination: string, contents: string) => Promise<void>;
  private readonly now: () => number;

  constructor(
    directory: string,
    write: (destination: string, contents: string) => Promise<void>,
    now = Date.now
  ) {
    this.directory = directory;
    this.write = write;
    this.now = now;
  }

  private filename(id: string) {
    return path.join(this.directory, `${id}.json`);
  }

  private async read(id: string): Promise<AttemptState> {
    let raw: string;
    try {
      raw = await readFile(this.filename(id), "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT")
        return { failures: 0, nextAttemptAt: 0 };
      throw error;
    }
    const value = JSON.parse(raw) as AttemptState;
    if (
      !Number.isInteger(value?.failures) ||
      value.failures < 0 ||
      value.failures > 10 ||
      !Number.isSafeInteger(value.nextAttemptAt) ||
      value.nextAttemptAt < 0
    ) {
      throw new Error(
        "Journal lock settings could not be read. Use the recovery key to reset them."
      );
    }
    return value;
  }

  private cooldownMessage(milliseconds: number) {
    return `Too many incorrect attempts. Try again in ${Math.ceil(milliseconds / 1000)} seconds.`;
  }

  async check(id: string) {
    const state = await this.read(id);
    const remaining = state.nextAttemptAt - this.now();
    if (remaining > 0) throw new Error(this.cooldownMessage(remaining));
    return state;
  }

  async recordFailure(id: string, previous: AttemptState) {
    const failures = Math.min(previous.failures + 1, 10);
    const delay = failures < 5 ? 0 : Math.min(900_000, 30_000 * 2 ** (failures - 5));
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    await this.write(
      this.filename(id),
      JSON.stringify({ failures, nextAttemptAt: this.now() + delay })
    );
    return delay ? this.cooldownMessage(delay) : undefined;
  }

  async reset(id: string) {
    await rm(this.filename(id), { force: true });
  }
}
