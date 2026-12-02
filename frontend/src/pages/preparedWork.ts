import type { GapsResponse, QueueItem } from "../api/types";
import type { LetterState } from "../components/CoverLetterCard";

/** What the prep agent made for a queued job, in the shapes the Tailor tab keeps. */
export interface PreparedWork {
  gaps: GapsResponse | null;
  letter: LetterState | null;
  /** What was prepared, and which steps failed, for the notice above the results. */
  summary: string;
}

function count(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** The work prepared for ``item``, or null when it isn't ready (still waiting, failed, or never asked). */
export function preparedWork(item: QueueItem): PreparedWork | null {
  const prep = item.prep;
  if (item.prep_status !== "ready" || !prep) return null;
  const model = prep.model ?? "";
  const terms = prep.gaps ?? [];
  const gaps = terms.length > 0 ? { model, terms } : null;
  const letter =
    prep.letter && prep.letter.paragraphs.length > 0
      ? {
          model,
          filename: prep.letter_filename,
          letter: prep.letter,
          checks: prep.letter_checks?.length === prep.letter.paragraphs.length ? prep.letter_checks : prep.letter.paragraphs.map(() => null),
          include: true,
        }
      : null;
  const answers = (prep.answers ?? []).filter((a) => a.text.trim()).length;
  const parts = [
    gaps ? `${count(terms.length, "missing term", "missing terms")} to tick below` : "",
    letter ? "a cover letter to read" : "",
    answers ? `${count(answers, "answer", "answers")} the extension puts into the form` : "",
  ].filter(Boolean);
  const made = parts.length ? `Prepared for you: ${parts.join(", ")}.` : "Prepared for you: nothing needed drafting.";
  const notes = (prep.notes ?? []).map((note) => ` Not done: ${note}.`.replace(/\.\.$/, "."));
  return { gaps, letter, summary: made + notes.join("") };
}
