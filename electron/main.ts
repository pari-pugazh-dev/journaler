import { FileService } from "./services/file-service";
import { JournalBackup } from "./services/journal-backup";
import { JournalCredentialAttempts } from "./services/journal-credential-attempts";
import { exportJournalPdf } from "./services/journal-pdf";
import {
  createRecoveryKey,
  IncorrectJournalCredential,
  type JournalVault,
  writeAtomically
} from "./services/journal-vault";
import { DEFAULT_SETTINGS } from "@shared/constants/settings-defaults";
import { JournalEntry } from "@shared/types/journal-entry";
import { type SettingsConfig } from "@shared/types/settings-config";
import {
  convertDateToFile,
  getNextDate,
  getPreviousDate,
  isFutureDate
} from "@shared/utils/date-utils";
import "dotenv/config";
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  type IpcMainInvokeEvent,
  Menu,
  type MenuItemConstructorOptions,
  screen,
  shell
} from "electron";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// ------------------------ Path Setup

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// In production, __dirname is inside build/compiled/electron, so we need to go up 3 levels
// In dev, vite-plugin-electron handles this differently
process.env.APP_ROOT = path.join(__dirname, "../../..");

export const VITE_DEV_SERVER_URL = process.env["VITE_DEV_SERVER_URL"];
export const MAIN_DIST = path.join(process.env.APP_ROOT, "build/compiled/electron");
export const RENDERER_DIST = path.join(process.env.APP_ROOT, "build/compiled/renderer");
export const ICONS_DIR = path.join(process.env.APP_ROOT, "build/resources/icons");

process.env.VITE_PUBLIC = VITE_DEV_SERVER_URL
  ? path.join(process.env.APP_ROOT, "public")
  : RENDERER_DIST;

// ------------------------ Variables / Constants

const DISPLAY_INDEX = parseInt(process.env.DISPLAY_INDEX || "0");
const AUTO_OPEN_DEVTOOLS = process.env.AUTO_OPEN_DEVTOOLS === "true";
const IS_MAC = process.platform === "darwin";
const IS_WIN = process.platform === "win32";

// ---------------------- Create Services

const defaultRoot = path.join(app.getPath("documents"), "Journaler");
const settingsPath = path.join(app.getPath("appData"), "Journaler", "settings.json");

let fileService = new FileService(defaultRoot, settingsPath);
const backups = new JournalBackup(path.join(app.getPath("userData"), "journal-backup-settings"));
const credentialAttempts = new JournalCredentialAttempts(
  path.join(app.getPath("userData"), "journal-credential-attempts"),
  writeAtomically
);
let libraryChanging = false;
let activeLibraryOperations = 0;

function operationError(error: unknown) {
  return {
    success: false as const,
    error: error instanceof Error ? error.message : "Journal operation failed."
  };
}

async function verifyJournalCredential(vault: JournalVault, verify: () => Promise<void>) {
  const id = await vault.credentialId();
  const state = await credentialAttempts.check(id);
  try {
    await verify();
  } catch (error) {
    if (error instanceof IncorrectJournalCredential) {
      const cooldown = await credentialAttempts.recordFailure(id, state);
      if (cooldown) throw new Error(cooldown);
    }
    throw error;
  }
  await credentialAttempts.reset(id);
}

async function useLibrary<T>(action: (library: FileService) => Promise<T>) {
  if (libraryChanging)
    return operationError(new Error("A journal security operation is in progress."));
  activeLibraryOperations++;
  try {
    return await action(fileService);
  } catch (error) {
    return operationError(error);
  } finally {
    activeLibraryOperations--;
  }
}

async function changeLibrary<T>(action: (library: FileService) => Promise<T>) {
  if (libraryChanging || activeLibraryOperations) {
    return operationError(new Error("The journal library is busy. Please try again."));
  }
  libraryChanging = true;
  try {
    return await action(fileService);
  } catch (error) {
    return operationError(error);
  } finally {
    libraryChanging = false;
  }
}

// ---------------------- Create Renderer(s)

let win: BrowserWindow | null;
let closeHandlerReady = false;
let closePending = false;
let closeApproved = false;
let quitAfterSave = false;

const journalPage = new URL(
  VITE_DEV_SERVER_URL || pathToFileURL(path.join(RENDERER_DIST, "index.html")).href
);

function isJournalPage(value: string) {
  const url = URL.parse(value);
  if (!url) return false;
  url.hash = "";
  return url.href === journalPage.href;
}

