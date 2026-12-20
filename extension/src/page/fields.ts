/** Find the fields of an application form and the question each one asks. */
import { isShown } from "./dom";
import { oneLine } from "./text";
import { isPlaceholder } from "./options";
import { shownValue, widgetAnswered, widgetOf, WIDGET_SELECTOR, type Widget } from "./widgets";

/** ``choice`` and ``multi`` are script-drawn dropdowns (see widgets.ts); the rest are native controls. */
export type FieldKind = "text" | "textarea" | "select" | "radio" | "checkbox" | "file" | "choice" | "multi";

export interface FormField {
  /** Unique on the page; also written to the element as ``data-tailor-field`` so it can be found again. */
  id: string;
  kind: FieldKind;
  label: string;
  required: boolean;
  /** Option texts of a select or radio group; empty for the rest. */
  options: string[];
  /** The control; a radio group's radios. */
  elements: HTMLElement[];
  /** Attributes the classifier also reads: name, id and autocomplete. */
  hints: string;
  autocomplete: string;
  /** A text box's ``maxlength``; null when it has none. */
  maxLength: number | null;
  /** How to work a ``choice`` or ``multi`` dropdown; null for native controls. */
  widget: Widget | null;
}

export const FIELD_ATTR = "data-tailor-field";
const TEXT_TYPES = new Set(["", "text", "email", "tel", "url", "number", "search"]);
const MAX_LABEL = 300;

function texts(doc: Document, ids: string): string {
  return ids
    .split(/\s+/)
    .map((id) => doc.getElementById(id)?.textContent ?? "")
    .join(" ");
}

/** The text of ``el`` without the text of any form control inside it. */
function ownText(el: Element): string {
  const copy = el.cloneNode(true) as Element;
  copy.querySelectorAll("input, select, textarea, option, button").forEach((c) => c.remove());
  return oneLine(copy.textContent, MAX_LABEL);
}

/** The nearest text before ``el`` within a few levels, skipping other options' own labels. */
function textBefore(el: HTMLElement): string {
  let node: HTMLElement | null = el.parentElement;
  for (let depth = 0; node && depth < 5; depth += 1, node = node.parentElement) {
    let question = "";
    for (const child of Array.from(node.children)) {
      if (child.contains(el)) break;
      const optionLabel = child.tagName === "LABEL" && child.hasAttribute("for");
      if (!optionLabel && !child.querySelector("input, select, textarea")) question = ownText(child) || question;
    }
    if (question) return question;
  }
  return "";
}

/** The question a radio group or checkbox sits under: its fieldset legend, group label or nearest label-like text. */
function groupQuestion(el: HTMLElement): string {
  const doc = el.ownerDocument;
  const fieldset = el.closest("fieldset");
  const legend = fieldset?.querySelector("legend");
  if (legend) return ownText(legend);
  const group = el.closest("[role='radiogroup'], [role='group']");
  if (group?.getAttribute("aria-labelledby")) return oneLine(texts(doc, group.getAttribute("aria-labelledby") ?? ""));
  if (group?.getAttribute("aria-label")) return oneLine(group.getAttribute("aria-label"));
  return textBefore(el);
}

/** What the control is asking for, read as a person would: its label first, then nearby text, then its name. */
export function labelOf(el: HTMLElement): string {
  const doc = el.ownerDocument;
  const labelledBy = el.getAttribute("aria-labelledby");
  if (labelledBy) {
    const text = oneLine(texts(doc, labelledBy), MAX_LABEL);
    if (text) return text;
  }
  const aria = oneLine(el.getAttribute("aria-label"), MAX_LABEL);
  if (aria) return aria;
  if (el.id) {
    const forLabel = doc.querySelector(`label[for="${CSS.escape(el.id)}"]`);
    if (forLabel) {
      const text = ownText(forLabel);
      if (text) return text;
    }
  }
  const wrapping = el.closest("label");
  if (wrapping) {
    const text = ownText(wrapping);
    if (text) return text;
  }
  // A label-like line just before the control ("<div>Resume</div><input type=file>").
  const before = textBefore(el);
  if (before) return before;
  const placeholder = oneLine(el.getAttribute("placeholder"), MAX_LABEL);
  if (placeholder) return placeholder;
  return humanize(el.getAttribute("name") || el.id || "");
}

