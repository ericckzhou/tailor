import { useState } from "react";
import { errorMessage } from "../api/client";
import { api } from "../api/endpoints";
import type { Reworded, TailoredBullet, TailorPreview } from "../api/types";
import { Markup } from "./Markup";
import { ErrorNotice } from "./Notice";
import { Suggestions } from "./Suggestions";
import { Violations } from "./Violations";

/** Saves a wording to the bullet's bank; a new wording only adds, so the latest version is safe to use. */
async function saveWording(bulletId: string, text: string): Promise<void> {
  const status = await api.profile();
  if (!status.exists) throw new Error("no profile has been imported");
  await api.addWording(bulletId, text, status.profile_version);
}

interface AiProps {
  /** Claude's rewording of this bullet, when the whole resume was reworded. */
  ai?: Reworded;
  /** True when the page shows Claude's wording for this bullet. */
  usingAi: boolean;
  onUseAi: (use: boolean) => void;
}

function ClaudeWording({ bulletId, ai, usingAi, onUseAi, onSaved }: AiProps & { bulletId: string; ai: Reworded; onSaved: () => Promise<void> }) {
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!ai.ok && ai.text === ai.original) {
    return <p className="hint ai-note">Claude left this bullet as it was.</p>;
  }
  if (!ai.ok) {
    return (
      <details className="ai-note">
        <summary className="hint">Kept your wording: Claude's version didn't pass the fact-check</summary>
        {ai.text !== ai.original && (
          <p className="muted">
            <Markup text={ai.text} />
          </p>
        )}
        {ai.error && <p className="hint">{ai.error}</p>}
        <Violations violations={ai.violations} />
      </details>
    );
  }

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      await saveWording(bulletId, ai.text);
      setSaved(true);
      await onSaved();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="ai-note">
      {usingAi ? (
        <p className="hint">
          Your wording: <Markup text={ai.original} />
        </p>
      ) : (
        <p className="hint">
          Claude's wording: <Markup text={ai.text} />
        </p>
      )}
      <div className="row">
        <button type="button" onClick={() => onUseAi(!usingAi)}>
          {usingAi ? "Use my wording" : "Use Claude's wording"}
        </button>
        {saved ? (
          <span className="tag tag-good">Saved to wordings</span>
        ) : (
          <button type="button" onClick={save} disabled={saving}>
            {saving ? "Saving…" : "Save Claude's wording to my wordings"}
          </button>
        )}
      </div>
      <ErrorNotice error={error} />
    </div>
  );
}

function TailoredBulletItem(props: AiProps & {
  bullet: TailoredBullet;
  posting: string;
  aiAvailable: boolean;
  onAdded: () => Promise<void>;
}) {
  const { bullet, posting, aiAvailable, onAdded, ai, usingAi, onUseAi } = props;
  const [open, setOpen] = useState(false);
  const add = async (text: string) => {
    await saveWording(bullet.id, text);
    await onAdded();
  };
  return (
    <li>
      {usingAi && <span className="tag tag-ai">Claude</span>}
      <Markup text={bullet.text} />{" "}
      <button type="button" className="link" onClick={() => setOpen(!open)} aria-expanded={open}>
        {open ? "Close" : "Reword for this job"}
      </button>
      {ai && <ClaudeWording bulletId={bullet.id} ai={ai} usingAi={usingAi} onUseAi={onUseAi} onSaved={onAdded} />}
      {open && <Suggestions bulletId={bullet.id} posting={posting} aiAvailable={aiAvailable} onAdd={add} />}
    </li>
  );
}

interface Props {
  preview: TailorPreview;
  posting: string;
  aiAvailable: boolean;
  /** Claude's rewordings by bullet id, when the whole resume was reworded. */
  ai: ReadonlyMap<string, Reworded>;
  onUseAi: (bulletId: string, use: boolean) => void;
  /** Called after a wording is saved to the profile, to re-tailor. */
  onAdded: () => Promise<void>;
}

export function TailoredContent({ preview, posting, aiAvailable, ai, onUseAi, onAdded }: Props) {
  const reworded = new Set(preview.report.reworded_bullets);
  return (
    <div className="card">
      <h3>Tailored content</h3>
      {preview.entries.map((entry) => (
        <div key={entry.id}>
          <h4>
            {entry.title}
            {entry.org && <span className="muted"> · {entry.org}</span>}
          </h4>
          <ul className="bullets">
            {entry.bullets.map((b) => (
              <TailoredBulletItem
                key={b.id}
                bullet={b}
                posting={posting}
                aiAvailable={aiAvailable}
                onAdded={onAdded}
                ai={ai.get(b.id)}
                usingAi={reworded.has(b.id)}
                onUseAi={(use) => onUseAi(b.id, use)}
              />
            ))}
          </ul>
        </div>
      ))}
      <h4>Skills</h4>
      <ul>
        {preview.skills.map((c) => (
          <li key={c.id}>
            <strong>{c.label}:</strong> {c.items.join(", ")}
          </li>
        ))}
      </ul>
    </div>
  );
}
