<template>
  <div
    :inert="!slidePanelStore.isVisible"
    class="h-full">
    <div class="relative">
      <div
        ref="scrollContainer"
        class="scroll-container flex w-full max-w-none flex-col items-start justify-start gap-4 border-r-1 border-zinc-200 bg-zinc-100 p-4 dark:border-zinc-800 dark:bg-zinc-900">
        <SettingsContent />
      </div>

      <CustomScrollbar
        :scroll-container="scrollContainer"
        :align-to-viewport="false" />
    </div>
  </div>
</template>

<script setup lang="ts">
import SettingsContent from "@/components/settings/SettingsContent.vue";
import CustomScrollbar from "@/components/shared/scrollbar/CustomScrollbar.vue";
import { useSlidePanelStore } from "@/store/slide-panel-store";
import { ref } from "vue";

// ------------------------ Variables

const scrollContainer = ref(null);
const slidePanelStore = useSlidePanelStore();
</script>

<style scoped></style>
