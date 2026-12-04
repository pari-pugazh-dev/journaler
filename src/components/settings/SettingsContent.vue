<template>
  <SettingsTheme />
  <SettingsSpacing />
  <SettingsFont />
  <SettingsGroup name="Writing">
    <div class="flex items-center justify-between gap-4">
      <label
        class="text-sm"
        for="spellcheck-setting">
        Check spelling as you type
      </label>
      <Switch
        id="spellcheck-setting"
        v-model="settingsStore.spellcheck" />
    </div>
  </SettingsGroup>
  <JournalPrivacy />
  <JournalBackups />
  <SettingsLibrary />
</template>

<script setup lang="ts">
import JournalPrivacy from "@/components/security/JournalPrivacy.vue";
import SettingsFont from "@/components/settings/groups/font/SettingsFont.vue";
import JournalBackups from "@/components/settings/groups/JournalBackups.vue";
import SettingsLibrary from "@/components/settings/groups/library/SettingsLibrary.vue";
import SettingsGroup from "@/components/settings/groups/SettingsGroup.vue";
import SettingsSpacing from "@/components/settings/groups/spacing/SettingsSpacing.vue";
import SettingsTheme from "@/components/settings/groups/theme/SettingsTheme.vue";
import Switch from "@/components/ui/switch/Switch.vue";
import { useSettingsStore } from "@/store/settings-store";

const settingsStore = useSettingsStore();
</script>
