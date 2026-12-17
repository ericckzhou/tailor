/**
 * Injected into a tab when the user clicks the extension, or by the background worker on a job site's
 * form for a staged application. It defines functions and does nothing on its own; the background
 * worker calls them. After a fill that follows the form, it watches the page for the form's next step
 * until the user stops it.
 */
import type { Reply } from "../messages";
import type { ConfirmOffer } from "../page/checklist";
import { isConfirmationPage } from "../page/confirmation";
import { fillMatched, fillText, readText, type FillData, type FillReport } from "../page/fill";
import { readJobPlace } from "../page/jobPlace";
import { readPosting } from "../page/posting";
import { armAutoFill, offerConfirm, startSession, stopSession } from "../page/session";

interface TailorPage {
  capture: () => ReturnType<typeof readPosting>;
  place: () => string;
  /**
   * Fill the form now; with ``follow``, keep filling each new step until the user stops it, and with
   * ``autosave``, save the short answers the user gives meanwhile.
   */
  fill: (data: FillData, follow: boolean, autosave: boolean, confirmable?: boolean) => Promise<FillReport>;
  /** Auto-fill a staged application's form once the page shows it: files first, then empty fields. */
  autoFill: (data: FillData) => void;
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
  const confirm: ConfirmOffer = {
    shown: () => isConfirmationPage(location.href, document),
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
    fill: (data, follow, autosave, confirmable = false) =>
      startSession(document, data, {
        prefix,
        follow,
        onStop,
        confirm: confirmable ? confirm : undefined,
        onAnswer: autosave
          ? (answer) => void chrome.runtime.sendMessage({ type: "saveAnswer", ...answer }).catch(() => undefined)
          : undefined,
      }),
    autoFill: (data) =>
      armAutoFill(document, data, {
        prefix,
        follow: true,
        onStop,
        confirm,
        onAttached: () => void chrome.runtime.sendMessage({ type: "attached" }).catch(() => undefined),
      }),
    offerConfirm: () => offerConfirm(document, prefix, confirm, onStop),
    stop: () => stopSession(),
    fillMatched: (matches, data) => fillMatched(matches, data),
    fillText: (id, text) => fillText(id, text),
    readText: (id) => readText(id),
  };
}
