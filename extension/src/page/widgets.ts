/**
 * Dropdowns drawn by scripts instead of a native <select>: Workday's list buttons and search
 * prompts, and ARIA comboboxes such as react-select. Their options only exist once opened, so
 * filling one means opening it, finding the option that says the same as the answer, and pressing it.
 */
import { isShown, key, press, setValue, sleep, waitFor, WAIT } from "./dom";
import { normalize } from "./classify";
import { isPlaceholder, pickOption } from "./options";
import { oneLine } from "./text";

export interface Widget {
  /** One answer, or a list the answer is added to. */
  kind: "choice" | "multi";
  /** The answer is typed into the control to find its option. */
  typed: boolean;
  /** Workday's search prompts only search when Enter is pressed. */
  enterSearches: boolean;
}

const WORKDAY_MULTI = "input[data-uxi-widget-type='selectinput'], [data-automation-id='multiselectInputContainer'] input";
export const WIDGET_SELECTOR = `button[aria-haspopup='listbox'], [role='combobox']:not(select), ${WORKDAY_MULTI}`;
const OPTION = "[role='option'], [data-automation-id='promptOption']";
// Where a typed widget shows what was picked: react-select's value, Workday's chosen-item pills.
const CHOSEN =
  "[class*='singleValue'], [class*='single-value'], [class*='multiValue'], [class*='multi-value'], [data-automation-id='selectedItem']";

/** What kind of custom dropdown ``el`` is, or null for anything else. */
export function widgetOf(el: Element): Widget | null {
  if (el.matches(WORKDAY_MULTI)) return { kind: "multi", typed: true, enterSearches: true };
  if (el.tagName === "SELECT") return null;
  if (el.tagName === "INPUT") {
    if (el.getAttribute("role") !== "combobox") return null;
    const multi = !!el.closest("[class*='is-multi']");
    return { kind: multi ? "multi" : "choice", typed: true, enterSearches: false };
  }
  if (el.matches("button[aria-haspopup='listbox'], [role='combobox']")) {
    return { kind: "choice", typed: false, enterSearches: false };
  }
  return null;
}

const CONTROL = "input:not([type='hidden']), select, textarea, button[aria-haspopup='listbox']";

/**
 * Where a typed widget lists what was picked: its nearest container holding chosen items, never one
 * that also holds another control, whose choice would be read as this one's.
 */
function chosenBox(el: HTMLElement): Element | null {
  let node = el.parentElement;
  for (let depth = 0; node && depth < 4; depth += 1, node = node.parentElement) {
    if (Array.from(node.querySelectorAll(CONTROL)).some((other) => other !== el && isShown(other))) break;
    if (node.querySelector(CHOSEN)) return node;
    if (node.matches("[data-automation-id^='formField']")) break;
  }
  return null;
}

/** The text a widget currently shows as its answer; "" when nothing is picked. */
export function shownValue(el: HTMLElement, widget: Widget): string {
  if (!widget.typed) return oneLine(el.textContent);
  const chosen = chosenBox(el)?.querySelector(CHOSEN);
  return chosen ? oneLine(chosen.textContent) : oneLine((el as HTMLInputElement).value);
}

/** Every answer a typed widget shows as picked, e.g. the skills already in a skills list. */
export function chosenValues(el: HTMLElement): string[] {
  const box = chosenBox(el);
  return box ? Array.from(box.querySelectorAll(CHOSEN)).map((c) => oneLine(c.textContent)) : [];
}

function chosenCount(el: HTMLElement): number {
  return chosenValues(el).length;
}

export function widgetAnswered(el: HTMLElement, widget: Widget): boolean {
  const shown = shownValue(el, widget);
  return shown !== "" && !isPlaceholder(shown);
}

export function optionText(option: Element): string {
  const labelled = option.matches("[data-automation-label]") ? option : option.querySelector("[data-automation-label]");
  return oneLine(labelled?.getAttribute("data-automation-label") || option.textContent);
}

/** The options showing for ``trigger``: in the list it controls, else in any open list on the page. */
export function openOptions(trigger: HTMLElement): HTMLElement[] {
  const doc = trigger.ownerDocument;
  const ids = `${trigger.getAttribute("aria-controls") ?? ""} ${trigger.getAttribute("aria-owns") ?? ""}`
    .split(/\s+/)
    .filter(Boolean);
  const lists = ids.map((id) => doc.getElementById(id)).filter((l): l is HTMLElement => !!l);
  const found = (lists.length ? lists : [doc]).flatMap((scope) =>
    Array.from(scope.querySelectorAll<HTMLElement>(OPTION)).filter((o) => o !== trigger && isShown(o)),
  );
  // A Workday option can be a promptOption inside a role=option row: keep the row.
  return found.filter((o) => !found.some((other) => other !== o && other.contains(o)));
}

