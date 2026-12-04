import type { JournalSecurityStatus } from "@shared/types/journal-security";
import { defineStore } from "pinia";
import { computed, ref } from "vue";

export const useJournalSecurityStore = defineStore("journal-security", () => {
  const status = ref<JournalSecurityStatus>();
  const setupOpen = ref(false);
  const canShowJournal = computed(
    () =>
      !setupOpen.value &&
      (status.value?.state === "unprotected" || status.value?.state === "unlocked")
  );

  return { status, setupOpen, canShowJournal };
});
