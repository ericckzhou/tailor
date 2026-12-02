/** Why a field was left for the user, as the popup and the on-page checklist say it. */
import type { LeftReason } from "./fill";

export const REASON: Record<LeftReason, string> = {
  unknown: "",
  no_answer: "no saved answer",
  no_option: "no option matches your answer",
  yours: "it names a company on your resume, so answer it yourself",
  job_country: "pick where the job is, or answer it yourself",
};
