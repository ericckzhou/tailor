// Shapes of the local API's JSON responses (see backend/app/**/router.py).

export type ViolationKind = "metric" | "tech" | "scope" | "personal";

export interface Violation {
  kind: ViolationKind;
  value: string;
  message: string;
}

export type Claim =
  | { id: string; kind: "metric"; value: string; about: string }
  | { id: string; kind: "tech"; values: string[] }
  | { id: string; kind: "scope"; level: string };

export interface VariantView {
  id: string;
  text: string;
  approved: boolean;
  approved_by: "user" | "import" | null;
  violations: Violation[];
}

export interface BulletView {
  id: string;
  text: string;
  approved: boolean;
  retired: boolean;
  /** The wording tailoring uses by default; null means the best match for each posting. */
  preferred: string | null;
  tags: string[];
  claims: Claim[];
  variant_count: number;
  variants: VariantView[];
}

export interface Entry<B> {
  id: string;
  kind: "experience" | "project";
  title: string;
  org: string | null;
  bullets: B[];
}

export interface DateRange {
  start: string; // YYYY-MM
  end: string; // YYYY-MM or "present"
}

/** Month dates when known (null otherwise) and the dates exactly as written, e.g. "Summer 2023". */
export interface EntryDates {
  dates: DateRange | null;
  dates_text: string | null;
}

/** An experience or project in the bank, with every bullet and its wordings. */
export interface BankEntry extends Entry<BulletView>, EntryDates {
  location: string | null;
  url: string | null;
  tech: string[];
}

/** One line of the skills section, e.g. "Languages: Python, Go". */
export interface SkillCategory {
  id: string;
  label: string;
  items: string[];
}

/** A skill category to save; ``id`` is null for a new one. */
export interface SkillCategoryInput {
  id: string | null;
  label: string;
  items: string[];
}

export interface EducationView extends EntryDates {
  id: string;
  school: string;
  degree: string;
  location: string | null;
  /** GPA, coursework, honours: printed as written, never tailored. */
  details: string[];
}

/** An entry of a custom section (Leadership, Awards...): printed as written, never tailored. */
export interface CustomEntryView extends EntryDates {
  id: string;
  heading: string | null;
  subheading: string | null;
  location: string | null;
  lines: string[];
}

export interface CustomSectionView {
  id: string;
  title: string;
  entries: CustomEntryView[];
}

/** A section in printing order: a built-in one ("education"...) or "custom:<id>". */
export interface SectionSlot {
  ref: string;
  title: string;
  custom: boolean;
}

export interface BulletsResponse {
  profile_version: string;
  entries: BankEntry[];
  skills: SkillCategory[];
  education: EducationView[];
  custom: CustomSectionView[];
  sections: SectionSlot[];
}

export interface BankChange extends BulletsResponse {
  created_id?: string;
}

/** Month dates (both or neither) and/or the dates as written. */
export interface Dated {
  start: string | null;
  end: string | null;
  dates_text: string | null;
}

/** A job's heading: what an edit can change without touching its bullets. */
export interface ExperienceHeading extends Dated {
  title: string;
  company: string;
  location: string | null;
}

export interface ProjectHeading extends Dated {
  name: string;
  url: string | null;
  tech: string[];
}

export interface NewExperience extends ExperienceHeading {
  bullets: string[];
}

export interface NewProject extends ProjectHeading {
  bullets: string[];
}

export interface EducationInput extends Dated {
  school: string;
  degree: string;
  location: string | null;
  details: string[];
}

/** ``id`` is null for a new entry. */
export interface CustomEntryInput extends Dated {
  id: string | null;
  heading: string | null;
  subheading: string | null;
  location: string | null;
  lines: string[];
}

export interface BulletResult {
  profile_version: string;
  bullet: BulletView;
}

export interface CheckResult {
  ok: boolean;
  text: string;
  error: string | null;
  violations: Violation[];
}

export interface ProfileSummary {
  name: string;
  counts: { experience: number; projects: number; bullets: number; skill_categories: number };
  /** Years of work experience read from the Experience dates; overlapping jobs count once. */
  experience_years: number;
  /** Jobs whose dates aren't known to the month, so they aren't in experience_years. */
  experience_undated: number;
}

