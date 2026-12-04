import { JournalEntry } from "@shared/types/journal-entry";
import { SettingsConfig } from "@shared/types/settings-config";
import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("ipcRenderer", {
  showSpellingMenu: (suggestions: string[]) =>
    ipcRenderer.invoke("show-spelling-menu", suggestions),
  getPlatform: () => ipcRenderer.invoke("get-platform"),
  hideTitlebar: () => ipcRenderer.invoke("hide-titlebar"),
  showTitlebar: () => ipcRenderer.invoke("show-titlebar"),
  windowMinimize: () => ipcRenderer.invoke("window-minimize"),
  windowMaximize: () => ipcRenderer.invoke("window-maximize"),
  windowClose: () => ipcRenderer.invoke("window-close"),
  onPrepareWindowClose: (prepare: () => Promise<boolean>) => {
    const listener = async () => {
      const saved = await prepare().catch(() => false);
      ipcRenderer.send("complete-window-close", saved);
    };
    ipcRenderer.on("prepare-window-close", listener);
    ipcRenderer.send("register-close-handler");
    return () => ipcRenderer.removeListener("prepare-window-close", listener);
  },
  isMaximized: () => ipcRenderer.invoke("is-maximized"),
  refreshDragRegions: () => ipcRenderer.invoke("refresh-drag-regions"),
  onWindowMaximized: (callback: () => void) => {
    const listener = () => callback();
    ipcRenderer.on("window-maximized", listener);
    return () => ipcRenderer.removeListener("window-maximized", listener);
  },
  onWindowUnmaximized: (callback: () => void) => {
    const listener = () => callback();
    ipcRenderer.on("window-unmaximized", listener);
    return () => ipcRenderer.removeListener("window-unmaximized", listener);
  },
  setup: () => ipcRenderer.invoke("setup"),
  saveSettings: (settings: SettingsConfig) => ipcRenderer.invoke("save-settings", settings),
  loadSettings: () => ipcRenderer.invoke("load-settings"),
  getEntries: () => ipcRenderer.invoke("get-entries"),
  getEntryDates: () => ipcRenderer.invoke("get-entry-dates"),
  getEntry: (date: Date) => ipcRenderer.invoke("get-entry", date),
  saveEntry: (entry: JournalEntry) => ipcRenderer.invoke("save-entry", entry),
  getPreviousEntry: (date: Date) => ipcRenderer.invoke("get-previous-entry", date),
  getNextEntry: (date: Date) => ipcRenderer.invoke("get-next-entry", date),
  chooseLibrary: () => ipcRenderer.invoke("choose-library"),
  exportEntries: () => ipcRenderer.invoke("export-entries"),
  printEntries: () => ipcRenderer.invoke("print-entries"),
  printCurrentEntry: (date: Date) => ipcRenderer.invoke("print-current-entry", date),
  journalSecurityStatus: () => ipcRenderer.invoke("journal-security-status"),
  journalBackupStatus: () => ipcRenderer.invoke("journal-backup-status"),
  chooseJournalBackupFolder: () => ipcRenderer.invoke("journal-backup-choose-folder"),
  setJournalBackupEnabled: (enabled: boolean) =>
    ipcRenderer.invoke("journal-backup-enable", enabled),
  prepareJournalBackup: (manual: boolean) => ipcRenderer.invoke("journal-backup-prepare", manual),
  publishJournalBackup: (ticket: string) => ipcRenderer.invoke("journal-backup-publish", ticket),
  openJournal: () => ipcRenderer.invoke("journal-open"),
  setJournalDeviceUnlock: (enabled: boolean, credential?: string) =>
    ipcRenderer.invoke("journal-set-device-unlock", enabled, credential),
  createJournalRecoveryKey: () => ipcRenderer.invoke("journal-recovery-key"),
  enableJournalEncryption: (credential: string, recoveryKey: string) =>
    ipcRenderer.invoke("journal-enable-encryption", credential, recoveryKey),
  unlockJournal: (credential: string) => ipcRenderer.invoke("journal-unlock", credential),
  recoverJournal: (recoveryKey: string, credential: string) =>
    ipcRenderer.invoke("journal-recover", recoveryKey, credential),
  lockJournal: () => ipcRenderer.invoke("journal-lock"),
  removeOriginalJournalFiles: () => ipcRenderer.invoke("journal-remove-originals")
});
