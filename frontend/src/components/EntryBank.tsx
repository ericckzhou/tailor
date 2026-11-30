import { useState } from "react";
import { ApiError, errorMessage } from "../api/client";
import { api } from "../api/endpoints";
import type { BankChange, BankEntry, BulletResult, BulletsResponse, DateRange } from "../api/types";
import { BulletCard, type BulletActions } from "./BulletCard";
import { EntryForm, type EntryKind } from "./EntryForm";
import { Markup } from "./Markup";
import { ErrorNotice } from "./Notice";
import { plural, Stats } from "./PageHeader";
import { SkillsSection } from "./SkillsSection";
import { useLoad } from "./useLoad";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function month(value: string): string {
  if (value === "present") return "Present";
  const [year, m] = value.split("-");
  return `${MONTHS[Number(m) - 1] ?? m} ${year}`;
}

export function formatDates(dates: DateRange): string {
  return `${month(dates.start)} – ${month(dates.end)}`;
}

export function replaceBullet(data: BulletsResponse, result: BulletResult): BulletsResponse {
  return {
    ...data,
    profile_version: result.profile_version,
    entries: data.entries.map((entry) => ({
      ...entry,
      bullets: entry.bullets.map((b) => (b.id === result.bullet.id ? result.bullet : b)),
    })),
  };
}

const CONFLICT = "The profile changed elsewhere and has been reloaded. Please try again.";

interface EntryProps {
  entry: BankEntry;
  actions: BulletActions;
  aiAvailable: boolean;
  onAddBullet: (entryId: string, text: string) => Promise<void>;
  onRemove: (entryId: string) => Promise<void>;
}

function EntryCard({ entry, actions, aiAvailable, onAddBullet, onRemove }: EntryProps) {
  const [draft, setDraft] = useState("");
  const [adding, setAdding] = useState(false);
  const [confirming, setConfirming] = useState(false);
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

  const live = entry.bullets.filter((b) => !b.retired).length;
  return (
    <article className="card bank-entry" aria-label={entry.title}>
      <div className="entry-head">
        <div>
          <h3>
            <Markup text={entry.title} />
          </h3>
          <p className="entry-meta">
            {entry.org && <span className="entry-org">{entry.org}</span>}
            {entry.location && <span>{entry.location}</span>}
            <span>{formatDates(entry.dates)}</span>
            {entry.url && (
              <a href={entry.url} target="_blank" rel="noreferrer noopener">
                link
              </a>
            )}
          </p>
          {entry.tech.length > 0 && (
            <p className="entry-tech">
              {entry.tech.map((t) => (
                <span key={t} className="tag">
                  {t}
                </span>
              ))}
            </p>
          )}
        </div>
        <div className="row entry-actions">
          <span className="tag">
            {live} {plural(live, "bullet")}
          </span>
          {confirming ? (
            <>
              <span className="hint">Remove this {entry.kind} and its bullets?</span>
              <button type="button" className="small danger" disabled={busy} onClick={() => run(() => onRemove(entry.id))}>
                Remove
              </button>
              <button type="button" className="small" disabled={busy} onClick={() => setConfirming(false)}>
                Keep
              </button>
            </>
          ) : (
            <button type="button" className="link" onClick={() => setConfirming(true)}>
              Remove {entry.kind}
            </button>
          )}
        </div>
      </div>
      {entry.bullets.length > 0 ? (
        <ul className="bullets">
          {entry.bullets.map((bullet) => (
            <BulletCard key={bullet.id} bullet={bullet} actions={actions} aiAvailable={aiAvailable} />
          ))}
        </ul>
      ) : (
        <p className="hint">No bullets yet.</p>
      )}
      {adding ? (
        <form
          className="add-bullet"
          onSubmit={(e) => {
            e.preventDefault();
            void run(async () => {
              await onAddBullet(entry.id, draft);
              setDraft("");
              setAdding(false);
            });
          }}
        >
          <textarea
            aria-label={`New bullet for ${entry.title}`}
            rows={2}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Describe what you did, with real numbers and tools."
          />
          <div className="row">
            <button type="submit" className="primary small" disabled={busy || !draft.trim()}>
              Add bullet
            </button>
            <button type="button" className="small" disabled={busy} onClick={() => setAdding(false)}>
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <button type="button" className="link add-bullet-toggle" onClick={() => setAdding(true)}>
          + Add bullet
        </button>
      )}
      <ErrorNotice error={error} />
    </article>
  );
}