/** "urls[LinkedIn]" / "first_name" / "firstName" -> "urls LinkedIn" / "first name" / "first Name". */
export function humanize(name: string): string {
  return oneLine(name.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_\-[\].]+/g, " "));
}

function hidden(el: HTMLElement): boolean {
  return !isShown(el);
}

function isRequired(el: HTMLElement, label: string): boolean {
  return (
    (el as HTMLInputElement).required === true || el.getAttribute("aria-required") === "true" || /\*\s*$/.test(label)
  );
}

/**
 * A dropdown's question. Its own text and aria-label usually include the current choice
 * ("Country Canada Required"), so labels pointing at it come first and its aria-label last.
 */
function widgetLabel(el: HTMLElement, widget: Widget): string {
  const doc = el.ownerDocument;
  if (el.id) {
    const forLabel = doc.querySelector(`label[for="${CSS.escape(el.id)}"]`);
    const text = forLabel ? ownText(forLabel) : "";
    if (text) return text;
  }
  const others = (el.getAttribute("aria-labelledby") ?? "")
    .split(/\s+/)
    .filter((id) => id && id !== el.id && !el.contains(doc.getElementById(id)));
  const labelled = oneLine(texts(doc, others.join(" ")), MAX_LABEL);
  if (labelled) return labelled;
  const before = textBefore(el);
  if (before) return before;
  const shown = shownValue(el, widget);
  const aria = oneLine((el.getAttribute("aria-label") ?? "").replace(shown, " ").replace(/\brequired\b/i, " "), MAX_LABEL);
  if (aria) return aria;
  return oneLine(el.getAttribute("placeholder"), MAX_LABEL) || humanize(el.getAttribute("name") || el.id || "");
}

function isDisabled(el: HTMLElement): boolean {
  return (el as HTMLInputElement).disabled === true || el.getAttribute("aria-disabled") === "true";
}

/** Ids already given out per prefix, so a field keeps its id when the page is read again. */
const issued = new Map<string, number>();

function idFor(el: HTMLElement, prefix: string): string {
  const existing = el.getAttribute(FIELD_ATTR);
  if (existing && new RegExp(`^${prefix}\\d+$`).test(existing)) return existing;
  const next = (issued.get(prefix) ?? 0) + 1;
  issued.set(prefix, next);
  return `${prefix}${next}`;
}

/** "Email *" / "Email (required)" -> "Email". */
export function cleanLabel(label: string): string {
  return oneLine(label.replace(/\(required\)|\*+/gi, " "), MAX_LABEL);
}

function maxLengthOf(el: HTMLInputElement | HTMLTextAreaElement): number | null {
  return el.maxLength > 0 ? el.maxLength : null;
}

function optionLabel(radio: HTMLInputElement): string {
  return labelOf(radio) || radio.value;
}

