import { useSlidePanelStore } from "@/store/slide-panel-store";
import { defineStore } from "pinia";
import { ref } from "vue";

export const useSideMenuStore = defineStore("side-menu", () => {
  // ------------------------ Variables

  const isVisible = ref(false);

  const slidePanelStore = useSlidePanelStore();

  // ------------------------ Functions

  const setIsVisible = (state: boolean) => {
    slidePanelStore.close();
    isVisible.value = state;
  };

  // ------------------------ Return

  return { isVisible, setIsVisible };
});
