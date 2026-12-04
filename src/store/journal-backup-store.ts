import { useJournalSecurityStore } from "@/store/journal-security-store";
import { useJournalStore } from "@/store/journal-store";
import { useSettingsStore } from "@/store/settings-store";
import type { JournalBackupStatus } from "@shared/types/journal-backup";
import { defineStore } from "pinia";
import { ref, watch } from "vue";

const day = 24 * 60 * 60 * 1000;

export const useJournalBackupStore = defineStore("journal-backup", () => {
  const security = useJournalSecurityStore();
  const journal = useJournalStore();
  const settings = useSettingsStore();
  const status = ref<JournalBackupStatus>();
  const busy = ref(false);
  const error = ref("");

  const refresh = async () => {
    const desktop = window.ipcRenderer;
    if (!desktop || security.status?.state !== "unlocked") return;
    await update(() => desktop.journalBackupStatus());
  };

  async function update(
    action: () => Promise<
      | {
          success: boolean;
          data?: JournalBackupStatus | null;
          error?: string;
        }
      | undefined
    >
  ) {
    if (busy.value) return;
    const library = settings.libraryLocation;
    busy.value = true;
    error.value = "";
    try {
      const result = await action();
      if (library !== settings.libraryLocation || security.status?.state !== "unlocked") return;
      if (result?.success) {
        if (result.data) status.value = result.data;
      } else if (result) {
        error.value = result.error || "Backup failed.";
      }
    } catch {
      error.value = "Could not complete the backup operation.";
    } finally {
      busy.value = false;
    }
  }

  const chooseFolder = async () => {
    const desktop = window.ipcRenderer;
    if (desktop) await update(() => desktop.chooseJournalBackupFolder());
    void run(false);
  };

  const setEnabled = async (enabled: boolean) => {
    const desktop = window.ipcRenderer;
    if (desktop) await update(() => desktop.setJournalBackupEnabled(enabled));
    if (enabled) void run(false);
  };

  async function run(manual = false) {
    const desktop = window.ipcRenderer;
    if (!desktop || busy.value || security.status?.state !== "unlocked") return;
    if (!status.value) await refresh();
    const current = status.value;
    if (!current?.folder || security.status?.state !== "unlocked") return;
    if (
      !manual &&
      (!current.enabled || (current.lastBackupAt && Date.now() - current.lastBackupAt < day))
    )
      return;
    await update(async () => {
      const prepared = await journal.afterSaving(() => desktop.prepareJournalBackup(manual));
      if (!prepared?.success) return prepared;
      if ("status" in prepared.data) return { success: true, data: prepared.data.status };
      return desktop.publishJournalBackup(prepared.data.ticket);
    });
  }

  watch([() => security.status?.state, () => settings.libraryLocation], async () => {
    status.value = undefined;
    error.value = "";
    await refresh();
    void run(false);
  });

  return { status, busy, error, chooseFolder, setEnabled, run };
});
