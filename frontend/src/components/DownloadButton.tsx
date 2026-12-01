import { useState, type ReactNode } from "react";
import { errorMessage } from "../api/client";
import { saveDownload, savePicker } from "./saveFile";

const NO_PICKER_HINT =
  "Your browser saves to its download folder. Turn on “Always ask where to save files” in its settings to choose.";

/** A download that asks where to save the file, where the browser allows it. */
export function DownloadButton({
  path,
  filename,
  className,
  children,
}: {
  path: string;
  filename: string;
  className?: string;
  children: ReactNode;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const download = async () => {
    setBusy(true);
    setError(null);
    try {
      await saveDownload(path, filename);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <button
        type="button"
        className={className}
        onClick={() => void download()}
        disabled={busy}
        aria-busy={busy}
        title={savePicker() ? undefined : NO_PICKER_HINT}
      >
        {children}
      </button>
      {error && (
        <span role="alert" className="hint download-error">
          {error}
        </span>
      )}
    </>
  );
}
