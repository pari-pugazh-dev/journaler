import { defineStore } from "pinia";
import { ref } from "vue";

export const useSlidePanelStore = defineStore("slide-panel", () => {
  const isVisible = ref(false);

  const toggle = () => {
    isVisible.value = !isVisible.value;
  };

  const close = () => {
    isVisible.value = false;
  };

  return { isVisible, toggle, close };
});
