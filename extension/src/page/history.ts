/**
 * A form's experience step: one entry per job and per school, and the skills list.
 *
 * It finds each section by its heading, fills an empty entry or adds one with the section's
 * Add button, and skips a job or school the page already lists (Workday copies them in from an
 * uploaded resume). It never deletes an entry and never overwrites what is there.
 */
import { normalize } from "./classify";
import { isShown, leave, mark, press, setValue, sleep, waitFor, WAIT } from "./dom";
import { collectFields, hasAnswer, type FormField } from "./fields";
import { pickOption } from "./options";
import { monthName, pickMonth } from "./matchers";
import { oneLine } from "./text";
import { chosenValues, fillWidget, pickExact, shownValue, type Picker } from "./widgets";

export interface Job {
  title: string;
  company: string;
  location: string;
  /** "YYYY-MM", or null when the resume has no dates. */
  start: string | null;
  end: string | null;
  current: boolean;
  description: string;
}

export interface School {
  school: string;
  degree: string;
  field: string;
  location: string;
  start: string | null;
  end: string | null;
  /** The saved GPA answer: set on the first school only. */
  gpa?: string;
}

export interface History {
  jobs: Job[];
  schools: School[];
  skills: string[];
}

export interface HistoryReport {
  /** What was added, one line each ("Developer at Acme"). */
  added: string[];
  /** What couldn't be done, for the user to finish. */
  problems: string[];
}

type SectionName = "jobs" | "schools" | "skills";

const SECTION_HEADINGS: Record<SectionName, RegExp> = {
  jobs: /^(work\s+experience|employment(\s+history)?|professional\s+experience|work\s+history|experience)$/,
  schools: /^education(\s+history)?$/,
  skills: /^skills?$/,
};
// Greenhouse titles a block with a plain <p> in a header box.
const HEADING = "h1, h2, h3, h4, h5, h6, legend, [role='heading'], [class*='header' i] > p";
const ADD = /^add(\s+another)?(\s+(work\s+)?(experience|education|school|job|employment))?$/;
// A container holding these is the contact part of the form, not an experience section.
const CONTACT = "input[type='email'], input[autocomplete~='email'], [data-automation-id='email']";
const MAX_SKILLS = 30;

function headingName(el: Element): SectionName | null {
  const text = normalize(oneLine(el.textContent).replace(/\(.*?\)|\*/g, " "));
  for (const [name, pattern] of Object.entries(SECTION_HEADINGS) as [SectionName, RegExp][]) {
    if (pattern.test(text)) return name;
  }
  return null;
}

function addButtonIn(section: HTMLElement): HTMLElement | null {
  const buttons = Array.from(section.querySelectorAll<HTMLElement>("button, [role='button']"));
  return (
    buttons.find(
      (b) => isShown(b) && (ADD.test(normalize(b.textContent ?? "")) || b.getAttribute("data-automation-id") === "add-button"),
    ) ?? null
  );
}

/** The sections of the form named by a heading: the smallest container around it holding an Add button or a field. */
export function findSections(root: Document | HTMLElement): Partial<Record<SectionName, HTMLElement>> {
  const found: Partial<Record<SectionName, HTMLElement>> = {};
  for (const heading of Array.from(root.querySelectorAll(HEADING))) {
    const name = headingName(heading);
    if (!name || found[name] || !isShown(heading)) continue;
    let node = heading.parentElement;
    for (let depth = 0; node && depth < 6; depth += 1, node = node.parentElement) {
      const otherSection = Array.from(node.querySelectorAll(HEADING)).some((h) => h !== heading && headingName(h));
      if (otherSection || node.querySelector(CONTACT)) break;
      if (addButtonIn(node) || node.querySelector("input, textarea, select, button[aria-haspopup='listbox']")) {
        found[name] = node;
        break;
      }
    }
  }
  return found;
}

/** What a field shows now, as text: its value, its picked option or its chosen items. */
function currentText(field: FormField): string {
  const el = field.elements[0] as HTMLInputElement;
  if (field.widget) return field.kind === "multi" ? chosenValues(el).join(" ") || shownValue(el, field.widget) : shownValue(el, field.widget);
  if (field.kind === "select") {
    const select = el as unknown as HTMLSelectElement;
    return oneLine(select.options[select.selectedIndex]?.textContent);
  }
  return el.value ?? "";
}