function trustedSender(event: Pick<IpcMainInvokeEvent, "sender" | "senderFrame">) {
  const frame = event.senderFrame;
  return event.sender === win?.webContents && frame && !frame.parent && isJournalPage(frame.url);
}

function handle(channel: string, callback: Parameters<typeof ipcMain.handle>[1]) {
  ipcMain.handle(channel, (event, ...args) => {
    if (!trustedSender(event)) throw new Error("Untrusted journal window.");
    return callback(event, ...args);
  });
}

function createWindow() {
  closeHandlerReady = false;
  closePending = false;
  closeApproved = false;
  quitAfterSave = false;
  const displays = screen.getAllDisplays();
  const targetDisplay = displays[DISPLAY_INDEX] || displays[0];

  win = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 720,
    minHeight: 480,
    ...(IS_MAC
      ? {
          titleBarStyle: "hiddenInset",
          trafficLightPosition: {
            x: 15,
            y: 12
          }
        }
      : {
          frame: false
        }),
    x: targetDisplay.bounds.x + 20,
    y: targetDisplay.bounds.y + 20,
    icon: path.join(
      ICONS_DIR,
      IS_WIN ? "windows/icon.ico" : IS_MAC ? "mac/icon.icns" : "linux/icon.png"
    ),
    webPreferences: {
      preload: path.join(__dirname, "preload.mjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      devTools: !app.isPackaged
    }
  });

  setupWindowEvents();
  win.webContents.on("will-navigate", (event, url) => {
    if (!isJournalPage(url)) event.preventDefault();
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    const target = URL.parse(url);
    if (
      isJournalPage(win?.webContents.getURL() ?? "") &&
      target &&
      (target.protocol === "https:" || target.protocol === "http:")
    ) {
      void shell.openExternal(target.href).catch(() => {});
    }
    return { action: "deny" };
  });

  if (VITE_DEV_SERVER_URL) {
    win.loadURL(VITE_DEV_SERVER_URL);
  } else {
    win.loadFile(path.join(RENDERER_DIST, "index.html"));
  }

  if (AUTO_OPEN_DEVTOOLS) {
    win.webContents.openDevTools();
  }
}

// ---------------------- Window Events

function setupWindowEvents() {
  if (!win) return;

  win.on("close", (event) => {
    if (!closeHandlerReady || closeApproved) return;
    event.preventDefault();
    if (!closePending) {
      closePending = true;
      win?.webContents.send("prepare-window-close");
    }
  });

  win.on("maximize", () => {
    win?.webContents.send("window-maximized");
  });

  win.on("unmaximize", () => {
    win?.webContents.send("window-unmaximized");
  });

  win.on("closed", () => {
    fileService.vault.lock();
    win = null;
  });
  win.webContents.on("render-process-gone", () => {
    fileService.vault.lock();
    closeHandlerReady = false;
    closePending = false;
  });
}

ipcMain.on("register-close-handler", (event) => {
  if (trustedSender(event)) closeHandlerReady = true;
});

ipcMain.on("complete-window-close", (event, saved: boolean) => {
  if (!trustedSender(event) || !closePending) return;
  closePending = false;
  const quit = quitAfterSave;
  quitAfterSave = false;
  if (saved !== true) return;

  closeApproved = true;
  if (quit) app.quit();
  else win?.close();
});

// ---------------------- Events from Renderer
handle("show-spelling-menu", (event, suggestions: string[]) => {
  const window = BrowserWindow.fromWebContents(event.sender);
  if (
    !window ||
    !Array.isArray(suggestions) ||
    suggestions.some((item) => typeof item !== "string")
  ) {
    return null;
  }

  return new Promise<number | "add" | null>((resolve) => {
    const items: MenuItemConstructorOptions[] = suggestions
      .slice(0, 5)
      .map((suggestion, index) => ({
        label: suggestion,
        click: () => resolve(index)
      }));
    if (items.length) items.push({ type: "separator" });
    items.push({ label: "Add to Dictionary", click: () => resolve("add") });

    Menu.buildFromTemplate(items).popup({
      window,
      callback: () => setImmediate(() => resolve(null))
    });
  });
});

handle("get-platform", (_event) => {
  return process.platform;
});

let pendingTitlebarShow: ReturnType<typeof setTimeout> | undefined;

function setNativeTitlebar(visible: boolean) {
  const target = win;
  if (!IS_MAC || !target) return;
  clearTimeout(pendingTitlebarShow);
  if (!visible) {
    target.setWindowButtonVisibility(false);
    return;
  }

  pendingTitlebarShow = setTimeout(() => {
    if (target.isDestroyed()) return;
    target.setWindowButtonVisibility(true);
    target.setWindowButtonPosition({ x: 15, y: 12 });
  }, 60);
}

