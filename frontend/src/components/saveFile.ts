import { getBlob } from "../api/client";

/** The slice of the File System Access API used here (Chromium only, not yet in lib.dom). */
interface Writable {
  write(data: Blob): Promise<void>;
  close(): Promise<void>;
}

interface SaveHandle {
  createWritable(): Promise<Writable>;
}

export type SavePicker = (options: {
  suggestedName: string;
  types: { description: string; accept: Record<string, string[]> }[];
}) => Promise<SaveHandle>;

export type SaveOutcome = "saved" | "cancelled" | "downloaded";

const PDF_TYPES = [{ description: "PDF document", accept: { "application/pdf": [".pdf"] } }];

/** The browser's "Save as" dialog, where it exists (Chrome, Edge). */
export function savePicker(): SavePicker | null {
  const picker = (window as unknown as { showSaveFilePicker?: SavePicker }).showSaveFilePicker;
  return typeof picker === "function" ? picker.bind(window) : null;
}

function isAbort(error: unknown): boolean {
  return (error as { name?: unknown } | null)?.name === "AbortError";
}

function triggerDownload(blob: Blob, filename: string): void {
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = objectUrl;
  anchor.download = filename;
  anchor.rel = "noopener";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  // Revoke on the next tick: the click has already handed the URL to the browser.
  setTimeout(() => URL.revokeObjectURL(objectUrl), 0);
}

/**
 * Fetch ``path`` and let the user choose where to save it.
 *
 * With a save picker the dialog opens first, while the click still counts as
 * a user gesture; the file is fetched alongside it. Without one the browser's
 * own download runs, which asks for a location only if the user turned on
 * "Always ask where to save files".
 */
export async function saveDownload(
  path: string,
  filename: string,
  picker: SavePicker | null = savePicker(),
): Promise<SaveOutcome> {
  return saveBlob(() => getBlob(path), filename, picker);
}

/** Like ``saveDownload``, for a file made by ``load`` (e.g. a POST that returns a PDF). */
export async function saveBlob(
  load: () => Promise<Blob>,
  filename: string,
  picker: SavePicker | null = savePicker(),
): Promise<SaveOutcome> {
  if (!picker) {
    triggerDownload(await load(), filename);
    return "downloaded";
  }
  const blob = load();
  blob.catch(() => undefined); // awaited below; avoids an unhandled rejection if the dialog is cancelled
  let handle: SaveHandle;
  try {
    handle = await picker({ suggestedName: filename, types: PDF_TYPES });
  } catch (error) {
    if (isAbort(error)) return "cancelled";
    throw error;
  }
  const data = await blob;
  const writable = await handle.createWritable();
  await writable.write(data);
  await writable.close();
  return "saved";
}
