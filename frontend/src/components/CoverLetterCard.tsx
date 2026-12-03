import { useState } from "react";
import { errorMessage } from "../api/client";
import { api } from "../api/endpoints";
import type { CoverLetter, ParagraphCheck, ResumeEdits, TailorOptions } from "../api/types";
import { useAiName } from "./aiContext";
import { today } from "./ExportForm";
import { ErrorNotice } from "./Notice";
import { saveBlob } from "./saveFile";
import { Violations } from "./Violations";

const MAX_INSTRUCTION = 300;

/** The letter being written for this job; ``checks[i]`` is null while paragraph i is edited and not checked again. */
export interface LetterState {
  model: string;
  /** What Save PDF suggests; missing from letters saved before it existed. */
  filename?: string;
  letter: CoverLetter;
  checks: (ParagraphCheck | null)[];
  /** Send it with the application. */
  include: boolean;
}

/** Why the letter can't be saved with the application yet, or null when it can (or isn't being sent). */
export function letterProblem(state: LetterState | null): string | null {
  if (!state?.include) return null;
  const { checks, letter } = state;
  if (checks.length !== letter.paragraphs.length || checks.some((c) => c === null)) {
    return "The cover letter has edits that haven't been checked yet. Click outside the paragraph to check it.";
  }
  const failing = checks.filter((c) => !c?.ok).length;
  if (failing === 0) return null;
  const which = failing === 1 ? "1 paragraph says" : `${failing} paragraphs say`;
  return `In the cover letter, ${which} more than your profile backs up. Edit ${failing === 1 ? "it" : "them"}, or untick "Send it with this application".`;
}

/** How to make a failing paragraph pass, given what it was flagged for and whether it cites any experience. */
export function fixHint(check: ParagraphCheck, citesAnything: boolean): string {
  const tech = check.violations.some((v) => v.kind === "tech");
  const lead = citesAnything
    ? ""
    : "This paragraph doesn't draw on any of your experience, so it can only name technologies your profile shows. ";
  const skills = tech ? " If you do know a flagged technology, add it under Skills on the Profile tab." : "";
  return `${lead}Remove what is flagged, or reword it to match what your experience says.${skills}`;
}

interface Props {
  posting: string;
  options: TailorOptions;
  /** This resume's own edits: confirmed terms and skill edits widen what the letter may name. */
  edits: ResumeEdits;
  company: string;
  role: string;
  aiAvailable: boolean;
  busy: boolean;
  /** Bullet id -> where it sits on the page, to say what a paragraph draws on. */
  where: ReadonlyMap<string, string>;
  state: LetterState | null;
  onChange: (state: LetterState | null) => void;
}

type Working = "draft" | "check" | "pdf";