export type ProfileStatus =
  | { exists: false; ai_import_available?: boolean }
  | {
      exists: true;
      summary: ProfileSummary;
      profile_version: string;
      pdf_filename: string;
      ai_import_available?: boolean;
    };

export interface ImportPreview {
  summary: ProfileSummary;
}

export interface TailorOptions {
  max_bullets_per_entry: number | null;
  max_projects: number | null;
  max_experience?: number | null;
}

export interface TermMatch {
  term: string;
  weight: number;
  required: boolean;
  evidence: string[];
}

/** Years of experience the posting asks for, and how many the jobs on the page show. */
export interface YearsMatch {
  years: number;
  /** The technology the years are with; null for work experience in general. */
  term: string | null;
  required: boolean;
  /** The posting line that asks for it. */
  text: string;
  shown: number;
  /** Ids of the experience entries counted. */
  evidence: string[];
}

export interface TailorReport {
  matched: TermMatch[];
  missing: TermMatch[];
  coverage: number;
  dropped_entries: string[];
  dropped_bullets: string[];
  rejected_variants: { bullet_id: string; variant_id: string; violations: Violation[] }[];
  unverified_bullets: string[];
  /** Bullets on the page that use a one-off rewording (Claude's or the user's edit) instead of an approved one. */
  reworded_bullets: string[];
  /** Skill categories the user edited for this resume. */
  edited_skills: string[];
  /** Missing from reports saved before years were scored. */
  years?: YearsMatch[];
  /** Entries and bullets the user left out of this resume; missing from older reports. */
  hidden?: string[];
}

/** Bullet id -> wording used for this tailored resume only; never saved to the profile. */
export type Rewordings = Record<string, string>;

/** Skill category id -> the skills to list on this tailored resume only; [] leaves the category out. */
export type SkillEdits = Record<string, string[]>;

/** Bullet id -> the saved wording (variant id) to use on this tailored resume instead of the best match. */
export type WordingChoices = Record<string, string>;

/** Bullet id -> posting terms the user confirmed that bullet's experience covers; its rewording may name them. */
export type AddedTerms = Record<string, string[]>;

/** Everything changed for this one tailored resume, on top of the profile. */
export interface ResumeEdits {
  rewordings: Rewordings;
  skills: SkillEdits;
  wordings?: WordingChoices;
  terms?: AddedTerms;
  arrangement?: Arrangement;
}

/** The user's own arrangement of this one resume; it overrides the relevance order and the limits. */
export interface Arrangement {
  /** Project ids in the order the user placed them; the rest follow by relevance. */
  projects: string[];
  /** Entry id -> bullet ids in the order the user placed them. */
  bullets: Record<string, string[]>;
  /** Entries and bullets the user left out. */
  hidden: string[];
  /** Entries and bullets the user put back: kept on the page over the limits. */
  kept: string[];
}

/** An entry or bullet that isn't on the page: left out by the user, or dropped by a limit. */
export interface LeftOut {
  id: string;
  kind: "experience" | "project" | "bullet";
  /** The entry a bullet belongs to; null for an entry. */
  entry_id: string | null;
  /** The entry's title, or the bullet's text. */
  title: string;
  reason: "hidden" | "limit";
}

/** A small change to one bullet so it names a missing term, fact-checked with only that term added. */
export interface BulletTweak {
  bullet_id: string;
  original: string;
  text: string;
  ok: boolean;
  violations: Violation[];
  error: string | null;
}

/** How the AI would show one missing posting term, using experience already on the resume. */
export interface TermFill {
  term: string;
  required: boolean;
  supported: boolean;
  /** Why the resume backs the term up, or why it doesn't. */
  reason: string;
  /** Ids of the bullets, projects or skill categories that back it. */
  evidence: string[];
  skill: { category_id: string; category_label: string; item: string } | null;
  bullets: BulletTweak[];
}

export interface GapsResponse {
  model: string;
  terms: TermFill[];
}

export interface TailoredBullet {
  id: string;
  variant_id: string;
  text: string;
  /** The bullet's saved, fact-checked wordings, in profile order; the user may pick one for this resume.
   * ``default`` marks the one the user set as the bullet's default wording. */
  wordings?: { id: string; text: string; default?: boolean }[];
}