interface Props {
  aiAvailable: boolean;
  /** Called after the bank changes, so counts elsewhere can refresh. */
  onChanged?: () => void;
}

/** The experience, project and skills bank: everything tailoring can choose from. */
export function EntryBank({ aiAvailable, onChanged }: Props) {
  const bank = useLoad(api.bullets);
  const [form, setForm] = useState<EntryKind | null>(null);

  if (bank.loading && !bank.data) return <p className="loading">Loading…</p>;
  if (!bank.data) return bank.error?.includes("no profile") ? null : <ErrorNotice error={bank.error} />;
  const data = bank.data;

  /** Run a change against the current version; on a conflict, reload and re-throw. */
  const guarded = async <T,>(change: (version: string) => Promise<T>): Promise<T> => {
    try {
      return await change(data.profile_version);
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        await bank.reload();
        throw new ApiError(409, CONFLICT);
      }
      throw err;
    }
  };
  const replaceAll = async (change: (version: string) => Promise<BankChange>) => {
    const result = await guarded(change);
    bank.setData({ profile_version: result.profile_version, entries: result.entries, skills: result.skills });
    onChanged?.();
  };

  const actions: BulletActions = {
    add: async (id, text) => bank.setData(replaceBullet(data, await guarded((v) => api.addWording(id, text, v)))),
    remove: async (id, variantId) =>
      bank.setData(replaceBullet(data, await guarded((v) => api.removeWording(id, variantId, v)))),
    retire: async (id, retired) => bank.setData(replaceBullet(data, await guarded((v) => api.retire(id, retired, v)))),
    delete: (id) => replaceAll((v) => api.deleteBullet(id, v)),
  };

  const experience = data.entries.filter((e) => e.kind === "experience");
  const projects = data.entries.filter((e) => e.kind === "project");
  const bullets = data.entries.flatMap((e) => e.bullets);
  const wordings = bullets.reduce((sum, b) => sum + b.variants.length, 0);

  const section = (title: string, kind: EntryKind, entries: BankEntry[]) => (
    <div className="bank-section">
      <div className="bank-section-head">
        <h3>{title}</h3>
        <button type="button" className="small" onClick={() => setForm(kind)} disabled={form === kind}>
          + Add {kind === "project" ? "project" : "experience"}
        </button>
      </div>
      {form === kind && (
        <EntryForm
          kind={kind}
          onCancel={() => setForm(null)}
          onSubmit={async (entry) => {
            await replaceAll((v) =>
              entry.kind === "project" ? api.addProject(entry.data, v) : api.addExperience(entry.data, v),
            );
            setForm(null);
          }}
        />
      )}
      {entries.length === 0 && form !== kind && <p className="hint">Nothing here yet.</p>}
      {entries.map((entry) => (
        <EntryCard
          key={entry.id}
          entry={entry}
          actions={actions}
          aiAvailable={aiAvailable}
          onAddBullet={(id, text) => replaceAll((v) => api.addBullet(id, text, v))}
          onRemove={(id) => replaceAll((v) => api.removeEntry(id, v))}
        />
      ))}
    </div>
  );

  return (
    <section className="bank" aria-label="Experience, project and skills bank">
      <div className="bank-head">
        <div>
          <h2>Experience, project &amp; skills bank</h2>
          <p className="lead">
            Everything you've done, with every approved wording. For each posting, tailoring picks the most relevant
            entries, bullets and wordings from here, puts matching skills first, then trims to fit one page. Add
            more than fits; only the best matches are printed.
          </p>
        </div>
        <Stats
          items={[
            [experience.length, plural(experience.length, "job")],
            [projects.length, plural(projects.length, "project")],
            [bullets.length, plural(bullets.length, "bullet")],
            [wordings, plural(wordings, "wording")],
            [data.skills.length, plural(data.skills.length, "skill group")],
          ]}
        />
      </div>
      <ErrorNotice error={bank.error} />
      {section("Experience", "experience", experience)}
      {section("Projects", "project", projects)}
      <SkillsSection skills={data.skills} onSave={(categories) => replaceAll((v) => api.saveSkills(categories, v))} />
    </section>
  );
}