function isOpen(trigger: HTMLElement): boolean {
  return trigger.getAttribute("aria-expanded") === "true" || openOptions(trigger).length > 0;
}

/** Options, once they have stopped changing (a search can show stale results first); [] if none show within ``ms``. */
async function settledOptions(trigger: HTMLElement, ms = WAIT.open): Promise<HTMLElement[]> {
  const first = await waitFor(() => {
    const options = openOptions(trigger);
    return options.length ? options : null;
  }, ms);
  if (!first) return [];
  await sleep(WAIT.poll * 2);
  return openOptions(trigger);
}

async function close(trigger: HTMLElement, widget: Widget, picked: boolean): Promise<void> {
  // Clear first: clearing is typing, and typing opens a react-select's menu again.
  if (widget.typed && !picked && (trigger as HTMLInputElement).value) setValue(trigger as HTMLInputElement, "");
  if (isOpen(trigger)) key(trigger.ownerDocument.activeElement ?? trigger, "Escape");
  trigger.blur();
  await sleep(WAIT.poll);
  // Some lists ignore the first Escape when focus has moved on; try once more from the trigger itself.
  if (trigger.getAttribute("aria-expanded") === "true") {
    trigger.focus();
    key(trigger, "Escape");
    trigger.blur();
    await sleep(WAIT.poll);
  }
}

/** Type ``text`` one key at a time, for lists that jump to what is typed. */
function typeAhead(trigger: HTMLElement, text: string): void {
  const target = trigger.ownerDocument.activeElement ?? trigger;
  for (const char of text) key(target, char);
}

/** Which of the option texts to press, or -1 for none. */
export type Picker = (options: string[], answer: string) => number;

/** Only the option that reads exactly as ``answer``: a skill list must not add "JavaScript API" for "JavaScript". */
export const pickExact: Picker = (options, answer) => {
  const wanted = normalize(answer);
  return options.findIndex((option) => normalize(option) === wanted);
};

/** What to type to find ``answer``: the whole of it, then its first part ("Toronto" for "Toronto, ON, Canada"). */
function searchesFor(answer: string): string[] {
  const head = answer.split(",")[0]!.trim();
  return head && head !== answer.trim() ? [answer, head] : [answer];
}

/** The option to press for ``answer`` among those showing for ``el``, opening, typing or searching as it must. */
async function findOption(el: HTMLElement, widget: Widget, answer: string, pick: Picker, current: () => boolean): Promise<HTMLElement | null> {
  const chosen = (options: HTMLElement[]) => options[pick(options.map(optionText), answer)] ?? null;
  if (widget.enterSearches) {
    // Opening a Workday prompt shows its default list; the search's results replace it only once the server answers.
    const listOf = () => openOptions(el).map(optionText).join("\n");
    const before = listOf();
    setValue(el as HTMLInputElement, answer);
    key(el, "Enter");
    const fresh = await waitFor(() => {
      const options = openOptions(el);
      return options.length && (chosen(options) || listOf() !== before) ? options : null;
    }, WAIT.open * 2);
    if (!fresh) return null;
    return chosen(fresh) ?? chosen(await settledOptions(el));
  }
  // Read the whole list first: typing filters out options worded differently ("Asian" for "East Asian").
  const listed = await settledOptions(el, widget.typed ? WAIT.settle : WAIT.open);
  if (!current()) return null;
  const found = chosen(listed);
  if (found) return found;
  if (!widget.typed) {
    if (!listed.length) return null;
    // A long list may only draw the options near the top until something is typed.
    typeAhead(el, answer);
    return chosen(await settledOptions(el));
  }
  for (const text of searchesFor(answer)) {
    if (!current()) return null;
    setValue(el as HTMLInputElement, text);
    const option = chosen(await settledOptions(el, WAIT.open * 2));
    if (option) return option;
  }
  return null;
}

/** Open ``el``, pick the option meaning ``answer`` and close it again; false when no option means it. */
export async function fillWidget(
  el: HTMLElement, widget: Widget, answer: string, pick: Picker = pickOption, current = () => true,
): Promise<boolean> {
  const canWrite = () => el.isConnected && current();
  if (!canWrite()) return false;
  press(el);
  const option = await findOption(el, widget, answer, pick, canWrite);
  if (!canWrite()) return false;
  if (!option) {
    await close(el, widget, false);
    return false;
  }
  const before = chosenCount(el);
  press(option);
  // A list that already holds answers must gain one; otherwise it must show one.
  const done = await waitFor(() => (before ? chosenCount(el) > before : widgetAnswered(el, widget)), WAIT.settle);
  if (canWrite()) await close(el, widget, true);
  return !!done;
}
