<template>
  <main class="grid size-full place-items-center overflow-y-auto px-6 py-12">
    <section class="w-full max-w-xs space-y-5 text-zinc-800 dark:text-zinc-200">
      <header class="space-y-2 text-center">
        <img
          src="/journaler.svg"
          alt=""
          width="56"
          height="56"
          class="mx-auto" />
        <h1 class="text-xl font-semibold">{{ title }}</h1>
      </header>

      <div
        v-if="!security.status"
        class="space-y-3 text-center">
        <p
          class="text-sm text-zinc-600 dark:text-zinc-400"
          role="status">
          {{ startupError || "Opening journal…" }}
        </p>
        <Button
          v-if="startupError"
          type="button"
          variant="outline"
          @click="$emit('retry')">
          Try again
        </Button>
      </div>

      <form
        v-else
        class="space-y-4"
        :aria-busy="busy"
        @submit.prevent="submit">
        <div
          v-if="cleanup"
          class="space-y-3">
          <p class="text-sm text-zinc-600 dark:text-zinc-400">
            The encrypted copies are ready. Keep the original Markdown files or remove the verified
            originals from this library.
          </p>
          <Button
            type="submit"
            variant="destructive"
            class="w-full"
            :disabled="busy">
            {{ busy ? "Removing…" : "Remove originals" }}
          </Button>
          <Button
            type="button"
            variant="outline"
            class="w-full"
            :disabled="busy"
            @click="finishSetup">
            Keep originals for now
          </Button>
        </div>

        <div
          v-else-if="generatedKey"
          class="space-y-3">
          <p class="text-sm text-zinc-600 dark:text-zinc-400">
            Save this recovery key somewhere outside your journal. It unlocks this library if you
            forget your {{ credentialLabel }} or move to a new device.
          </p>
          <output
            class="block rounded-md border border-zinc-300 p-3 font-mono text-sm break-all select-all dark:border-zinc-700">
            {{ generatedKey }}
          </output>
          <label class="flex items-start gap-2 text-sm">
            <input
              v-model="keySaved"
              type="checkbox"
              class="mt-1" />
            I saved the recovery key
          </label>
          <Button
            type="submit"
            class="w-full"
            :disabled="!keySaved || busy">
            {{ busy ? "Encrypting journal…" : "Encrypt journal" }}
          </Button>
        </div>

        <template v-else>
          <div
            v-if="recovering"
            class="space-y-1">
            <label
              for="recovery-key"
              class="block text-sm font-medium"
              >Recovery key</label
            >
            <input
              id="recovery-key"
              ref="recoveryInput"
              v-model="suppliedKey"
              class="w-full rounded-md border border-zinc-300 bg-transparent px-3 py-2 font-mono text-sm dark:border-zinc-700"
              type="password"
              autocomplete="off"
              spellcheck="false"
              maxlength="64"
              :disabled="busy"
              required />
          </div>
          <div class="space-y-1">
            <label
              for="journal-credential"
              class="block text-sm font-medium">
              {{ recovering ? "New " : "" }}{{ credentialLabel }}
            </label>
            <input
              id="journal-credential"
              ref="credentialInput"
              v-model="credential"
              class="w-full rounded-md border border-zinc-300 bg-transparent px-3 py-2 dark:border-zinc-700"
              type="password"
              :inputmode="isPin ? 'numeric' : 'text'"
              :autocomplete="choosingCredential ? 'new-password' : 'current-password'"
              :minlength="isPin ? 6 : 16"
              :maxlength="isPin ? 12 : 256"
              :pattern="isPin ? '[0-9]{6,12}' : undefined"
              :disabled="busy"
              required />
            <p
              v-if="choosingCredential"
              class="text-xs text-zinc-600 dark:text-zinc-400">
              {{ isPin ? "6 to 12 digits" : "Use at least 16 characters across several words." }}
            </p>
          </div>
          <div
            v-if="choosingCredential"
            class="space-y-1">
            <label
              for="confirm-credential"
              class="block text-sm font-medium">
              Confirm {{ credentialLabel }}
            </label>
            <input
              id="confirm-credential"
              v-model="confirmation"
              class="w-full rounded-md border border-zinc-300 bg-transparent px-3 py-2 dark:border-zinc-700"
              type="password"
              :inputmode="isPin ? 'numeric' : 'text'"
              autocomplete="new-password"
              :maxlength="isPin ? 12 : 256"
              :disabled="busy"
              required />
          </div>
          <Button
            type="submit"
            class="w-full"
            :disabled="busy">
            {{ busy ? "Working…" : actionLabel }}
          </Button>
        </template>

        <p
          v-if="error"
          role="alert"
          class="text-sm text-red-700 dark:text-red-400">
          {{ error }}
        </p>
      </form>

      <div
        v-if="!cleanup"
        class="flex flex-col items-center">
        <Button
          v-if="security.setupOpen || recovering"
          type="button"
          variant="ghost"
          size="sm"
          :disabled="busy"
          @click="back">
          {{ generatedKey || recovering ? "Back" : "Cancel" }}
        </Button>
        <Button
          v-else-if="security.status"
          type="button"
          variant="ghost"
          size="sm"
          :disabled="busy"
          @click="showRecovery">
          Use recovery key
        </Button>
        <Button
          v-if="!security.setupOpen && !recovering && (security.status || startupError)"
          type="button"
          variant="ghost"
          size="sm"
          :disabled="busy || journal.editingPaused"
          @click="journal.chooseLibrary">
          Choose another library
        </Button>
      </div>
    </section>
  </main>
