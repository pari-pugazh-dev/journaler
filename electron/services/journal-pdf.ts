import type { FileService } from "./file-service";
import { GEIST_FONT_BASE64 } from "./geist-font-base64";
import type { JournalEntry } from "@shared/types/journal-entry";
import type { VoidResult } from "@shared/types/result";
import { renderJournalInline } from "@shared/utils/journal-emphasis";
import { BrowserWindow, dialog } from "electron";
import { writeFile } from "node:fs/promises";

const fontSize = 12;
const fontFamily = "Geist, system-ui, sans-serif";

const formatDate = (date: Date) =>
  date.toLocaleDateString("en-US", {
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric"
  });

const entryMarkup = (entry: JournalEntry) => `<div class="entry">
  <div class="entry-date">${formatDate(entry.date)}</div>
  <div class="entry-content">${renderJournalInline(entry.content)}</div>
</div>`;

const pageBreaks = `.entry {
			page-break-after: always;
			page-break-inside: avoid;
		}

		.entry:last-child {
			page-break-after: auto;
		}`;

export function renderJournalPdf(entries: JournalEntry[], wholeJournal: boolean): string {
  const first = entries[0];
  const title =
    !wholeJournal && first ? `Journal Entry - ${formatDate(first.date)}` : "Journal Entries";
  return `
<!DOCTYPE html>
<html lang="en">
<head>
	<meta charset="UTF-8">
	<meta name="viewport" content="width=device-width, initial-scale=1.0">
	<title>${title}</title>
	<style>
		@font-face {
			font-family: 'Geist';
			src: url('data:font/woff2;base64,${GEIST_FONT_BASE64}') format('woff2');
			font-weight: 100 900;
			font-style: normal;
		}

		@page {
			margin: 1in 1in 1.5in 1in;
			@bottom-center {
				content: counter(page);
				font-family: ${fontFamily};
				font-size: 10pt;
				color: #666;
			}
		}

		* {
			margin: 0;
			padding: 0;
			box-sizing: border-box;
		}

		body {
			font-family: ${fontFamily};
			font-size: ${fontSize}pt;
			line-height: 1.6;
			color: #000;
			background: #fff;
		}

${wholeJournal ? pageBreaks : ""}
		.entry-date {
			font-weight: bold;
			font-size: ${fontSize + 2}pt;
			margin-bottom: 1em;
			color: #333;
		}

		.entry-content {
			white-space: pre-wrap;
			word-wrap: break-word;
		}
	</style>
</head>
<body>
${entries.map(entryMarkup).join("\n")}
</body>
</html>
`;
}

export async function exportJournalPdf(library: FileService, date?: Date): Promise<VoidResult> {
  let printWindow: BrowserWindow | undefined;
  try {
    const destination = await dialog.showSaveDialog({
      title: date ? "Save Entry as PDF" : "Save Journal as PDF",
      defaultPath: date ? "journal-entry.pdf" : "journal-entries.pdf",
      filters: [{ name: "PDF Document", extensions: ["pdf"] }]
    });
    if (destination.canceled || !destination.filePath)
      return { success: false, error: "cancelled" };

    const read = date ? await library.getEntry(date) : await library.readAllEntries();
    if (!read.success) return read;
    const entries = (Array.isArray(read.data) ? read.data : [read.data])
      .filter((entry) => entry.content.trim() !== "")
      .sort((first, next) => first.date.getTime() - next.date.getTime());
    if (!entries.length)
      return { success: false, error: date ? "Entry is empty" : "No entries to print" };

    printWindow = new BrowserWindow({
      show: false,
      webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true }
    });
    const html = renderJournalPdf(entries, !date);
    await printWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
    await printWindow.webContents.executeJavaScript("document.fonts.ready.then(() => undefined)");
    const data = await printWindow.webContents.printToPDF({
      printBackground: true,
      margins: { top: 1, bottom: 1, left: 1, right: 1 },
      pageSize: "Letter"
    });
    await writeFile(destination.filePath, data);
    return { success: true };
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : String(error) };
  } finally {
    if (printWindow && !printWindow.isDestroyed()) printWindow.destroy();
  }
}
