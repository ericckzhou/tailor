/**
 * One "Fill this form" on a page: the fill itself, the on-page checklist, and, when the user asked
 * for it, the watch that fills each later step of the form as it appears.
 */
import { watchSteps, type Watch } from "./autofill";
import { CHECKLIST_ID, createChecklist, type Checklist } from "./checklist";
import type { CustomAnswer } from "./answers";
import { fillForm, type FillData, type FillReport, type SetFiles } from "./fill";
import { watchTyped } from "./learn";

export interface SessionOptions {
  prefix: string;
  /** Keep filling new steps after this one. */
  follow: boolean;
  /** The user closed the checklist or stopped the watch. */
  onStop?: () => void;
  setFiles?: SetFiles;
  /** Save each short answer the user gives on the page, as they leave the field. */
  onAnswer?: (answer: CustomAnswer) => void;
}

/** How long to wait after the user types or clicks before ticking the checklist again. */
export const TICK = { ms: 300 };

let current: { stop: () => void } | null = null;

/** Stop the running session on this page, if any; the page keeps what was filled. */
export function stopSession(): void {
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
  const seen = new WeakSet<Element>();
  const report = await fillForm(doc, doc.location?.hostname ?? "", data, {
    prefix: options.prefix,
    seen,
    setFiles: options.setFiles,
  });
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
    if (!checklist && !something(more)) return;
    checklist ??= createChecklist(doc, {
      prefix: options.prefix,
      following: options.follow,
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
      onBusy: (busy) => checklist?.busy(busy),
      onFill: show,
    });
  }
  current = { stop };
  return report;
}