</template>

<script setup lang="ts">
import { Button } from "@/components/ui/button";
import { useJournalSecurityStore } from "@/store/journal-security-store";
import { useJournalStore } from "@/store/journal-store";
import { useSideMenuStore } from "@/store/side-menu-store";
import { computed, nextTick, ref, watch } from "vue";

defineProps<{ startupError: string }>();
defineEmits<{ retry: [] }>();

const security = useJournalSecurityStore();
const journal = useJournalStore();
const sidebar = useSideMenuStore();
const credential = ref("");
const confirmation = ref("");
const suppliedKey = ref("");
const generatedKey = ref("");
const keySaved = ref(false);
const recovering = ref(false);
const cleanup = ref(false);
const busy = ref(false);
const error = ref("");
const credentialInput = ref<HTMLInputElement>();
const recoveryInput = ref<HTMLInputElement>();

const choosingCredential = computed(() => security.setupOpen || recovering.value);
const isPin = computed(
  () =>
    (choosingCredential.value ? security.status?.setupCredential : security.status?.credential) ===
    "pin"
);
const credentialLabel = computed(() => (isPin.value ? "PIN" : "passphrase"));
const title = computed(() => {
  if (cleanup.value) return "Journal protected";
  if (generatedKey.value) return "Save your recovery key";
  if (recovering.value) return "Recover journal";
  if (security.setupOpen) return `Set up your ${credentialLabel.value}`;
  return "Journaler";
});
const actionLabel = computed(() => {
  if (recovering.value) return "Recover and unlock";
  if (security.setupOpen) return "Continue";
  return security.status?.state === "migrating" ? "Resume encryption" : "Unlock";
});

watch(credentialInput, (input) => input?.focus(), { flush: "post" });

const clearForm = () => {
  credential.value = "";
  confirmation.value = "";
  suppliedKey.value = "";
  generatedKey.value = "";
  keySaved.value = false;
  error.value = "";
};

const back = () => {
  if (generatedKey.value) {
    generatedKey.value = "";
    keySaved.value = false;
    error.value = "";
  } else {
    clearForm();
    if (recovering.value) recovering.value = false;
    else security.setupOpen = false;
  }
};

const showRecovery = async () => {
  clearForm();
  recovering.value = true;
  await nextTick();
  recoveryInput.value?.focus();
};

const finishSetup = () => {
  clearForm();
  cleanup.value = false;
  security.setupOpen = false;
};

const submit = async () => {
  const desktop = window.ipcRenderer;
  if (!desktop || busy.value) return;
  error.value = "";
  if (!cleanup.value && choosingCredential.value && credential.value !== confirmation.value) {
    error.value = "The two credentials do not match.";
    return;
  }
  busy.value = true;
  try {
    if (cleanup.value) {
      const result = await desktop.removeOriginalJournalFiles();
      if (!result.success) {
        error.value = result.error;
        return;
      }
      security.status = result.data;
      if (result.data.originalCount) {
        error.value = "Some originals differed from the verified copies and were kept.";
        return;
      }
      finishSetup();
      return;
    }

    if (security.setupOpen && !generatedKey.value) {
      generatedKey.value = await desktop.createJournalRecoveryKey();
      return;
    }

    if (security.setupOpen && !keySaved.value) return;
    const result = security.setupOpen
      ? await journal.afterSaving(() =>
          desktop.enableJournalEncryption(credential.value, generatedKey.value)
        )
      : recovering.value
        ? await desktop.recoverJournal(suppliedKey.value, credential.value)
        : await desktop.unlockJournal(credential.value);

    if (!result?.success) {
      error.value = result?.error || "Save your draft before enabling encryption.";
      const status = await desktop.journalSecurityStatus();
      if (status.success && status.data.state === "migrating") {
        journal.clearJournal();
        sidebar.setIsVisible(false);
        security.status = status.data;
        clearForm();
        error.value = result?.error || "Enter your credential to resume encryption.";
        security.setupOpen = false;
      }
      return;
    }

    const setup = security.setupOpen || security.status?.state === "migrating";
    if (setup && result.data.originalCount) security.setupOpen = true;
    clearForm();
    sidebar.setIsVisible(false);
    if (!journal.current) await journal.getEntry(new Date());
    security.status = result.data;
    cleanup.value = setup && result.data.originalCount > 0;
    if (!cleanup.value) finishSetup();
    void journal.loadEntryDates();
  } catch {
    error.value = "Could not complete the journal security operation.";
  } finally {
    busy.value = false;
  }
};
</script>
