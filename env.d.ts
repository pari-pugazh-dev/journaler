/// <reference types="vite/client" />
/// <reference lib="es2022.intl" />
import type { JournalBackupPreparation, JournalBackupStatus } from "@shared/types/journal-backup";
import type { JournalEntry, JournalLibrarySelection } from "@shared/types/journal-entry";
import type { JournalSecurityStatus } from "@shared/types/journal-security";
import { Result, VoidResult } from "@shared/types/result";
import { SettingsConfig } from "@shared/types/settings-config";

declare module "*.vue" {
  import type { DefineComponent } from "vue";
  const component: DefineComponent<Record<string, unknown>, Record<string, unknown>, unknown>;
  export default component;
}

// Electron IPC types exposed via preload script
declare global {
  interface Window {
    ipcRenderer?: {
      getPlatform(): Promise<string>;
      showSpellingMenu(suggestions: string[]): Promise<number | "add" | null>;
      hideTitlebar(): Promise<void>;
      showTitlebar(): Promise<void>;
      windowMinimize(): Promise<void>;
      windowMaximize(): Promise<void>;
      windowClose(): Promise<void>;
      onPrepareWindowClose(prepare: () => Promise<boolean>): () => void;
      isMaximized(): Promise<boolean>;
      refreshDragRegions(): Promise<void>;
      onWindowMaximized(callback: () => void): () => void;
      onWindowUnmaximized(callback: () => void): () => void;
      setup(): Promise<Result<SettingsConfig>>;
      saveSettings(settings: SettingsConfig): Promise<VoidResult>;
      loadSettings(): Promise<Result<SettingsConfig | null>>;
      getEntries(): Promise<Result<JournalEntry[]>>;
      getEntryDates(): Promise<Result<Date[]>>;
      getEntry(date: Date): Promise<Result<JournalEntry>>;
      saveEntry(entry: JournalEntry): Promise<VoidResult>;
      getPreviousEntry(date: Date): Promise<Result<JournalEntry>>;
      getNextEntry(date: Date): Promise<Result<JournalEntry>>;
      chooseLibrary(): Promise<Result<JournalLibrarySelection | null>>;
      exportEntries(): Promise<VoidResult>;
      printEntries(): Promise<VoidResult>;
      printCurrentEntry(date: Date): Promise<VoidResult>;
      journalSecurityStatus(): Promise<Result<JournalSecurityStatus>>;
      journalBackupStatus(): Promise<Result<JournalBackupStatus>>;
      chooseJournalBackupFolder(): Promise<Result<JournalBackupStatus | null>>;
      setJournalBackupEnabled(enabled: boolean): Promise<Result<JournalBackupStatus>>;
      prepareJournalBackup(manual: boolean): Promise<Result<JournalBackupPreparation>>;
      publishJournalBackup(ticket: string): Promise<Result<JournalBackupStatus>>;
      openJournal(): Promise<Result<JournalSecurityStatus>>;
      setJournalDeviceUnlock(
        enabled: boolean,
        credential?: string
      ): Promise<Result<JournalSecurityStatus>>;
      createJournalRecoveryKey(): Promise<string>;
      enableJournalEncryption(
        credential: string,
        recoveryKey: string
      ): Promise<Result<JournalSecurityStatus>>;
      unlockJournal(credential: string): Promise<Result<JournalSecurityStatus>>;
      recoverJournal(
        recoveryKey: string,
        credential: string
      ): Promise<Result<JournalSecurityStatus>>;
      lockJournal(): Promise<Result<JournalSecurityStatus>>;
      removeOriginalJournalFiles(): Promise<Result<JournalSecurityStatus>>;
    };
  }

  const __APP_VERSION__: string;
  const __APP_NAME__: string;
}

export {};
