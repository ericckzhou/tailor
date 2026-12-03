/**
 * Injected into a tab only when the user clicks the extension. It defines functions and does
 * nothing on its own; the background worker calls them. After a fill the user asked to follow the
 * form, it watches the page for the form's next step until the user stops it.
 */
import { fillMatched, fillText, readText, type FillData, type FillReport } from "../page/fill";
import { readJobPlace } from "../page/jobPlace";
import type { CustomAnswer } from "../page/answers";
import { typedAnswers, type TypedAnswer } from "../page/learn";
import { readPosting } from "../page/posting";
import { startSession, stopSession } from "../page/session";

interface TailorPage {
  capture: () => ReturnType<typeof readPosting>;
  place: () => string;
  /** Fill the form now; with ``follow``, keep filling each new step until the user stops it. */
  fill: (data: FillData, follow: boolean) => Promise<FillReport>;
  stop: () => void;
  fillMatched: (matches: Record<string, string>, data: FillData) => ReturnType<typeof fillMatched>;
  fillText: (id: string, text: string) => ReturnType<typeof fillText>;
  readText: (id: string) => ReturnType<typeof readText>;
  /** The custom questions the user answered on this page, to offer saving. */
  typed: (saved: CustomAnswer[]) => TypedAnswer[];
}

declare global {
  // eslint-disable-next-line no-var
  var __tailor: TailorPage | undefined;
}

if (!globalThis.__tailor) {
  // Each frame gets its own id prefix so field ids stay unique across a tab's frames.
  const prefix = `f${Math.random().toString(36).slice(2, 8)}_`;
  globalThis.__tailor = {
    capture: () => readPosting(document, location.href, String(window.getSelection() ?? "")),
    place: () => readJobPlace(document),
    fill: (data, follow) =>
      startSession(document, data, {
        prefix,
        follow,
        // The checklist's Stop: the background then stops filling this tab after a reload, too.
        onStop: () => void chrome.runtime.sendMessage({ type: "stopFollowing" }).catch(() => undefined),
      }),
    stop: () => stopSession(),
    fillMatched: (matches, data) => fillMatched(matches, data),
    fillText: (id, text) => fillText(id, text),
    readText: (id) => readText(id),
    typed: (saved) => typedAnswers(document, location.host, saved, prefix),
  };
}
