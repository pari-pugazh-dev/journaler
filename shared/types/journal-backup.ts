export interface JournalBackupStatus {
  enabled: boolean;
  folder: string | null;
  lastBackupAt: number | null;
  retentionWarning?: string;
}

export type JournalBackupPreparation = { ticket: string } | { status: JournalBackupStatus };
