import { useRef, useState } from "react";
import { errorMessage } from "../api/client";
import { api } from "../api/endpoints";
import type { JobGuess, PdfPreview, Reworded, RewordResponse, Rewordings, TailorOptions, TailorPreview } from "../api/types";
import { ExportForm } from "../components/ExportForm";
import { ErrorNotice } from "../components/Notice";
import { ResumePane } from "../components/ResumePane";
import { TailoredContent } from "../components/TailoredContent";
import { TailorReportView } from "../components/TailorReportView";

const MAX_POSTING = 50_000;
const NONE: ReadonlySet<string> = new Set();

export function parseLimit(value: string): number | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const number = Number(trimmed);
  return Number.isInteger(number) && number >= 0 ? number : null;
}

/** A field the posting can fill in until the user types in it themselves. */
interface Guessable {
  value: string;
  typed: boolean;
}

const EMPTY: Guessable = { value: "", typed: false };

export function applyGuess(field: Guessable, guess: string | null): Guessable {
  return field.typed ? field : { value: guess ?? "", typed: false };
}

export function typeInto(value: string): Guessable {
  // Clearing a field hands it back to the posting.
  return { value, typed: value.trim() !== "" };
}

/** Claude's fact-checked wordings, minus the bullets the user switched back to their own. */
export function activeRewordings(ai: RewordResponse | null, declined: ReadonlySet<string>): Rewordings {
  if (!ai) return {};
  return Object.fromEntries(ai.rewordings.filter((r) => r.ok && !declined.has(r.bullet_id)).map((r) => [r.bullet_id, r.text]));
}

type Busy = "reword" | "tailor" | "pdf";

const BUSY_LABEL: Record<Busy, string> = {
  reword: "Claude is rewording…",
  tailor: "Tailoring…",
  pdf: "Compiling PDF…",
};

function AiSummary({ ai }: { ai: RewordResponse }) {
  const ok = ai.rewordings.filter((r) => r.ok).length;
  const unchanged = ai.rewordings.filter((r) => !r.ok && r.text === r.original).length;
  const rejected = ai.rewordings.length - ok - unchanged;
  return (
    <p className="notice notice-info">
      Claude ({ai.model}) reworded {ok} of {ai.rewordings.length} bullets.
      {unchanged > 0 && ` ${unchanged} left as they were.`}
      {rejected > 0 && ` ${rejected} kept your wording because Claude's version didn't pass the fact-check.`} These
      wordings are used for this resume only; save any you like to your wordings.
    </p>
  );
}

