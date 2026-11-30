import { useState } from "react";
import { errorMessage } from "../api/client";
import type { BulletView, Claim } from "../api/types";
import { Markup } from "./Markup";
import { ErrorNotice } from "./Notice";
import { Suggestions } from "./Suggestions";
import { Violations } from "./Violations";
import { WordingEditor } from "./WordingEditor";

export interface BulletActions {
  add: (bulletId: string, text: string) => Promise<void>;
  remove: (bulletId: string, variantId: string) => Promise<void>;
  retire: (bulletId: string, retired: boolean) => Promise<void>;
  /** Delete the bullet from the bank entirely (optional). */
  delete?: (bulletId: string) => Promise<void>;
}

function claimLabel(claim: Claim): string {
  if (claim.kind === "metric") return claim.value;
  if (claim.kind === "tech") return claim.values.join(", ");
  return claim.level;
}

interface Props {
  bullet: BulletView;
  actions: BulletActions;
  aiAvailable: boolean;
}

export function BulletCard({ bullet, actions, aiAvailable }: Props) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
    <li className={["bullet", bullet.retired && "bullet-retired", open && "bullet-open"].filter(Boolean).join(" ")}>
      <div className="bullet-head">
        <p className="bullet-text">
          <Markup text={bullet.text} />
        </p>
        <div className="row">
          <span className="tag">{bullet.variants.length} wording{bullet.variants.length === 1 ? "" : "s"}</span>
          {bullet.retired && <span className="tag">Retired</span>}
          <button type="button" className="link" onClick={() => setOpen(!open)} aria-expanded={open}>
            {open ? "Close" : "Edit wordings"}
          </button>
        </div>
      </div>
      {open && (
        <div className="bullet-body">
          <p className="hint">
            Facts this bullet may state:{" "}
            {bullet.claims.map((c) => (
              <span key={c.id} className={`tag claim claim-${c.kind}`}>
                {claimLabel(c)}
              </span>
            ))}
          </p>
          <ol className="variants">
            {bullet.variants.map((variant, index) => (
              <li key={variant.id}>
                <Markup text={variant.text} />{" "}
                {index === 0 && <span className="tag">Original</span>}
                {variant.approved ? (
                  <span className="tag tag-good">Approved{variant.approved_by ? ` by ${variant.approved_by}` : ""}</span>
                ) : (
                  <span className="tag tag-bad">Not approved</span>
                )}
                {index > 0 && (
                  <button
                    type="button"
                    className="link"
                    disabled={busy}
                    onClick={() => run(() => actions.remove(bullet.id, variant.id))}
                  >
                    Remove
                  </button>
                )}
                <Violations violations={variant.violations} />
              </li>
            ))}
          </ol>
          <WordingEditor bulletId={bullet.id} onAdd={(text) => actions.add(bullet.id, text)} />
          <Suggestions
            bulletId={bullet.id}
            posting={null}
            aiAvailable={aiAvailable}
            onAdd={(text) => actions.add(bullet.id, text)}
          />
          <div className="row" style={{ borderTop: "1px solid var(--line)", paddingTop: 14 }}>
            <button type="button" className="small" disabled={busy} onClick={() => run(() => actions.retire(bullet.id, !bullet.retired))}>
              {bullet.retired ? "Bring back" : "Retire bullet"}
            </button>
            {actions.delete && (
              <button
                type="button"
                className="small danger"
                disabled={busy}
                onClick={() => run(() => actions.delete!(bullet.id))}
              >
                Delete bullet
              </button>
            )}
            <span className="hint">Retired bullets are kept but never printed.</span>
          </div>
          <ErrorNotice error={error} />
        </div>
      )}
    </li>
  );
}
