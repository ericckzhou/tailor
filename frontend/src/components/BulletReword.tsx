import { useState, type FormEvent } from "react";
import { errorMessage } from "../api/client";
import { api } from "../api/endpoints";
import type { Suggestion, TailoredBullet } from "../api/types";
import { useAiName } from "./aiContext";
import { ErrorNotice } from "./Notice";
import { Violations } from "./Violations";
import { WordDiff } from "./WordDiff";

const MAX_INSTRUCTION_CHARS = 300;

interface Props {
  bullet: TailoredBullet;
  /** The job posting; its terms steer the rewording. */
  posting: string;
  busy: boolean;
  /** Use a wording on this resume only. */
  onUse: (text: string) => void;
  /** Save a wording to the bullet's bank; resolves once saved. */
  onSave: (text: string) => Promise<void>;
  onClose: () => void;
}

/** The saved wording the page shows, to start from; a one-off edit starts from the bullet's first wording. */
function startingWording(bullet: TailoredBullet): string | undefined {
  return bullet.wordings?.some((w) => w.id === bullet.variant_id) ? bullet.variant_id : undefined;
}

/**
 * Ask the chosen AI to reword one bullet for this posting, optionally with the user's own ask
 * ("shorter", "lead with the result"). Every proposal is fact-checked; only passing ones can be used.
 */
export function BulletReword({ bullet, posting, busy, onUse, onSave, onClose }: Props) {
  const [instruction, setInstruction] = useState("");
  const [asking, setAsking] = useState(false);
  const [suggestions, setSuggestions] = useState<Suggestion[] | null>(null);
  const [saving, setSaving] = useState<string | null>(null);
  const [saved, setSaved] = useState<ReadonlySet<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const aiName = useAiName();

  const ask = async (event: FormEvent) => {
    event.preventDefault();
    setAsking(true);
    setError(null);
    try {
      const response = await api.suggest(bullet.id, posting.trim() || null, 3, {
        variantId: startingWording(bullet),
        instruction: instruction.trim(),
      });
      setSuggestions(response.suggestions);
      setSaved(new Set());
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setAsking(false);
    }
  };

  const save = async (text: string) => {
    setSaving(text);
    setError(null);
    try {
      await onSave(text);
      setSaved((prev) => new Set([...prev, text]));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(null);
    }
  };

  return (
    <div className="bullet-reword">
      <form className="row" onSubmit={ask}>
        <input
          aria-label="How to reword (optional)"
          placeholder="Optional: how to reword, e.g. shorter, lead with the result"
          maxLength={MAX_INSTRUCTION_CHARS}
          value={instruction}
          onChange={(e) => setInstruction(e.target.value)}
        />
        <button type="submit" className="small primary" disabled={asking || busy}>
          {asking ? `Asking ${aiName}…` : suggestions ? "Reword again" : "Reword"}
        </button>
        <button type="button" className="small" onClick={onClose}>
          Close
        </button>
      </form>
      <p className="hint">
        Sends only this bullet, its facts and the job's matching terms to {aiName}. Each rewording is fact-checked; your ask
        can't add facts.
      </p>
      <ErrorNotice error={error} />
      {suggestions && suggestions.length === 0 && <p className="hint">No new wordings came back. Try again or change the ask.</p>}
      {suggestions && suggestions.length > 0 && (
        <ul className="suggestion-list">
          {suggestions.map((s) => (
            <li key={s.text} className={s.ok ? "suggestion" : "suggestion suggestion-bad"}>
              <p>
                <WordDiff before={bullet.text} after={s.text} />
              </p>
              {s.error && <p className="hint">{s.error}</p>}
              <Violations violations={s.violations} />
              {s.ok && (
                <div className="row">
                  <button type="button" className="primary" disabled={busy} onClick={() => onUse(s.text)}>
                    Use on this resume
                  </button>
                  {saved.has(s.text) ? (
                    <span className="tag tag-good">Saved to wordings</span>
                  ) : (
                    <button type="button" disabled={saving !== null} onClick={() => void save(s.text)}>
                      {saving === s.text ? "Saving…" : "Save to my wordings"}
                    </button>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