export function TailorPage({ aiAvailable }: { aiAvailable: boolean }) {
  const [posting, setPosting] = useState("");
  const [maxBullets, setMaxBullets] = useState("");
  const [maxProjects, setMaxProjects] = useState("");
  const [fitOnePage, setFitOnePage] = useState(true);
  const [rewordAll, setRewordAll] = useState(false);
  const [preview, setPreview] = useState<TailorPreview | null>(null);
  const [pdf, setPdf] = useState<{ preview: PdfPreview; fitted: boolean } | null>(null);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [ai, setAi] = useState<RewordResponse | null>(null);
  const [declined, setDeclined] = useState<ReadonlySet<string>>(NONE);
  const [applied, setApplied] = useState<Rewordings>({});
  const [busy, setBusy] = useState<Busy | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [company, setCompany] = useState<Guessable>(EMPTY);
  const [role, setRole] = useState<Guessable>(EMPTY);
  // Results from a run that was superseded (posting edited, Tailor clicked again) are dropped.
  const run = useRef(0);

  const options: TailorOptions = {
    max_bullets_per_entry: parseLimit(maxBullets),
    max_projects: parseLimit(maxProjects),
  };

  const autofill = (job: JobGuess) => {
    setCompany((field) => applyGuess(field, job.company));
    setRole((field) => applyGuess(field, job.role));
  };

  /** Tailor with ``rewordings`` and compile the PDF, unless run ``id`` is superseded. */
  const build = async (id: number, rewordings: Rewordings) => {
    const current = () => run.current === id;
    setBusy("tailor");
    setPdfError(null);
    try {
      const next = await api.tailorPreview(posting, options, rewordings);
      if (!current()) return;
      setPreview(next);
      setApplied(rewordings);
      autofill(next.job);
    } catch (err) {
      if (current()) {
        setError(errorMessage(err));
        setBusy(null);
      }
      return;
    }
    setBusy("pdf");
    try {
      const compiled = await api.tailorPdf(posting, options, fitOnePage, rewordings);
      if (current()) setPdf({ preview: compiled, fitted: fitOnePage });
    } catch (err) {
      if (current()) setPdfError(errorMessage(err));
    } finally {
      if (current()) setBusy(null);
    }
  };

  const tailorToPosting = async () => {
    const id = ++run.current;
    setError(null);
    setDeclined(NONE);
    let rewordings: Rewordings = {};
    if (rewordAll && aiAvailable) {
      setBusy("reword");
      try {
        const response = await api.rewordResume(posting, options);
        if (run.current !== id) return;
        setAi(response);
        rewordings = activeRewordings(response, NONE);
      } catch (err) {
        if (run.current !== id) return;
        setAi(null);
        setError(`Claude couldn't reword the resume, so your own wordings are used: ${errorMessage(err)}`);
      }
    } else {
      setAi(null);
    }
    await build(id, rewordings);
  };

  const useAi = (bulletId: string, use: boolean) => {
    const next = new Set(declined);
    if (use) next.delete(bulletId);
    else next.add(bulletId);
    setDeclined(next);
    void build(++run.current, activeRewordings(ai, next));
  };

  const onPostingChange = (value: string) => {
    run.current += 1;
    setPosting(value);
    setPreview(null);
    setPdf(null);
    setPdfError(null);
    setAi(null);
    setDeclined(NONE);
    setApplied({});
    setBusy(null);
  };

  const guessed = (!company.typed && company.value !== "") || (!role.typed && role.value !== "");
  const aiByBullet = new Map<string, Reworded>((ai?.rewordings ?? []).map((r) => [r.bullet_id, r]));

  return (
    <section className="tailor-page">
      <h2>Tailor to a job</h2>
      <div className="tailor-layout">
        <div className="tailor-main">
          <div className="card">
            <textarea
              aria-label="Job posting"
              rows={10}
              maxLength={MAX_POSTING}
              value={posting}
              placeholder="Paste the job posting here."
              onChange={(e) => onPostingChange(e.target.value)}
            />
            <div className="grid">
              <label>
                Max bullets per entry
                <input inputMode="numeric" value={maxBullets} onChange={(e) => setMaxBullets(e.target.value)} placeholder="no limit" />
              </label>
              <label>
                Max projects
                <input inputMode="numeric" value={maxProjects} onChange={(e) => setMaxProjects(e.target.value)} placeholder="no limit" />
              </label>
            </div>
            <label className="check">
              <input type="checkbox" checked={fitOnePage} onChange={(e) => setFitOnePage(e.target.checked)} /> Keep it to
              one page
            </label>
            <label className="check">
              <input
                type="checkbox"
                checked={rewordAll && aiAvailable}
                disabled={!aiAvailable}
                onChange={(e) => setRewordAll(e.target.checked)}
              />{" "}
              Let Claude reword the whole resume for this job
            </label>
            <p className="hint check-hint">
              {aiAvailable
                ? "Sends the chosen bullets (with the facts each may use), the job's technology terms and the role title. Every wording is fact-checked and any that adds a fact is dropped. Takes about a minute."
                : "AI is off. Install and log in to Claude Code, then restart the server."}
            </p>
            <div className="row">
              <button type="button" className="primary" disabled={!posting.trim() || busy !== null} onClick={tailorToPosting}>
                {busy ? BUSY_LABEL[busy] : "Tailor"}
              </button>
            </div>
            <ErrorNotice error={error} />
          </div>

          {preview && (
            <>
              {ai && <AiSummary ai={ai} />}
              <ExportForm
                posting={posting}
                options={options}
                fitOnePage={fitOnePage}
                rewordings={applied}
                company={company.value}
                role={role.value}
                onCompanyChange={(value) => setCompany(typeInto(value))}
                onRoleChange={(value) => setRole(typeInto(value))}
                guessed={guessed}
              />
              <TailorReportView report={preview.report} />
              <TailoredContent
                preview={preview}
                posting={posting}
                aiAvailable={aiAvailable}
                ai={aiByBullet}
                onUseAi={useAi}
                onAdded={() => build(++run.current, applied)}
              />
            </>
          )}
        </div>
        <ResumePane pdf={pdf?.preview ?? null} fitted={pdf?.fitted ?? fitOnePage} compiling={busy === "pdf"} error={pdfError} />
      </div>
    </section>
  );
}
