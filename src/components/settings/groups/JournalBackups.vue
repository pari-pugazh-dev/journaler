<template>
  <SettingsGroup name="Backups">
    <p
      v-if="security.status?.state !== 'unlocked'"
      class="text-sm">
      Set up encryption in Privacy to enable cloud backups.
    </p>
    <template v-else>
      <p class="text-sm">Choose a folder synced by Google Drive, OneDrive, or Dropbox.</p>
      <div class="space-y-2">
        <p
          v-if="backup.status?.folder"
          class="text-xs break-all">
          {{ backup.status.folder }}
        </p>
        <Button
          type="button"
          variant="outline"
          :disabled="backup.busy"
          @click="backup.chooseFolder">
          Choose backup folder
        </Button>
      </div>
      <div class="flex items-center justify-between gap-3 text-sm">
        <label for="automatic-backups">Automatic daily backups</label>
        <Switch
          id="automatic-backups"
          :model-value="backup.status?.enabled ?? false"
          :disabled="backup.busy || !backup.status?.folder"
          @update:model-value="backup.setEnabled" />
      </div>
      <p
        v-if="backup.status?.enabled"
        class="text-xs">
        Automatic backups run while this journal is open and unlocked.
      </p>
      <div
        v-if="backup.status?.folder"
        class="space-y-2 text-sm">
        <p
          v-if="lastSaved"
          role="status">
          Last saved to folder {{ lastSaved }}
        </p>
        <p class="text-xs">Check your sync app for upload status.</p>
        <Button
          type="button"
          variant="outline"
          :disabled="backup.busy"
          @click="backup.run(true)">
          Back up now
        </Button>
      </div>
      <p
        v-if="backup.error"
        role="alert"
        class="text-sm text-red-700 dark:text-red-400">
        {{ backup.error }}
      </p>
      <p
        v-if="backup.status?.retentionWarning"
        role="status"
        class="text-sm">
        {{ backup.status.retentionWarning }}
      </p>
    </template>
    <details class="text-sm">
      <summary class="cursor-pointer">Restore a backup</summary>
      <p class="mt-2">
        Download the ZIP from your cloud folder and extract it into a new folder. In Library
        Location, choose the folder that contains the extracted vault. Enter your recovery key to
        set a new PIN if you’re restoring on another device.
      </p>
    </details>
  </SettingsGroup>
</template>

<script setup lang="ts">
import SettingsGroup from "@/components/settings/groups/SettingsGroup.vue";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { useJournalBackupStore } from "@/store/journal-backup-store";
import { useJournalSecurityStore } from "@/store/journal-security-store";
import { computed } from "vue";

const backup = useJournalBackupStore();
const security = useJournalSecurityStore();
const lastSaved = computed(() => {
  const time = backup.status?.lastBackupAt;
  return time ? new Date(time).toLocaleString() : "";
});
</script>