handle("hide-titlebar", () => setNativeTitlebar(false));
handle("show-titlebar", () => setNativeTitlebar(true));

handle("window-minimize", (_event) => {
  win?.minimize();

  return null;
});

handle("window-maximize", (_event) => {
  if (win?.isMaximized()) {
    win?.unmaximize();
  } else {
    win?.maximize();
  }

  return null;
});

handle("window-close", (_event) => {
  win?.close();

  return null;
});

handle("is-maximized", (_event) => {
  return win?.isMaximized();
});

// Force recalculation of -webkit-app-region drag regions on Linux/Windows
// by doing a minimal resize. This is a workaround for Electron bug #6970.
handle("refresh-drag-regions", async (_event) => {
  const target = win;
  if (!target || IS_MAC || target.isMaximized()) return null;

  const bounds = target.getBounds();
  target.setBounds({ ...bounds, width: bounds.width + 1 });

  await new Promise((resolve) => setTimeout(resolve, 10));

  if (!target.isDestroyed() && !target.isMaximized()) target.setBounds(bounds);

  return null;
});

handle("setup", async (_event) => {
  try {
    const directoryResult = await fileService.createDirectory();

    if (!directoryResult.success) {
      return directoryResult;
    }

    // Set the library location to the default root for first-time setup
    const settingsWithDefaults = {
      ...DEFAULT_SETTINGS,
      libraryLocation: defaultRoot
    };

    const saveResult = await fileService.saveSettings(settingsWithDefaults);

    if (!saveResult.success) {
      return saveResult;
    }

    return { success: true, data: settingsWithDefaults };
  } catch (err) {
    const errorMessage = err instanceof Error ? err.message : "Unknown error";
    return { success: false, error: errorMessage };
  }
});

handle("save-settings", async (_event, settings: SettingsConfig) => {
  return fileService.saveSettings(settings);
});

handle("load-settings", () =>
  changeLibrary(async (library) => {
    const result = await library.loadSettings();
    if (result.success) {
      library.vault.lock();
      fileService = new FileService(result.data?.libraryLocation || defaultRoot, settingsPath);
    }
    return result;
  })
);

handle("journal-security-status", () =>
  useLibrary(async ({ vault }) => ({ success: true, data: await vault.status() }))
);

handle("journal-open", () =>
  changeLibrary(async ({ vault }) => {
    await vault.tryDeviceUnlock();
    return { success: true, data: await vault.status() };
  })
);

handle("journal-set-device-unlock", (_event, enabled: boolean, credential?: string) =>
  changeLibrary(async ({ vault }) => {
    if (typeof enabled !== "boolean") throw new Error("Invalid journal lock setting.");
    if (enabled) {
      await verifyJournalCredential(vault, () => vault.setDeviceUnlock(true, credential));
    } else {
      await vault.setDeviceUnlock(false);
    }
    return { success: true, data: await vault.status() };
  })
);

handle("journal-recovery-key", () => createRecoveryKey());

handle("journal-enable-encryption", (_event, credential: string, recoveryKey: string) =>
  changeLibrary(async ({ vault }) => {
    await vault.enable(credential, recoveryKey);
    return { success: true, data: await vault.status() };
  })
);

handle("journal-unlock", (_event, credential: string) =>
  changeLibrary(async ({ vault }) => {
    await verifyJournalCredential(vault, () => vault.unlock(credential));
    return { success: true, data: await vault.status() };
  })
);

handle("journal-recover", (_event, recoveryKey: string, credential: string) =>
  changeLibrary(async ({ vault }) => {
    await vault.recover(recoveryKey, credential);
    await credentialAttempts.reset(await vault.credentialId());
    return { success: true, data: await vault.status() };
  })
);

handle("journal-lock", () =>
  changeLibrary(async ({ vault }) => {
    vault.lock();
    return { success: true, data: await vault.status() };
  })
);

handle("journal-remove-originals", () =>
  changeLibrary(async ({ vault }) => {
    await vault.removeOriginals();
    return { success: true, data: await vault.status() };
  })
);

handle("journal-backup-status", () =>
  useLibrary(async (library) => ({ success: true, data: await backups.status(library) }))
);

handle("journal-backup-choose-folder", async () => {
  const original = fileService;
  const selection = await dialog.showOpenDialog({
    title: "Choose a synced backup folder",
    properties: ["openDirectory", "createDirectory"]
  });
  if (selection.canceled || !selection.filePaths[0]) return { success: true, data: null };
  return changeLibrary(async (library) => {
    if (library !== original)
      throw new Error("The journal library changed. Choose the folder again.");
    return { success: true, data: await backups.chooseFolder(library, selection.filePaths[0]) };
  });
});

