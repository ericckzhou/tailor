/** Where the job is, read off the posting: structured data first, then where known boards print it. */
import { oneLine } from "./text";

type Json = Record<string, unknown>;

/** Country codes job boards put in structured data; spelled out so "CA" isn't read as California. */
const CODES: Record<string, string> = {
  US: "United States", CA: "Canada", GB: "United Kingdom", UK: "United Kingdom", IE: "Ireland", DE: "Germany",
  FR: "France", NL: "Netherlands", ES: "Spain", IT: "Italy", PT: "Portugal", SE: "Sweden", NO: "Norway",
  DK: "Denmark", FI: "Finland", CH: "Switzerland", AT: "Austria", BE: "Belgium", PL: "Poland", IN: "India",
  SG: "Singapore", JP: "Japan", KR: "South Korea", CN: "China", HK: "Hong Kong", TW: "Taiwan", AU: "Australia",
  NZ: "New Zealand", BR: "Brazil", MX: "Mexico", AR: "Argentina", IL: "Israel", AE: "United Arab Emirates",
}; // prettier-ignore

/** Where known boards print the location line. */
const SELECTORS = [
  "[data-automation-id='locations']", // Workday
  ".job__location, .location", // Greenhouse
  ".posting-categories .location, .sort-by-location", // Lever
  "[data-testid='inlineHeader-companyLocation'], [data-testid='job-location']", // Indeed
  ".job-details-jobs-unified-top-card__primary-description-container, .topcard__flavor--bullet", // LinkedIn
].join(", ");

function text(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (value && typeof value === "object" && typeof (value as Json).name === "string") return ((value as Json).name as string).trim();
  return "";
}

function country(value: unknown): string {
  const name = text(value);
  return CODES[name.toUpperCase()] ?? name;
}

function placeOf(location: unknown): string {
  const items = Array.isArray(location) ? location : [location];
  const places: string[] = [];
  for (const item of items) {
    if (!item || typeof item !== "object") continue;
    const address = (item as Json).address as Json | undefined;
    if (!address || typeof address !== "object") continue;
    const parts = [text(address.addressLocality), text(address.addressRegion), country(address.addressCountry)];
    const place = parts.filter(Boolean).join(", ");
    if (place) places.push(place);
  }
  return places.join("; ");
}

function jobs(value: unknown): Json[] {
  if (Array.isArray(value)) return value.flatMap(jobs);
  if (!value || typeof value !== "object") return [];
  const item = value as Json;
  const type = item["@type"];
  const isJob = type === "JobPosting" || (Array.isArray(type) && type.includes("JobPosting"));
  return isJob ? [item] : jobs(item["@graph"]);
}

function fromStructuredData(doc: Document): string {
  for (const script of Array.from(doc.querySelectorAll('script[type="application/ld+json"]'))) {
    let data: unknown;
    try {
      data = JSON.parse(script.textContent ?? "");
    } catch {
      continue;
    }
    for (const job of jobs(data)) {
      const place = placeOf(job.jobLocation);
      if (place) return place;
      // A remote job names the countries it hires in instead of an office.
      const required = job.applicantLocationRequirements;
      const countries = (Array.isArray(required) ? required : [required]).map(country).filter(Boolean);
      if (countries.length) return countries.join("; ");
    }
  }
  return "";
}

/** The posting's location line, e.g. "Toronto, ON, Canada"; "" when the page doesn't say. */
export function readJobPlace(doc: Document): string {
  const structured = fromStructuredData(doc);
  if (structured) return structured;
  const el = doc.querySelector(SELECTORS);
  return el ? oneLine(el.textContent).slice(0, 300) : "";
}
