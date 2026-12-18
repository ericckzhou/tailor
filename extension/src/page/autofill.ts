/**
 * Keep filling a multi-step form as the user moves through it (Workday's My Information, My Experience,
 * Application Questions...). Each step is filled once, when its fields appear; nothing is tried twice,
 * nothing is clicked to move on, and nothing is submitted.
 */
import { adapterKeys } from "./adapters";
import { collectFields, hasAnswer } from "./fields";
import { fillForm, type FillData, type FillReport } from "./fill";
import { findSections } from "./history";

export interface Watch {
  /** Stop watching; the page is left as it is. */
  stop: () => void;
}

export interface WatchOptions {
  prefix: string;
  stillCurrent?: () => boolean;
  /** Fields and sections tried so far, shared with the fill that started the watch. */
  seen: WeakSet<Element>;
  /** Each step's fill, as it finishes. */
  onFill: (report: FillReport) => void;
  /** Called with true while a fill runs, so a view can say so. */
  onBusy?: (busy: boolean) => void;
  /** Changes that are not the form's own (the checklist panel coming and going). */
  ignore?: (mutation: MutationRecord) => boolean;
}

/** How long the page must stay still before a new step counts as drawn, and the longest wait regardless. */
export const QUIET = { still: 700, most: 3000 };
// A page that keeps emptying fields again could otherwise keep Tailor busy forever.
const MAX_RUNS = 40;
const OPEN_POPUP = "[aria-haspopup][aria-expanded='true'], [role='combobox'][aria-expanded='true']";

/** Whether the page shows something the watch hasn't tried: an empty field, or an experience section to fill. */
export function hasNewWork(root: Document | HTMLElement, data: FillData, seen: WeakSet<Element>, prefix: string): boolean {
  const fresh = collectFields(root, prefix).some((f) => !seen.has(f.elements[0]!) && !hasAnswer(f));
  if (fresh) return true;
  return !!data.history && Object.values(findSections(root)).some((section) => !seen.has(section));
}

/** Watch ``doc`` and fill each new step with ``data``. */
export function watchSteps(doc: Document, data: FillData, options: WatchOptions): Watch {
  const { prefix, seen, onFill, onBusy, stillCurrent, ignore = () => false } = options;
  let filling = false;
  let stopped = false;
  let runs = 0;
  let still: ReturnType<typeof setTimeout> | undefined;
  let most: ReturnType<typeof setTimeout> | undefined;

  const clear = () => {
    clearTimeout(still);
    clearTimeout(most);
    still = most = undefined;
  };

  const run = async () => {
    clear();
    if (stopped || filling || runs >= MAX_RUNS || stillCurrent?.() === false) return;
    // The user has a dropdown open: filling now would pull focus out of it. Closing it changes the page.
    if (doc.querySelector(OPEN_POPUP)) return;
    if (!hasNewWork(doc, data, seen, prefix)) return;
    filling = true;
    runs += 1;
    onBusy?.(true);
    try {
      const report = await fillForm(doc, doc.location?.hostname ?? "", data, { prefix, seen, stillCurrent: () => !stopped && stillCurrent?.() !== false });
      if (!stopped) onFill(report);
    } finally {
      filling = false;
      onBusy?.(false);
    }
    // Answers can reveal more fields ("Yes" opens a follow-up question); look again once things settle.
    schedule();
  };

  const schedule = () => {
    if (stopped) return;
    clearTimeout(still);
    still = setTimeout(() => void run(), QUIET.still);
    most ??= setTimeout(() => void run(), QUIET.most);
  };

  const observer = new MutationObserver((mutations) => {
    if (filling) return; // Tailor's own typing and clicking
    if (mutations.every(ignore)) return;
    schedule();
  });
  observer.observe(doc.body, { childList: true, subtree: true });

  return {
    stop: () => {
      stopped = true;
      observer.disconnect();
      clear();
    },
  };
}

/** How long the page must stay still after the resume goes on, and the longest wait regardless. */
export const ATTACH_QUIET = { quietMs: 1500, maxMs: 15000 };

/**
 * Resolve once ``doc`` has had no changes for ``quietMs``, or after ``maxMs`` at most: a site that reads
 * the uploaded resume fills fields from it meanwhile, and those then count as answered. ``ignore`` skips
 * changes that are not the page's own.
 */
export function waitForQuiet(
  doc: Document,
  { quietMs, maxMs }: { quietMs: number; maxMs: number } = ATTACH_QUIET,
  ignore: (mutation: MutationRecord) => boolean = () => false,
): Promise<void> {
  return new Promise((resolve) => {
    let still: ReturnType<typeof setTimeout>;
    const done = () => {
      observer.disconnect();
      clearTimeout(still);
      clearTimeout(most);
      resolve();
    };
    const observer = new MutationObserver((mutations) => {
      if (mutations.every(ignore)) return;
      clearTimeout(still);
      still = setTimeout(done, quietMs);
    });
    observer.observe(doc.body ?? doc.documentElement, { childList: true, subtree: true, attributes: true, characterData: true });
    still = setTimeout(done, quietMs);
    const most = setTimeout(done, maxMs);
  });
}

/**
 * Whether ``doc`` is an application form: the page's tracking system shows its resume upload (on Workday,
 * the step that has it). A posting page with only an Apply button is not one.
 */
export function isApplicationForm(doc: Document, host: string): boolean {
  return [...adapterKeys(doc, host).values()].includes("resume");
}
