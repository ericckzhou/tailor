import { useEffect, useState } from "react";
import { api } from "../api/endpoints";
import { ApiError, errorMessage } from "../api/client";
import type { CheckResult, Violation } from "../api/types";
import { ErrorNotice } from "./Notice";
import { Violations } from "./Violations";

export const CHECK_DELAY_MS = 400;

interface Props {
  bulletId: string;
  onAdd: (text: string) => Promise<void>;
}

/** Write a new wording; it is fact-checked as you type and on save. */
export function WordingEditor({ bulletId, onAdd }: Props) {
  const [text, setText] = useState("");
  const [check, setCheck] = useState<CheckResult | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refused, setRefused] = useState<Violation[]>([]);

  useEffect(() => {
    setCheck(null);
    if (!text.trim()) return;
    let current = true;
    const timer = setTimeout(() => {
      api
        .checkWording(bulletId, text)
        .then((result) => current && setCheck(result))
        .catch((err: unknown) => current && setError(errorMessage(err)));
    }, CHECK_DELAY_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [bulletId, text]);

  const save = async () => {
    setSaving(true);
    setError(null);
    setRefused([]);
    try {
      await onAdd(text);
      setText("");
    } catch (err) {
      setError(errorMessage(err));
      if (err instanceof ApiError) setRefused(err.violations);
    } finally {
      setSaving(false);
    }
  };

  const label = `New wording for ${bulletId}`;
  return (
    <div className="editor">
      <textarea
        aria-label={label}
        rows={2}
        value={text}
        placeholder="Write another wording. **bold** is allowed. Use only facts this bullet already states."
        onChange={(event) => {
          setText(event.target.value);
          setError(null);
          setRefused([]);
        }}
      />
      <div className="row">
        <button type="button" onClick={save} disabled={saving || !text.trim() || check?.ok === false}>
          {saving ? "Saving…" : "Add wording"}
        </button>
        {check?.ok && <span className="tag tag-good">Passes fact-check</span>}
        {check?.error && <span className="hint">{check.error}</span>}
      </div>
      {check && <Violations violations={check.violations} />}
      {check?.ok === false && check.violations.length > 0 && (
        <p className="hint">
          Reword to drop what is flagged, or edit the bullet above so it says it. Add wording stays off until then.
        </p>
      )}
      <ErrorNotice error={error} />
      {refused.length > 0 && <Violations violations={refused} />}
    </div>
  );
}
