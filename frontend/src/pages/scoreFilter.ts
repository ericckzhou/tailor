/** Score bands for the Applications list, matching the colour steps in coverageColor. */

export const SCORE_BANDS = ["any", "high", "mid", "low", "poor", "none"] as const;
export type ScoreBand = (typeof SCORE_BANDS)[number];

export const SCORE_BAND_LABELS: Record<ScoreBand, string> = {
  any: "Any score",
  high: "70% and up",
  mid: "50–69%",
  low: "30–49%",
  poor: "Under 30%",
  none: "No score",
};

/** Whether a coverage (0–1, or null when unscored) falls in a band. Uses the rounded
 * percent the table shows, so a row reading "70%" is never filtered out of "70% and up". */
export function inScoreBand(coverage: number | null, band: ScoreBand): boolean {
  if (band === "any") return true;
  if (coverage === null) return band === "none";
  const percent = Math.round(coverage * 100);
  switch (band) {
    case "high":
      return percent >= 70;
    case "mid":
      return percent >= 50 && percent < 70;
    case "low":
      return percent >= 30 && percent < 50;
    case "poor":
      return percent < 30;
    case "none":
      return false;
  }
}
