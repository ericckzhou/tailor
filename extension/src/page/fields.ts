/** Find the fields of an application form and the question each one asks. */
import { oneLine } from "./text";

export type FieldKind = "text" | "textarea" | "select" | "radio" | "checkbox" | "file";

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
  if (el.closest("[hidden], [aria-hidden='true']")) return true;
  const view = el.ownerDocument.defaultView;
  for (let node: HTMLElement | null = el; node; node = node.parentElement) {
    const style = view?.getComputedStyle(node);
    if (style && (style.display === "none" || style.visibility === "hidden")) return true;
  }
  return false;
}

function isRequired(el: HTMLElement, label: string): boolean {
  return (
    (el as HTMLInputElement).required === true || el.getAttribute("aria-required") === "true" || /\*\s*$/.test(label)
  );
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
  let count = 0;
  const nextId = () => `${prefix}${(count += 1)}`;

  const controls = Array.from(root.querySelectorAll<HTMLElement>("input, select, textarea"));
  for (const el of controls) {
    if ((el as HTMLInputElement).disabled || (el as HTMLInputElement).readOnly) continue;
    const tag = el.tagName.toLowerCase();
    const type = tag === "input" ? ((el as HTMLInputElement).type || "text").toLowerCase() : tag;
    if (type !== "file" && hidden(el)) continue;

    let kind: FieldKind | null = null;
    if (tag === "textarea") kind = "textarea";
    else if (tag === "select") kind = "select";
    else if (type === "radio") kind = "radio";
    else if (type === "checkbox") kind = "checkbox";
    else if (type === "file") kind = "file";
    else if (TEXT_TYPES.has(type)) kind = "text";
    if (kind === null) continue;

    if (kind === "radio") {
      const name = (el as HTMLInputElement).name || nextId();
      const group = radios.get(name);
      if (group) {
        group.push(el as HTMLInputElement);
        continue;
      }
      radios.set(name, [el as HTMLInputElement]);
    }

    // A radio's own label is an option ("Yes"); the question is the group's. A checkbox usually is its own question.
    const raw =
      kind === "radio" ? groupQuestion(el) || labelOf(el) : kind === "checkbox" ? labelOf(el) || groupQuestion(el) : labelOf(el);
    const id = nextId();
    const field: FormField = {
      id,
      kind,
      label: cleanLabel(raw),
      required: isRequired(el, raw),
      options:
        kind === "select" ? Array.from((el as HTMLSelectElement).options).map((o) => oneLine(o.textContent)) : [],
      elements: kind === "radio" ? (radios.get((el as HTMLInputElement).name || "") ?? [el]) : [el],
      hints: humanize(`${el.getAttribute("name") ?? ""} ${el.id}`),
      autocomplete: (el.getAttribute("autocomplete") ?? "").toLowerCase(),
      maxLength: kind === "text" || kind === "textarea" ? maxLengthOf(el as HTMLInputElement) : null,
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
