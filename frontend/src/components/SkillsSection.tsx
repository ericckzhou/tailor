import { useState } from "react";
import { errorMessage } from "../api/client";
import type { SkillCategory, SkillCategoryInput } from "../api/types";
import { Markup } from "./Markup";
import { ErrorNotice } from "./Notice";
import { splitSkills } from "./TailoredContent";

interface Draft {
  key: string;
  id: string | null;
  label: string;
  text: string;
}

let nextKey = 0;
const newKey = () => `new-${++nextKey}`;

const toDrafts = (skills: SkillCategory[]): Draft[] =>
  skills.map((c) => ({ key: c.id, id: c.id, label: c.label, text: c.items.join(", ") }));

/** The categories to save, or the first problem the server would also refuse. */
export function draftsToInput(drafts: readonly Draft[]): SkillCategoryInput[] | { error: string } {
  const categories = drafts.map((d) => ({ id: d.id, label: d.label.trim(), items: splitSkills(d.text) }));
  const unnamed = categories.findIndex((c) => !c.label);
  if (unnamed >= 0) return { error: `Category ${unnamed + 1} needs a name.` };
  const empty = categories.find((c) => c.items.length === 0);
  if (empty) return { error: `${empty.label} has no skills. Add some or remove the category.` };
  return categories;
}

function move<T>(list: readonly T[], from: number, to: number): T[] {
  const out = [...list];
  const [item] = out.splice(from, 1);
  out.splice(to, 0, item!);
  return out;
}

interface EditorProps {
  skills: SkillCategory[];
  onSave: (categories: SkillCategoryInput[]) => Promise<void>;
  onClose: () => void;
}

function SkillsEditor({ skills, onSave, onClose }: EditorProps) {
  const [drafts, setDrafts] = useState<Draft[]>(() => toDrafts(skills));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const update = (key: string, change: Partial<Draft>) =>
    setDrafts((list) => list.map((d) => (d.key === key ? { ...d, ...change } : d)));

  const submit = async () => {
    const result = draftsToInput(drafts);
    if ("error" in result) {
      setError(result.error);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onSave(result);
      onClose();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      className="card skills-editor"
      aria-label="Edit skills"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      {drafts.length === 0 && <p className="hint">No categories. Add one, or save to leave skills off your resume.</p>}
      {drafts.map((d, i) => {
        const name = d.label.trim() || `category ${i + 1}`;
        return (
          <div key={d.key} className="skill-row">
            <label>
              Category
              <input value={d.label} maxLength={60} onChange={(e) => update(d.key, { label: e.target.value })} />
            </label>
            <label>
              Skills (comma separated)
              <input value={d.text} onChange={(e) => update(d.key, { text: e.target.value })} />
            </label>
            <div className="row skill-row-actions">
              <button
                type="button"
                className="small"
                aria-label={`Move ${name} up`}
                disabled={i === 0}
                onClick={() => setDrafts((list) => move(list, i, i - 1))}
              >
                ↑
              </button>
              <button
                type="button"
                className="small"
                aria-label={`Move ${name} down`}
                disabled={i === drafts.length - 1}
                onClick={() => setDrafts((list) => move(list, i, i + 1))}
              >
                ↓
              </button>
              <button
                type="button"
                className="link"
                aria-label={`Remove ${name}`}
                onClick={() => setDrafts((list) => list.filter((x) => x.key !== d.key))}
              >
                Remove
              </button>
            </div>
          </div>
        );
      })}
      <button
        type="button"
        className="link"
        onClick={() => setDrafts((list) => [...list, { key: newKey(), id: null, label: "", text: "" }])}
      >
        + Add category
      </button>
      <p className="hint">
        Changes apply to every resume. To change skills for one application only, edit them on the Tailor page.
      </p>
      <div className="row">
        <button type="submit" className="primary small" disabled={busy}>
          {busy ? "Saving…" : "Save skills"}
        </button>
        <button type="button" className="small" disabled={busy} onClick={onClose}>
          Cancel
        </button>
      </div>
      <ErrorNotice error={error} />
    </form>
  );
}

interface Props {
  skills: SkillCategory[];
  onSave: (categories: SkillCategoryInput[]) => Promise<void>;
}

/** The resume's skills section, viewable and editable as a whole. */
export function SkillsSection({ skills, onSave }: Props) {
  const [editing, setEditing] = useState(false);
  return (
    <div className="bank-section">
      <div className="bank-section-head">
        <h3>Skills</h3>
        <button type="button" className="small" onClick={() => setEditing(true)} disabled={editing}>
          Edit skills
        </button>
      </div>
      {editing ? (
        <SkillsEditor skills={skills} onSave={onSave} onClose={() => setEditing(false)} />
      ) : skills.length === 0 ? (
        <p className="hint">No skills yet.</p>
      ) : (
        <ul className="card skills-list" aria-label="Skills">
          {skills.map((c) => (
            <li key={c.id}>
              <strong>
                <Markup text={c.label} />
              </strong>
              <span className="entry-tech">
                {c.items.map((item) => (
                  <span key={item} className="tag">
                    <Markup text={item} />
                  </span>
                ))}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
