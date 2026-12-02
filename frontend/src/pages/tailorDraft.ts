/**
 * The Tailor tab's work in progress, kept in this browser so a reload doesn't lose the posting, the
 * user's edits, or the AI's missing-term proposals (which cost a minute and tokens to ask for again).
 * Storage can be blocked or hold anything, so every read is checked and anything odd is ignored.
 */
import type { Arrangement, GapsResponse, Rewordings, SkillEdits, WordingChoices } from "../api/types";
import type { LetterState } from "../components/CoverLetterCard";

export const DRAFT_KEY = "tailor.draft.v1";

export interface Guessable {
  value: string;
  typed: boolean;
}

export interface TailorDraft {
  posting: string;
  maxBullets: string;
  maxProjects: string;
  fitOnePage: boolean;
  company: Guessable;
  role: Guessable;
  /** The posting's pay as text, e.g. "$120,000 – $150,000 / year". Missing from drafts saved before it existed. */
  pay?: Guessable;
  /** True once the posting was tailored, so the page is rebuilt (without the AI) on return. */
  tailored: boolean;
  gaps: GapsResponse | null;
  ticked: string[];
  baseSkills: Record<string, string[]>;
  bulletEdits: Rewordings;
  skillEdits: SkillEdits;
  wordings: WordingChoices;
  skillLabels: Record<string, string>;
  /** Bullet id -> where it last sat on the page. */
  places: Record<string, string>;
  /** The user's own order and what they left out; missing from drafts saved before it existed. */
  arrangement?: Arrangement;
  /** Link to the posting, kept as the application's job link; missing from drafts saved before it existed. */
  jobUrl?: string;
  /** The cover letter written for this job; missing from drafts saved before it existed. */
  letter?: LetterState | null;
  /** The "To apply" queue job this posting came from, marked applied when the application is saved. */
  queueId?: string | null;
}

type Check = (value: unknown) => boolean;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isString: Check = (value) => typeof value === "string";
const isBoolean: Check = (value) => typeof value === "boolean";
const isStrings: Check = (value) => Array.isArray(value) && value.every(isString);
const recordOf =
  (check: Check): Check =>
  (value) =>
    isObject(value) && Object.values(value).every(check);
const isGuessable: Check = (value) => isObject(value) && isString(value.value) && isBoolean(value.typed);
const optional =
  (check: Check): Check =>
  (value) =>
    value === undefined || check(value);

const isTweak: Check = (value) =>
  isObject(value) && isString(value.bullet_id) && isString(value.original) && isString(value.text) && isBoolean(value.ok);
const isSkill: Check = (value) =>
  value === null || (isObject(value) && isString(value.category_id) && isString(value.category_label) && isString(value.item));
const isFill: Check = (value) =>
  isObject(value) &&
  isString(value.term) &&
  isBoolean(value.required) &&
  isBoolean(value.supported) &&
  isString(value.reason) &&
  isStrings(value.evidence) &&
  isSkill(value.skill) &&
  Array.isArray(value.bullets) &&
  value.bullets.every(isTweak);
const isArrangement: Check = (value) =>
  isObject(value) && isStrings(value.projects) && recordOf(isStrings)(value.bullets) && isStrings(value.hidden) && isStrings(value.kept);
const isParagraph: Check = (value) => isObject(value) && isString(value.text) && isStrings(value.evidence);
const isParagraphCheck: Check = (value) =>
  value === null ||
  (isObject(value) && isBoolean(value.ok) && Array.isArray(value.violations) && isStrings(value.unknown_evidence));
const isLetter: Check = (value) =>
  value === null ||
  (isObject(value) &&
    isString(value.model) &&
    optional(isString)(value.filename) &&
    isBoolean(value.include) &&
    isObject(value.letter) &&
    isString(value.letter.greeting) &&
    isString(value.letter.closing) &&
    Array.isArray(value.letter.paragraphs) &&
    value.letter.paragraphs.every(isParagraph) &&
    Array.isArray(value.checks) &&
    value.checks.every(isParagraphCheck));
const isGaps: Check = (value) =>
  value === null || (isObject(value) && isString(value.model) && Array.isArray(value.terms) && value.terms.every(isFill));

const FIELDS: Record<keyof TailorDraft, Check> = {
  posting: isString,
  maxBullets: isString,
  maxProjects: isString,
  fitOnePage: isBoolean,
  company: isGuessable,
  role: isGuessable,
  pay: optional(isGuessable),
  tailored: isBoolean,
  gaps: isGaps,
  ticked: isStrings,
  baseSkills: recordOf(isStrings),
  bulletEdits: recordOf(isString),
  skillEdits: recordOf(isStrings),
  wordings: recordOf(isString),
  skillLabels: recordOf(isString),
  places: recordOf(isString),
  arrangement: optional(isArrangement),
  jobUrl: optional(isString),
  letter: optional(isLetter),
  queueId: optional((v) => v === null || isString(v)),
};

export function parseDraft(value: unknown): TailorDraft | null {
  if (!isObject(value)) return null;
  for (const [field, check] of Object.entries(FIELDS)) {
    if (!check(value[field])) return null;
  }
  return value as unknown as TailorDraft;
}

/** The saved draft, or null when there is none, storage is blocked, or it isn't a draft we understand. */
export function loadDraft(): TailorDraft | null {
  try {
    const raw = localStorage.getItem(DRAFT_KEY);
    return raw === null ? null : parseDraft(JSON.parse(raw));
  } catch {
    return null;
  }
}

/** Save ``draft``, or forget the saved one when the posting is empty. Best effort: storage may be blocked or full. */
export function saveDraft(draft: TailorDraft): void {
  try {
    if (draft.posting.trim() === "") localStorage.removeItem(DRAFT_KEY);
    else localStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
  } catch {
    // Nothing to do: the page still works, it just won't survive a reload.
  }
}
