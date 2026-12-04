import type { VoidResult } from "@shared/types/result";
import { shallowReactive } from "vue";

export function createSaveQueue<Key, Snapshot>(
  write: (key: Key, snapshot: Snapshot) => Promise<VoidResult>
) {
  const drafts = shallowReactive(new Map<Key, Snapshot>());
  let running: Promise<VoidResult> | undefined;

  async function drain(): Promise<VoidResult> {
    try {
      while (drafts.size) {
        const next = drafts.entries().next();
        if (next.done) break;
        const [key, snapshot] = next.value;
        const result = await write(key, snapshot);
        if (!result.success) return result;
        if (drafts.get(key) === snapshot) drafts.delete(key);
      }
      return { success: true };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : String(error) };
    } finally {
      running = undefined;
    }
  }

  return {
    drafts,
    schedule: (key: Key, snapshot: Snapshot) => drafts.set(key, snapshot),
    flush(): Promise<VoidResult> {
      return (running ??= Promise.resolve().then(drain));
    }
  };
}
