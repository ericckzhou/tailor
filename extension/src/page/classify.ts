/**
 * Which saved answer a form field asks for, from its label, name and autocomplete hint.
 *
 * Keys are the server's answer keys, plus a few the extension builds from them:
 * ``full_name`` and ``location``, and ``resume`` / ``cover_letter`` for file inputs.
 * Custom questions are ``custom:<index>``.
 */
import type { FormField } from "./fields";

export type FileKey = "resume" | "cover_letter";

const AUTOCOMPLETE: Record<string, string> = {
  "given-name": "first_name",
  "family-name": "last_name",
  name: "full_name",
  nickname: "preferred_name",
  email: "email",
  tel: "phone",
  "tel-national": "phone",
  "street-address": "address",
  "address-line1": "address",
  "address-level2": "city",
  "address-level1": "region",
  "postal-code": "postal_code",
  country: "country",
  "country-name": "country",
  organization: "current_company",
  "organization-title": "current_title",
  url: "website",
};

/** First match wins, so the narrower question comes first (sponsorship before work authorization). */
// "Are you at least 18 years of age?", "Are you 18 or older?"; not "If under age 18, ...", which is left to the user.
const OVER_18 =
  /^(?!.*\bunder\b)(?=.*(\b(at\s*least|over|older\s*than)\s*(the\s*age\s*of\s*)?(18|eighteen)\b|\b(18|eighteen)\s*(years?\s*(of\s*age|old|or\s*(older|over))|or\s*(older|over)|\+)|\blegal\s*(working\s*)?age\b|\bage\s*of\s*majority\b))/;

const RULES: [RegExp, string][] = [
  [OVER_18, "over_18"],
  [/preferred\s*(first\s*)?name|nick\s*name/, "preferred_name"],
  [/\b(first|given)\s*name\b|\bfname\b|^first$/, "first_name"],
  [/\b(last|family)\s*name\b|\bsurname\b|\blname\b|^last$/, "last_name"],
  [/^(your\s+)?(full\s+|legal\s+)?name$|^full\s*name|^legal\s*name|^your\s*name/, "full_name"],
  [/e-?mail/, "email"],
  // These say "phone", "employed" or "country" too, so they come before the broader rules.
  [/(previously|ever)\s+(been\s+)?(employed|worked)\s+(previously\s+)?(by|for|at|with)\b|\b(employed|worked)\s+(by|for|at)\b.*\b(previously|before)\b|former\s+(\w+\s+){0,3}employee|\bex\s*employee/, "former_employee"],
  // "Phone Extension" says "phone" but never wants the phone number.
  [/\b(phone|tel\w*|mobile)\s*ext(ension)?\b|^ext(ension)?$/, "phone_extension"],
  [/(phone|device)\s*(device\s*)?type/, "phone_type"],
  [/phone\s*code|country\s*code|dialing\s*code/, "phone_code"],
  [/phone|mobile|\bcell\b|telephone/, "phone"],
  [/linked\s*in/, "linkedin"],
  [/git\s*hub/, "github"],
  [/website|portfolio|personal\s*(site|url|page)|\bblog\b|other\s*(url|link)|^urls?\s+other$/, "website"],
  [/sponsor/, "needs_sponsorship"],
  [/authori[sz]ed\s*to\s*work|authori[sz]ation\s*to\s*work|work\s*authori[sz]ation|legally\s*(authori[sz]ed|eligible|able|permitted)|eligib\w*\s*to\s*work|right\s*to\s*work/, "work_authorization"],
  [/relocat/, "willing_to_relocate"],
  [/salary|compensation|pay\s*expectation|desired\s*pay|expected\s*pay/, "salary_expectation"],
  [/start\s*date|notice\s*period|when\s*can\s*you\s*start|earliest.*start|available\s*to\s*start|availability\s*to\s*start/, "start_date"],
  [/how\s*did\s*you\s*(hear|find|learn)|where\s*did\s*you\s*(hear|find|see)|^source$|referral\s*source/, "how_heard"],
  [/^(highest\s+)?(level\s+of\s+)?(education|degree)(\s+(level|type|obtained|earned))?$/, "degree_level"],
  [/^(discipline|major|field\s+of\s+study|area\s+of\s+study|program(\s+of\s+study)?)$/, "field_of_study"],
  [/\b(c?gpa|grade\s*point)\b/, "gpa"],
  [/\bgraduat/, "graduation_date"],
  [/how\s*many\b.*\b(internships?|co\s*ops?)\b|number\s*of\s*(internships?|co\s*ops?)\b/, "internship_count"],
  [/\b(over|more\s*than|at\s*least|minimum\s*(of\s*)?)\s*\d+\s*\+?\s*years?\b/, "years_over"],
  [/years\s*of\s*(professional\s*|relevant\s*|work\s*)?experience|how\s*many\s*years/, "years_experience"],
  [/current\s*(or\s*(most\s*)?recent\s*)?(company|employer)|(most\s*)?recent\s*(company|employer)|^company(\s*name)?$|^employer$|^org$/, "current_company"],
  [/current\s*(job\s*)?title|(current|recent)\s*(role|position)|^(job\s*)?title$/, "current_title"],
  [/pronoun/, "pronouns"],
  [/hispanic|latin[oax]/, "hispanic_latino"],
  [/\bgender\b|^sex$/, "gender"],
  [/\brace\b|ethnicit/, "race"],
  [/veteran/, "veteran"],
  [/disabilit/, "disability"],
  [/street|^(home\s*|mailing\s*)?address(\s*line)?(\s*1)?$/, "address"],
  // "Location (City)" wants the whole place, so a search box finds the right Toronto.
  [/\blocation\b|where\s*are\s*you\s*(located|based)|currently\s*(located|based)/, "location"],
  [/\bcity\b|\btown\b/, "city"],
  [/zip|postal|post\s*code/, "postal_code"],
  [/\bstate\b|province|\bregion\b/, "region"],
  [/country/, "country"],
];