/** The posting's company, role and pay, guessed from its text; null when unsure. */
/** A posting read from its link. ``url`` is the posting's own link, kept as the application's job link. */
export interface FetchedPosting {
  text: string;
  company: string | null;
  role: string | null;
  url: string;
}

/** An application already made for the job on the Tailor tab: the same posting link, or the same company and a similar role. */
export interface EarlierApplication {
  id: string;
  company: string;
  role: string;
  date: string;
  status: ApplicationStatus;
  reason: "url" | "company_role";
}

export interface JobGuess {
  company: string | null;
  role: string | null;
  /** Pay as editable text, e.g. "$120,000 – $150,000 / year". */
  compensation: string | null;
}

export interface TailorPreview {
  profile_version: string;
  entries: Entry<TailoredBullet>[];
  /** What isn't on the page, so it can be put back. */
  left_out: LeftOut[];
  skills: SkillCategory[];
  report: TailorReport;
  /** Coverage with the user's own wordings, when one-off wordings were sent; null otherwise. */
  baseline_coverage: number | null;
  job: JobGuess;
}

export interface PdfPreview {
  blob: Blob;
  pages: number;
  fits: boolean;
  options: TailorOptions;
}

export interface Suggestion {
  text: string;
  ok: boolean;
  violations: Violation[];
  error: string | null;
}

export interface SuggestResponse {
  bullet_id: string;
  model: string;
  suggestions: Suggestion[];
}

export type AiProviderId = "claude" | "local";

export interface AiProvider {
  id: AiProviderId;
  label: string;
  available: boolean;
  /** The model in use now. */
  model: string | null;
  /** Models the top-right menu offers; empty when this AI can't switch. */
  models?: string[];
  /** The model used when none is picked (TAILOR_AI_MODEL or the provider's own default). */
  default_model?: string | null;
  /** The model picked in the menu; null means the default. */
  model_override?: string | null;
}

export interface RewriteStatus {
  available: boolean;
  model: string | null;
  /** Which AI rewords now; null when none is configured. */
  provider: AiProviderId | null;
  providers: AiProvider[];
}

export interface ApplicationRecord {
  document_evidence?: "historical" | "staged_attestation" | "browser_reviewed";
  id: string;
  company: string;
  role: string;
  date: string;
  job_url: string | null;
  created_at: string;
  profile_version: string;
  pdf_filename: string;
  pdf_title: string;
  pdf_sha256: string;
  pages: number | null;
  tailored: boolean;
  /** Share of the posting shown on the page (0–1); null when the resume was sent as is. */
  coverage: number | null;
  status: ApplicationStatus;
  status_updated: string | null;
  /** The PDF is no longer at private/applications/<id>.pdf. */
  pdf_missing: boolean;
  /** The pay the posting offered, per ``salary_period``; all null when none was saved. */
  salary_min: number | null;
  salary_max: number | null;
  salary_currency: string | null;
  salary_period: PayPeriod | null;
  /** Where the user checks on the application, e.g. a candidate portal; http(s) only. */
  tracking_url: string | null;
  /** The name the cover letter downloads as; null when none was sent with the application. */
  letter_filename: string | null;
}

/** One staged PDF as frozen in an attempt's manifest. */
export interface StagedPdf {
  filename: string;
  bytes: number;
  pages: number | null;
  sha256: string;
}

/** Documents staged for one job, waiting to go onto its application form; not yet a submitted application. */
export interface ApplicationAttempt {
  id: string;
  state: "staged" | "awaiting_confirmation" | "submission_unknown" | "confirmed_pending_archive" | "applied" | "cancelled" | "not_submitted";
  queue_id: string | null;
  generation: number;
  created_at: string;
  /** Missing when the staged files failed their check; ``artifact_error`` says why. */
  manifest?: { company: string; role: string; job_url: string | null; date: string; resume: StagedPdf; letter: StagedPdf | null };
  manifest_sha256?: string;
  artifact_error?: string;
}

export const EVENT_KINDS = ["assessment", "interview", "offer_deadline", "follow_up", "other"] as const;
export type EventKind = (typeof EVENT_KINDS)[number];

