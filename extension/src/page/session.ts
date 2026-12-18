/**
 * One "Fill this form" on a page: the fill itself, the on-page checklist, and, when the user asked
 * for it, the watch that fills each later step of the form as it appears.
 */
import { ATTACH_QUIET, isApplicationForm, waitForQuiet, watchSteps, type Watch } from "./autofill";
import { CHECKLIST_ID, createChecklist, type Checklist, type ConfirmOffer } from "./checklist";
import type { CustomAnswer } from "./answers";
import { attachFiles, fillForm, type FillData, type FillReport, type SetFiles } from "./fill";
import { watchTyped } from "./learn";

export interface SessionOptions {
  prefix: string;
  /** Keep filling new steps after this one. */
  follow: boolean;
  /** The user closed the checklist or stopped the watch. */
  onStop?: () => void;
  setFiles?: SetFiles;
  stillCurrent?: () => boolean;
  /** Save each short answer the user gives on the page, as they leave the field. */
  onAnswer?: (answer: CustomAnswer) => void;
  /** Offer "I submitted this" once the page says the application went in. */
  confirm?: ConfirmOffer;
  /** Files attached before this fill (auto-fill attaches first), for the checklist. */
  attached?: string[];
  /** Fields already tried before this fill. */
  seen?: WeakSet<Element>;
}

/** How long to wait after the user types or clicks before ticking the checklist again. */
export const TICK = { ms: 300 };

let current: { stop: () => void } | null = null;
// An auto-fill waiting for the form to appear, or for the page to settle after attaching.
let armed: { stop: () => void } | null = null;

/** Stop the running session on this page, if any, and any auto-fill still waiting; the page keeps what was filled. */
export function stopSession(): void {
  armed?.stop();
  armed = null;
  current?.stop();
  current = null;
}

function mine(mutation: MutationRecord): boolean {
  const nodes = [...Array.from(mutation.addedNodes), ...Array.from(mutation.removedNodes)];
  return nodes.length > 0 && nodes.every((n) => (n as Element).id === CHECKLIST_ID);
}

function something(report: FillReport): boolean {
  const { filled, attached, left, kept, added = [], problems = [] } = report;
  return filled.length + attached.length + left.length + kept + added.length + problems.length > 0;
}

/** Fill the form on ``doc`` now and show the checklist; with ``follow``, keep filling each new step. */
export async function startSession(doc: Document, data: FillData, options: SessionOptions): Promise<FillReport> {
  stopSession();
  const seen = options.seen ?? new WeakSet<Element>();
  const filled = await fillForm(doc, doc.location?.hostname ?? "", data, {
    prefix: options.prefix,
    seen,
    setFiles: options.setFiles,
    stillCurrent: options.stillCurrent,
  });
  const report = { ...filled, attached: [...(options.attached ?? []), ...filled.attached] };
  const stopSaving = options.onAnswer ? watchTyped(doc, data.custom, options.prefix, options.onAnswer) : () => undefined;
  if (!options.follow && !something(report)) {
    current = { stop: stopSaving };
    return report;
  }

  let watch: Watch | null = null;
  let tick: ReturnType<typeof setTimeout> | undefined;
  let checklist: Checklist | null = null;
  const EVENTS = ["input", "change", "click"] as const;

  const later = () => {
    clearTimeout(tick);
    tick = setTimeout(() => checklist?.refresh(), TICK.ms);
  };
  // Answers the user gives tick the list; a step change drops the old step's items.
  const observer = new MutationObserver((mutations) => {
    if (!mutations.every(mine)) later();
  });
  const stop = () => {
    stopSaving();
    watch?.stop();
    clearTimeout(tick);
    observer.disconnect();
    for (const type of EVENTS) doc.removeEventListener(type, later, true);
    checklist?.remove();
    if (current?.stop === stop) current = null;
  };

  // The panel shows in a frame once it has something to say: a frame with no form (an embedded video,
  // a chat widget, the page around an embedded form) only watches.
  const show = (more: FillReport) => {
    if (!checklist && !something(more) && !options.confirm?.shown()) return;
    checklist ??= createChecklist(doc, {
      prefix: options.prefix,
      following: options.follow,
      confirm: options.confirm,
      onClose: () => {
        stop();
        options.onStop?.();
      },
    });
    checklist.add(more);
  };
  show(report);
  for (const type of EVENTS) doc.addEventListener(type, later, true);
  observer.observe(doc.body, { childList: true, subtree: true });

  if (options.follow) {
    watch = watchSteps(doc, data, {
      prefix: options.prefix,
      seen,
      ignore: mine,
      stillCurrent: options.stillCurrent,
      onBusy: (busy) => checklist?.busy(busy),
      onFill: show,
    });
  }
  current = { stop };
  return report;
}

export interface AutoFillOptions extends SessionOptions {
  /** The staged files went onto the form: the background may now bind this tab to them. */
  onAttached: (names: string[]) => void;
  /** The page's host, for its tracking system's field names; the document's own by default. */
  host?: string;
}

/**
 * Auto-fill for a staged application: wait until ``doc`` is the application form (now, or once a later
 * step draws it), attach the resume and letter first, let the page settle while the site reads the resume,
 * then fill only what is still empty and keep following the form. Clicks nothing and submits nothing.
 * Does nothing while a fill already runs on the page; Stop cancels it at any point.
 */
export function armAutoFill(doc: Document, data: FillData, options: AutoFillOptions): void {
  if (armed || current) return;
  const host = options.host ?? doc.location?.hostname ?? "";
  let stopped = false;
  let observer: MutationObserver | null = null;
  let check: ReturnType<typeof setTimeout> | undefined;
  const stop = () => {
    stopped = true;
    observer?.disconnect();
    clearTimeout(check);
  };
  armed = { stop };

  const go = async () => {
    observer?.disconnect();
    if (options.stillCurrent && !options.stillCurrent()) { armed = null; return; }
    const seen = new WeakSet<Element>();
    const attached = attachFiles(doc, host, data.files, { prefix: options.prefix, setFiles: options.setFiles, seen });
    if (attached.length) options.onAttached(attached);
    await waitForQuiet(doc, ATTACH_QUIET, mine);
    if (stopped) return;
    if (options.stillCurrent && !options.stillCurrent()) { armed = null; return; }
    armed = null;
    // "I submitted this" binds to what was attached here; with nothing attached there is nothing to confirm.
    const confirm = attached.length ? options.confirm : undefined;
    await startSession(doc, { ...data, files: {} }, { ...options, follow: true, attached, seen, confirm });
  };

  if (isApplicationForm(doc, host)) {
    void go();
    return;
  }
  // A posting page, or a Workday step before the one with the upload: look again as the page changes.
  observer = new MutationObserver(() => {
    clearTimeout(check);
    check = setTimeout(() => {
      if (!stopped && isApplicationForm(doc, host)) void go();
    }, TICK.ms);
  });
  observer.observe(doc.body ?? doc.documentElement, { childList: true, subtree: true });
}

/**
 * On a page that says the application went in (after a full page load, so no fill runs here), show just
 * the "I submitted this" button. False when the page doesn't look like such a page.
 */
export function offerConfirm(doc: Document, prefix: string, confirm: ConfirmOffer, onClose: () => void): boolean {
  if (current || !confirm.shown()) return false;
  const checklist = createChecklist(doc, { prefix, following: false, confirm, onClose: () => {
    current = null;
    onClose();
  } });
  checklist.add({ filled: [], attached: [], kept: 0, left: [] });
  current = { stop: () => checklist.remove() };
  return true;
}
