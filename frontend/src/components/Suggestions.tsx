import { useState } from "react";
import { api } from "../api/endpoints";
import { errorMessage } from "../api/client";
import type { Suggestion } from "../api/types";
import { useAiName } from "./aiContext";
import { Markup } from "./Markup";
import { ErrorNotice } from "./Notice";
import { Violations } from "./Violations";

interface Props {
  bulletId: string;
  posting: string | null;
  aiAvailable: boolean;
  /** Saves a wording to the profile; rejects with an ApiError if refused. */
  onAdd: (text: string) => Promise<void>;
}

/**
 * AI-suggested wordings. Each is fact-checked by the server; only those that
 * pass can be added, and nothing is saved until the user clicks Add.
 */
export function Suggestions({ bulletId, posting, aiAvailable, onAdd }: Props) {
  const [suggestions, setSuggestions] = useState<Suggestion[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState<string | null>(null);
  const [added, setAdded] = useState<ReadonlySet<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const aiName = useAiName();

  if (!aiAvailable) {
    return <p className="hint">AI suggestions are off. Choose Claude or a running local model in the top right.</p>;
  }

  const ask = async () => {
    setBusy(true);
    setError(null);
    try {
      const response = await api.suggest(bulletId, posting);
      setSuggestions(response.suggestions);
      setAdded(new Set());
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const add = async (text: string) => {
    setAdding(text);
    setError(null);
    try {
      await onAdd(text);
      setAdded((prev) => new Set([...prev, text]));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setAdding(null);
    }
  };

  return (
    <div className="suggestions">
      <button type="button" onClick={ask} disabled={busy}>
        {busy ? `Asking ${aiName} (can take ~30s)…` : suggestions ? "Suggest again" : "Suggest wordings"}
      </button>
      <span className="hint"> Sends only this bullet{posting ? " and the matching job terms" : ""} to {aiName}.</span>
      <ErrorNotice error={error} />
      {suggestions && suggestions.length === 0 && <p className="hint">No new wordings were suggested.</p>}
      {suggestions && suggestions.length > 0 && (
        <ul className="suggestion-list">
          {suggestions.map((s) => (
            <li key={s.text} className={s.ok ? "suggestion" : "suggestion suggestion-bad"}>
              <p>
                <Markup text={s.text} />
              </p>
              {s.error && <p className="hint">{s.error}</p>}
              <Violations violations={s.violations} />
              {s.ok &&
                (added.has(s.text) ? (
                  <span className="tag tag-good">Added</span>
                ) : (
                  <button type="button" onClick={() => add(s.text)} disabled={adding !== null}>
                    {adding === s.text ? "Adding…" : "Add"}
                  </button>
                ))}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
