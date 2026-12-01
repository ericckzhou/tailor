import { useState } from "react";
import { ApiError } from "../api/client";
import { api } from "../api/endpoints";
import type { BankChange, BankEntry, BulletResult, BulletsResponse } from "../api/types";
import type { BulletActions } from "./BulletEditor";
import { CustomSections, type CustomActions } from "./CustomSections";
import { EducationSection, type EducationActions } from "./EducationSection";
import { EntryCard, type EntryActions } from "./EntryCard";
import { EntryForm, type EntryKind } from "./EntryForm";
import { ErrorNotice } from "./Notice";
import { plural, Stats } from "./PageHeader";
import { SectionOrder } from "./SectionOrder";
import { SkillsSection } from "./SkillsSection";
import { useLoad } from "./useLoad";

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
    const { created_id: _created, ...result } = await guarded(change);
    bank.setData(result);
    onChanged?.();
  };

  const bulletActions: BulletActions = {
    edit: (id, text) => replaceAll((v) => api.editBulletText(id, text, v)),
    add: async (id, text) => bank.setData(replaceBullet(data, await guarded((v) => api.addWording(id, text, v)))),
    remove: async (id, variantId) =>
      bank.setData(replaceBullet(data, await guarded((v) => api.removeWording(id, variantId, v)))),
    setDefault: async (id, variantId) =>
      bank.setData(replaceBullet(data, await guarded((v) => api.setDefaultWording(id, variantId, v)))),
    retire: async (id, retired) => bank.setData(replaceBullet(data, await guarded((v) => api.retire(id, retired, v)))),
    delete: (id) => replaceAll((v) => api.deleteBullet(id, v)),
  };
  const actions: EntryActions = {
    bullets: bulletActions,
    saveDetails: (id, entry) =>
      replaceAll((v) => {
        if (entry.kind === "project") {
          const { bullets: _unused, ...heading } = entry.data;
          return api.editProject(id, heading, v);
        }
        const { bullets: _unused, ...heading } = entry.data;
        return api.editExperience(id, heading, v);
      }),
    addBullet: (id, text) => replaceAll((v) => api.addBullet(id, text, v)),
    remove: (id) => replaceAll((v) => api.removeEntry(id, v)),
  };
  const education: EducationActions = {
    add: (entry) => replaceAll((v) => api.addEducation(entry, v)),
    save: (id, entry) => replaceAll((v) => api.editEducation(id, entry, v)),
    remove: (id) => replaceAll((v) => api.removeEntry(id, v)),
  };
  const custom: CustomActions = {
    add: (title) => replaceAll((v) => api.addSection(title, v)),
    save: (id, title, entries) => replaceAll((v) => api.saveSection(id, title, entries, v)),
    remove: (id) => replaceAll((v) => api.removeSection(id, v)),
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
        <EntryCard key={entry.id} entry={entry} actions={actions} aiAvailable={aiAvailable} />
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
      <EducationSection entries={data.education} actions={education} />
      {section("Experience", "experience", experience)}
      {section("Projects", "project", projects)}
      <SkillsSection skills={data.skills} onSave={(categories) => replaceAll((v) => api.saveSkills(categories, v))} />
      <CustomSections sections={data.custom} actions={custom} />
      <SectionOrder sections={data.sections} onSave={(order) => replaceAll((v) => api.reorderSections(order, v))} />
    </section>
  );
}
