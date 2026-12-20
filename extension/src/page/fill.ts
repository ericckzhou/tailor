/**
 * Fill an application form from the saved answers. Never submits, never clicks a button,
 * and never overwrites a field that already has something in it.
 */
import { adapterKeys } from "./adapters";
import { answerFor, type Answers, needsJobCountry } from "./answers";
import { classify, normalize, type FileKey } from "./classify";
import { emit, mark, setValue, sleep, WAIT } from "./dom";
import { collectFields, hasAnswer, type FieldKind, type FormField } from "./fields";
import { pickOption } from "./options";
import { fillHistory, findSections, pickDegree, type History } from "./history";
import { pickRace } from "./race";
import { fillWidget, type Picker } from "./widgets";

// Answers whose options a form words its own way; every other answer uses pickOption.
const PICKERS: Partial<Record<string, Picker>> = { degree_level: pickDegree, race: pickRace };

export interface FilePayload {
  name: string;
  base64: string;
}

export interface FillData extends Answers {
  files: Partial<Record<FileKey, FilePayload>>;
  /** Jobs, schools and skills for an experience step; absent when Tailor couldn't send them. */
  history?: History;
}

/**
 * Why a field was left for the user: no rule knew it, no answer is saved, no option matched the answer,
 * or only the user can answer it (it names a company on their resume).
 */
export type LeftReason = "unknown" | "no_answer" | "no_option" | "yours" | "job_country";

export interface LeftField {
  id: string;
  label: string;
  kind: FieldKind;
  options: string[];
  required: boolean;
  reason: LeftReason;
  maxLength: number | null;
}

export interface FillReport {
  filled: { label: string; key: string }[];
  attached: string[];
  /** Fields that already had an answer, left as they were. */
  kept: number;
  left: LeftField[];
  /** Jobs, schools and skills added to an experience step, one line each. */
  added?: string[];
  /** What the experience step couldn't do, for the user to finish. */
  problems?: string[];
}

export type SetFiles = (input: HTMLInputElement, files: File[]) => void;

/** The text Tailor last put in each box, so a later fill replaces only that and never the user's own edits. */
const written = new WeakMap<HTMLElement, string>();



