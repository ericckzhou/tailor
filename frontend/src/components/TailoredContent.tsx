import { useState, type FormEvent } from "react";
import { errorMessage } from "../api/client";
import { api } from "../api/endpoints";
import type { Reworded, Rewordings, SkillEdits, TailoredBullet, TailorPreview, Violation } from "../api/types";
import { useAiName } from "./aiContext";
import { Markup } from "./Markup";
import { ErrorNotice } from "./Notice";
import { Violations } from "./Violations";

const MAX_WORDING_CHARS = 600;
const MAX_SKILL_CHARS = 80;
const REWORDING_ID = /^ai(-\d+)?$/; // the variant id the server gives a one-off wording

/** Saves a wording to the bullet's bank; a new wording only adds, so the latest version is safe to use. */
async function saveWording(bulletId: string, text: string): Promise<void> {
  const status = await api.profile();
  if (!status.exists) throw new Error("no profile has been imported");
  await api.addWording(bulletId, text, status.profile_version);
}

const squash = (text: string) => text.split(/\s+/).filter(Boolean).join(" ");

export function splitSkills(text: string): string[] {
  return text.split(",").map(squash).filter(Boolean);
}

interface Category {
  id: string;
  label: string;
  items: string[];
}

/** The skill categories to show: those on the page, then any the user emptied for this resume. */
export function skillCategories(preview: TailorPreview, skillEdits: SkillEdits, labels: Readonly<Record<string, string>>): Category[] {
  const shown = new Set(preview.skills.map((c) => c.id));
  const removed = Object.entries(skillEdits)
    .filter(([id, items]) => items.length === 0 && !shown.has(id))
    .map(([id]) => ({ id, label: labels[id] ?? id, items: [] }));
  return [...preview.skills, ...removed];
}

interface Drafts {
  bullets: Record<string, string>;
  skills: Record<string, string>;
}

/**
 * The user's edits after applying ``drafts``: only what differs from the page is recorded,
 * and earlier edits of bullets that are no longer on the page are kept.
 */
export function collectEdits(
  preview: TailorPreview,
  categories: Category[],
  bulletEdits: Rewordings,
  skillEdits: SkillEdits,
  drafts: Drafts,
): { bullets: Rewordings; skills: SkillEdits } | { error: string } {
  const bullets: Rewordings = { ...bulletEdits };
  for (const entry of preview.entries) {
    for (const [index, bullet] of entry.bullets.entries()) {
      const shown = bulletEdits[bullet.id] ?? bullet.text;
      const text = squash(drafts.bullets[bullet.id] ?? shown);
      const where = `${entry.title}, bullet ${index + 1}`;
      if (!text) return { error: `${where} is empty. Use the limits above to leave bullets out.` };
      if (text.length > MAX_WORDING_CHARS) return { error: `${where} is longer than ${MAX_WORDING_CHARS} characters.` };
      if (text !== squash(shown)) bullets[bullet.id] = text;
    }
  }
  const skills: SkillEdits = { ...skillEdits };
  for (const category of categories) {
    const items = splitSkills(drafts.skills[category.id] ?? category.items.join(", "));
    const long = items.find((item) => item.length > MAX_SKILL_CHARS);
    if (long) return { error: `"${long}" in ${category.label} is longer than ${MAX_SKILL_CHARS} characters.` };
    if (items.join("\n") !== category.items.join("\n")) skills[category.id] = items;
  }
  return { bullets, skills };
}

interface AiProps {
  /** The AI's rewording of this bullet, when the whole resume was reworded. */
  ai?: Reworded;
  /** True when the page shows the AI's wording for this bullet. */
  usingAi: boolean;
  onUseAi: (use: boolean) => void;
}

function SaveWordingButton({ bulletId, text, label, onSaved }: { bulletId: string; text: string; label: string; onSaved: () => Promise<void> }) {
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      await saveWording(bulletId, text);
      setSaved(true);
      await onSaved();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  if (saved) return <span className="tag tag-good">Saved to wordings</span>;
  return (
    <>
      <button type="button" onClick={save} disabled={saving}>
        {saving ? "Saving…" : label}
      </button>
      <ErrorNotice error={error} />
    </>
  );
}

