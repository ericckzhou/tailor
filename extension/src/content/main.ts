/**
 * Injected into a tab only when the user clicks the extension. It defines functions and does
 * nothing on its own; the background worker calls them.
 */
import { fillForm, fillMatched, fillText, type FillData } from "../page/fill";
import { readJobPlace } from "../page/jobPlace";
import { readPosting } from "../page/posting";

interface TailorPage {
  capture: () => ReturnType<typeof readPosting>;
  place: () => string;
  fill: (data: FillData) => ReturnType<typeof fillForm>;
  fillMatched: (matches: Record<string, string>, data: FillData) => ReturnType<typeof fillMatched>;
  fillText: (id: string, text: string) => ReturnType<typeof fillText>;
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
    fill: (data) => fillForm(document, location.hostname, data, { prefix }),
    fillMatched: (matches, data) => fillMatched(matches, data),
    fillText: (id, text) => fillText(id, text),
  };
}
