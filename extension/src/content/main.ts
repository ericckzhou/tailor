/**
 * Injected into a tab when the user clicks the extension, or by the background worker on a job site's
 * form for a staged application. It defines functions and does nothing on its own; the background
 * worker calls them. After a fill that follows the form, it watches the page for the form's next step
 * until the user stops it.
 */
import type { ExpectedAttachments, Reply } from "../messages";
import type { ConfirmOffer } from "../page/checklist";
import { fillMatched, fillText, readText, type FillData, type FillReport } from "../page/fill";
import { readJobPlace } from "../page/jobPlace";
import { prepareReview } from "../page/review";
import { readPosting } from "../page/posting";
import { armAutoFill, offerConfirm, startSession, stopSession } from "../page/session";

interface TailorPage {
  capture: () => ReturnType<typeof readPosting>;
  place: () => string;
  /**
   * Fill the form now; with ``follow``, keep filling each new step until the user stops it, and with
   * ``autosave``, save the short answers the user gives meanwhile.
   */
  fill: (data: FillData, follow: boolean, autosave: boolean, expectedUrl?: string) => Promise<FillReport>;
  /** Auto-fill a staged application's form once the page shows it: files first, then empty fields. */
  autoFill: (data: FillData, url?: string, sessionId?: string) => void;
  prepareReview: (url: string, expected: ExpectedAttachments, binding: string) => Promise<string | null>;
  armReview: (binding: string) => boolean;
  hasReceipt: (binding: string) => boolean;
  /** Show "I submitted this" when the page says the application went in; false when it doesn't. */
  offerConfirm: () => boolean;
  stop: () => void;
  fillMatched: (matches: Record<string, string>, data: FillData) => ReturnType<typeof fillMatched>;
  fillText: (id: string, text: string) => ReturnType<typeof fillText>;
  readText: (id: string) => ReturnType<typeof readText>;
}

declare global {
  // eslint-disable-next-line no-var
  var __tailor: TailorPage | undefined;
}

if (!globalThis.__tailor) {
  // Each frame gets its own id prefix so field ids stay unique across a tab's frames.
  const prefix = `f${Math.random().toString(36).slice(2, 8)}_`;
  // The checklist's Stop: the background then stops filling this tab after a reload, too.
  const onStop = () => void chrome.runtime.sendMessage({ type: "stopFollowing" }).catch(() => undefined);
  // Only the message's type goes: the background confirms what it recorded attaching in this tab.
  let review: Awaited<ReturnType<typeof prepareReview>> | undefined;
  let reviewSequence = 0;
  let reviewedBinding: string | undefined;
  const clearReview = () => { reviewSequence++; review?.stop(); review = undefined; reviewedBinding = undefined; };
  const confirm: ConfirmOffer = {
    shown: () => review?.receipt() === true,
    send: async () => {
      try {
        const reply = (await chrome.runtime.sendMessage({ type: "confirmSubmitted" })) as Reply<unknown> | undefined;
        return reply?.ok ? null : (reply?.error ?? "Tailor didn't answer. Confirm it from the extension's popup.");
      } catch {
        return "Tailor didn't answer. Confirm it from the extension's popup.";
      }
    },
  };
  globalThis.__tailor = {
    capture: () => readPosting(document, location.href, String(window.getSelection() ?? "")),
    place: () => readJobPlace(document),
    fill: (data, follow, autosave, expectedUrl) => {
      if (expectedUrl && location.href !== expectedUrl) throw new Error("The application document changed.");
      clearReview();
      return startSession(document, data, {
        prefix,
        follow,
        onStop,
        stillCurrent: expectedUrl ? () => location.href === expectedUrl : undefined,
        onAnswer: autosave
          ? (answer) => void chrome.runtime.sendMessage({ type: "saveAnswer", ...answer }).catch(() => undefined)
          : undefined,
      });
    },
    autoFill: (data, url, sessionId) =>
      armAutoFill(document, data, {
        prefix,
        follow: true,
        onStop,
        stillCurrent: url ? () => location.href === url : undefined,
        onAttached: (names) => void chrome.runtime.sendMessage({ type: "attached", names, sessionId }).catch(() => undefined),
      }),
    async prepareReview(url, expected, binding) {
      stopSession();
      clearReview();
      const sequence = reviewSequence;
      try {
        const prepared = await prepareReview(document, url, expected);
        if (sequence !== reviewSequence) {
          prepared.stop();
          return "The application document changed during review.";
        }
        review = prepared;
        reviewedBinding = binding;
        return null;
      } catch (error) {
        return error instanceof Error ? error.message : "Unable to verify the attachments.";
      }
    },
    armReview: (binding) => reviewedBinding === binding && review?.arm() === true,
    hasReceipt: (binding) => reviewedBinding === binding && review?.receipt() === true,
    offerConfirm: () => offerConfirm(document, prefix, confirm, onStop),
    stop: () => { clearReview(); stopSession(); },
    fillMatched: (matches, data) => fillMatched(matches, data),
    fillText: (id, text) => fillText(id, text),
    readText: (id) => readText(id),
  };
}
