import { textToHtml } from "@/lib/editor/journal-content";
import { createSaveQueue } from "@/lib/save-queue";
import { useEditorStore } from "@/store/editor-store";
import { useJournalSecurityStore } from "@/store/journal-security-store";
import { useSearchStore } from "@/store/search-store";
import { useSettingsStore } from "@/store/settings-store";
import type { JournalEntry } from "@shared/types/journal-entry";
import type { Result } from "@shared/types/result";
import { convertDateToFile } from "@shared/utils/date-utils";
import { useDebounceFn } from "@vueuse/core";
import { defineStore } from "pinia";
import { computed, ref } from "vue";
import { toast } from "vue-sonner";

export const useJournalStore = defineStore("journal", () => {
  const current = ref<JournalEntry | null>(null);
  const savedDates = ref<Date[]>([]);
  const editingPaused = ref(false);
  let datesRequest = 0;
  let savedDatesRevision = 0;
  let entryRequest = 0;

  const editorStore = useEditorStore();
  const settingsStore = useSettingsStore();
  const security = useJournalSecurityStore();
  const search = useSearchStore();

  const saves = createSaveQueue(async (key: string, snapshot: JournalEntry) => {
    const result = await window.ipcRenderer?.saveEntry(snapshot);
    if (result?.success) {
      const otherDates = savedDates.value.filter((date) => convertDateToFile(date) !== key);
      savedDates.value = snapshot.content === "" ? otherDates : [...otherDates, snapshot.date];
      savedDatesRevision++;
    }
    return result ?? { success: false, error: "Journal storage is unavailable." };
  });

  const draftEntries = computed(() => [...saves.drafts.values()]);
  const entryDates = computed(() => {
    const dates = new Map(savedDates.value.map((date) => [convertDateToFile(date), date]));
    for (const [key, draft] of saves.drafts) {
      if (draft.content === "") dates.delete(key);
      else dates.set(key, draft.date);
    }
    return [...dates.values()];
  });

  const flushDrafts = async () => {
    const result = await saves.flush();
    if (!result.success) {
      toast.error("Could not save your draft", {
        id: "journal-save-error",
        description: result.error,
        action: { label: "Retry", onClick: () => void flushDrafts() }
      });
    } else {
      toast.dismiss("journal-save-error");
    }
    return result;
  };
  const debouncedSave = useDebounceFn(flushDrafts, 1000);

  const setCurrent = (entry: JournalEntry) => {
    current.value = entry;
    editorStore.setContent(textToHtml(entry.content));
  };

  const clearJournal = () => {
    entryRequest++;
    datesRequest++;
    savedDates.value = [];
    current.value = null;
    editorStore.setContent("");
    editorStore.setIsTyping(false);
    search.close();
    search.setQuery("");
    search.clearPendingReveal();
  };

  const updateContent = (content: string) => {
    const entry = current.value;
    if (!entry || editingPaused.value || entry.content === content) return;
    const key = convertDateToFile(entry.date);
    if (!key) return;

    entry.content = content;
    saves.schedule(key, { date: entry.date, content });
    void debouncedSave();
  };

  const openEntry = async (read: () => Promise<Result<JournalEntry>>) => {
    const request = ++entryRequest;
    const result = await read();
    if (request !== entryRequest || !result.success) return false;

    const key = convertDateToFile(result.data.date);
    setCurrent({ ...(key ? (saves.drafts.get(key) ?? result.data) : result.data) });
    return true;
  };

  const getEntry = async (date: Date) => {
    const ipc = window.ipcRenderer;
    return ipc && !editingPaused.value ? openEntry(() => ipc.getEntry(date)) : false;
  };

  const getPreviousEntry = async () => {
    const date = current.value?.date;
    const ipc = window.ipcRenderer;
    if (date && ipc && !editingPaused.value) await openEntry(() => ipc.getPreviousEntry(date));
  };

  const getNextEntry = async () => {
    const date = current.value?.date;
    const ipc = window.ipcRenderer;
    if (date && ipc && !editingPaused.value) await openEntry(() => ipc.getNextEntry(date));
  };

  const loadEntryDates = async () => {
    const ipc = window.ipcRenderer;
    if (!ipc) return;
    const request = ++datesRequest;
    while (request === datesRequest) {
      const revision = savedDatesRevision;
      const result = await ipc.getEntryDates();
      if (request !== datesRequest || !result.success) return;
      if (revision === savedDatesRevision) {
        savedDates.value = result.data;
        return;
      }
    }
  };

  const readSearchEntries = async () => window.ipcRenderer?.getEntries();

  async function afterSaving<T>(action: () => Promise<T>): Promise<T | undefined> {
    if (editingPaused.value) return;
    editingPaused.value = true;
    try {
      if ((await flushDrafts()).success) return await action();
    } finally {
      editingPaused.value = false;
    }
  }

  const chooseLibrary = async () => {
    const ipc = window.ipcRenderer;
    if (!ipc) return;

    await afterSaving(async () => {
      const result = await ipc.chooseLibrary();
      if (!result.success) {
        toast.error("Could not change the journal library", { description: result.error });
        return;
      }
      if (!result.data) return;

      clearJournal();
      settingsStore.setLibraryLocation(result.data.libraryLocation);
      security.setupOpen = false;
      security.status = result.data.security;
      if (result.data.entry) {
        setCurrent(result.data.entry);
        await loadEntryDates();
      }
    });
  };

  const prepareClose = async () => {
    if (editingPaused.value) return false;
    editingPaused.value = true;
    const drafts = await flushDrafts();
    const ready = drafts.success && (await settingsStore.flushSettings()).success;
    if (!ready) editingPaused.value = false;
    return ready;
  };

  return {
    current,
    updateContent,
    getEntry,
    getPreviousEntry,
    getNextEntry,
    entryDates,
    draftEntries,
    editingPaused,
    loadEntryDates,
    readSearchEntries,
    afterSaving,
    clearJournal,
    chooseLibrary,
    prepareClose
  };
});
