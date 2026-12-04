export type JournalSecurityState = "unprotected" | "migrating" | "locked" | "unlocked";

export interface JournalSecurityStatus {
  state: JournalSecurityState;
  credential: "pin" | "passphrase";
  setupCredential: "pin" | "passphrase";
  originalCount: number;
  deviceUnlock: boolean;
  deviceUnlockAvailable: boolean;
}
