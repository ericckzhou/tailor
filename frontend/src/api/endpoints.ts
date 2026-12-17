import { getJson, postForResponse, postJson, putJson } from "./client";
import type {
  ApplicationAttempt,
  StatusSuggestion,
  AnswerBank,
  AnswersResponse,
  CapturedPosting,
  ExtensionStatus,
  AiProviderId,
  ApplicationEvent,
  ApplicationRecord,
  ApplicationStatus,
  BankChange,
  CalendarEvent,
  CustomEntryInput,
  EducationInput,
  EventInput,
  BulletResult,
  BulletsResponse,
  CheckResult,
  CoverLetter,
  EarlierApplication,
  ExperienceHeading,
  FetchedPosting,
  GapsResponse,
  ImportCheck,
  ImportDraft,
  ImportExtract,
  ImportPreview,
  LetterDraft,
  NewApplication,
  NewExperience,
  NewProject,
  ParagraphCheck,
  PdfPreview,
  QueueInput,
  QueueItem,
  QueueSummary,
  Preferences,
  ProjectHeading,
  ProfileStatus,
  ResumeEdits,
  SkillCategoryInput,
  RewriteStatus,
  SuggestResponse,
  TailorOptions,
  TailorPreview,
} from "./types";

const bullet = (id: string) => `/api/profile/bullets/${encodeURIComponent(id)}`;
const entryPath = (id: string) => `/api/profile/entries/${encodeURIComponent(id)}`;

const NO_EDITS: ResumeEdits = { rewordings: {}, skills: {} };

/** Adds the one-off ``rewordings``, ``skills``, ``wordings``, ``terms`` and ``arrangement`` to a request body, each only when there are any. */
export function withEdits<T extends object>(body: T, edits: Partial<ResumeEdits> = {}): T & Partial<ResumeEdits> {
  const out: T & Partial<ResumeEdits> = { ...body };
  if (edits.rewordings && Object.keys(edits.rewordings).length > 0) out.rewordings = edits.rewordings;
  if (edits.skills && Object.keys(edits.skills).length > 0) out.skills = edits.skills;
  if (edits.wordings && Object.keys(edits.wordings).length > 0) out.wordings = edits.wordings;
  if (edits.terms && Object.keys(edits.terms).length > 0) out.terms = edits.terms;
  const a = edits.arrangement;
  if (a && (a.projects.length || Object.keys(a.bullets).length || a.hidden.length || a.kept.length)) out.arrangement = a;
  return out;
}

/** Where to ask for applications already made for a job; blank fields are left out. */
export function earlierPath(job: { company: string; role: string; url: string }): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(job)) if (value.trim()) params.set(key, value.trim());
  return `/api/applications/earlier?${params}`;
}