export function fileFrom(payload: FilePayload): File {
  const binary = atob(payload.base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return new File([bytes], payload.name, { type: "application/pdf" });
}

export const setFilesWithDataTransfer: SetFiles = (input, files) => {
  const transfer = new DataTransfer();
  files.forEach((file) => transfer.items.add(file));
  input.files = transfer.files;
  emit(input, "input", "change");
};

/** Put the resume or cover letter into an empty file field ``key`` names; the file's name, or "" when there's none to put. */
function attachOne(field: FormField, key: string | null, files: FillData["files"], setFiles: SetFiles): string {
  const payload = key === "resume" || key === "cover_letter" ? files[key] : undefined;
  if (!payload) return "";
  setFiles(field.elements[0] as HTMLInputElement, [fileFrom(payload)]);
  return payload.name;
}

/**
 * Attach the resume and cover letter to the form's empty file fields, before anything else is filled:
 * many forms read an uploaded resume and fill fields from it. The fields are added to ``seen`` so a
 * later fill doesn't try them again. Answers the names of the files attached.
 */
export function attachFiles(
  root: Document | HTMLElement,
  host: string,
  files: FillData["files"],
  { prefix = "f", setFiles = setFilesWithDataTransfer, seen }: { prefix?: string; setFiles?: SetFiles; seen?: WeakSet<Element> } = {},
): string[] {
  const known = adapterKeys(root, host);
  const attached: string[] = [];
  for (const field of collectFields(root, prefix)) {
    const el = field.elements[0]!;
    if (field.kind !== "file" || hasAnswer(field) || seen?.has(el)) continue;
    const name = attachOne(field, known.get(el) ?? classify(field, []), files, setFiles);
    if (!name) continue;
    attached.push(name);
    seen?.add(el);
  }
  return attached;
}

/** Put ``value`` into ``field``; false when it can't (no option says the same). */
async function put(field: FormField, value: string, pick: Picker = pickOption, current = () => true): Promise<boolean> {
  const el = field.elements[0] as HTMLInputElement;
  switch (field.kind) {
    case "text":
    case "textarea": {
      const text = el.type === "number" ? (value.match(/\d+(\.\d+)?/)?.[0] ?? "") : value;
      if (!text) return false;
      setValue(el, text);
      written.set(el, el.value);
      mark(el);
      return true;
    }
    case "select": {
      const index = pick(field.options, value);
      if (index < 0) return false;
      const select = el as unknown as HTMLSelectElement;
      setValue(select, select.options[index]?.value ?? "");
      mark(select);
      return true;
    }
    case "radio": {
      const index = pick(field.options, value);
      const radio = field.elements[index] as HTMLInputElement | undefined;
      if (!radio) return false;
      radio.click();
      if (!radio.checked) radio.checked = true;
      mark(radio.closest("label") ?? radio);
      return true;
    }
    case "checkbox": {
      const yes = /^(yes|true|y|agree|i agree)\b/.test(normalize(value));
      if (!yes) return normalize(value).startsWith("no"); // "No": leaving it unticked is the answer
      el.click();
      if (!el.checked) el.checked = true;
      mark(el.closest("label") ?? el);
      return true;
    }
    case "file":
      return false;
    case "choice":
    case "multi": {
      if (!field.widget || !(await fillWidget(el, field.widget, value, pick, current))) return false;
      mark(el);
      return true;
    }
  }
}

function left(field: FormField, reason: LeftReason): LeftField {
  const { id, label, kind, options, required, maxLength } = field;
  return { id, label, kind, options, required, reason, maxLength };
}

// Words in company names that don't tell one company from another.
const COMPANY_WORDS = new Set([
  "inc", "ltd", "llc", "co", "corp", "corporation", "company", "group", "the", "and", "of", "limited", "technologies",
  "solutions",
]); // prettier-ignore

/**
 * "Do you have over 2 years of experience?" answered from the saved years: "Yes", "No", or "" when the
 * saved answer can't settle it ("2+" for "more than 2").
 */
function yearsOver(label: string, data: FillData): string {
  const asked = normalize(label).match(/(over|more than|at least|minimum of|minimum)\s+(\d+)/);
  const saved = (data.answers.years_experience ?? "").match(/(\d+(?:\.\d+)?)\s*(\+)?/);
  if (!asked || !saved) return "";
  const need = Number(asked[2]);
  const have = Number(saved[1]);
  const atLeast = /^(at least|minimum)/.test(asked[1] ?? "");
  if (atLeast ? have >= need : have > need) return "Yes";
  if (saved[2] && (atLeast ? false : have === need)) return ""; // "2+" might be more than 2, or not
  return "No";
}

/** "Have you worked for Northwind before?" when Northwind is on the resume: only the user can answer that. */
function namesFormerEmployer(key: string, field: FormField, data: FillData): boolean {
  if (key !== "former_employee") return false;
  const label = ` ${normalize(field.label)} `;
  return (data.employers ?? []).some((name) =>
    normalize(name)
      .split(" ")
      .some((word) => word.length > 1 && !COMPANY_WORDS.has(word) && label.includes(` ${word} `)),
  );
}

// Words that stand for the hiring company, or for any company, rather than naming one.
const NOT_A_NAME = new Set([
  "a", "an", "any", "this", "our", "us", "its", "their", "company", "organization", "organisation", "employer",
  "firm", "here", "subsidiaries", "affiliates", "subsidiary", "affiliate", "parent", "previously", "ever",
]); // prettier-ignore

/**
 * The company a "worked here before?" question names ("former CONTOSO employee", "worked for Acme or any of
 * its affiliates"), or "" when it only says "us" or "the company".
 */
function namedCompany(label: string): string {
  const text = normalize(label);
  const found =
    text.match(/\bformer\s+((?:\w+\s+){0,3}?)employee/)?.[1] ??
    text.match(/\bex\s*employee\s+(?:of|at)\s+(\w+(?:\s+\w+){0,2})/)?.[1] ??
    text.match(/\b(?:employed|worked)\s+(?:previously\s+)?(?:by|for|at)\s+(\w+(?:\s+\w+){0,2})/)?.[1] ??
    "";
  const words = found.split(" ");
  const cut = words.findIndex((w) => /^(or|and|before|in|as|previously|during|since)$/.test(w));
  return (cut < 0 ? words : words.slice(0, cut))
    .filter((w) => w && !NOT_A_NAME.has(w) && !COMPANY_WORDS.has(w))
    .join(" ");
}

/**
 * "Are you a former CONTOSO employee?" with nothing saved: "No" when it names a company that isn't on the
 * resume, since every past employer is there. "" when it names none or Tailor doesn't have the resume.
 */
function formerFromResume(field: FormField, data: FillData): string {
  if (!data.employers?.length) return "";
  const first = namedCompany(field.label).split(" ")[0];
  if (!first) return "";
  // A company is written as a name ("CONTOSO", "Acme"); "worked at a startup" is not one.
  const proper = field.label.split(/[^\p{L}\p{N}]+/u).some((w) => w.toLowerCase() === first && /^\p{Lu}/u.test(w));
  return proper ? "No" : "";
}

/** Fields found by the last ``fillForm`` in this frame, so the AI's answers can be applied by id. */
let lastFields: FormField[] = [];

async function fillKnown(
  fields: FormField[],
  keyOf: (field: FormField) => string | null,
  data: FillData,
  setFiles: SetFiles,
  stillCurrent = () => true,
): Promise<FillReport> {
  const report: FillReport = { filled: [], attached: [], kept: 0, left: [] };
  for (const field of fields) {
    if (!stillCurrent()) break;
    if (hasAnswer(field)) {
      report.kept += 1;
      continue;
    }
    const key = keyOf(field);
    if (field.kind === "file") {
      const name = attachOne(field, key, data.files, setFiles);
      if (name) {
        report.attached.push(name);
      } else if (field.required) {
        report.left.push(left(field, key ? "no_answer" : "unknown"));
      }
      continue;
    }
    if (!key) {
      report.left.push(left(field, "unknown"));
      continue;
    }
    if (namesFormerEmployer(key, field, data)) {
      report.left.push(left(field, "yours"));
      continue;
    }
    if (needsJobCountry(key, data)) {
      report.left.push(left(field, "job_country"));
      continue;
    }
    const value =
      key === "years_over"
        ? yearsOver(field.label, data)
        : answerFor(key, data) || (key === "former_employee" ? formerFromResume(field, data) : "");
    if (!value) report.left.push(left(field, "no_answer"));
    else if (await put(field, value, PICKERS[key] ?? pickOption, stillCurrent)) report.filled.push({ label: field.label, key });
    else report.left.push(left(field, "no_option"));
  }
  return report;
}

// Answers that redraw the form under them: choosing a country swaps in that country's address fields.
const LEADING = new Set(["country"]);

function merged(a: FillReport, b: FillReport): FillReport {
  return {
    filled: [...a.filled, ...b.filled],
    attached: [...a.attached, ...b.attached],
    kept: a.kept + b.kept,
    left: [...a.left, ...b.left],
  };
}

/** Fill every field a rule or the page's tracking system names. ``prefix`` keeps ids unique across frames. */
export async function fillForm(
  root: Document | HTMLElement,
  host: string,
  data: FillData,
  {
    prefix = "f",
    setFiles = setFilesWithDataTransfer,
    stillCurrent = () => true,
    seen,
  }: {
    prefix?: string;
    setFiles?: SetFiles;
    stillCurrent?: () => boolean;
    /**
     * Fields and experience sections tried before, skipped this time and added to as this fill tries more.
     * Auto-fill passes the same set to each step's fill, so nothing is tried twice: a box the user empties
     * after Tailor filled it stays empty.
     */
    seen?: WeakSet<Element>;
  } = {},
): Promise<FillReport> {
  const questions = data.custom.map((c) => c.question);
  const read = () => {
    const known = adapterKeys(root, host);
    const fields = collectFields(root, prefix);
    const keyOf = (field: FormField) => {
      for (const el of field.elements) {
        const key = known.get(el);
        if (key) return key;
      }
      return classify(field, questions);
    };
    return { fields, keyOf };
  };

  // Fields inside the experience sections belong to one job or school each, never to a saved answer.
  const sections = Object.fromEntries(
    Object.entries(findSections(root)).filter(([, section]) => !seen?.has(section)),
  ) as ReturnType<typeof findSections>;
  const inSection = (field: FormField) =>
    Object.values(sections).some((section) => section.contains(field.elements[0]!)) ||
    (field.kind === "multi" && /skill/.test(normalize(field.label)));
  const plain = () => {
    const found = read();
    // The AI's and the drafts' later fills look fields up by id, skipped ones included.
    lastFields = found.fields;
    const fresh = found.fields.filter((f) => !inSection(f) && !seen?.has(f.elements[0]!));
    return { fields: fresh, keyOf: found.keyOf };
  };
  const tried = (fields: FormField[]) => fields.forEach((f) => seen?.add(f.elements[0]!));

  let { fields, keyOf } = plain();
  const leading = fields.filter((f) => LEADING.has(keyOf(f) ?? "") && !hasAnswer(f));
  let first: FillReport = { filled: [], attached: [], kept: 0, left: [] };
  if (leading.length) {
    first = await fillKnown(leading, keyOf, data, setFiles, stillCurrent);
    tried(leading);
    await sleep(WAIT.settle);
    ({ fields, keyOf } = plain());
  }
  const done = new Set(leading.map((f) => f.id));
  const remaining = fields.filter((f) => !done.has(f.id));
  const rest = await fillKnown(remaining, keyOf, data, setFiles, stillCurrent);
  tried(remaining);
  const report = merged(first, rest);
  if (!stillCurrent() || !data.history || !Object.keys(sections).length) return report;
  Object.values(sections).forEach((section) => seen?.add(section));
  const history = await fillHistory(root, sections, data.history, data.answers, prefix, stillCurrent);
  return { ...report, added: history.added, problems: history.problems };
}

/** Fill the fields the AI placed (field id -> answer key) among those the last ``fillForm`` left. */
export function fillMatched(matches: Record<string, string>, data: FillData): Promise<FillReport> {
  const fields = lastFields.filter((f) => f.id in matches && f.kind !== "file");
  return fillKnown(fields, (field) => matches[field.id] ?? null, data, () => undefined);
}

/** The text in a box the last ``fillForm`` found, or null when it's gone. */
export function readText(id: string): string | null {
  const field = lastFields.find((f) => f.id === id && (f.kind === "text" || f.kind === "textarea"));
  const el = field?.elements[0] as HTMLInputElement | HTMLTextAreaElement | undefined;
  return el?.isConnected ? el.value : null;
}

/** What ``fillText`` did: filled the box, found it already holding the user's own text, or couldn't find it. */
export type TextResult = "filled" | "not_empty" | "missing";

/**
 * Put a reviewed answer into one text box the last ``fillForm`` found. It replaces only an empty box or
 * text Tailor put there itself and the user hasn't changed since, never what the user typed.
 */
export function fillText(id: string, text: string): TextResult {
  const field = lastFields.find((f) => f.id === id && (f.kind === "text" || f.kind === "textarea"));
  const el = field?.elements[0] as HTMLInputElement | HTMLTextAreaElement | undefined;
  if (!el || !el.isConnected) return "missing";
  if (el.value.trim() && el.value !== written.get(el)) return "not_empty";
  setValue(el, text);
  written.set(el, el.value);
  mark(el);
  return "filled";
}
