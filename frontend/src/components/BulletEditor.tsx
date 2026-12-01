import { useEffect, useState } from "react";
import { errorMessage } from "../api/client";
import type { BulletView, Claim } from "../api/types";
import { DeleteIcon } from "./DeleteIcon";
import { Markup } from "./Markup";
import { ErrorNotice } from "./Notice";
import { Suggestions } from "./Suggestions";
import { Violations } from "./Violations";
import { WordingEditor } from "./WordingEditor";

export interface BulletActions {
  /** Rewrite the bullet's original wording; its facts are re-derived from the new text. */
  edit: (bulletId: string, text: string) => Promise<void>;
  add: (bulletId: string, text: string) => Promise<void>;
  remove: (bulletId: string, variantId: string) => Promise<void>;
  retire: (bulletId: string, retired: boolean) => Promise<void>;
  delete: (bulletId: string) => Promise<void>;
}

function claimLabel(claim: Claim): string {
  if (claim.kind === "metric") return claim.value;
  if (claim.kind === "tech") return claim.values.join(", ");
  return claim.level;
}

interface Props {
  bullet: BulletView;
  /** 1-based position, to name the bullet's controls. */
  position: number;
  actions: BulletActions;
  aiAvailable: boolean;
}

/** One bullet while its entry is being edited: its text, other wordings, retire and delete. */
export function BulletEditor({ bullet, position, actions, aiAvailable }: Props) {
  const [draft, setDraft] = useState(bullet.text);
  const [wordingsOpen, setWordingsOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => setDraft(bullet.text), [bullet.text]);
  const name = `bullet ${position}`;
  const dirty = draft.trim() !== bullet.text;
  const alternates = bullet.variants.length - 1;

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <li className={["bullet", "bullet-edit", bullet.retired && "bullet-retired"].filter(Boolean).join(" ")}>
      <div className="bullet-edit-main">
        <textarea
          aria-label={`Text of ${name}`}
          rows={2}
          value={draft}
          disabled={busy}
          onChange={(e) => setDraft(e.target.value)}
        />
        {confirming ? (
          <span className="row delete-confirm">
            <button type="button" className="small danger" disabled={busy} onClick={() => run(() => actions.delete(bullet.id))}>
              Delete
            </button>
            <button type="button" className="small" disabled={busy} onClick={() => setConfirming(false)}>
              Keep
            </button>
          </span>
        ) : (
          <button
            type="button"
            className="icon-delete"
            aria-label={`Delete ${name}`}
            title="Delete bullet"
            disabled={busy}
            onClick={() => setConfirming(true)}
          >
            <DeleteIcon />
          </button>
        )}
      </div>
      <div className="row bullet-edit-actions">
        {dirty && (
          <>
            <button type="button" className="small primary" disabled={busy} onClick={() => run(() => actions.edit(bullet.id, draft))}>
              Save text
            </button>
            <button type="button" className="small" disabled={busy} onClick={() => setDraft(bullet.text)}>
              Revert
            </button>
          </>
        )}
        <button type="button" className="link" aria-expanded={wordingsOpen} onClick={() => setWordingsOpen(!wordingsOpen)}>
          {alternates > 0 ? `Other wordings (${alternates})` : "Other wordings"}
        </button>
        <button type="button" className="link" disabled={busy} onClick={() => run(() => actions.retire(bullet.id, !bullet.retired))}>
          {bullet.retired ? "Bring back" : "Retire"}
        </button>
        {bullet.retired && <span className="tag">Retired · never printed</span>}
      </div>
      {wordingsOpen && (
        <div className="bullet-body">
          <p className="hint">
            Facts this bullet may state:{" "}
            {bullet.claims.map((c) => (
              <span key={c.id} className={`tag claim claim-${c.kind}`}>
                {claimLabel(c)}
              </span>
            ))}
          </p>
          {alternates > 0 && (
            <ol className="variants">
              {bullet.variants.slice(1).map((variant) => (
                <li key={variant.id}>
                  <Markup text={variant.text} />{" "}
                  {variant.approved ? (
                    <span className="tag tag-good">Approved{variant.approved_by ? ` by ${variant.approved_by}` : ""}</span>
                  ) : (
                    <span className="tag tag-bad">Not approved</span>
                  )}
                  <button
                    type="button"
                    className="link"
                    disabled={busy}
                    onClick={() => run(() => actions.remove(bullet.id, variant.id))}
                  >
                    Remove
                  </button>
                  <Violations violations={variant.violations} />
                </li>
              ))}
            </ol>
          )}
          <WordingEditor bulletId={bullet.id} onAdd={(text) => actions.add(bullet.id, text)} />
          <Suggestions bulletId={bullet.id} posting={null} aiAvailable={aiAvailable} onAdd={(text) => actions.add(bullet.id, text)} />
        </div>
      )}
      <ErrorNotice error={error} />
    </li>
  );
}
