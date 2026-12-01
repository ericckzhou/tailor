import { useState } from "react";
import { errorMessage } from "../../api/client";
import { api } from "../../api/endpoints";
import type { ImportCheck } from "../../api/types";
import { ErrorNotice } from "../Notice";
import type { ImportSession } from "./state";

interface Props {
  tex: string;
  fileName: string;
  /** Why the Jake's-template parser could not read it. */
  reason?: string;
  replacing: boolean;
  onExtracted: (session: ImportSession, check: ImportCheck) => void;
  onCancel: () => void;
}

/** Says what leaves the machine before anything does, then asks Claude for a draft. */
export function AiImportOffer({ tex, fileName, reason, replacing, onExtracted, onCancel }: Props) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const extract = async () => {
    setBusy(true);
    setError(null);
    try {
      const { draft, token, ...check } = await api.extractImport(tex);
      const session: ImportSession = {
        tex,
        fileName,
        replacing,
        original: draft,
        draft,
        token,
        excluded: [],
        accepted: [],
      };
      onExtracted(session, check);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="import-preview import-offer" role="region" aria-label="Import with AI">
      <p className="import-found">{fileName} isn't written in Jake's template.</p>
      {reason && (
        <details className="hint import-offer-why">
          <summary>Why?</summary>
          The Jake's-template reader stopped at: <code>{reason}</code>
        </details>
      )}
      <p className="hint">
        Tailor can ask Claude to read it into a draft. <strong>The whole .tex source is sent to Anthropic</strong>{" "}
        through your Claude Code CLI. Nothing is saved until you have reviewed the draft and approved it, and every value
        must be copied from the source as written.
      </p>
      <ErrorNotice error={error} />
      <div className="row">
        <button type="button" className="primary" disabled={busy} onClick={() => void extract()}>
          {busy ? "Reading…" : "Send to Anthropic and extract"}
        </button>
        <button type="button" disabled={busy} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}
