<template>
  <SettingsGroup name="Privacy">
    <Button
      v-if="security.status?.state === 'unprotected'"
      type="button"
      variant="outline"
      class="self-start"
      @click="security.setupOpen = true">
      <LockKeyhole class="size-4" />
      Set up {{ security.status.setupCredential === "pin" ? "PIN" : "passphrase" }}
    </Button>
    <template v-else-if="security.status?.state === 'unlocked'">
      <div
        v-if="security.status.deviceUnlockAvailable"
        class="space-y-2 text-sm">
        <div class="flex items-center justify-between gap-3">
          <label for="require-journal-credential">Require {{ credentialLabel }} to open</label>
          <Switch
            id="require-journal-credential"
            :model-value="!security.status.deviceUnlock"
            :disabled="busy"
            @update:model-value="changeLock" />
        </div>
        <p>
          When off, anyone signed into this device account can open this journal. Entries stay
          encrypted.
        </p>
        <form
          v-if="confirmDisable"
          class="space-y-2"
          @submit.prevent="saveLock(false)">
          <label for="confirm-lock-credential"
            >Enter your {{ credentialLabel }} to turn off the prompt</label
          >
          <input
            id="confirm-lock-credential"
            v-model="credential"
            required
            :inputmode="security.status.credential === 'pin' ? 'numeric' : 'text'"
            type="password"
            autocomplete="current-password"
            class="w-full rounded-md border border-zinc-300 bg-transparent px-2 py-1 dark:border-zinc-700" />
          <div class="flex gap-2">
            <Button
              type="submit"
              :disabled="busy">
              Turn off
            </Button>
            <Button
              type="button"
              variant="outline"
              :disabled="busy"
              @click="cancelDisable">
              Cancel
            </Button>
          </div>
        </form>
      </div>
      <Button
        v-if="!security.status.deviceUnlock"
        type="button"
        variant="outline"
        class="self-start"
        :disabled="busy"
        @click="lock">
        <LockKeyhole class="size-4" />
        Lock journal
      </Button>
      <div
        v-if="security.status.originalCount"
        class="space-y-2 text-sm">
        <p>
          {{ security.status.originalCount }} unencrypted original files remain in this library.
        </p>
        <label class="flex items-start gap-2">
          <input
            v-model="confirmed"
            type="checkbox"
            class="mt-1" />
          Remove originals that match the verified migration
        </label>
        <Button
          type="button"
          variant="outline"
          :disabled="!confirmed || busy"
          @click="removeOriginals">
          Remove originals
        </Button>
      </div>
    </template>
  </SettingsGroup>
</template>

<script setup lang="ts">
import SettingsGroup from "@/components/settings/groups/SettingsGroup.vue";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { useJournalSecurityStore } from "@/store/journal-security-store";
import { useJournalStore } from "@/store/journal-store";
import { useSideMenuStore } from "@/store/side-menu-store";
import { LockKeyhole } from "lucide-vue-next";
import { computed, ref } from "vue";
import { toast } from "vue-sonner";

const security = useJournalSecurityStore();
const journal = useJournalStore();
const sidebar = useSideMenuStore();
const busy = ref(false);
const confirmed = ref(false);
const confirmDisable = ref(false);
const credential = ref("");
const credentialLabel = computed(() =>
  security.status?.credential === "pin" ? "PIN" : "passphrase"
);

const cancelDisable = () => {
  confirmDisable.value = false;
  credential.value = "";
};

const saveLock = async (required: boolean) => {
  const desktop = window.ipcRenderer;
  if (!desktop || busy.value) return;
  busy.value = true;
  try {
    await journal.afterSaving(async () => {
      const result = await desktop.setJournalDeviceUnlock(!required, credential.value);
      if (!result.success) {
        toast.error(result.error);
        return;
      }
      security.status = result.data;
      cancelDisable();
    });
  } finally {
    busy.value = false;
  }
};

const changeLock = (required: boolean) => {
  if (required) void saveLock(true);
  else confirmDisable.value = true;
};

const lock = async () => {
  const desktop = window.ipcRenderer;
  if (!desktop) return;
  busy.value = true;
  try {
    await journal.afterSaving(async () => {
      const result = await desktop.lockJournal();
      if (!result.success) {
        toast.error(result.error);
        return;
      }
      journal.clearJournal();
      sidebar.setIsVisible(false);
      security.status = result.data;
    });
  } finally {
    busy.value = false;
  }
};

const removeOriginals = async () => {
  const desktop = window.ipcRenderer;
  if (!desktop || !confirmed.value) return;
  busy.value = true;
  try {
    await journal.afterSaving(async () => {
      const result = await desktop.removeOriginalJournalFiles();
      if (!result.success) {
        toast.error(result.error);
        return;
      }
      security.status = result.data;
      confirmed.value = false;
      if (result.data.originalCount) toast.warning("Some originals did not match the migration.");
      else toast.success("Unencrypted originals removed.");
    });
  } finally {
    busy.value = false;
  }
};
</script>
