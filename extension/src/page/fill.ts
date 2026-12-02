/**
 * Fill an application form from the saved answers. Never submits, never clicks a button,
 * and never overwrites a field that already has something in it.
 */
import { adapterKeys } from "./adapters";
import { answerFor, type Answers } from "./answers";
import { classify, normalize, type FileKey } from "./classify";
import { collectFields, type FieldKind, type FormField } from "./fields";
import { isPlaceholder, pickOption } from "./options";

export interface FilePayload {
  name: string;
  base64: string;
}

export interface FillData extends Answers {
  files: Partial<Record<FileKey, FilePayload>>;
}

/** Why a field was left for the user: no rule knew it, no answer is saved, or no option matched the answer. */
export type LeftReason = "unknown" | "no_answer" | "no_option";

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
}

export type SetFiles = (input: HTMLInputElement, files: File[]) => void;

const FILLED_STYLE = "2px solid #5b7cfa";

function emit(el: HTMLElement, ...types: string[]): void {
  for (const type of types) el.dispatchEvent(new Event(type, { bubbles: true }));
}

/** Set a value the way typing would, so React and similar frameworks notice it. */
function setValue(el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, value: string): void {
  const view = el.ownerDocument.defaultView;
  const proto =
    el.tagName === "TEXTAREA"
      ? view?.HTMLTextAreaElement.prototype
      : el.tagName === "SELECT"
        ? view?.HTMLSelectElement.prototype
        : view?.HTMLInputElement.prototype;
  const setter = proto ? Object.getOwnPropertyDescriptor(proto, "value")?.set : undefined;
  if (setter) setter.call(el, value);
  else el.value = value;
  emit(el, "input", "change");
}

/** The text Tailor last put in each box, so a later fill replaces only that and never the user's own edits. */
const written = new WeakMap<HTMLElement, string>();

function mark(el: HTMLElement): void {
  el.style.outline = FILLED_STYLE;
  el.setAttribute("data-tailor-filled", "");
}

function hasAnswer(field: FormField): boolean {
  const el = field.elements[0] as HTMLInputElement;
  switch (field.kind) {
    case "text":
    case "textarea":
      return el.value.trim() !== "";
    case "select": {
      const select = el as unknown as HTMLSelectElement;
      const chosen = select.options[select.selectedIndex];
      return !!chosen && select.value !== "" && !isPlaceholder(chosen.textContent ?? "");
    }
    case "radio":
      return field.elements.some((r) => (r as HTMLInputElement).checked);
    case "checkbox":
      return el.checked;
    case "file":
      return (el.files?.length ?? 0) > 0;
  }
}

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

/** Put ``value`` into ``field``; false when it can't (no option says the same). */
function put(field: FormField, value: string): boolean {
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
      const index = pickOption(field.options, value);
      if (index < 0) return false;
      const select = el as unknown as HTMLSelectElement;
      setValue(select, select.options[index]?.value ?? "");
      mark(select);
      return true;
    }
    case "radio": {
      const index = pickOption(field.options, value);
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
  }
}

function left(field: FormField, reason: LeftReason): LeftField {
  const { id, label, kind, options, required, maxLength } = field;
  return { id, label, kind, options, required, reason, maxLength };
}

/** Fields found by the last ``fillForm`` in this frame, so the AI's answers can be applied by id. */
let lastFields: FormField[] = [];

function fillKnown(fields: FormField[], keyOf: (field: FormField) => string | null, data: FillData, setFiles: SetFiles): FillReport {
  const report: FillReport = { filled: [], attached: [], kept: 0, left: [] };
  for (const field of fields) {
    if (hasAnswer(field)) {
      report.kept += 1;
      continue;
    }
    const key = keyOf(field);
    if (field.kind === "file") {
      const payload = key === "resume" || key === "cover_letter" ? data.files[key] : undefined;
      if (payload) {
        setFiles(field.elements[0] as HTMLInputElement, [fileFrom(payload)]);
        report.attached.push(payload.name);
      } else if (field.required) {
        report.left.push(left(field, key ? "no_answer" : "unknown"));
      }
      continue;
    }
    if (!key) {
      report.left.push(left(field, "unknown"));
      continue;
    }
    const value = answerFor(key, data);
    if (!value) report.left.push(left(field, "no_answer"));
    else if (put(field, value)) report.filled.push({ label: field.label, key });
    else report.left.push(left(field, "no_option"));
  }
  return report;
}

/** Fill every field a rule or the page's tracking system names. ``prefix`` keeps ids unique across frames. */
export function fillForm(
  root: Document | HTMLElement,
  host: string,
  data: FillData,
  { prefix = "f", setFiles = setFilesWithDataTransfer }: { prefix?: string; setFiles?: SetFiles } = {},
): FillReport {
  const known = adapterKeys(root, host);
  const questions = data.custom.map((c) => c.question);
  lastFields = collectFields(root, prefix);
  const keyOf = (field: FormField) => {
    for (const el of field.elements) {
      const key = known.get(el);
      if (key) return key;
    }
    return classify(field, questions);
  };
  return fillKnown(lastFields, keyOf, data, setFiles);
}

/** Fill the fields the AI placed (field id -> answer key) among those the last ``fillForm`` left. */
export function fillMatched(matches: Record<string, string>, data: FillData): FillReport {
  const fields = lastFields.filter((f) => f.id in matches && f.kind !== "file");
  return fillKnown(fields, (field) => matches[field.id] ?? null, data, () => undefined);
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
