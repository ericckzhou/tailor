/** Read the job posting off the page the user is on: structured data first, then known boards, then the page. */
import { blockText, htmlText, oneLine } from "./text";

export const MAX_POSTING_CHARS = 50_000; // the server's limit
const MIN_SELECTION = 200; // shorter selections are probably a stray click, not a posting

export interface Posting {
  url: string | null;
  title: string;
  company: string;
  text: string;
}

interface Board {
  host: RegExp;
  text: string;
  title?: string;
  company?: string;
}

/** Where each job board keeps the posting. LinkedIn and Indeed block plain fetching, so reading the page is the way in. */
const BOARDS: Board[] = [
  {
    host: /(^|\.)linkedin\.com$/,
    text: ".jobs-description__content, .jobs-box__html-content, #job-details, .description__text",
    title: ".job-details-jobs-unified-top-card__job-title, .top-card-layout__title, h1",
    company: ".job-details-jobs-unified-top-card__company-name, .topcard__org-name-link",
  },
  {
    host: /(^|\.)indeed\.[a-z.]+$/,
    text: "#jobDescriptionText",
    title: ".jobsearch-JobInfoHeader-title, h1",
    company: "[data-testid='inlineHeader-companyName'], [data-company-name]",
  },
  { host: /(^|\.)greenhouse\.io$/, text: ".job__description, #content, .job-post", title: ".job__title h1, .app-title, h1", company: ".company-name" },
  { host: /(^|\.)lever\.co$/, text: ".posting-page .section-wrapper.page-full-width, .posting-page, .content", title: ".posting-headline h2, h2" },
  { host: /(^|\.)ashbyhq\.com$/, text: "[class*='_descriptionText'], [class*='description']", title: "h1" },
  {
    host: /(^|\.)myworkdayjobs\.com$/,
    text: "[data-automation-id='jobPostingDescription']",
    title: "[data-automation-id='jobPostingHeader']",
  },
];

type Json = Record<string, unknown>;

function jobPostings(value: unknown): Json[] {
  if (Array.isArray(value)) return value.flatMap(jobPostings);
  if (!value || typeof value !== "object") return [];
  const item = value as Json;
  const type = item["@type"];
  const isJob = type === "JobPosting" || (Array.isArray(type) && type.includes("JobPosting"));
  return isJob ? [item] : jobPostings(item["@graph"]);
}

function fromStructuredData(doc: Document): Omit<Posting, "url"> | null {
  for (const script of Array.from(doc.querySelectorAll('script[type="application/ld+json"]'))) {
    let data: unknown;
    try {
      data = JSON.parse(script.textContent ?? "");
    } catch {
      continue;
    }
    for (const job of jobPostings(data)) {
      const description = typeof job.description === "string" ? htmlText(job.description) : "";
      if (!description) continue;
      const org = job.hiringOrganization as Json | undefined;
      const title = typeof job.title === "string" ? job.title : "";
      return { title: oneLine(title), company: oneLine(typeof org?.name === "string" ? org.name : ""), text: description };
    }
  }
  return null;
}

function textOf(doc: Document, selector: string | undefined): string {
  if (!selector) return "";
  const el = doc.querySelector(selector);
  return el ? oneLine(el.textContent) : "";
}

function meta(doc: Document, property: string): string {
  return oneLine(doc.querySelector(`meta[property="${property}"]`)?.getAttribute("content"));
}

/** "Backend Developer - Initech | LinkedIn" -> "Backend Developer". */
export function cleanTitle(title: string): string {
  return oneLine(title.split(/\s+[|–—-]\s+/)[0]);
}

function fallbackText(doc: Document): string {
  const main = doc.querySelector("main, [role='main'], article");
  if (main) return blockText(main);
  const body = doc.body.cloneNode(true) as HTMLElement;
  body.querySelectorAll("nav, header, footer, [role='navigation'], [role='banner'], [role='contentinfo']").forEach((el) => el.remove());
  return blockText(body);
}

/** The posting on ``doc``; ``selection`` (what the user highlighted) wins when it is long enough to be one. */
export function readPosting(doc: Document, url: string, selection = ""): Posting {
  const host = (() => {
    try {
      return new URL(url).hostname;
    } catch {
      return "";
    }
  })();
  const link = /^https?:/i.test(url) ? url : null;
  const board = BOARDS.find((b) => b.host.test(host));
  const structured = fromStructuredData(doc);
  const title =
    structured?.title || textOf(doc, board?.title) || cleanTitle(meta(doc, "og:title")) || cleanTitle(doc.title);
  const company = structured?.company || textOf(doc, board?.company) || meta(doc, "og:site_name");

  let text = selection.trim().length >= MIN_SELECTION ? selection.trim() : "";
  if (!text) text = structured?.text ?? "";
  if (!text && board) {
    const el = doc.querySelector(board.text);
    if (el) text = blockText(el);
  }
  if (!text) text = fallbackText(doc);
  return { url: link, title, company, text: text.slice(0, MAX_POSTING_CHARS) };
}