/** A milestone as entered. ``date`` is local YYYY-MM-DD; ``time`` is local HH:MM, or null for all day. */
export interface EventInput {
  kind: EventKind;
  date: string;
  time: string | null;
  title: string | null;
  notes: string | null;
}

export interface ApplicationEvent extends EventInput {
  id: number;
  application_id: string;
  created_at: string;
  updated_at: string | null;
}

/** A milestone with what the calendar shows about its application. */
export interface CalendarEvent extends ApplicationEvent {
  company: string;
  role: string;
  status: ApplicationStatus;
}

export type PayPeriod = "year" | "month" | "hour";

export const APPLICATION_STATUSES = ["applied", "assessment", "interviewing", "offer", "rejected", "withdrawn"] as const;
export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number];

export interface NewApplication {
  company: string;
  role: string;
  date: string;
  job_url: string | null;
  /** Pay as text; the server reads the amounts from it. */
  compensation?: string | null;
  posting: string | null;
  options: TailorOptions | null;
  fit_one_page: boolean;
  rewordings?: Rewordings;
  skills?: SkillEdits;
  wordings?: WordingChoices;
  terms?: AddedTerms;
  arrangement?: Arrangement;
  /** Sent with the resume; the server refuses it unless every paragraph passes its fact-check. */
  cover_letter?: CoverLetter | null;
  /** The queued job this application is for; saving marks it applied. */
  queue_id?: string | null;
}

/** One paragraph of a cover letter, with the ids of the bullets, projects or education it draws on. */
export interface LetterParagraph {
  text: string;
  evidence: string[];
}

export interface CoverLetter {
  greeting: string;
  paragraphs: LetterParagraph[];
  closing: string;
}

/** A paragraph's fact-check: what it says beyond the experience it cites, and citations not in the profile. */
export interface ParagraphCheck {
  ok: boolean;
  violations: Violation[];
  unknown_evidence: string[];
}

export interface LetterDraft {
  model: string;
  letter: CoverLetter;
  checks: ParagraphCheck[];
  /** What Save PDF suggests, e.g. "Firstname-Lastname-Cover-Letter.pdf". */
  filename: string;
}

export interface Preferences {
  /** Mark an application rejected this many days after its date, if its status was never changed. Null is off. */
  auto_reject_days: number | null;
  /** Let the prep agent draft a cover letter for each queued job (the AI then reads its posting). */
  prep_letters: boolean;
  /** Let pal read the application list and suggest status changes from your mail (through tailor-mcp). */
  pal_suggestions?: boolean;
}

// ---- AI-assisted import (non-Jake .tex) ----

/** A value as written in the source, and the pieces it was copied from. */
export interface Quote {
  tex: string;
  src: string[];
}

export interface DraftLink {
  label?: Quote | null;
  url?: Quote | null;
}

export interface DraftHeader {
  name?: Quote | null;
  email?: Quote | null;
  phone?: Quote | null;
  location?: Quote | null;
  links?: DraftLink[];
}

export interface DraftEntry {
  title?: Quote | null;
  organization?: Quote | null;
  location?: Quote | null;
  dates?: Quote | null;
  url?: Quote | null;
  items?: Quote[];
  lines?: Quote[];
}

export type DraftSectionKind = "education" | "experience" | "projects" | "skills" | "custom";

export interface DraftSection {
  kind: DraftSectionKind;
  title?: Quote | null;
  entries?: DraftEntry[];
}

export interface ImportDraft {
  header?: DraftHeader;
  sections?: DraftSection[];
}

export interface SourcePiece {
  id: string;
  start: number;
  end: number;
  kind: "content" | "formatting";
  visible: string;
}

export type SegmentStatus = "mapped" | "formatting" | "repeat" | "leftover" | "excluded";

/** A span of the source; offsets count code points, as Python does. */
export interface SourceSegment {
  start: number;
  end: number;
  status: SegmentStatus;
  piece: string | null;
  path: string | null;
  id: string | null;
  text: string;
}

export type ImportFlagKind = "not_found" | "used_twice" | "formatting" | "missing" | "unsupported" | "invalid";

export interface ImportFlag {
  id: string;
  kind: ImportFlagKind;
  path: string;
  message: string;
  accepted: boolean;
  acceptable: boolean;
}