/** Every fillable field in ``root``, in page order. File inputs count even when hidden behind a drop zone. */
export function collectFields(root: Document | HTMLElement, prefix = "f"): FormField[] {
  const fields: FormField[] = [];
  const radios = new Map<string, HTMLInputElement[]>();
  let unnamed = 0;

  const controls = Array.from(root.querySelectorAll<HTMLElement>(`input, select, textarea, ${WIDGET_SELECTOR}`));
  for (const el of controls) {
    const widget = widgetOf(el);
    if (isDisabled(el) || (!widget && (el as HTMLInputElement).readOnly)) continue;
    // An ARIA 1.1 combobox wraps the input that does the work; that input is the field.
    if (widget && el.querySelector(WIDGET_SELECTOR)) continue;
    const tag = el.tagName.toLowerCase();
    const type = tag === "input" ? ((el as HTMLInputElement).type || "text").toLowerCase() : tag;
    if (type !== "file" && hidden(el)) continue;

    let kind: FieldKind | null = null;
    if (widget) kind = widget.kind;
    else if (tag === "textarea") kind = "textarea";
    else if (tag === "select") kind = "select";
    else if (type === "radio") kind = "radio";
    else if (type === "checkbox") kind = "checkbox";
    else if (type === "file") kind = "file";
    else if (TEXT_TYPES.has(type)) kind = "text";
    if (kind === null) continue;

    if (kind === "radio") {
      const name = (el as HTMLInputElement).name || `#unnamed${(unnamed += 1)}`;
      const group = radios.get(name);
      if (group) {
        group.push(el as HTMLInputElement);
        continue;
      }
      radios.set(name, [el as HTMLInputElement]);
    }

    // A radio's own label is an option ("Yes"); the question is the group's. A checkbox usually is its own question.
    const raw = widget
      ? widgetLabel(el, widget)
      : kind === "radio"
        ? groupQuestion(el) || labelOf(el)
        : kind === "checkbox"
          ? labelOf(el) || groupQuestion(el)
          : labelOf(el);
    const id = idFor(el, prefix);
    const field: FormField = {
      id,
      kind,
      label: cleanLabel(raw),
      required: isRequired(el, raw),
      options:
        kind === "select" ? Array.from((el as HTMLSelectElement).options).map((o) => oneLine(o.textContent)) : [],
      elements: kind === "radio" ? (radios.get((el as HTMLInputElement).name || "") ?? [el]) : [el],
      hints: humanize(`${el.getAttribute("name") ?? ""} ${el.id} ${el.getAttribute("data-automation-id") ?? ""}`),
      autocomplete: (el.getAttribute("autocomplete") ?? "").toLowerCase(),
      maxLength: kind === "text" || kind === "textarea" ? maxLengthOf(el as HTMLInputElement) : null,
      widget,
    };
    el.setAttribute(FIELD_ATTR, id);
    fields.push(field);
  }
  for (const field of fields) {
    if (field.kind !== "radio") continue;
    field.options = field.elements.map((r) => cleanLabel(optionLabel(r as HTMLInputElement)));
    field.required = field.required || field.elements.some((r) => (r as HTMLInputElement).required);
    field.elements.forEach((r) => r.setAttribute(FIELD_ATTR, field.id));
  }
  return fields;
}

/** Whether ``field`` already holds an answer, the user's or an earlier fill's. */
// A whole text node that is a file name: "Applicant Resume (1).pdf". "Accepted types: .pdf, .docx" has no name
// before the dot; a hint's example ("e.g. MyResume.pdf", "Example: resume.docx") sits inside a sentence.
const UPLOADED_NAME = /^(?!(e\.?g|i\.?e|example)\b)[^:]*[\p{L}\p{N}_)\]-]\.(pdf|docx?|rtf|odt|txt|pages)$/iu;
const UPLOADED_ITEM = "[data-automation-id='file-upload-item'], [data-automation-id='file-upload-item-name']";

/**
 * True when the page shows a file already uploaded to this input's box. Trackers empty the input once
 * the upload goes through and list the file beside it instead ("resume.pdf  Remove").
 */
function showsUpload(input: HTMLElement): boolean {
  // The widest box around the input that holds no other file input, a few levels up at most.
  let box: HTMLElement | null = null;
  let node = input.parentElement;
  for (let depth = 0; node && depth < 4; depth += 1, node = node.parentElement) {
    if (node.querySelectorAll("input[type=file]").length > 1 || node.tagName === "FORM" || node.tagName === "BODY") break;
    box = node;
  }
  if (!box) return false;
  if (box.querySelector(UPLOADED_ITEM)) return true;
  const texts = box.ownerDocument.createTreeWalker(box, NodeFilter.SHOW_TEXT);
  for (let text = texts.nextNode(); text; text = texts.nextNode()) {
    if (UPLOADED_NAME.test(text.nodeValue?.trim() ?? "")) return true;
  }
  return false;
}

export function hasAnswer(field: FormField): boolean {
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
      return (el.files?.length ?? 0) > 0 || showsUpload(el);
    case "choice":
    case "multi":
      return !!field.widget && widgetAnswered(el, field.widget);
  }
}
