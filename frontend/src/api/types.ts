// Shapes of the local API's JSON responses (see backend/app/**/router.py).

export type ViolationKind = "metric" | "tech" | "scope";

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

export interface BulletsResponse {
  profile_version: string;
  entries: Entry<BulletView>[];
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
}

export type ProfileStatus =
  | { exists: false }
  | { exists: true; summary: ProfileSummary; profile_version: string };

export type CheckStatus = "pass" | "fail" | "skipped";

export interface Reproduction {
  overall: "pass" | "fail" | "incomplete";
  checks: Record<string, { status: CheckStatus; detail: string }>;
}

export interface ImportPreview {
  summary: ProfileSummary;
  reproduction: Reproduction;
}

export interface TailorOptions {
  max_bullets_per_entry: number | null;
  max_projects: number | null;
}

export interface TermMatch {
  term: string;
  weight: number;
  required: boolean;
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
  /** Bullets on the page that use a one-off rewording (Claude's) instead of an approved one. */
  reworded_bullets: string[];
}

/** Bullet id -> wording used for this tailored resume only; never saved to the profile. */
export type Rewordings = Record<string, string>;

/** Claude's rewording of one bullet, fact-checked against that bullet. */
export interface Reworded {
  bullet_id: string;
  original: string;
  text: string;
  ok: boolean;
  violations: Violation[];
  error: string | null;
}

export interface RewordResponse {
  model: string;
  rewordings: Reworded[];
}

export interface TailoredBullet {
  id: string;
  variant_id: string;
  text: string;
}

/** The posting's company and role, guessed from its text; null when unsure. */
export interface JobGuess {
  company: string | null;
  role: string | null;
}

export interface TailorPreview {
  profile_version: string;
  entries: Entry<TailoredBullet>[];
  skills: { id: string; label: string; items: string[] }[];
  report: TailorReport;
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

export interface RewriteStatus {
  available: boolean;
  model: string | null;
}

export interface ApplicationRecord {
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
}

export interface NewApplication {
  company: string;
  role: string;
  date: string;
  job_url: string | null;
  posting: string | null;
  options: TailorOptions | null;
  fit_one_page: boolean;
  rewordings?: Rewordings;
}
