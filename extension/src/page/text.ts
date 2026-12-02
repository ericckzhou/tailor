/** Readable text out of page markup, with line breaks where blocks end (jsdom has no innerText). */

const BLOCKS = new Set([
  "ADDRESS", "ARTICLE", "ASIDE", "BLOCKQUOTE", "DD", "DIV", "DL", "DT", "FIELDSET", "FIGCAPTION", "FIGURE", "FOOTER",
  "FORM", "H1", "H2", "H3", "H4", "H5", "H6", "HEADER", "HR", "LI", "MAIN", "NAV", "OL", "P", "PRE", "SECTION", "TABLE",
  "TR", "UL",
]); // prettier-ignore
const SKIPPED = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "SVG", "IFRAME", "CANVAS", "BUTTON", "SELECT", "INPUT", "TEXTAREA"]);

function walk(node: Node, out: string[]): void {
  if (node.nodeType === Node.TEXT_NODE) {
    out.push((node.textContent ?? "").replace(/\s+/g, " "));
    return;
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return;
  const el = node as Element;
  const tag = el.tagName.toUpperCase();
  if (SKIPPED.has(tag) || el.hasAttribute("hidden") || el.getAttribute("aria-hidden") === "true") return;
  if (tag === "BR") {
    out.push("\n");
    return;
  }
  const block = BLOCKS.has(tag);
  if (block) out.push("\n");
  if (tag === "LI") out.push("- ");
  for (const child of Array.from(el.childNodes)) walk(child, out);
  if (block) out.push("\n");
}

/** The text of ``el``: one line per block, list items as "- ", no blank lines. */
export function blockText(el: Node): string {
  const out: string[] = [];
  walk(el, out);
  return out
    .join("")
    .split("\n")
    .map((line) => line.replace(/[ \t ]+/g, " ").trim())
    .join("\n")
    .replace(/\n{2,}/g, "\n")
    .trim();
}

/** Text from an HTML string (a JobPosting description), without running anything in it. */
export function htmlText(html: string): string {
  // A DOMParser document is inert: its scripts never run and its images never load.
  return blockText(new DOMParser().parseFromString(html, "text/html").body);
}

/** One line, no runs of spaces, at most ``max`` characters. */
export function oneLine(text: string | null | undefined, max = 300): string {
  return (text ?? "").replace(/\s+/g, " ").trim().slice(0, max);
}
