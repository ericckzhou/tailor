import { useRef, useState } from "react";
import { errorMessage } from "../api/client";
import { api } from "../api/endpoints";
import type {
  JobGuess,
  PdfPreview,
  ResumeEdits,
  Reworded,
  RewordResponse,
  Rewordings,
  SkillEdits,
  TailorOptions,
  TailorPreview,
  TailorReport,
  WordingChoices,
} from "../api/types";
import { useAiName } from "../components/aiContext";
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

/** The AI's fact-checked wordings, minus the bullets the user switched back to their own. */
export function activeRewordings(ai: RewordResponse | null, declined: ReadonlySet<string>): Rewordings {
  if (!ai) return {};
  return Object.fromEntries(ai.rewordings.filter((r) => r.ok && !declined.has(r.bullet_id)).map((r) => [r.bullet_id, r.text]));
}

/**
 * What this resume uses on top of the profile: the AI's wordings, overridden by the user's own edits,
 * and the saved wording picked for a bullet where neither applies.
 */
export function combineEdits(
  ai: RewordResponse | null,
  declined: ReadonlySet<string>,
  bulletEdits: Rewordings,
  skills: SkillEdits,
  wordings: WordingChoices = {},
): ResumeEdits {
  return { rewordings: { ...activeRewordings(ai, declined), ...bulletEdits }, skills, wordings };
}

const NO_EDITS: ResumeEdits = { rewordings: {}, skills: {}, wordings: {} };

export function sameLimits(a: TailorOptions, b: TailorOptions): boolean {
  return (a.max_bullets_per_entry ?? null) === (b.max_bullets_per_entry ?? null) && (a.max_projects ?? null) === (b.max_projects ?? null);
}

/** How well the resume on the page matches the posting. */
export interface Score {
  report: TailorReport;
  baseline: number | null;
}

const scoreOf = (preview: TailorPreview): Score => ({ report: preview.report, baseline: preview.baseline_coverage ?? null });

/** The settings the current resume and score were built with. */
interface Built {
  options: TailorOptions;
  fitOnePage: boolean;
}

type Busy = "reword" | "tailor" | "pdf" | "score";

const BUSY_LABEL: Record<Busy, string> = {
  reword: "Rewording…",
  tailor: "Tailoring…",
  pdf: "Compiling PDF…",
  score: "Scoring…",
};

function AiSummary({ ai }: { ai: RewordResponse }) {
  const ok = ai.rewordings.filter((r) => r.ok).length;
  const unchanged = ai.rewordings.filter((r) => !r.ok && r.text === r.original).length;
  const rejected = ai.rewordings.length - ok - unchanged;
  return (
    <p className="notice notice-info">
      {ai.model} reworded {ok} of {ai.rewordings.length} bullets.
      {unchanged > 0 && ` ${unchanged} left as they were.`}
      {rejected > 0 && ` ${rejected} kept your wording because the AI version didn't pass the fact-check.`} These
      wordings are used for this resume only; save any you like to your wordings.
    </p>
  );
}