function AiWording({ bulletId, ai, usingAi, onUseAi, onSaved }: AiProps & { bulletId: string; ai: Reworded; onSaved: () => Promise<void> }) {
  if (!ai.ok && ai.text === ai.original) {
    return <p className="hint ai-note">The AI left this bullet as it was.</p>;
  }
  if (!ai.ok) {
    return (
      <details className="ai-note">
        <summary className="hint">Kept your wording: the AI version didn't pass the fact-check</summary>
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
  return (
    <div className="ai-note">
      {usingAi ? (
        <p className="hint">
          Your wording: <Markup text={ai.original} />
        </p>
      ) : (
        <p className="hint">
          AI wording: <Markup text={ai.text} />
        </p>
      )}
      <div className="row">
        <button type="button" onClick={() => onUseAi(!usingAi)}>
          {usingAi ? "Use my wording" : "Use the AI wording"}
        </button>
        <SaveWordingButton bulletId={bulletId} text={ai.text} label="Save the AI wording to my wordings" onSaved={onSaved} />
      </div>
    </div>
  );
}

/** The user's own edit of a bullet: used, or refused by the fact-check. */
function EditNote({ bulletId, text, rejected, onUndo, onSaved }: {
  bulletId: string;
  text: string;
  rejected?: Violation[];
  onUndo: () => void;
  onSaved: () => Promise<void>;
}) {
  if (rejected) {
    return (
      <div className="ai-note">
        <p className="hint">
          Your edit wasn't used: it states something this bullet's facts don't support. <Markup text={text} />
        </p>
        <Violations violations={rejected} />
        <div className="row">
          <button type="button" onClick={onUndo}>
            Undo edit
          </button>
        </div>
      </div>
    );
  }
  return (
    <div className="ai-note row">
      <button type="button" onClick={onUndo}>
        Undo edit
      </button>
      <SaveWordingButton bulletId={bulletId} text={text} label="Save to my wordings" onSaved={onSaved} />
    </div>
  );
}

const CUSTOM = "";

/** Pick which of the bullet's saved wordings this resume uses; shows "Custom" while an edit or AI wording shows. */
function WordingPicker({ bullet, current, disabled, onChoose }: {
  bullet: TailoredBullet;
  current: string | null;
  disabled: boolean;
  onChoose: (variantId: string) => void;
}) {
  const wordings = bullet.wordings ?? [];
  if (wordings.length < 2) return null;
  const value = current ?? CUSTOM;
  const chosen = wordings.find((w) => w.id === value);
  return (
    <select
      className={chosen ? "status-select wording-select" : "status-select wording-select is-custom"}
      aria-label="Wording"
      title={chosen ? chosen.text.replaceAll("**", "") : undefined}
      value={value}
      disabled={disabled}
      onChange={(e) => e.target.value !== CUSTOM && e.target.value !== current && onChoose(e.target.value)}
    >
      {current === null && (
        <option value={CUSTOM} disabled>
          Custom
        </option>
      )}
      {wordings.map((w, index) => (
        <option key={w.id} value={w.id}>
          Wording {index + 1}
        </option>
      ))}
    </select>
  );
}

function BulletItem(props: AiProps & {
  bullet: TailoredBullet;
  edit?: string;
  rejected?: Violation[];
  busy: boolean;
  onUndo: () => void;
  onSaved: () => Promise<void>;
  onChooseWording: (variantId: string) => void;
}) {
  const { bullet, edit, rejected, busy, onUndo, onSaved, ai, usingAi, onUseAi, onChooseWording } = props;
  const ownWording = (edit === undefined || rejected !== undefined) && !usingAi;
  return (
    <li>
      <div className="bullet-line">
        <div className="bullet-text">
          {edit !== undefined && !rejected && <span className="tag tag-edit">Edited</span>}
          {edit === undefined && usingAi && <span className="tag tag-ai">AI</span>}
          <Markup text={bullet.text} />
        </div>
        <WordingPicker bullet={bullet} current={ownWording ? bullet.variant_id : null} disabled={busy} onChoose={onChooseWording} />
      </div>
      {edit !== undefined ? (
        <EditNote bulletId={bullet.id} text={edit} rejected={rejected} onUndo={onUndo} onSaved={onSaved} />
      ) : (
        ai && <AiWording bulletId={bullet.id} ai={ai} usingAi={usingAi} onUseAi={onUseAi} onSaved={onSaved} />
      )}
    </li>
  );
}

interface EditorProps {
  preview: TailorPreview;
  categories: Category[];
  bulletEdits: Rewordings;
  skillEdits: SkillEdits;
  onApply: (bullets: Rewordings, skills: SkillEdits) => void;
  onCancel: () => void;
}

/** Every bullet and skill category on the page, editable at once, for this resume only. */
function Editor({ preview, categories, bulletEdits, skillEdits, onApply, onCancel }: EditorProps) {
  const [drafts, setDrafts] = useState<Drafts>({ bullets: {}, skills: {} });
  const [error, setError] = useState<string | null>(null);

  const setBullet = (id: string, text: string) => setDrafts((d) => ({ ...d, bullets: { ...d.bullets, [id]: text } }));
  const setSkills = (id: string, text: string) => setDrafts((d) => ({ ...d, skills: { ...d.skills, [id]: text } }));

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const result = collectEdits(preview, categories, bulletEdits, skillEdits, drafts);
    if ("error" in result) {
      setError(result.error);
      return;
    }
    onApply(result.bullets, result.skills);
  };

  return (
    <form className="content-editor" onSubmit={submit}>
      <p className="hint">
        Changes apply to this resume only. Each bullet is still fact-checked against its facts. Use **double asterisks**
        for bold.
      </p>
      {preview.entries.map((entry) => (
        <fieldset key={entry.id}>
          <legend>
            {entry.title}
            {entry.org && <span className="muted"> · {entry.org}</span>}
          </legend>
          {entry.bullets.map((b, index) => (
            <textarea
              key={b.id}
              aria-label={`${entry.title}, bullet ${index + 1}`}
              rows={2}
              maxLength={MAX_WORDING_CHARS + 50}
              value={drafts.bullets[b.id] ?? bulletEdits[b.id] ?? b.text}
              onChange={(e) => setBullet(b.id, e.target.value)}
            />
          ))}
        </fieldset>
      ))}
      <fieldset>
        <legend>Skills</legend>
        {categories.map((c) => (
          <label key={c.id}>
            {c.label}
            <input value={drafts.skills[c.id] ?? c.items.join(", ")} onChange={(e) => setSkills(c.id, e.target.value)} />
          </label>
        ))}
        <p className="hint">Separate skills with commas. Leave a category empty to leave it off this resume.</p>
      </fieldset>
      <div className="row">
        <button type="submit" className="primary">
          Apply edits
        </button>
        <button type="button" onClick={onCancel}>
          Cancel
        </button>
      </div>
      <ErrorNotice error={error} />
    </form>
  );
}

interface Props {
  preview: TailorPreview;
  aiAvailable: boolean;
  /** True while the resume is being reworded, tailored or compiled. */
  busy: boolean;
  /** The AI's rewordings by bullet id, when the whole resume was reworded. */
  ai: ReadonlyMap<string, Reworded>;
  /** The user's own edits for this resume. */
  bulletEdits: Rewordings;
  skillEdits: SkillEdits;
  /** Labels of every skill category seen, so an emptied one can still be named. */
  skillLabels: Readonly<Record<string, string>>;
  onUseAi: (bulletId: string, use: boolean) => void;
  /** Use one of a bullet's saved wordings on this resume. */
  onChooseWording: (bulletId: string, variantId: string) => void;
  /** Ask the chosen AI to reword every bullet on the page in one request. */
  onReword: () => void;
  onApplyEdits: (bullets: Rewordings, skills: SkillEdits) => void;
  onUndoEdit: (bulletId: string) => void;
  onDiscardEdits: () => void;
  /** Called after a wording is saved to the profile, to re-tailor. */
  onSaved: () => Promise<void>;
}

export function TailoredContent(props: Props) {
  const { preview, aiAvailable, busy, ai, bulletEdits, skillEdits, skillLabels } = props;
  const [editing, setEditing] = useState(false);
  const aiName = useAiName();
  const reworded = new Set(preview.report.reworded_bullets);
  const editedSkills = new Set(preview.report.edited_skills ?? []);
  const rejected = new Map(
    preview.report.rejected_variants.filter((v) => REWORDING_ID.test(v.variant_id)).map((v) => [v.bullet_id, v.violations]),
  );
  const categories = skillCategories(preview, skillEdits, skillLabels);
  const hasEdits = Object.keys(bulletEdits).length > 0 || Object.keys(skillEdits).length > 0;

  const apply = (bullets: Rewordings, skills: SkillEdits) => {
    setEditing(false);
    const same = JSON.stringify([bullets, skills]) === JSON.stringify([bulletEdits, skillEdits]);
    if (!same) props.onApplyEdits(bullets, skills);
  };

  return (
    <div className="card">
      <div className="content-head">
        <h3>Tailored content</h3>
        {!editing && (
          <div className="row">
            {hasEdits && (
              <button type="button" className="small" disabled={busy} onClick={props.onDiscardEdits}>
                Discard my edits
              </button>
            )}
            <button
              type="button"
              className="small"
              disabled={busy || !aiAvailable}
              title={aiAvailable ? undefined : "AI is off. Choose Claude or a running local model in the top right."}
              onClick={props.onReword}
            >
              Reword for this job
            </button>
            <button type="button" className="small" disabled={busy} onClick={() => setEditing(true)}>
              Edit
            </button>
          </div>
        )}
      </div>
      {!editing && aiAvailable && (
        <p className="hint">
          Reword for this job has {aiName} reword every bullet at once (a minute or more); each wording is fact-checked, and
          bullets you edited keep your edit.
        </p>
      )}

      {editing ? (
        <Editor
          preview={preview}
          categories={categories}
          bulletEdits={bulletEdits}
          skillEdits={skillEdits}
          onApply={apply}
          onCancel={() => setEditing(false)}
        />
      ) : (
        <>
          {preview.entries.map((entry) => (
            <div key={entry.id}>
              <h4>
                {entry.title}
                {entry.org && <span className="muted"> · {entry.org}</span>}
              </h4>
              <ul className="bullets">
                {entry.bullets.map((b) => (
                  <BulletItem
                    key={b.id}
                    bullet={b}
                    edit={bulletEdits[b.id]}
                    rejected={rejected.get(b.id)}
                    busy={busy}
                    onChooseWording={(variantId) => props.onChooseWording(b.id, variantId)}
                    onUndo={() => props.onUndoEdit(b.id)}
                    onSaved={props.onSaved}
                    ai={ai.get(b.id)}
                    usingAi={reworded.has(b.id)}
                    onUseAi={(use) => props.onUseAi(b.id, use)}
                  />
                ))}
              </ul>
            </div>
          ))}
          <h4>Skills</h4>
          <ul>
            {categories.map((c) =>
              c.items.length === 0 ? (
                <li key={c.id} className="muted">
                  <span className="tag tag-edit">Edited</span>
                  <strong>{c.label}:</strong> left off this resume
                </li>
              ) : (
                <li key={c.id}>
                  {editedSkills.has(c.id) && <span className="tag tag-edit">Edited</span>}
                  <strong>{c.label}:</strong> {c.items.join(", ")}
                </li>
              ),
            )}
          </ul>
        </>
      )}
    </div>
  );
}