/** Write a cover letter for this job with the AI (once the user lets it read the posting), edit it, and check every paragraph. */
export function CoverLetterCard({ posting, options, edits, company, role, aiAvailable, busy, where, state, onChange }: Props) {
  const aiName = useAiName();
  const AiName = useAiName(true);
  const [consent, setConsent] = useState(false);
  const [instruction, setInstruction] = useState("");
  const [working, setWorking] = useState<Working | null>(null);
  const [error, setError] = useState<string | null>(null);
  const job = { company: company.trim(), role: role.trim() };
  const canWrite = aiAvailable && consent && !busy && working === null && job.company !== "" && job.role !== "";

  const write = async () => {
    setWorking("draft");
    setError(null);
    try {
      const draft = await api.draftLetter(posting, options, edits, { ...job, instruction: instruction.trim() });
      onChange({ model: draft.model, filename: draft.filename, letter: draft.letter, checks: draft.checks, include: true });
    } catch (err) {
      setError(`${AiName} couldn't write the letter: ${errorMessage(err)}`);
    } finally {
      setWorking(null);
    }
  };

  const update = (letter: CoverLetter, checks: (ParagraphCheck | null)[] = state?.checks ?? []) => {
    if (state) onChange({ ...state, letter, checks });
  };

  const editParagraph = (index: number, text: string) => {
    if (!state) return;
    const paragraphs = state.letter.paragraphs.map((p, i) => (i === index ? { ...p, text } : p));
    update(
      { ...state.letter, paragraphs },
      state.checks.map((c, i) => (i === index ? null : c)),
    );
  };

  /** Check the letter as it is now; the answer is dropped if the letter changed meanwhile. */
  const check = async () => {
    if (!state || state.checks.every((c) => c !== null)) return;
    const sent = state;
    const blank = sent.letter.paragraphs.findIndex((p) => !p.text.trim());
    if (blank !== -1) {
      setError(`Paragraph ${blank + 1} is empty. Write something or remove it.`);
      return;
    }
    setWorking("check");
    setError(null);
    try {
      const { checks } = await api.checkLetter(sent.letter, job, edits);
      onChange({ ...sent, checks });
    } catch (err) {
      setError(`Couldn't check the letter: ${errorMessage(err)}`);
    } finally {
      setWorking(null);
    }
  };

  const removeParagraph = (index: number) => {
    if (!state || state.letter.paragraphs.length <= 1) return;
    update(
      { ...state.letter, paragraphs: state.letter.paragraphs.filter((_, i) => i !== index) },
      state.checks.filter((_, i) => i !== index),
    );
  };

  const savePdf = async () => {
    if (!state) return;
    setWorking("pdf");
    setError(null);
    try {
      await saveBlob(() => api.letterPdf(state.letter, job.company || "Company", today()), state.filename ?? "Cover-Letter.pdf");
    } catch (err) {
      setError(`Couldn't save the PDF: ${errorMessage(err)}`);
    } finally {
      setWorking(null);
    }
  };

  const problem = letterProblem(state && { ...state, include: true });
  const places = (evidence: string[]) => evidence.map((id) => where.get(id)).filter((p): p is string => p !== undefined);

  return (
    <div className="card cover-letter">
      <h3>
        Cover letter<span className="field-optional"> (optional)</span>
      </h3>
      {!state ? (
        <p className="hint">
          {AiName} writes it from the job posting and the resume on this page. Every paragraph is fact-checked against your
          profile, like a bullet: it may only use numbers, technologies and ownership your experience backs up.
        </p>
      ) : (
        <p className="hint">
          Written by {state.model}. Edit freely; each paragraph is checked again when you click outside it.
        </p>
      )}

      {state && (
        <div className="letter-body">
          <label>
            Greeting
            <input
              value={state.letter.greeting}
              maxLength={200}
              onChange={(e) => update({ ...state.letter, greeting: e.target.value })}
            />
          </label>
          {state.letter.paragraphs.map((paragraph, index) => {
            const result = state.checks[index] ?? null;
            const cited = places(paragraph.evidence);
            return (
              <div key={index} className="letter-paragraph">
                <textarea
                  aria-label={`Paragraph ${index + 1}`}
                  rows={4}
                  maxLength={1500}
                  value={paragraph.text}
                  onChange={(e) => editParagraph(index, e.target.value)}
                  onBlur={() => void check()}
                />
                <div className="row letter-paragraph-meta">
                  {cited.length > 0 && <span className="hint">Draws on {cited.join("; ")}</span>}
                  {state.letter.paragraphs.length > 1 && (
                    <button type="button" className="link" onClick={() => removeParagraph(index)}>
                      Remove paragraph
                    </button>
                  )}
                </div>
                {result && !result.ok && (
                  <div className="notice notice-error">
                    <Violations violations={result.violations} />
                    {result.unknown_evidence.map((id) => (
                      <p key={id}>Cites {id}, which isn't in your profile.</p>
                    ))}
                    {result.violations.length > 0 && (
                      <p className="hint">{fixHint(result, paragraph.evidence.length > 0)}</p>
                    )}
                  </div>
                )}
              </div>
            );
          })}
          <label>
            Sign-off
            <input
              value={state.letter.closing}
              maxLength={200}
              onChange={(e) => update({ ...state.letter, closing: e.target.value })}
            />
          </label>
          {problem ? (
            <p className="notice notice-warn">{problem}</p>
          ) : (
            <p className="notice notice-info">Every paragraph checks out against your profile.</p>
          )}
          <label className="check">
            <input type="checkbox" checked={state.include} onChange={(e) => onChange({ ...state, include: e.target.checked })} />{" "}
            Send it with this application
          </label>
        </div>
      )}

      <label className="check">
        <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} /> Let {aiName} read the job
        posting to write it
      </label>
      <label>
        Anything to add<span className="field-optional"> (optional)</span>
        <input
          value={instruction}
          maxLength={MAX_INSTRUCTION}
          placeholder="e.g. keep it under 250 words, mention I'm relocating to Toronto"
          onChange={(e) => setInstruction(e.target.value)}
        />
      </label>
      {!aiAvailable && <p className="hint">Choose Claude or a local model in the top right to write one.</p>}
      {aiAvailable && (!job.company || !job.role) && <p className="hint">Fill in Company and Role in the form above first.</p>}
      <div className="row">
        <button type="button" className={state ? undefined : "primary"} disabled={!canWrite} onClick={write}>
          {working === "draft" ? "Writing…" : state ? "Write it again" : "Write cover letter"}
        </button>
        {state && (
          <>
            <button type="button" disabled={working !== null} onClick={savePdf}>
              {working === "pdf" ? "Saving PDF…" : "Save PDF"}
            </button>
            <button type="button" className="link" disabled={working !== null} onClick={() => onChange(null)}>
              Remove letter
            </button>
          </>
        )}
        {working === "check" && <span className="hint">Checking…</span>}
      </div>
      <ErrorNotice error={error} />
    </div>
  );
}
