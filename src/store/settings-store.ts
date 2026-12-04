import { createSaveQueue } from "@/lib/save-queue";
import { DEFAULT_SETTINGS } from "@shared/constants/settings-defaults";
import { type AccentColor } from "@shared/types/accent-color";
import { type SettingsConfig } from "@shared/types/settings-config";
import { type ThemeType } from "@shared/types/theme-type";
import { defineStore } from "pinia";
import { ref, watch } from "vue";
import { toast } from "vue-sonner";

export const useSettingsStore = defineStore("settings", () => {
  // ------------------------ Theme

  const theme = ref<ThemeType>(DEFAULT_SETTINGS.theme);

  const setTheme = (value: ThemeType) => {
    theme.value = value;
  };

  // ------------------------ Accent Color

  const accentColor = ref<AccentColor>(DEFAULT_SETTINGS.accentColor);

  const setAccentColor = (value: AccentColor) => {
    accentColor.value = value;
  };

  // ------------------------ Text Width

  const textWidth = ref<number>(DEFAULT_SETTINGS.textWidth);

  const setTextWidth = (value: number) => {
    textWidth.value = value;
  };

  // ------------------------ Paragraph Spacing

  const paragraphSpacing = ref<number>(DEFAULT_SETTINGS.paragraphSpacing);

  const setParagraphSpacing = (value: number) => {
    paragraphSpacing.value = value;
  };

  // ------------------------ Font Size

  const fontSize = ref<number>(DEFAULT_SETTINGS.fontSize);

  const setFontSize = (value: number) => {
    fontSize.value = value;
  };

  const spellcheck = ref(DEFAULT_SETTINGS.spellcheck);
  const spellcheckWords = ref(DEFAULT_SETTINGS.spellcheckWords);

  const addSpellingWord = (word: string) => {
    const normalized = word.toLowerCase();
    if (!spellcheckWords.value.includes(normalized)) {
      spellcheckWords.value = [...spellcheckWords.value, normalized];
    }
  };

  // ------------------------ Library Location

  const libraryLocation = ref(DEFAULT_SETTINGS.libraryLocation);

  const setLibraryLocation = (value: string) => {
    libraryLocation.value = value;
  };

  // ------------------------ Saving / Loading

  const settingsRefs = {
    theme,
    accentColor,
    textWidth,
    paragraphSpacing,
    fontSize,
    spellcheck,
    spellcheckWords,
    libraryLocation
  };

  const isLoading = ref(false);
  const saves = createSaveQueue(async (_key: string, settings: SettingsConfig) => {
    return (
      (await window.ipcRenderer?.saveSettings(settings)) ?? {
        success: false,
        error: "Settings storage is unavailable."
      }
    );
  });

  const flushSettings = async () => {
    const result = await saves.flush();
    if (!result.success) {
      toast.error("Could not save settings", {
        id: "settings-save-error",
        description: result.error,
        action: { label: "Retry", onClick: () => void flushSettings() }
      });
    } else {
      toast.dismiss("settings-save-error");
    }
    return result;
  };

  const handleSettingsResponse = (settings: SettingsConfig) => {
    for (const key of Object.keys(settingsRefs) as (keyof SettingsConfig)[]) {
      hydrateSetting(key, settings);
    }
  };

  function hydrateSetting<Key extends keyof SettingsConfig>(key: Key, settings: SettingsConfig) {
    settingsRefs[key].value = settings[key] ?? DEFAULT_SETTINGS[key];
  }

  const loadSettings = async () => {
    if (isLoading.value) {
      return { success: false, error: "Already loading" };
    }

    if (!window.ipcRenderer) {
      return { success: false, error: "IPC not available" };
    }

    isLoading.value = true;

    try {
      const result = await window.ipcRenderer.loadSettings();

      if (!result.success) {
        console.error("Failed to load settings:", result.error);
        return result;
      }

      // If no settings exist, run setup to create defaults
      if (!result.data) {
        const setupResult = await window.ipcRenderer.setup();

        if (!setupResult.success) {
          console.error("Failed to setup settings:", setupResult.error);
          return setupResult;
        }

        handleSettingsResponse(setupResult.data);
        return setupResult;
      }

      // Load settings into store
      handleSettingsResponse(result.data);

      return result;
    } finally {
      isLoading.value = false;
    }
  };

  watch(
    Object.values(settingsRefs),
    () => {
      if (isLoading.value || !window.ipcRenderer) return;
      saves.schedule("settings", {
        theme: theme.value,
        accentColor: accentColor.value,
        textWidth: textWidth.value,
        paragraphSpacing: paragraphSpacing.value,
        fontSize: fontSize.value,
        spellcheck: spellcheck.value,
        spellcheckWords: [...spellcheckWords.value],
        libraryLocation: libraryLocation.value
      });
      void flushSettings();
    },
    { flush: "sync" }
  );

  // ------------------------ Return

  return {
    theme,
    setTheme,
    accentColor,
    setAccentColor,
    textWidth,
    setTextWidth,
    paragraphSpacing,
    setParagraphSpacing,
    fontSize,
    setFontSize,
    spellcheck,
    spellcheckWords,
    addSpellingWord,
    libraryLocation,
    setLibraryLocation,
    flushSettings,
    loadSettings
  };
});
