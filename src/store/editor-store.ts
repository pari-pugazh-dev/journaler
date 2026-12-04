import { useSideMenuStore } from "@/store/side-menu-store";
import { defineStore } from "pinia";
import { computed, ref, watch } from "vue";

export const useEditorStore = defineStore("editor", () => {
  const isTyping = ref(false);
  const focusMode = ref(true);
  const content = ref("");
  const sideMenuStore = useSideMenuStore();

  const chromeVisible = computed(
    () => !focusMode.value || !isTyping.value || sideMenuStore.isVisible
  );

  watch(chromeVisible, (visible, _previous, onCleanup) => {
    const desktop = window.ipcRenderer;
    if (!desktop) return;
    if (!visible) {
      void desktop.hideTitlebar();
      return;
    }

    void desktop.showTitlebar();
    // Electron recalculates custom drag regions after the title bar transition.
    const refresh = setTimeout(() => void desktop.refreshDragRegions(), 60);
    onCleanup(() => clearTimeout(refresh));
  });

  return {
    isTyping,
    setIsTyping: (value: boolean) => {
      isTyping.value = value;
    },
    focusMode,
    setFocusMode: (value: boolean) => {
      focusMode.value = value;
    },
    toggleFocusMode: () => {
      focusMode.value = !focusMode.value;
    },
    content,
    setContent: (value: string) => {
      content.value = value;
    },
    chromeVisible
  };
});