export function TailorPage({ aiAvailable }: { aiAvailable: boolean }) {
  const aiName = useAiName(true);
  const aiNameInline = useAiName();
  const [posting, setPosting] = useState("");
  const [maxBullets, setMaxBullets] = useState("");
  const [maxProjects, setMaxProjects] = useState("");
  const [fitOnePage, setFitOnePage] = useState(true);
  const [rewordAll, setRewordAll] = useState(false);
  const [preview, setPreview] = useState<TailorPreview | null>(null);
  const [score, setScore] = useState<Score | null>(null);
  const [built, setBuilt] = useState<Built | null>(null);
  const [pdf, setPdf] = useState<{ preview: PdfPreview; fitted: boolean } | null>(null);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [ai, setAi] = useState<RewordResponse | null>(null);
  const [declined, setDeclined] = useState<ReadonlySet<string>>(NONE);
  // The user's own edits for this job: bullet id -> wording, skill category id -> skills.
  const [bulletEdits, setBulletEdits] = useState<Rewordings>({});
  const [skillEdits, setSkillEdits] = useState<SkillEdits>({});
  // Bullet id -> the saved wording the user picked for this job.
  const [wordings, setWordings] = useState<WordingChoices>({});
  // Every skill category's label seen so far, so a category edited down to nothing can still be shown.
  const [skillLabels, setSkillLabels] = useState<Readonly<Record<string, string>>>({});
  const [applied, setApplied] = useState<ResumeEdits>(NO_EDITS);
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

  /**
   * Tailor with ``edits``, compile the PDF and score it, unless run ``id`` is superseded.
   * When fitting one page tightened the limits, the score is redone with them, so it covers
   * exactly what the PDF holds.
   */
  const build = async (id: number, edits: ResumeEdits) => {
    const current = () => run.current === id;
    setBusy("tailor");
    setPdfError(null);
    try {
      const next = await api.tailorPreview(posting, options, edits);
      if (!current()) return;
      setPreview(next);
      setScore(scoreOf(next));
      setApplied(edits);
      setBuilt({ options, fitOnePage });
      setSkillLabels((labels) => ({ ...labels, ...Object.fromEntries(next.skills.map((c) => [c.id, c.label])) }));
      autofill(next.job);

      setBusy("pdf");
      let compiled: PdfPreview;
      try {
        compiled = await api.tailorPdf(posting, options, fitOnePage, edits);
      } catch (err) {
        if (current()) setPdfError(errorMessage(err));
        return;
      }
      if (!current()) return;
      setPdf({ preview: compiled, fitted: fitOnePage });
      if (sameLimits(compiled.options, options)) return;

      setBusy("score");
      const onPage = await api.tailorPreview(posting, compiled.options, edits);
      if (current()) setScore(scoreOf(onPage));
    } catch (err) {
      if (current()) setError(errorMessage(err));
    } finally {
      if (current()) setBusy(null);
    }
  };

  /** Rebuild and score the resume with the current limits and wordings; the AI isn't asked again. */
  const rescore = () => {
    setError(null);
    void build(++run.current, applied);
  };

  /**
   * The chosen AI's rewording of every bullet the limits keep, or null when it failed (``failure`` is
   * shown) or run ``id`` was superseded.
   */
  const askAi = async (id: number, failure: string): Promise<RewordResponse | null> => {
    setBusy("reword");
    try {
      const response = await api.rewordResume(posting, options);
      if (run.current !== id) return null;
      setAi(response);
      setDeclined(NONE);
      return response;
    } catch (err) {
      if (run.current === id) setError(`${failure}: ${errorMessage(err)}`);
      return null;
    }
  };

  const tailorToPosting = async () => {
    const id = ++run.current;
    setError(null);
    setDeclined(NONE);
    let response: RewordResponse | null = null;
    if (rewordAll && aiAvailable) {
      response = await askAi(id, `${aiName} couldn't reword the resume, so your own wordings are used`);
    }
    if (run.current !== id) return;
    if (!response) setAi(null);
    await build(id, combineEdits(response, NONE, bulletEdits, skillEdits, wordings));
  };

  /** Reword every bullet on the page in one request; bullets the user edited keep their edit. */
  const rewordForJob = async () => {
    const id = ++run.current;
    setError(null);
    const response = await askAi(id, `${aiName} couldn't reword the resume; nothing was changed`);
    if (run.current !== id) return;
    if (response) await build(id, combineEdits(response, NONE, bulletEdits, skillEdits, wordings));
    else setBusy(null);
  };

  const useAi = (bulletId: string, use: boolean) => {
    const next = new Set(declined);
    if (use) next.delete(bulletId);
    else next.add(bulletId);
    setDeclined(next);
    void build(++run.current, combineEdits(ai, next, bulletEdits, skillEdits, wordings));
  };

  /** Use one of the bullet's saved wordings on this resume, in place of its edit or the AI's wording. */
  const chooseWording = (bulletId: string, variantId: string) => {
    setError(null);
    const { [bulletId]: _edit, ...edits } = bulletEdits;
    const nextDeclined = ai ? new Set(declined).add(bulletId) : declined;
    const nextWordings = { ...wordings, [bulletId]: variantId };
    setBulletEdits(edits);
    setDeclined(nextDeclined);
    setWordings(nextWordings);
    void build(++run.current, combineEdits(ai, nextDeclined, edits, skillEdits, nextWordings));
  };

  /** Use the user's own edits for this job and rebuild. */
  const applyEdits = (bullets: Rewordings, skills: SkillEdits) => {
    setError(null);
    setBulletEdits(bullets);
    setSkillEdits(skills);
    void build(++run.current, combineEdits(ai, declined, bullets, skills, wordings));
  };

  const undoEdit = (bulletId: string) => {
    const { [bulletId]: _dropped, ...rest } = bulletEdits;
    applyEdits(rest, skillEdits);
  };

  const onPostingChange = (value: string) => {
    run.current += 1;
    setPosting(value);
    setPreview(null);
    setScore(null);
    setBuilt(null);
    setPdf(null);
    setPdfError(null);
    setAi(null);
    setDeclined(NONE);
    setBulletEdits({});
    setSkillEdits({});
    setWordings({});
    setSkillLabels({});
    setApplied(NO_EDITS);
    setBusy(null);
  };

  const stale = built !== null && (built.fitOnePage !== fitOnePage || !sameLimits(built.options, options));
  const guessed =(!company.typed && company.value !== "") || (!role.typed && role.value !== "");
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
              Let {aiNameInline} reword the whole resume for this job
            </label>
            <p className="hint check-hint">
              {aiAvailable
                ? "Sends the chosen bullets (with the facts each may use), the job's technology terms and the role title. Every wording is fact-checked and any that adds a fact is dropped. Takes about a minute."
                : "AI is off. Choose Claude or a running local model in the top right."}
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
                edits={applied}
                company={company.value}
                role={role.value}
                onCompanyChange={(value) => setCompany(typeInto(value))}
                onRoleChange={(value) => setRole(typeInto(value))}
                guessed={guessed}
              />
              {score && (
                <TailorReportView
                  report={score.report}
                  baseline={score.baseline}
                  stale={stale}
                  rescoring={busy !== null}
                  onRescore={rescore}
                />
              )}
              <TailoredContent
                preview={preview}
                aiAvailable={aiAvailable}
                busy={busy !== null}
                ai={aiByBullet}
                bulletEdits={bulletEdits}
                skillEdits={skillEdits}
                skillLabels={skillLabels}
                onUseAi={useAi}
                onChooseWording={chooseWording}
                onReword={rewordForJob}
                onApplyEdits={applyEdits}
                onUndoEdit={undoEdit}
                onDiscardEdits={() => applyEdits({}, {})}
                onSaved={() => build(++run.current, applied)}
              />
            </>
          )}
        </div>
        <ResumePane pdf={pdf?.preview ?? null} fitted={pdf?.fitted ?? fitOnePage} compiling={busy === "pdf"} error={pdfError} />
      </div>
    </section>
  );
}
