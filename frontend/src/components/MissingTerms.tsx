import { useState } from "react";
import type { GapsResponse, TermFill } from "../api/types";
import { Dropdown } from "./Dropdown";
import { bulletKey, canOwn, ownCategory, ownKey, skillKey } from "./termFills";
import { Violations } from "./Violations";
import { WordDiff } from "./WordDiff";

interface Props {
  gaps: GapsResponse;
  ticked: ReadonlySet<string>;
  /** Bullet id -> where it sits on the page, e.g. "Widget Co, bullet 1", or sat when last on it.
   * A bullet off the page can still be ticked: the change names the term, which may bring it back. */
  where: ReadonlyMap<string, string>;
  /** The page's skill categories, where the user may list a term the AI couldn't back up. */
  categories: readonly { id: string; label: string }[];
  busy: boolean;
  onToggle: (key: string, on: boolean, bulletId?: string) => void;
}

/** "I have this": list the term under a category the user picks, on their word alone. */
function OwnClaim({ fill, ticked, categories, busy, onToggle }: Omit<Props, "gaps" | "where"> & { fill: TermFill }) {
  const chosen = ownCategory(ticked, fill.term);
  const suggested = fill.skill && categories.some((c) => c.id === fill.skill?.category_id) ? fill.skill.category_id : categories[0]?.id;
  const [picked, setPicked] = useState(suggested ?? "");
  if (categories.length === 0) return null;
  const category = chosen ?? picked;
  const item = fill.skill?.item ?? fill.term;
  return (
    <div className="term-own">
      <label className="check">
        <input
          type="checkbox"
          checked={chosen !== null}
          disabled={busy}
          onChange={(e) => onToggle(ownKey(fill.term, category), e.target.checked)}
        />{" "}
        I have this: add <ins className="diff-inline">{item}</ins> to
      </label>
      <Dropdown
        value={category}
        options={categories.map((c) => ({ value: c.id, label: c.label }))}
        disabled={busy}
        aria-label={`Skill category for ${fill.term}`}
        onChange={(next) => {
          setPicked(next);
          if (chosen !== null) onToggle(ownKey(fill.term, next), true);
        }}
      />
    </div>
  );
}

function Fill({ fill, ticked, where, categories, busy, onToggle }: Omit<Props, "gaps"> & { fill: TermFill }) {
  const tweaks = fill.bullets.filter((b) => b.ok);
  const failed = fill.bullets.filter((b) => !b.ok);
  return (
    <li className="term-fill">
      <div className="term-head">
        <strong>{fill.term}</strong>
        <span className="tag">{fill.required ? "Required" : "Nice to have"}</span>
        {!fill.supported && <span className="tag tag-muted">Not added</span>}
      </div>
      {fill.reason && <p className="hint">{fill.reason}</p>}
      {fill.supported && (
        <>
          {fill.skill && (
            <label className="check">
              <input
                type="checkbox"
                checked={ticked.has(skillKey(fill.term))}
                disabled={busy}
                onChange={(e) => onToggle(skillKey(fill.term), e.target.checked)}
              />{" "}
              Add <ins className="diff-inline">{fill.skill.item}</ins> to {fill.skill.category_label}
            </label>
          )}
          {tweaks.map((t) => {
            const key = bulletKey(fill.term, t.bullet_id);
            const place = where.get(t.bullet_id);
            return (
              <div key={t.bullet_id} className="term-tweak">
                <label className="check">
                  <input
                    type="checkbox"
                    checked={ticked.has(key)}
                    disabled={busy}
                    onChange={(e) => onToggle(key, e.target.checked, t.bullet_id)}
                  />{" "}
                  Update {place ?? "a bullet not on the page now"}
                </label>
                <p className="tweak-diff">
                  <WordDiff before={t.original} after={t.text} />
                </p>
              </div>
            );
          })}
          {!fill.skill && tweaks.length === 0 && (
            <p className="hint">Nothing to add automatically here; use Edit to work it in yourself.</p>
          )}
          {failed.length > 0 && (
            <details>
              <summary className="hint">
                {failed.length === 1 ? "1 bullet change was" : `${failed.length} bullet changes were`} dropped by the fact-check
              </summary>
              {failed.map((t) => (
                <div key={t.bullet_id} className="term-tweak">
                  <p className="tweak-diff">
                    <WordDiff before={t.original} after={t.text} />
                  </p>
                  {t.error && <p className="hint">{t.error}</p>}
                  <Violations violations={t.violations} />
                </div>
              ))}
            </details>
          )}
        </>
      )}
      {canOwn(fill) && <OwnClaim fill={fill} ticked={ticked} categories={categories} busy={busy} onToggle={onToggle} />}
    </li>
  );
}

/** The posting's missing key terms, each with what the AI proposes to show it; the user ticks what's true. */
export function MissingTerms({ gaps, ...rest }: Props) {
  if (gaps.terms.length === 0) {
    return (
      <div className="card">
        <h3>Missing key terms</h3>
        <p className="hint">Every key term in the posting is already on the page.</p>
      </div>
    );
  }
  const supported = gaps.terms.filter((t) => t.supported);
  const ordered = [...supported, ...gaps.terms.filter((t) => !t.supported)];
  return (
    <div className="card missing-terms">
      <h3>Missing key terms</h3>
      <p className="hint">
        {gaps.model} found related experience for {supported.length} of {gaps.terms.length} missing terms. Tick only what's
        true of you, such as a course you took: each change applies to this resume only. <del>Struck red</del> is removed, <ins>green</ins> is added.
      </p>
      <ul className="term-fills">
        {ordered.map((fill) => (
          <Fill key={fill.term} fill={fill} {...rest} />
        ))}
      </ul>
    </div>
  );
}
