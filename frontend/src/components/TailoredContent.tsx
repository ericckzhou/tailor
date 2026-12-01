import { Fragment, useState, type FormEvent } from "react";
import { errorMessage } from "../api/client";
import { api } from "../api/endpoints";
import type { Arrangement, BulletTweak, Rewordings, SkillEdits, TailoredBullet, TailorPreview, Violation } from "../api/types";
import { useAiName } from "./aiContext";
import { arrangeEntries, isEmptyArrangement, leaveOut, leftOutNow, moveItem, NO_ARRANGEMENT, putBack, type Group } from "./arrange";
import { DragHandle, LeaveOutButton, LeftOutList, useDragReorder, type DragReorder } from "./ArrangeControls";
import { RewordBar, RewordResults, useRewords, type RewordResult } from "./BulletReword";
import { Markup } from "./Markup";
import { ErrorNotice } from "./Notice";
import { ContentSection, TailoredEntries } from "./TailoredEntries";
import { Violations } from "./Violations";
import { WordDiff } from "./WordDiff";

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

/** A ticked change that works a missing posting term into a bullet. */
export interface FillOnBullet {
  term: string;
  tweak: BulletTweak;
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
          {w.default ? " (default)" : ""}
        </option>
      ))}
    </select>
  );
}

function BulletItem(props: {
  bullet: TailoredBullet;
  edit?: string;
  rejected?: Violation[];
  /** The ticked missing-term change for this bullet, if any. */
  fill: FillOnBullet | null;
  busy: boolean;
  /** Picking for rewording is offered only with the AI on. */
  selectable: boolean;
  selected: boolean;
  /** Some bullet is picked, so every check shows. */
  selecting: boolean;
  /** Pick or unpick; ``range`` picks from the last bullet clicked to this one. */
  onToggle: (range: boolean) => void;
  /** This bullet's AI rewordings, once asked for. */
  result?: RewordResult;
  onCloseResult: () => void;
  onUndo: () => void;
  onSaved: () => Promise<void>;
  onChooseWording: (variantId: string) => void;
  /** Use an AI rewording of this bullet on this resume only. */
  onReword: (text: string) => void;
  /** Dragging this bullet within its entry. */
  drag: DragReorder;
  group: Group;
  index: number;
  count: number;
  onLeaveOut: () => void;
}) {
  const { bullet, edit, rejected, fill, busy, onUndo, onSaved, onChooseWording, drag, group, index } = props;
  // The page shows the change only when no edit of the user's overrides it and it passed the fact-check.
  const filled = edit === undefined && fill !== null && bullet.text === fill.tweak.text;
  const ownWording = (edit === undefined || rejected !== undefined) && !filled;
  return (
    <li
      {...drag.item(group, index, bullet.id)}
      className={[
        "bullet-item",
        props.selectable && !busy && "is-selectable",
        props.selected && "is-selected",
        props.selecting && "is-selecting",
      ]
        .filter(Boolean)
        .join(" ")}
      onClick={(e) => {
        // The whole bullet picks it, except its own controls, its rewordings, and a drag to copy text.
        if (!props.selectable || busy) return;
        if ((e.target as HTMLElement).closest("button, select, input, textarea, a, label, .bullet-reword, .ai-note")) return;
        if (window.getSelection()?.toString()) return;
        props.onToggle(e.shiftKey);
      }}
    >
      <DragHandle label="bullet" disabled={busy} {...drag.handle(group, index, props.count, bullet.id)} />
      <LeaveOutButton label="bullet" disabled={busy} onClick={props.onLeaveOut} />
      {props.selectable && (
        <button
          type="button"
          role="checkbox"
          className="bullet-check"
          aria-checked={props.selected}
          aria-label="Select for rewording"
          disabled={busy}
          onClick={(e) => props.onToggle(e.shiftKey)}
        >
          <svg width="10" height="10" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M2.5 6.2l2.3 2.3 4.7-5" />
          </svg>
        </button>
      )}
      <div className="bullet-line">
        <div className="bullet-text">
          {edit !== undefined && !rejected && <span className="tag tag-edit">Edited</span>}
          {filled && <span className="tag tag-ai">+{fill.term}</span>}
          <Markup text={bullet.text} />
        </div>
        <WordingPicker bullet={bullet} current={ownWording ? bullet.variant_id : null} disabled={busy} onChoose={onChooseWording} />
      </div>
      {props.result && (
        <RewordResults
          bullet={bullet}
          result={props.result}
          busy={busy}
          onUse={(text) => {
            props.onCloseResult();
            props.onReword(text);
          }}
          onSave={async (text) => {
            await saveWording(bullet.id, text);
            await onSaved();
          }}
          onClose={props.onCloseResult}
        />
      )}
      {filled && (
        <p className="hint ai-note tweak-diff">
          <WordDiff before={fill.tweak.original} after={fill.tweak.text} />
        </p>
      )}
      {edit !== undefined && <EditNote bulletId={bullet.id} text={edit} rejected={rejected} onUndo={onUndo} onSaved={onSaved} />}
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

/** A category's skills, with the ones ticked to show missing terms highlighted as added. */
function SkillItems({ items, added }: { items: string[]; added?: ReadonlySet<string> }) {
  if (!added) return <>{items.join(", ")}</>;
  return (
    <>
      {items.map((item, index) => (
        <Fragment key={item}>
          {index > 0 && ", "}
          {added.has(item) ? <ins className="diff-inline">{item}</ins> : item}
        </Fragment>
      ))}
    </>
  );
}

interface Props {
  preview: TailorPreview;
  /** The job posting, for rewording a single bullet. */
  posting: string;
  aiAvailable: boolean;
  /** True while missing terms are looked for, or the resume is tailored or compiled. */
  busy: boolean;
  /** The ticked missing-term change for a bullet, if any. */
  fillOn: (bulletId: string) => FillOnBullet | null;
  /** Skill category id -> skill lines ticked to show missing terms. */
  addedSkills: ReadonlyMap<string, ReadonlySet<string>>;
  /** True when any missing-term change is ticked. */
  hasFills: boolean;
  /** True once missing terms were looked for; asking again costs another AI run. */
  filled?: boolean;
  /** The user's own edits for this resume. */
  bulletEdits: Rewordings;
  skillEdits: SkillEdits;
  /** Labels of every skill category seen, so an emptied one can still be named. */
  skillLabels: Readonly<Record<string, string>>;
  /** Use one of a bullet's saved wordings on this resume. */
  onChooseWording: (bulletId: string, variantId: string) => void;
  /** Ask the chosen AI how to show the posting's missing key terms. */
  onFillGaps: () => void;
  onApplyEdits: (bullets: Rewordings, skills: SkillEdits) => void;
  onUndoEdit: (bulletId: string) => void;
  onDiscardEdits: () => void;
  /** Called after a wording is saved to the profile, to re-tailor. */
  onSaved: () => Promise<void>;
  /** The user's own order of projects and bullets, and what they left out or kept. */
  arrangement: Arrangement;
  onArrange: (next: Arrangement) => void;
}

export function TailoredContent(props: Props) {
  const { preview, aiAvailable, busy, bulletEdits, skillEdits, skillLabels, addedSkills, arrangement, onArrange } = props;
  const [editing, setEditing] = useState(false);
  const aiName = useAiName();
  const editedSkills = new Set(preview.report.edited_skills ?? []);
  const rejected = new Map(
    preview.report.rejected_variants.filter((v) => REWORDING_ID.test(v.variant_id)).map((v) => [v.bullet_id, v.violations]),
  );
  const categories = skillCategories(preview, skillEdits, skillLabels);
  // The page as arranged: a move shows at once, before the rebuild it starts comes back.
  const entries = arrangeEntries(preview.entries, arrangement);
  const bullets = entries.flatMap((e) => e.bullets);
  const rewords = useRewords(props.posting, bullets.map((b) => b.id));
  const selecting = rewords.selected.length > 0;
  const arranged = !isEmptyArrangement(arrangement);
  const hasEdits = props.hasFills || arranged || Object.keys(bulletEdits).length > 0 || Object.keys(skillEdits).length > 0;
  const drag = useDragReorder((group, from, to) => onArrange(moveItem(arrangement, entries, group, from, to)), busy);
  const entryTitles = new Map(preview.entries.map((e) => [e.id, e.org ?? e.title]));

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
            {arranged && (
              <button type="button" className="small" disabled={busy} onClick={() => onArrange(NO_ARRANGEMENT)}>
                Reset order
              </button>
            )}
            {hasEdits && (
              <button type="button" className="small" disabled={busy} onClick={props.onDiscardEdits}>
                Undo all edits
              </button>
            )}
            <button
              type="button"
              className="small"
              disabled={busy || !aiAvailable}
              title={aiAvailable ? undefined : "AI is off. Choose Claude or a running local model in the top right."}
              onClick={props.onFillGaps}
            >
              {props.filled ? "Look again" : "Fill missing terms"}
            </button>
            <button type="button" className="small" disabled={busy} onClick={() => setEditing(true)}>
              Edit
            </button>
          </div>
        )}
      </div>
      {!editing && aiAvailable && !props.filled && (
        <p className="hint">
          Fill missing terms has {aiName} look for related experience behind each key term the page is missing, and propose a
          skill line and small bullet changes for each (a minute or more). Nothing changes until you tick it.
        </p>
      )}
      {!editing && aiAvailable && props.filled && (
        <p className="hint">
          {aiName}'s proposals are kept above, even after a reload. Look again only when you want fresh ones, say after
          editing bullets: it asks {aiName} again and clears your ticks.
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
          <p className="hint">Press and hold a bullet or project title, then drag to move it, or × to leave it out of this resume.</p>
          <TailoredEntries
            entries={entries}
            entryControls={(entry, place) => (
              <span className="entry-arrange">
                {entry.kind === "project" && (
                  <DragHandle
                    label={entry.title}
                    disabled={busy}
                    {...drag.handle({ kind: "projects" }, place.index, place.count, entry.id)}
                  />
                )}
                <LeaveOutButton label={entry.title} disabled={busy} onClick={() => onArrange(leaveOut(arrangement, entry.id))} />
              </span>
            )}
            entryAttributes={(entry, place) =>
              entry.kind === "project" ? drag.item({ kind: "projects" }, place.index, entry.id) : {}
            }
            renderBullet={(b, index, entry) => (
              <BulletItem
                key={b.id}
                drag={drag}
                group={{ kind: "bullets", entryId: entry.id }}
                index={index}
                count={entry.bullets.length}
                onLeaveOut={() => onArrange(leaveOut(arrangement, b.id))}
                bullet={b}
                edit={bulletEdits[b.id]}
                rejected={rejected.get(b.id)}
                fill={props.fillOn(b.id)}
                busy={busy}
                selectable={aiAvailable}
                selected={rewords.selected.includes(b.id)}
                selecting={selecting}
                onToggle={(range) => rewords.toggle(b.id, range)}
                result={rewords.results[b.id]}
                onCloseResult={() => rewords.close(b.id)}
                onReword={(text) => props.onApplyEdits({ ...bulletEdits, [b.id]: text }, skillEdits)}
                onChooseWording={(variantId) => props.onChooseWording(b.id, variantId)}
                onUndo={() => props.onUndoEdit(b.id)}
                onSaved={props.onSaved}
              />
            )}
          />
          <LeftOutList
            items={leftOutNow(preview.left_out ?? [], arrangement, preview.entries)}
            entryTitles={entryTitles}
            disabled={busy}
            onPutBack={(id) => onArrange(putBack(arrangement, id))}
          />
          <ContentSection label="Skills">
            <ul className="skill-lines">
              {categories.map((c) =>
                c.items.length === 0 ? (
                  <li key={c.id} className="muted">
                    <span className="tag tag-edit">Edited</span>
                    <strong>{c.label}:</strong> left off this resume
                  </li>
                ) : (
                  <li key={c.id}>
                    {editedSkills.has(c.id) && !addedSkills.has(c.id) && <span className="tag tag-edit">Edited</span>}
                    <strong>{c.label}:</strong> <SkillItems items={c.items} added={addedSkills.get(c.id)} />
                  </li>
                ),
              )}
            </ul>
          </ContentSection>
          {aiAvailable && selecting && (
            <RewordBar
              count={rewords.selected.length}
              limitHit={rewords.limitHit}
              instruction={rewords.instruction}
              busy={busy}
              onInstruction={rewords.setInstruction}
              onReword={() => void rewords.run(bullets)}
              onClear={rewords.clear}
            />
          )}
        </>
      )}
    </div>
  );
}
