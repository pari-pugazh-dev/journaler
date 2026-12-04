import type { JournalSecurityStatus } from "./journal-security";

export interface JournalEntry {
  date: Date;
  content: string;
}

export interface JournalLibrarySelection {
  libraryLocation: string;
  entry: JournalEntry | null;
  security: JournalSecurityStatus;
}