const FILE_RULES: [RegExp, FileKey][] = [
  [/cover\s*letter/, "cover_letter"],
  [/resume|résumé|\bcv\b|curriculum/, "resume"],
];

/** Lower case, accents dropped, punctuation as spaces. */
export function normalize(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function words(text: string): Set<string> {
  return new Set(normalize(text).split(" ").filter((w) => w.length > 2));
}

/** How alike two questions read: shared words over all words. */
export function similarity(a: string, b: string): number {
  const left = words(a);
  const right = words(b);
  if (!left.size || !right.size) return 0;
  const shared = [...left].filter((w) => right.has(w)).length;
  return shared / (left.size + right.size - shared);
}

const CUSTOM_THRESHOLD = 0.6;

/** The custom question asked the same way, as ``custom:<index>``. */
export function customKey(label: string, questions: string[]): string | null {
  let best = -1;
  let score = CUSTOM_THRESHOLD;
  questions.forEach((question, index) => {
    const value = normalize(question) === normalize(label) ? 1 : similarity(label, question);
    if (value >= score) {
      best = index;
      score = value;
    }
  });
  return best >= 0 ? `custom:${best}` : null;
}

/** The answer key ``field`` asks for, or null when no rule knows it. */
export function classify(field: Pick<FormField, "kind" | "label" | "hints" | "autocomplete">, questions: string[] = []): string | null {
  const label = normalize(field.label);
  if (field.kind === "file") {
    const text = `${label} ${normalize(field.hints)}`;
    return FILE_RULES.find(([pattern]) => pattern.test(text))?.[1] ?? null;
  }
  const auto = AUTOCOMPLETE[field.autocomplete.split(/\s+/).pop() ?? ""];
  if (auto) return auto;
  const custom = customKey(field.label, questions);
  if (custom) return custom;
  for (const text of [label, normalize(field.hints)]) {
    if (!text) continue;
    const rule = RULES.find(([pattern]) => pattern.test(text));
    if (rule) return rule[1];
  }
  return null;
}