export const api = {
  profile: () => getJson<ProfileStatus>("/api/profile"),
  previewImport: (tex: string) => postJson<ImportPreview>("/api/profile/import/preview", { tex }),
  importProfile: (tex: string, overwrite: boolean) =>
    postJson<ImportPreview & { profile_version: string }>("/api/profile/import", { tex, overwrite }),
  extractImport: (tex: string) =>
    postJson<ImportExtract>("/api/profile/import/extract", { tex, send_to_anthropic: true }),
  checkImport: (body: { tex: string; draft: ImportDraft; excluded: string[]; accepted: string[] }) =>
    postJson<ImportCheck>("/api/profile/import/check", body),
  approveImport: (body: {
    tex: string;
    original_draft: ImportDraft;
    draft: ImportDraft;
    excluded: string[];
    accepted: string[];
    token: string;
    expected_version: string | null;
    replacing: boolean;
  }) => postJson<{ profile_version: string }>("/api/profile/import/approve", body),

  bullets: () => getJson<BulletsResponse>("/api/profile/bullets"),
  checkWording: (bulletId: string, text: string) => postJson<CheckResult>(`${bullet(bulletId)}/variants/check`, { text }),
  addWording: (bulletId: string, text: string, version: string) =>
    postJson<BulletResult & { variant_id: string }>(`${bullet(bulletId)}/variants`, { text, profile_version: version }),
  removeWording: (bulletId: string, variantId: string, version: string) =>
    postJson<BulletResult>(`${bullet(bulletId)}/variants/${encodeURIComponent(variantId)}/remove`, {
      profile_version: version,
    }),
  setDefaultWording: (bulletId: string, variantId: string | null, version: string) =>
    postJson<BulletResult>(`${bullet(bulletId)}/preferred`, { variant_id: variantId, profile_version: version }),
  retire: (bulletId: string, retired: boolean, version: string) =>
    postJson<BulletResult>(`${bullet(bulletId)}/retire`, { retired, profile_version: version }),
  deleteBullet: (bulletId: string, version: string) =>
    postJson<BankChange>(`${bullet(bulletId)}/remove`, { profile_version: version }),

  addExperience: (entry: NewExperience, version: string) =>
    postJson<BankChange>("/api/profile/entries/experience", { ...entry, profile_version: version }),
  addProject: (entry: NewProject, version: string) =>
    postJson<BankChange>("/api/profile/entries/projects", { ...entry, profile_version: version }),
  addBullet: (entryId: string, text: string, version: string) =>
    postJson<BankChange>(`${entryPath(entryId)}/bullets`, { text, profile_version: version }),
  removeEntry: (entryId: string, version: string) =>
    postJson<BankChange>(`${entryPath(entryId)}/remove`, { profile_version: version }),
  editExperience: (entryId: string, entry: ExperienceHeading, version: string) =>
    putJson<BankChange>(`/api/profile/entries/experience/${encodeURIComponent(entryId)}`, {
      ...entry,
      profile_version: version,
    }),
  editProject: (entryId: string, entry: ProjectHeading, version: string) =>
    putJson<BankChange>(`/api/profile/entries/projects/${encodeURIComponent(entryId)}`, {
      ...entry,
      profile_version: version,
    }),
  editBulletText: (bulletId: string, text: string, version: string) =>
    putJson<BankChange>(`${bullet(bulletId)}/text`, { text, profile_version: version }),
  saveSkills: (categories: SkillCategoryInput[], version: string) =>
    putJson<BankChange>("/api/profile/skills", { categories, profile_version: version }),
  addEducation: (entry: EducationInput, version: string) =>
    postJson<BankChange>("/api/profile/entries/education", { ...entry, profile_version: version }),
  editEducation: (entryId: string, entry: EducationInput, version: string) =>
    putJson<BankChange>(`/api/profile/entries/education/${encodeURIComponent(entryId)}`, {
      ...entry,
      profile_version: version,
    }),
  addSection: (title: string, version: string) =>
    postJson<BankChange>("/api/profile/sections/custom", { title, profile_version: version }),
  saveSection: (sectionId: string, title: string, entries: CustomEntryInput[], version: string) =>
    putJson<BankChange>(`/api/profile/sections/custom/${encodeURIComponent(sectionId)}`, {
      title,
      entries,
      profile_version: version,
    }),
  removeSection: (sectionId: string, version: string) =>
    postJson<BankChange>(`/api/profile/sections/custom/${encodeURIComponent(sectionId)}/remove`, {
      profile_version: version,
    }),
  reorderSections: (order: string[], version: string) =>
    putJson<BankChange>("/api/profile/sections/order", { order, profile_version: version }),

  rewriteStatus: () => getJson<RewriteStatus>("/api/rewrite/status"),
  setAiProvider: (provider: AiProviderId) => putJson<RewriteStatus>("/api/rewrite/provider", { provider }),
  /** Pick the model ``provider`` uses; null goes back to its default (TAILOR_AI_MODEL). */
  setAiModel: (provider: AiProviderId, model: string | null) =>
    putJson<RewriteStatus>("/api/rewrite/model", { provider, model }),
  /** Fact-checked rewordings of one bullet, starting from ``variantId`` and following ``instruction`` within the rules. */
  suggest: (
    bulletId: string,
    posting: string | null,
    count = 3,
    { variantId, instruction }: { variantId?: string; instruction?: string } = {},
  ) =>
    postJson<SuggestResponse>("/api/rewrite/suggest", {
      bullet_id: bulletId,
      posting,
      count,
      ...(variantId ? { variant_id: variantId } : {}),
      ...(instruction ? { instruction } : {}),
    }),

  /** How the chosen AI would show each posting term missing from the page as tailored with ``edits``. */
  fillGaps: (posting: string, options: TailorOptions, edits: ResumeEdits = NO_EDITS) =>
    postJson<GapsResponse>("/api/rewrite/gaps", withEdits({ posting, options }, edits)),

  earlierApplications: (job: { company: string; role: string; url: string }) =>
    getJson<{ applications: EarlierApplication[] }>(earlierPath(job)),
  /** The posting at ``url`` as text; a link that can't be read fails with the reason. */
  fetchPosting: (url: string) => postJson<FetchedPosting>("/api/tailor/fetch-posting", { url }),
  tailorPreview: (posting: string, options: TailorOptions, edits: ResumeEdits = NO_EDITS) =>
    postJson<TailorPreview>("/api/tailor/preview", withEdits({ posting, options }, edits)),
  tailorPdf: async (
    posting: string,
    options: TailorOptions,
    fitOnePage: boolean,
    edits: ResumeEdits = NO_EDITS,
  ): Promise<PdfPreview> => {
    const body = withEdits({ posting, options, fit_one_page: fitOnePage }, edits);
    const response = await postForResponse("/api/tailor/pdf", body);
    return {
      blob: await response.blob(),
      pages: Number(response.headers.get("x-tailor-pages") ?? "0"),
      fits: response.headers.get("x-tailor-fits") === "true",
      options: JSON.parse(response.headers.get("x-tailor-options") ?? "{}") as TailorOptions,
    };
  },

  applications: () => getJson<{ applications: ApplicationRecord[] }>("/api/applications"),
  setApplicationStatus: (id: string, status: ApplicationStatus) =>
    putJson<ApplicationRecord>(`/api/applications/${encodeURIComponent(id)}/status`, { status }),
  removeApplication: (id: string) =>
    postJson<{ removed: string }>(`/api/applications/${encodeURIComponent(id)}/remove`, {}),
  /** Undo a delete; the restored record has a new id if the old one has been taken again. */
  restoreApplication: (id: string) =>
    postJson<ApplicationRecord>(`/api/applications/${encodeURIComponent(id)}/restore`, {}),
  /** Status changes pal found in the user's mail, waiting for Accept or Dismiss. */
  suggestions: () => getJson<{ suggestions: StatusSuggestion[] }>("/api/suggestions"),
  acceptSuggestion: (id: number) => postJson<ApplicationRecord>(`/api/suggestions/${id}/accept`, {}),
  dismissSuggestion: (id: number) => postJson<{ dismissed: number }>(`/api/suggestions/${id}/dismiss`, {}),
  setTrackingUrl: (id: string, trackingUrl: string | null) =>
    putJson<ApplicationRecord>(`/api/applications/${encodeURIComponent(id)}/tracking-url`, { tracking_url: trackingUrl }),
  applicationEvents: (id: string) =>
    getJson<{ events: ApplicationEvent[] }>(`/api/applications/${encodeURIComponent(id)}/events`),
  addEvent: (id: string, event: EventInput) =>
    postJson<ApplicationEvent>(`/api/applications/${encodeURIComponent(id)}/events`, event),
  updateEvent: (id: string, eventId: number, event: EventInput) =>
    putJson<ApplicationEvent>(`/api/applications/${encodeURIComponent(id)}/events/${eventId}`, event),
  removeEvent: (id: string, eventId: number) =>
    postJson<{ removed: number }>(`/api/applications/${encodeURIComponent(id)}/events/${eventId}/remove`, {}),
  /** Milestones of listed applications dated ``from`` through ``to`` (local YYYY-MM-DD, inclusive). */
  events: (from: string, to: string) =>
    getJson<{ events: CalendarEvent[] }>(`/api/events?${new URLSearchParams({ from, to })}`),
  /** Record an application already sent; it is archived as submitted. */
  createApplication: ({ rewordings, skills, wordings, terms, arrangement, ...application }: NewApplication) =>
    postJson<ApplicationRecord>("/api/applications", withEdits(application, { rewordings, skills, wordings, terms, arrangement })),
  /** Stage the documents for the extension to put on the job's form; nothing counts as applied yet. */
  stageApplication: ({ rewordings, skills, wordings, terms, arrangement, ...application }: NewApplication) =>
    postJson<ApplicationAttempt>("/api/application-attempts", withEdits(application, { rewordings, skills, wordings, terms, arrangement })),
  /** Every staged application, newest first, whatever became of it. */
  attempts: () => getJson<{ attempts: ApplicationAttempt[] }>("/api/application-attempts"),
  /** Approve the staged documents for sending by hand; bound to the generation reviewed. */
  approveAttempt: ({ id, generation, manifest_sha256 }: AttemptBinding) =>
    postJson<ApplicationAttempt>(`/api/application-attempts/${encodeURIComponent(id)}/approve`, {
      generation,
      manifest_sha256,
      decision: "approve_for_manual_submission",
    }),
  /** The user sent the approved documents: archive them as an application. */
  confirmAttempt: ({ id, generation, manifest_sha256 }: AttemptBinding) =>
    postJson<{ attempt: ApplicationAttempt; record: ApplicationRecord }>(
      `/api/application-attempts/${encodeURIComponent(id)}/confirm`,
      { generation, manifest_sha256, decision: "submitted" },
    ),
  /** Cancel a staged application, or say an approved one was not sent. */
  resolveAttempt: ({ id, generation, manifest_sha256 }: AttemptBinding, decision: "cancelled" | "not_submitted") =>
    postJson<ApplicationAttempt>(`/api/application-attempts/${encodeURIComponent(id)}/resolve`, { generation, manifest_sha256, decision }),
  /** Finish archiving a confirmed application whose files couldn't be saved the first time. */
  finalizeAttempt: (id: string) =>
    postJson<{ attempt: ApplicationAttempt; record: ApplicationRecord }>(`/api/application-attempts/${encodeURIComponent(id)}/finalize`, {}),

  /** A cover letter for the page tailored with ``edits``; the AI reads the posting, so only call this once the user agreed. */
  draftLetter: (
    posting: string,
    options: TailorOptions,
    edits: ResumeEdits,
    job: { company: string; role: string; instruction: string },
  ) => postJson<LetterDraft>("/api/letter/draft", withEdits({ posting, options, ...job, send_posting: true }, edits)),
  checkLetter: (letter: CoverLetter, job: { company: string; role: string }, edits: Partial<ResumeEdits> = {}) =>
    postJson<{ checks: ParagraphCheck[] }>("/api/letter/check", {
      letter,
      ...job,
      terms: edits.terms ?? {},
      skills: edits.skills ?? {},
    }),
  letterPdf: async (letter: CoverLetter, company: string, date: string): Promise<Blob> =>
    (await postForResponse("/api/letter/pdf", { letter, company, date })).blob(),

  preferences: () => getJson<Preferences>("/api/preferences"),
  savePreferences: (preferences: Preferences) => putJson<Preferences>("/api/preferences", preferences),

  answers: () => getJson<AnswersResponse>("/api/answers"),
  saveAnswers: (bank: AnswerBank) => putJson<AnswersResponse>("/api/answers", bank),

  extension: () => getJson<ExtensionStatus>("/api/extension"),
  /** A new token for the browser extension; any earlier one stops working. */
  pairExtension: () => postJson<ExtensionStatus>("/api/extension/pair", {}),
  unpairExtension: () => postJson<ExtensionStatus>("/api/extension/unpair", {}),
  agent: () => getJson<ExtensionStatus>("/api/agent"),
  /** A new token for an agent such as Hermes; any earlier one stops working. */
  pairAgent: () => postJson<ExtensionStatus>("/api/agent/pair", {}),
  unpairAgent: () => postJson<ExtensionStatus>("/api/agent/unpair", {}),
  capture: (id: string) => getJson<CapturedPosting>(`/api/captures/${encodeURIComponent(id)}`),

  queue: () => getJson<{ items: QueueSummary[] }>("/api/queue"),
  queued: (id: string) => getJson<QueueItem>(`/api/queue/${encodeURIComponent(id)}`),
  /** Queue a job; a link alone is read for its posting (422 with the reason when it can't be). */
  addToQueue: (job: QueueInput) => postJson<QueueItem>("/api/queue", job),
  updateQueued: (id: string, changes: QueueInput) => putJson<QueueItem>(`/api/queue/${encodeURIComponent(id)}`, changes),
  removeQueued: (id: string) => postJson<{ removed: string }>(`/api/queue/${encodeURIComponent(id)}/remove`, {}),
  /** Line the job up for the prep agent again. */
  prepareQueued: (id: string) => postJson<QueueSummary>(`/api/queue/${encodeURIComponent(id)}/prepare`, {}),
};

/** Which staged documents an action is about: the attempt and the exact generation reviewed. */
export interface AttemptBinding {
  id: string;
  generation: number;
  manifest_sha256: string;
}

export const links = {
  profilePdf: "/api/profile/resume.pdf",
  applicationPdf: (id: string) => `/api/applications/${encodeURIComponent(id)}/resume.pdf`,
  applicationLetterPdf: (id: string) => `/api/applications/${encodeURIComponent(id)}/cover-letter.pdf`,
  stagedPdf: (id: string, generation: number, kind: "resume" | "letter") =>
    `/api/application-attempts/${encodeURIComponent(id)}/generations/${generation}/${kind}.pdf`,
};