/** Fit a description into a box's limit, cutting at a line end where it can. */
function fitted(text: string, max: number | null): string {
  if (!max || text.length <= max) return text;
  const cut = text.slice(0, max);
  const lineEnd = cut.lastIndexOf("\n");
  return lineEnd > 0 ? cut.slice(0, lineEnd) : cut;
}

/** Put ``value`` in an empty field; false when it can't. */
async function put(field: FormField, value: string, pick: Picker = pickOption, current = () => true): Promise<boolean> {
  if (!current() || !value || hasAnswer(field)) return false;
  const el = field.elements[0] as HTMLInputElement;
  switch (field.kind) {
    case "text":
    case "textarea":
      setValue(el, fitted(value, field.maxLength));
      leave(el);
      mark(el);
      return true;
    case "select": {
      const index = pick(field.options, value);
      const select = el as unknown as HTMLSelectElement;
      if (index < 0) return false;
      setValue(select, select.options[index]?.value ?? "");
      mark(select);
      return true;
    }
    case "choice":
    case "multi":
      if (!field.widget || !(await fillWidget(el, field.widget, value, pick, current))) return false;
      mark(el);
      return true;
    default:
      return false;
  }
}

/** What an input says about itself: its ids, names, placeholder and label. */
function boxText(input: HTMLElement): string {
  const doc = input.ownerDocument;
  const labelledBy = (input.getAttribute("aria-labelledby") ?? "")
    .split(/\s+/)
    .map((id) => (id ? doc.getElementById(id)?.textContent : "") ?? "");
  const forLabel = input.id ? (doc.querySelector(`label[for="${CSS.escape(input.id)}"]`)?.textContent ?? "") : "";
  return [
    input.getAttribute("data-automation-id"),
    input.getAttribute("aria-label"),
    input.getAttribute("placeholder"),
    input.getAttribute("name"),
    ...labelledBy,
    forLabel,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
}

const END = /\b(end|to|until|finish\w*|graduat\w*|completion|completed)\b|enddate/;
const START = /\b(start|from|begin\w*)\b|startdate/;

/**
 * Which of ``boxes`` holds the start and which the end: a box whose label says "end" or "start" goes
 * there, the rest fill the open places in page order.
 */
function startAndEnd<T extends HTMLElement>(boxes: T[]): (T | undefined)[] {
  const slots: (T | undefined)[] = [undefined, undefined];
  const rest: T[] = [];
  for (const box of boxes) {
    const text = boxText(box);
    const index = END.test(text) ? 1 : START.test(text) ? 0 : -1;
    if (index >= 0 && !slots[index]) slots[index] = box;
    else rest.push(box);
  }
  for (const box of rest) {
    const open = slots.findIndex((slot) => !slot);
    if (open >= 0) slots[open] = box;
  }
  return slots;
}

interface DateBoxes {
  months: HTMLInputElement[];
  years: HTMLInputElement[];
  both: HTMLInputElement[];
}

/** The month and year boxes of an entry you type into (a dropdown month is a field of its own). */
function dateBoxes(entry: HTMLElement): DateBoxes {
  const inputs = Array.from(entry.querySelectorAll<HTMLInputElement>("input")).filter(
    (i) => isShown(i) && !i.disabled && i.getAttribute("role") !== "combobox" && i.type !== "month",
  );
  return {
    months: inputs.filter((i) => /datesectionmonth|^\s*month\b|\bmm\b|\bmonth\s*$/.test(boxText(i))),
    years: inputs.filter((i) => /datesectionyear|^\s*year\b|\byyyy\b|\byear\s*$/.test(boxText(i))),
    both: Array.from(entry.querySelectorAll<HTMLInputElement>("input[type='month']")).filter((i) => isShown(i) && !i.disabled),
  };
}

function isDateBox(field: FormField, boxes: DateBoxes): boolean {
  const el = field.elements[0] as HTMLInputElement;
  return boxes.months.includes(el) || boxes.years.includes(el) || boxes.both.includes(el);
}

function setDate(input: HTMLInputElement | undefined, text: string | undefined): boolean {
  if (!input || !text || input.value.trim()) return false;
  setValue(input, text);
  leave(input);
  mark(input);
  return true;
}

function partsOf(date: string | null): { year: string; month: string } | null {
  return date ? { year: date.slice(0, 4), month: date.slice(5, 7) } : null;
}

/** Fill the start and end boxes; an end date only when the entry has ended. */
function fillDates(entry: HTMLElement, start: string | null, end: string | null, yearsOnly = false): void {
  const boxes = dateBoxes(entry);
  const parts = [start, end].map(partsOf);
  const both = startAndEnd(boxes.both);
  const months = startAndEnd(boxes.months);
  const years = startAndEnd(boxes.years);
  parts.forEach((part, index) => {
    if (!part) return;
    setDate(both[index], `${part.year}-${part.month}`);
    if (!yearsOnly || boxes.months.length) setDate(months[index], part.month);
    setDate(years[index], part.year);
  });
}

const DATE_WIDGET = /\b(month|year)\b/;

/** Month and year dropdowns ("End date month"): the start or end month by name, the year as written. */
async function fillDateWidgets(fields: FormField[], start: string | null, end: string | null, active: () => boolean): Promise<void> {
  const widgets = fields.filter((f) => f.widget && f.kind === "choice" && DATE_WIDGET.test(normalize(f.label)));
  const parts = [start, end].map(partsOf);
  for (const unit of ["month", "year"] as const) {
    const els = widgets.filter((f) => normalize(f.label).includes(unit)).map((f) => f.elements[0] as HTMLElement);
    const slots = startAndEnd(els);
    for (const [index, el] of slots.entries()) {
      const part = parts[index];
      const field = widgets.find((f) => f.elements[0] === el);
      if (!part || !field) continue;
      if (unit === "month") await put(field, monthName(Number(part.month)), pickMonth, active);
      else await put(field, part.year, pickExact, active);
    }
  }
}

type Slot = [pattern: RegExp, value: string, pick?: Picker];

async function fillSlots(fields: FormField[], slots: Slot[], skip: (f: FormField) => boolean, active: () => boolean): Promise<void> {
  for (const field of fields) {
    if (skip(field) || field.kind === "checkbox" || field.kind === "radio" || field.kind === "file") continue;
    const label = normalize(`${field.label} ${field.hints}`);
    const slot = slots.find(([pattern]) => pattern.test(label));
    if (slot) await put(field, slot[1], slot[2], active);
  }
}

const CURRENT = /current(ly)?\s*(work|employed|job|role|position)|i\s*(currently\s*)?work\s*here|still\s*work/;

async function fillJob(entry: HTMLElement, fields: FormField[], job: Job, active: () => boolean, listed = false): Promise<void> {
  const boxes = dateBoxes(entry);
  await fillSlots(
    fields,
    [
      [/job\s*title|^title|position\s*title|role\s*title|\btitle\b/, job.title],
      [/company|employer|organi[sz]ation/, job.company],
      [/location|city/, job.location],
      [/description|responsibilit|duties|summary|achievement/, job.description],
    ],
    (f) => isDateBox(f, boxes) || DATE_WIDGET.test(normalize(f.label)),
    active,
  );
  if (!active()) return;
  const current = fields.find((f) => f.kind === "checkbox" && CURRENT.test(normalize(f.label)));
  const box = current?.elements[0] as HTMLInputElement | undefined;
  // A listed entry keeps its own answer to "I currently work here": ticking it would hide an end date it shows.
  if (job.current && box && !box.checked && !listed) {
    press(box);
    if (!box.checked) box.checked = true;
    mark(box.closest("label") ?? box);
    await sleep(WAIT.settle); // the end date usually disappears
  }
  if (!active()) return;
  fillDates(entry, job.start, job.current ? null : job.end);
  await fillDateWidgets(fields, job.start, job.current ? null : job.end, active);
}

// What a resume degree says, and what a form's degree option says for the same level.
const LEVELS: [said: RegExp, option: RegExp][] = [
  [/\b(ph\s*d|doctor\w*|dphil)\b/, /doctor|ph\s*d/],
  [/\b(master\w*|msc|mba|meng|masc|mfa|ma|ms)\b/, /master|mba/],
  [/\b(bachelor\w*|bsc|hbsc|basc|beng|bcomm?|bba|bfa|ba|bs|bmath)\b/, /bachelor/],
  [/\bassociate\b/, /associate/],
  [/\b(diploma|certificate)\b/, /diploma|certificate/],
  [/high\s*school|secondary|\bged\b/, /high\s*school|secondary|\bged\b/],
];
const HONOURS = /\bhon(ou)?rs?\b|\bhons\b|\bhbsc\b/;

/** The option for a degree's level: "BASc" picks "Bachelors", "Honours BSc" picks "Bachelors - Honours". */
export const pickDegree: Picker = (options, degree) => {
  const direct = pickOption(options, degree);
  if (direct >= 0) return direct;
  const said = normalize(degree);
  const level = LEVELS.find(([pattern]) => pattern.test(said));
  if (!level) return -1;
  const fits = options.map((text, index) => ({ index, text: normalize(text) })).filter((o) => level[1].test(o.text));
  const honours = HONOURS.test(said);
  const same = fits.filter((o) => HONOURS.test(o.text) === honours);
  const pool = (same.length ? same : fits).sort((a, b) => a.text.length - b.text.length);
  return pool[0]?.index ?? -1;
};

// "GPA", "Overall Result (GPA)", "Cumulative GPA", "Grade point average".
const GPA = /\bc?gpa\b|grade\s*point|overall\s*result|cumulative\s*average/;

async function fillSchool(entry: HTMLElement, fields: FormField[], school: School, active: () => boolean): Promise<void> {
  const boxes = dateBoxes(entry);
  await fillSlots(
    fields,
    [
      [GPA, school.gpa ?? ""],
      [/school|university|institution|college/, school.school],
      [/field\s*of\s*study|major|discipline|area\s*of\s*study|program|speciali[sz]ation/, school.field],
      [/degree|qualification/, school.degree, pickDegree],
      [/location|city/, school.location],
    ],
    (f) => {
      const label = normalize(f.label);
      return isDateBox(f, boxes) || DATE_WIDGET.test(label) || (!GPA.test(label) && /grade|average/.test(label));
    },
    active,
  );
  if (!active()) return;
  fillDates(entry, school.start, school.end, true);
  await fillDateWidgets(fields, school.start, school.end, active);
}

interface Entry {
  el: HTMLElement;
  fields: FormField[];
}

/** The entries of ``section``: around each anchor field, the largest container holding no other anchor. */
function entriesOf(section: HTMLElement, anchor: RegExp, prefix: string): Entry[] {
  const fields = collectFields(section, prefix);
  const anchors = fields.filter((f) => anchor.test(normalize(`${f.label} ${f.hints}`)));
  // One entry is the whole section: Greenhouse puts each of its fields in a box of its own.
  if (anchors.length === 1) return [{ el: section, fields }];
  return anchors.map((a) => {
    let el = a.elements[0]!;
    while (el.parentElement && el.parentElement !== section) {
      const parent = el.parentElement;
      if (anchors.filter((o) => parent.contains(o.elements[0]!)).length > 1) break;
      el = parent;
    }
    return { el, fields: fields.filter((f) => el.contains(f.elements[0]!)) };
  });
}

function sameName(a: string, b: string): boolean {
  const x = normalize(a);
  const y = normalize(b);
  return !!x && !!y && (x.includes(y) || y.includes(x));
}

interface ListSpec<T> {
  anchor: RegExp;
  /** The field whose text says which job or school an entry is. */
  names: RegExp;
  nameOf: (item: T) => string;
  /** What the anchor field says for an item, to tell apart two items with the same name. */
  titleOf?: (item: T) => string;
  describe: (item: T) => string;
  /** ``listed``: the page already had this entry, so only its empty boxes are filled. */
  fill: (entry: HTMLElement, fields: FormField[], item: T, active: () => boolean, listed?: boolean) => Promise<void>;
}

async function fillList<T>(section: HTMLElement, items: T[], spec: ListSpec<T>, prefix: string, report: HistoryReport, active: () => boolean): Promise<void> {
  const read = () => entriesOf(section, spec.anchor, prefix);
  const textIn = (entry: Entry, pattern: RegExp) =>
    entry.fields
      .filter((f) => pattern.test(normalize(`${f.label} ${f.hints}`)))
      .map(currentText)
      .join(" ");
  // Each listed entry stands for one item: two roles at one company need two entries.
  const todo = [...items];
  const listed: { entry: Entry; item: T }[] = [];
  for (const entry of read()) {
    const name = textIn(entry, spec.names);
    const same = todo.filter((item) => sameName(name, spec.nameOf(item)));
    const title = spec.titleOf ? textIn(entry, spec.anchor) : "";
    const byTitle = same.find((item) => spec.titleOf && sameName(title, spec.titleOf(item)));
    const match = byTitle ?? same[0];
    if (!match) continue;
    todo.splice(todo.indexOf(match), 1);
    // Sure it's this item (its title, or the only one at that name): its empty boxes can be filled.
    const sameNamed = items.filter((item) => sameName(spec.nameOf(match), spec.nameOf(item)));
    if (byTitle || !spec.titleOf || sameNamed.length === 1) listed.push({ entry, item: match });
  }
  // A listed entry (Workday copies them in from the uploaded resume) keeps what it says; only its empty boxes are filled.
  for (const { entry, item } of listed) {
    if (!active()) return;
    const answered = () => entry.fields.filter(hasAnswer).length;
    const before = answered();
    if (before === entry.fields.length) continue;
    await spec.fill(entry.el, entry.fields, item, active, true);
    if (answered() > before) report.added.push(`${spec.describe(item)}: filled what was empty`);
  }
  for (const item of todo) {
    if (!active()) return;
    const entries = read();
    let target = entries.find((e) => e.fields.every((f) => !hasAnswer(f)));
    if (!target) {
      const add = addButtonIn(section);
      if (!add) {
        report.problems.push(`No Add button for ${spec.describe(item)}`);
        return;
      }
      press(add);
      const grown = await waitFor(() => {
        const now = read();
        return now.length > entries.length ? now : null;
      });
      target = grown?.find((e) => e.fields.every((f) => !hasAnswer(f)));
      if (!target) {
        report.problems.push(`Couldn't add an entry for ${spec.describe(item)}`);
        return;
      }
    }
    if (!active()) return;
    await spec.fill(target.el, target.fields, item, active);
    report.added.push(spec.describe(item));
  }
}

async function fillSkills(root: Document | HTMLElement, section: HTMLElement | undefined, skills: string[], prefix: string, report: HistoryReport, active: () => boolean): Promise<void> {
  const fields = collectFields(section ?? root, prefix);
  const box = fields.find((f) => f.kind === "multi" && /skill/.test(normalize(`${f.label} ${f.hints}`)));
  if (!box?.widget || !skills.length) return;
  const el = box.elements[0]!;
  const have = new Set(chosenValues(el).map(normalize));
  const added: string[] = [];
  const missing: string[] = [];
  for (const skill of skills.slice(0, MAX_SKILLS)) {
    if (!active()) return;
    if (have.has(normalize(skill))) continue;
    if (await fillWidget(el, box.widget, skill, pickExact, active)) added.push(skill);
    else missing.push(skill);
  }
  if (added.length) {
    mark(el);
    report.added.push(`Skills: ${added.join(", ")}`);
  }
  if (missing.length) report.problems.push(`Skills the list doesn't have by that name: ${missing.join(", ")}`);
}

/** Overrides for the first school from the user's saved answers. */
export interface SchoolAnswers {
  degree_level?: string;
  field_of_study?: string;
  gpa?: string;
}

/** Fill the experience sections ``findSections`` found. */
export async function fillHistory(
  root: Document | HTMLElement,
  sections: Partial<Record<SectionName, HTMLElement>>,
  history: History,
  answers: SchoolAnswers,
  prefix: string,
  active = () => true,
): Promise<HistoryReport> {
  const report: HistoryReport = { added: [], problems: [] };
  if (sections.jobs) {
    await fillList(
      sections.jobs,
      history.jobs,
      {
        anchor: /job\s*title|^title|position\s*title|\btitle\b/,
        names: /company|employer|organi[sz]ation/,
        nameOf: (job) => job.company,
        titleOf: (job) => job.title,
        describe: (job) => `${job.title} at ${job.company}`,
        fill: fillJob,
      },
      prefix,
      report,
      active,
    );
  }
  if (sections.schools) {
    const schools = history.schools.map((school, index) =>
      index === 0
        ? {
            ...school,
            degree: answers.degree_level || school.degree,
            field: answers.field_of_study || school.field,
            gpa: answers.gpa || undefined,
          }
        : school,
    );
    await fillList(
      sections.schools,
      schools,
      {
        anchor: /school|university|institution|college/,
        names: /school|university|institution|college/,
        nameOf: (school) => school.school,
        describe: (school) => school.school,
        fill: fillSchool,
      },
      prefix,
      report,
      active,
    );
  }
  await fillSkills(root, sections.skills, history.skills, prefix, report, active);
  return report;
}
