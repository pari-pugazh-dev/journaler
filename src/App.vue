<template>
  <div class="h-screen w-screen overflow-hidden">
    <AppTitlebar />
    <AppWindowControls v-if="!isMac" />

    <div
      v-if="security.canShowJournal"
      class="workspace relative flex size-full"
      :class="{
        'sidebar-open': sideMenuStore.isVisible,
        'settings-open': slidePanelStore.isVisible
      }">
      <SideMenu class="sidebar panel-motion absolute inset-y-0 left-0 z-20" />
      <SlidePanel class="settings panel-motion absolute inset-y-0 left-0 z-10" />

      <button
        class="sidebar-toggle panel-motion absolute top-1/2 left-0 z-40 -mt-5 flex h-10 w-8 cursor-pointer items-center justify-center rounded-r-full bg-zinc-700 text-white hover:bg-zinc-600"
        :class="editorStore.chromeVisible ? 'opacity-100' : 'pointer-events-none opacity-0'"
        :aria-expanded="sideMenuStore.isVisible"
        :aria-label="sideMenuStore.isVisible ? 'Close sidebar' : 'Open sidebar'"
        :tabindex="editorStore.chromeVisible ? 0 : -1"
        aria-controls="side-menu"
        type="button"
        @click="toggleSideMenu">
        <IconChevronRight
          class="-ml-1 size-5 transition-transform duration-200 ease-in-out motion-reduce:transition-none"
          :class="{ 'rotate-180': sideMenuStore.isVisible }" />
      </button>
      <EditorArea class="editor-pane" />
    </div>
    <JournalUnlock
      v-else
      :startup-error="startupError"
      @retry="openLibrary" />

    <Toaster
      :toast-options="{
        class: 'toast'
      }" />

    <GlobalSearchOverlay v-if="security.canShowJournal" />
  </div>
</template>

<script setup lang="ts">
import AppTitlebar from "@/components/app-header/AppTitlebar.vue";
import AppWindowControls from "@/components/app-header/AppWindowControls.vue";
import EditorArea from "@/components/editor/EditorArea.vue";
import GlobalSearchOverlay from "@/components/search/GlobalSearchOverlay.vue";
import JournalUnlock from "@/components/security/JournalUnlock.vue";
import SideMenu from "@/components/side-menu/SideMenu.vue";
import SlidePanel from "@/components/slide-panel/SlidePanel.vue";
import { Toaster } from "@/components/ui/sonner";
import { useAccentColor } from "@/composables/use-accent-color";
import { useGlobalSearchShortcut } from "@/composables/use-global-search-shortcut";
import { usePlatform } from "@/composables/use-platform";
import { useTheme } from "@/composables/use-theme";
import { useEditorStore } from "@/store/editor-store";
import { useJournalBackupStore } from "@/store/journal-backup-store";
import { useJournalSecurityStore } from "@/store/journal-security-store";
import { useJournalStore } from "@/store/journal-store";
import { useSettingsStore } from "@/store/settings-store";
import { useSideMenuStore } from "@/store/side-menu-store";
import { useSlidePanelStore } from "@/store/slide-panel-store";
import { ChevronRight as IconChevronRight } from "lucide-vue-next";
import { onMounted, onUnmounted, ref } from "vue";

// ------------------------ Variables

const { isMac } = usePlatform();

useTheme(); // Initialize theme sync on app startup
useAccentColor(); // Initialize accent color sync on app startup
const security = useJournalSecurityStore();
useGlobalSearchShortcut(() => security.canShowJournal);

const settingsStore = useSettingsStore();
const journalStore = useJournalStore();
const editorStore = useEditorStore();
const sideMenuStore = useSideMenuStore();
const slidePanelStore = useSlidePanelStore();
const backup = useJournalBackupStore();

const toggleSideMenu = () => {
  editorStore.setIsTyping(false);
  sideMenuStore.setIsVisible(!sideMenuStore.isVisible);
};

let removeCloseHandler: (() => void) | undefined;
let backupTimer: ReturnType<typeof setInterval> | undefined;
const startupError = ref("");

const openLibrary = async () => {
  const desktop = window.ipcRenderer;
  if (!desktop) return;
  startupError.value = "";

  const settings = await settingsStore.loadSettings();
  if (!settings.success) {
    startupError.value = settings.error || "Could not load the journal settings.";
    return;
  }
  const result = await desktop.openJournal();
  if (!result.success) {
    startupError.value = result.error;
    return;
  }
  editorStore.setFocusMode(false);
  if (result.data.state === "unprotected" || result.data.state === "unlocked") {
    await journalStore.getEntry(new Date());
  }
  security.status = result.data;
  if (security.canShowJournal) void journalStore.loadEntryDates();
};

onMounted(() => {
  backupTimer = setInterval(() => void backup.run(), 60_000);
  removeCloseHandler = window.ipcRenderer?.onPrepareWindowClose?.(journalStore.prepareClose);
  void openLibrary().catch(() => {
    startupError.value = "Could not open the journal library.";
  });
});

onUnmounted(() => {
  clearInterval(backupTimer);
  removeCloseHandler?.();
});
</script>

<style scoped>
.workspace {
  --sidebar-width: 18rem;
  --settings-width: 20rem;
  --sidebar-offset: 0px;
  --settings-offset: 0px;
  --dock-width: calc(var(--sidebar-offset) + var(--settings-offset));
}

.sidebar-open {
  --sidebar-offset: var(--sidebar-width);
}

.settings-open {
  --settings-offset: var(--settings-width);
}

.sidebar {
  width: var(--sidebar-width);
  transform: translateX(calc(var(--sidebar-offset) - var(--sidebar-width)));
}

.settings {
  width: var(--settings-width);
  transform: translateX(calc(var(--dock-width) - var(--settings-width)));
}

.sidebar-toggle {
  transform: translateX(var(--dock-width));
}

/* Lay out the journal once at the new width while the panels slide into place. */
.editor-pane {
  min-width: 0;
  margin-left: calc(var(--dock-width) + 2rem);
}

@media (prefers-reduced-motion: no-preference) {
  .panel-motion {
    will-change: transform;
    transition:
      transform 200ms ease-in-out,
      opacity 200ms ease-in-out;
  }
}
</style>
