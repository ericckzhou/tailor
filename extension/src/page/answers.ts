/** The value to fill for an answer key, including the keys the extension builds from saved ones. */

export interface CustomAnswer {
  question: string;
  answer: string;
}

export interface WorkRight {
  country: string;
  authorized: string;
  sponsorship: string;
}

export interface Answers {
  answers: Record<string, string>;
  custom: CustomAnswer[];
  /** The two work questions per country; ``answers`` holds the ones for anywhere else. */
  work_rights?: WorkRight[];
  /**
   * Where the job is: one of the ``work_rights`` countries, ``ELSEWHERE``, or "" when the user hasn't
   * said, which leaves the work questions for them. Ignored when there are no ``work_rights``.
   */
  jobCountry?: string;
  /** Companies on the resume: "worked for X before?" is left to the user when X is one of them. */
  employers?: string[];
}

function joined(parts: (string | undefined)[], separator: string): string {
  return parts.map((p) => p?.trim() ?? "").filter(Boolean).join(separator);
}

export const ELSEWHERE = "*";
const WORK_RIGHT: Record<string, "authorized" | "sponsorship"> = {
  work_authorization: "authorized",
  needs_sponsorship: "sponsorship",
};

/** True when ``key`` depends on where the job is and the user hasn't picked a country. */
export function needsJobCountry(key: string, data: Answers): boolean {
  return key in WORK_RIGHT && !!data.work_rights?.length && !data.jobCountry;
}

/** The text for ``key``, or "" when it isn't saved. */
export function answerFor(key: string, data: Answers): string {
  const a = data.answers;
  if (key.startsWith("custom:")) {
    const index = Number(key.slice("custom:".length));
    return Number.isInteger(index) ? (data.custom[index]?.answer.trim() ?? "") : "";
  }
  const right = WORK_RIGHT[key];
  if (right && data.work_rights?.length) {
    if (!data.jobCountry) return "";
    const row = data.work_rights.find((r) => r.country === data.jobCountry);
    if (row) return row[right].trim();
  }
  if (key === "full_name") return joined([a.first_name, a.last_name], " ");
  if (key === "location") return joined([a.city, a.region, a.country], ", ");
  if (key === "phone_code") return a.country?.trim() ?? ""; // "Canada" picks "Canada (+1)"
  return a[key]?.trim() ?? "";
}