handle("journal-backup-enable", (_event, enabled: boolean) =>
  changeLibrary(async (library) => {
    if (typeof enabled !== "boolean") throw new Error("Invalid backup setting.");
    return { success: true, data: await backups.setEnabled(library, enabled) };
  })
);

handle("journal-backup-prepare", (_event, manual: boolean) =>
  changeLibrary(async (library) => ({
    success: true,
    data: await backups.prepare(library, manual === true)
  }))
);

handle("journal-backup-publish", async (_event, ticket: string) => {
  try {
    return { success: true, data: await backups.publish(ticket) };
  } catch (error) {
    return operationError(error);
  }
});

handle("get-entries", () => useLibrary((library) => library.readAllEntries()));

handle("get-entry-dates", () => useLibrary((library) => library.readEntryDates()));

handle("get-entry", (_event, date: Date) => useLibrary((library) => library.getEntry(date)));

handle("save-entry", (_event, entry: JournalEntry) => {
  const fileName = convertDateToFile(entry?.date);
  if (!fileName || typeof entry.content !== "string") {
    return operationError(new Error("The entry must contain a date and text."));
  }
  return useLibrary((library) => library.writeFile(fileName, entry.content));
});

handle("get-previous-entry", (_event, date: Date) => {
  const previousDate = getPreviousDate(date);
  if (!previousDate) return operationError(new Error("Entry in data received is not a Date"));
  return useLibrary((library) => library.getEntry(previousDate));
});

handle("get-next-entry", (_event, date: Date) => {
  const nextDate = getNextDate(date);
  if (!nextDate) return operationError(new Error("Entry in data received is not a Date"));
  if (isFutureDate(nextDate)) return operationError(new Error("Cannot write to future dates"));
  return useLibrary((library) => library.getEntry(nextDate));
});

handle("choose-library", () =>
  changeLibrary(async (previous) => {
    const result = await dialog.showOpenDialog({
      properties: ["openDirectory"],
      title: "Choose Library Location"
    });
    if (result.canceled || result.filePaths.length === 0) {
      return { success: true, data: null };
    }

    const selectedPath = result.filePaths[0];
    const candidate = new FileService(selectedPath, settingsPath);
    const directoryResult = await candidate.createDirectory();
    if (!directoryResult.success) return directoryResult;

    await candidate.vault.tryDeviceUnlock();
    const security = await candidate.vault.status();
    const entry =
      security.state === "unprotected" || security.state === "unlocked"
        ? await candidate.getEntry(new Date())
        : { success: true as const, data: null };
    if (!entry.success) return entry;

    previous.vault.lock();
    fileService = candidate;
    return { success: true, data: { libraryLocation: selectedPath, entry: entry.data, security } };
  })
);

handle("export-entries", () =>
  useLibrary(async (library) => {
    await library.vault.entryDirectory();
    const result = await dialog.showSaveDialog({
      title: "Export Journal Entries",
      defaultPath: "journaler-export.zip",
      filters: [{ name: "ZIP Archive", extensions: ["zip"] }]
    });

    if (result.canceled || !result.filePath) {
      return { success: false, error: "cancelled" };
    }

    return library.exportEntries(result.filePath);
  })
);

handle("print-entries", () =>
  useLibrary(async (library) => {
    await library.vault.entryDirectory();
    return exportJournalPdf(library);
  })
);
handle("print-current-entry", (_event, date: Date) =>
  useLibrary(async (library) => {
    await library.vault.entryDirectory();
    return exportJournalPdf(library, date);
  })
);

// ---------------------- App Ready

app.whenReady().then(async () => {
  if (!app.requestSingleInstanceLock()) {
    app.quit();
    return;
  }
  createWindow();

  app.on("second-instance", () => {
    if (win?.isMinimized()) win.restore();
    win?.focus();
  });

  // On macOS it's common to re-create a window in the app when the
  // dock icon is clicked and there are no other windows open.
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

// ---------------------- App Close
app.on("before-quit", (event) => {
  if (!win || !closeHandlerReady || closeApproved) return;
  event.preventDefault();
  quitAfterSave = true;
  win.close();
});

// Quit when all windows are closed, except on macOS. There, it's common
// for applications and their menu bar to stay active until the user quits
// explicitly with Cmd + Q.
app.on("window-all-closed", () => {
  if (!IS_MAC) {
    app.quit();
    win = null;
  }
});