export interface ImportCheck {
  pieces: SourcePiece[];
  segments: SourceSegment[];
  flags: ImportFlag[];
  ready: boolean;
  errors: string[];
}

export interface ImportExtract extends ImportCheck {
  draft: ImportDraft;
  token: string;
}

/** One answer application forms ask for; ``key`` is what the browser extension fills it by. */
export interface AnswerField {
  key: string;
  group: string;
  label: string;
  description: string;
}

/** A question the user answered once, kept to reuse on later forms. */
export interface CustomAnswer {
  question: string;
  answer: string;
}

export type YesNo = "Yes" | "No" | "";

/** Whether the user may work in a country and needs a visa there; answers forms for jobs in that country. */
export interface WorkRight {
  country: string;
  authorized: YesNo;
  sponsorship: YesNo;
}

export interface AnswerBank {
  answers: Record<string, string>;
  custom: CustomAnswer[];
  /** Per-country work questions; ``answers`` holds the ones for anywhere else. */
  work_rights: WorkRight[];
}

export interface AnswersResponse extends AnswerBank {
  fields: AnswerField[];
  /** What the resume header fills in for an answer left blank. */
  from_resume: Record<string, string>;
}

export interface ExtensionStatus {
  paired: boolean;
  paired_at: string | null;
  /** Only in the answer to pairing: shown once, never again. */
  token?: string;
}

/** A posting the browser extension read off a page, waiting for the Tailor tab. */
export interface CapturedPosting {
  url: string | null;
  title: string;
  company: string;
  text: string;
}

/** A job in the "To apply" queue, as listed (without its posting text). */
export interface QueueSummary {
  id: string;
  added_at: string;
  company: string | null;
  role: string | null;
  job_url: string | null;
  /** Set once the job's application is saved. */
  application_id: string | null;
  applied_at: string | null;
  posting_chars: number;
  /** Where the prep agent stands on this job; null when it was never asked to prepare it. */
  prep_status: PrepStatus | null;
  prep_summary: PrepSummary | null;
}

export type PrepStatus = "waiting" | "preparing" | "ready" | "failed";

/** What was prepared for a queued job, as counts. */
export interface PrepSummary {
  gaps: number;
  letter: boolean;
  /** Every paragraph of the letter passed its check. */
  letter_ok: boolean;
  answers: number;
  /** Steps that failed, e.g. "Cover letter: the AI took too long to answer". */
  notes: string[];
  /** Why nothing could be prepared, when the job failed. */
  error: string;
}

export interface QueueItem extends Omit<QueueSummary, "posting_chars" | "prep_summary"> {
  posting: string;
  /** What the prep agent made for this job; null until it has. */
  prep?: Prep | null;
}

/** An answer the prep agent drafted to one of the application's questions. */
export interface PreparedAnswer {
  question: string;
  text: string;
  reason: string;
  saved_question: string;
}

/** Everything the prep agent made for a queued job, waiting for the user's review. */
export interface Prep {
  model?: string;
  gaps?: TermFill[];
  letter?: CoverLetter | null;
  letter_checks?: ParagraphCheck[];
  letter_filename?: string;
  answers?: PreparedAnswer[];
  notes?: string[];
  error?: string;
}

/** A job to queue: its link, its posting, or both. A link alone is read for its posting. */
export interface QueueInput {
  job_url?: string | null;
  posting?: string | null;
  company?: string | null;
  role?: string | null;
}

/** A status change pal read in an email; nothing changes until the user accepts it. */
export interface StatusSuggestion {
  id: number;
  application_id: string;
  company: string;
  role: string;
  current_status: ApplicationStatus;
  status: Extract<ApplicationStatus, "assessment" | "interviewing" | "offer" | "rejected">;
  /** pal's one-line reason, shown as plain text. */
  reason: string;
  /** The email's date, YYYY-MM-DD. */
  email_date: string;
  /** The day the email gives for the step (interview, or the assessment's or offer's deadline); accepting adds it as a milestone. */
  event_date?: string | null;
  /** Its time, HH:MM; null: all day. */
  event_time?: string | null;
  gmail_url: string;
  created_at: string;
}
