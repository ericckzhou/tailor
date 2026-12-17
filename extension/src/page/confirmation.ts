/**
 * Whether a page is a tracking system's "application received" page. Deterministic, per system: it
 * only decides when the checklist offers "I submitted this"; it never confirms anything by itself.
 */

const SUBMITTED = /application (was )?submitted|thank you for applying/i;

/** The page's own text, without the checklist (which lives in a shadow root and isn't in it anyway). */
function mainText(doc: Document): string {
  return (doc.querySelector("main, [role='main']") ?? doc.body)?.textContent ?? "";
}

export function isConfirmationPage(url: string, doc: Document): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:") return false;
  const host = parsed.hostname;
  const path = parsed.pathname.replace(/\/+$/, "");
  if (/(^|\.)greenhouse\.io$/.test(host)) return path.endsWith("/confirmation");
  if (/(^|\.)lever\.co$/.test(host)) return path.endsWith("/thanks");
  if (/(^|\.)(ashbyhq|myworkdayjobs)\.com$/.test(host)) return SUBMITTED.test(mainText(doc));
  return false;
}
