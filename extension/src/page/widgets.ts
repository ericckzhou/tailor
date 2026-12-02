/**
 * Dropdowns drawn by scripts instead of a native <select>: Workday's list buttons and search
 * prompts, and ARIA comboboxes such as react-select. Their options only exist once opened, so
 * filling one means opening it, finding the option that says the same as the answer, and pressing it.
 */
import { isShown, key, press, setValue, sleep, waitFor, WAIT } from "./dom";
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

/** The text a widget currently shows as its answer; "" when nothing is picked. */
export function shownValue(el: HTMLElement, widget: Widget): string {
  if (!widget.typed) return oneLine(el.textContent);
  let node = el.parentElement;
  for (let depth = 0; node && depth < 4; depth += 1, node = node.parentElement) {
    const chosen = node.querySelector(CHOSEN);
    if (chosen) return oneLine(chosen.textContent);
    if (node.matches("[data-automation-id^='formField']")) break;
  }
  return oneLine((el as HTMLInputElement).value);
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

/** Options, once they have stopped changing (a search can show stale results first). */
async function settledOptions(trigger: HTMLElement): Promise<HTMLElement[]> {
  const first = await waitFor(() => {
    const options = openOptions(trigger);
    return options.length ? options : null;
  });
  if (!first) return [];
  await sleep(WAIT.poll * 2);
  return openOptions(trigger);
}

async function close(trigger: HTMLElement, widget: Widget, picked: boolean): Promise<void> {
  if (isOpen(trigger)) key(trigger.ownerDocument.activeElement ?? trigger, "Escape");
  if (widget.typed && !picked) setValue(trigger as HTMLInputElement, "");
  trigger.blur();
  await sleep(WAIT.poll);
}

/** Type ``text`` one key at a time, for lists that jump to what is typed. */
function typeAhead(trigger: HTMLElement, text: string): void {
  const target = trigger.ownerDocument.activeElement ?? trigger;
  for (const char of text) key(target, char);
}

/** Open ``el``, pick the option meaning ``answer`` and close it again; false when no option means it. */
export async function fillWidget(el: HTMLElement, widget: Widget, answer: string): Promise<boolean> {
  press(el);
  if (widget.typed) {
    setValue(el as HTMLInputElement, answer);
    if (widget.enterSearches) key(el, "Enter");
  }
  let options = await settledOptions(el);
  let index = pickOption(options.map(optionText), answer);
  if (index < 0 && !widget.typed && options.length) {
    // A long list may only draw the options near the top until something is typed.
    typeAhead(el, answer);
    options = await settledOptions(el);
    index = pickOption(options.map(optionText), answer);
  }
  const option = options[index];
  if (!option) {
    await close(el, widget, false);
    return false;
  }
  press(option);
  const done = await waitFor(() => widgetAnswered(el, widget), WAIT.settle);
  await close(el, widget, true);
  return !!done;
}
