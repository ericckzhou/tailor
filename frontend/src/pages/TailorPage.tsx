import { useEffect, useRef, useState } from "react";
import { errorMessage } from "../api/client";
import { api } from "../api/endpoints";
import type {
  ApplicationAttempt,
  ApplicationRecord,
  Arrangement,
  FetchedPosting,
  GapsResponse,
  JobGuess,
  PdfPreview,
  ResumeEdits,
  Rewordings,
  SkillEdits,
  TailorOptions,
  TailorPreview,
  TailorReport,
  WordingChoices,
} from "../api/types";
import { useAiName } from "../components/aiContext";
import { AlreadyApplied } from "../components/AlreadyApplied";
import { CoverLetterCard, letterProblem, type LetterState } from "../components/CoverLetterCard";
import { NO_ARRANGEMENT } from "../components/arrange";
import { ExportForm, SavedApplication, StagedApplication } from "../components/ExportForm";
import { MissingTerms } from "../components/MissingTerms";
import { ErrorNotice, InfoNotice } from "../components/Notice";
import { PageHeader } from "../components/PageHeader";
import { PostingLink } from "../components/PostingLink";
import { ResumePane } from "../components/ResumePane";
import { TailoredContent } from "../components/TailoredContent";
import { TailorReportView } from "../components/TailorReportView";
import { combineEdits, fillItems, tickFill, tweakOn } from "../components/termFills";
import { type Guessable as DraftGuessable, loadDraft, saveDraft, type TailorDraft } from "./tailorDraft";
import type { PreparedWork } from "./preparedWork";
import { useCapturedPosting } from "./useCapturedPosting";

const MAX_POSTING = 50_000;
/** How long after the last move the page is rebuilt, so a few quick drags cost one compile. */
export const ARRANGE_DELAY_MS = 700;
const NONE: ReadonlySet<string> = new Set();

export function parseLimit(value: string): number | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const number = Number(trimmed);
  return Number.isInteger(number) && number >= 0 ? number : null;
}

/** The posting's first non-blank line, to stand for it while it is folded away. */
export function postingTitle(posting: string): string {
  return posting.split("\n").find((line) => line.trim())?.trim() ?? "";
}

/** A field the posting can fill in until the user types in it themselves. */
type Guessable = DraftGuessable;

const EMPTY: Guessable = { value: "", typed: false };

export function applyGuess(field: Guessable, guess: string | null): Guessable {
  return field.typed ? field : { value: guess ?? "", typed: false };
}

export function typeInto(value: string): Guessable {
  // Clearing a field hands it back to the posting.
  return { value, typed: value.trim() !== "" };
}

/** Bullet id -> where it sits on the page, e.g. "Widget Co, bullet 1". */
function bulletPlaces(preview: TailorPreview): Map<string, string> {
  return new Map(
    preview.entries.flatMap((entry) => entry.bullets.map((b, index) => [b.id, `${entry.org ?? entry.title}, bullet ${index + 1}`] as const)),
  );
}

/** Where each bullet sits on the page now, or sat when last on it, so a change to it can still be found. */
function tweakPlaces(preview: TailorPreview, seen: Readonly<Record<string, string>>): Map<string, string> {
  const places = new Map(Object.entries(seen).map(([id, place]) => [id, `${place} (not on the page now)`]));
  for (const [id, place] of bulletPlaces(preview)) places.set(id, place);
  return places;
}

/** Each skill category's items on the page, minus the skill lines ticked to show missing terms. */
function skillsWithout(preview: TailorPreview, added: ReadonlyMap<string, ReadonlySet<string>>): Record<string, string[]> {
  return Object.fromEntries(preview.skills.map((c) => [c.id, c.items.filter((item) => !added.get(c.id)?.has(item))]));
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

type Busy = "gaps" | "tailor" | "pdf" | "score";

const BUSY_LABEL: Record<Busy, string> = {
  gaps: "Looking for missing terms…",
  tailor: "Tailoring…",
  pdf: "Compiling PDF…",
  score: "Scoring…",
};

export function TailorPage({ aiAvailable }: { aiAvailable: boolean }) {
  const aiName = useAiName(true);
  // Work saved in this browser from an earlier visit, read once.
  const [draft] = useState(loadDraft);
  const [posting, setPosting] = useState(draft?.posting ?? "");
  const [maxBullets, setMaxBullets] = useState(draft?.maxBullets ?? "");
  const [maxProjects, setMaxProjects] = useState(draft?.maxProjects ?? "");
  const [fitOnePage, setFitOnePage] = useState(draft?.fitOnePage ?? true);
  const [preview, setPreview] = useState<TailorPreview | null>(null);
  const [score, setScore] = useState<Score | null>(null);
  const [built, setBuilt] = useState<Built | null>(null);
  const [pdf, setPdf] = useState<{ preview: PdfPreview; fitted: boolean } | null>(null);
  const [pdfError, setPdfError] = useState<string | null>(null);
  // The AI's proposals for the posting's missing terms, which of them the user ticked, and each
  // skill category's items on the page before any was ticked.
  const [gaps, setGaps] = useState<GapsResponse | null>(draft?.gaps ?? null);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(() => (draft ? new Set(draft.ticked) : NONE));
  const [baseSkills, setBaseSkills] = useState<Readonly<Record<string, string[]>>>(draft?.baseSkills ?? {});
  // The user's own edits for this job: bullet id -> wording, skill category id -> skills.
  const [bulletEdits, setBulletEdits] = useState<Rewordings>(draft?.bulletEdits ?? {});
  const [skillEdits, setSkillEdits] = useState<SkillEdits>(draft?.skillEdits ?? {});
  // Bullet id -> the saved wording the user picked for this job.
  const [wordings, setWordings] = useState<WordingChoices>(draft?.wordings ?? {});
  // Every skill category's label seen so far, so a category edited down to nothing can still be shown.
  const [skillLabels, setSkillLabels] = useState<Readonly<Record<string, string>>>(draft?.skillLabels ?? {});
  // Bullet id -> where it last sat on the page, so a change to a bullet that dropped off can still be named.
  const [places, setPlaces] = useState<Readonly<Record<string, string>>>(draft?.places ?? {});
  // The user's own order of projects and bullets, and what they left out or put back, for this job.
  const [arrangement, setArrangement] = useState<Arrangement>(draft?.arrangement ?? NO_ARRANGEMENT);
  const [applied, setApplied] = useState<ResumeEdits>(NO_EDITS);
  const [busy, setBusy] = useState<Busy | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [company, setCompany] = useState<Guessable>(draft?.company ?? EMPTY);
  const [role, setRole] = useState<Guessable>(draft?.role ?? EMPTY);
  const [pay, setPay] = useState<Guessable>(draft?.pay ?? EMPTY);
  const [tailored, setTailored] = useState(draft?.tailored ?? false);
  // The posting box folds away once tailored, so the results sit near the top.
  const [postingOpen, setPostingOpen] = useState(!draft?.tailored);
  // Link to the posting, kept as the application's job link; and the posting last read from a link.
  const [jobUrl, setJobUrl] = useState(draft?.jobUrl ?? "");
  // The cover letter written for this job, if any; kept so a reload doesn't ask the AI again.
  const [letter, setLetter] = useState<LetterState | null>(draft?.letter ?? null);
  // The queued job this posting was opened from; saving the application marks it applied.
  const [queueId, setQueueId] = useState<string | null>(draft?.queueId ?? null);
  const fetched = useRef<FetchedPosting | null>(null);
  // What the prep agent made for the queued job just opened, said once above the results.
  const [preparedNote, setPreparedNote] = useState<string | null>(null);
  // Set when a prepared job was opened: tailor it once its posting is in place.
  const [tailorPrepared, setTailorPrepared] = useState(false);
  // The application just saved or staged, shown with its downloads after the page clears for the next job.
  const [saved, setSaved] = useState<
    { record: ApplicationRecord; opened: boolean } | { attempt: ApplicationAttempt; opened: boolean } | null
  >(null);

  useEffect(() => {
    const saved: TailorDraft = {
      posting,
      maxBullets,
      maxProjects,
      fitOnePage,
      company,
      role,
      pay,
      tailored,
      gaps,
      ticked: [...ticked],
      baseSkills,
      bulletEdits,
      skillEdits,
      wordings,
      skillLabels,
      places,
      arrangement,
      jobUrl,
      letter,
      queueId,
    };
    saveDraft(saved);
  }, [posting, maxBullets, maxProjects, fitOnePage, company, role, pay, tailored, gaps, ticked, baseSkills, bulletEdits, skillEdits, wordings, skillLabels, places, arrangement, jobUrl, letter, queueId]);
  // Results from a run that was superseded (posting edited, Tailor clicked again) are dropped.
  const run = useRef(0);
  // The rebuild waiting for the user to stop moving things.
  const pending = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const cancelPending = () => clearTimeout(pending.current);
  useEffect(() => cancelPending, []);

  /** ``edits`` with the user's arrangement. */
  const arranged = (edits: ResumeEdits, next: Arrangement = arrangement): ResumeEdits => ({ ...edits, arrangement: next });

  const options: TailorOptions = {
    max_bullets_per_entry: parseLimit(maxBullets),
    max_projects: parseLimit(maxProjects),
  };

  const autofill = (job: JobGuess) => {
    // A posting read from its job board names its company and role more surely than a guess from the text.
    const read = fetched.current?.text === posting ? fetched.current : null;
    setCompany((field) => applyGuess(field, read?.company ?? job.company));
    setRole((field) => applyGuess(field, read?.role ?? job.role));
    setPay((field) => applyGuess(field, job.compensation));
  };

  /**
   * Tailor with ``edits``, compile the PDF and score it, unless run ``id`` is superseded.
   * When fitting one page tightened the limits, the score is redone with them, so it covers
   * exactly what the PDF holds.
   */
  const build = async (id: number, edits: ResumeEdits) => {
    const current = () => run.current === id;
    cancelPending();
    setBusy("tailor");
    setPdfError(null);
    try {
      const next = await api.tailorPreview(posting, options, edits);
      if (!current()) return;
      setPreview(next);
      setScore(scoreOf(next));
      setApplied(edits);
      setTailored(true);
      setBuilt({ options, fitOnePage });
      setSkillLabels((labels) => ({ ...labels, ...Object.fromEntries(next.skills.map((c) => [c.id, c.label])) }));
      setPlaces((seen) => ({ ...seen, ...Object.fromEntries(bulletPlaces(next)) }));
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

  const fills = gaps?.terms ?? null;
  const addedSkills = fillItems(fills, ticked);

  const tailorToPosting = async () => {
    setError(null);
    setSaved(null);
    setPostingOpen(false);
    await build(++run.current, arranged(combineEdits(fills, ticked, baseSkills, bulletEdits, skillEdits, wordings)));
  };

  // Back from an earlier visit: rebuild the page from the saved work. Only tailoring and compiling
  // run again; the saved missing-term proposals are reused, so the AI isn't asked.
  useEffect(() => {
    if (draft?.tailored) void tailorToPosting();
  }, []);

  /**
   * Ask the chosen AI how to show each key term the page is missing. It sees the page with the user's
   * own edits only, so earlier ticks are cleared (and the page rebuilt without them).
   */
  const fillGaps = async () => {
    const id = ++run.current;
    const current = () => run.current === id;
    cancelPending();
    setError(null);
    setBusy("gaps");
    const ownEdits = arranged(combineEdits(null, NONE, {}, bulletEdits, skillEdits, wordings));
    try {
      const response = await api.fillGaps(posting, options, ownEdits);
      if (!current()) return;
      if (preview) setBaseSkills(skillsWithout(preview, addedSkills));
      setGaps(response);
      setTicked(NONE);
      if (ticked.size > 0) {
        await build(id, ownEdits);
        return;
      }
    } catch (err) {
      if (current()) setError(`${aiName} couldn't look for the missing terms: ${errorMessage(err)}`);
    }
    if (current()) setBusy(null);
  };

  /** Tick or untick one proposal. A bullet change replaces the user's edit of that bullet, which it was made from. */
  const toggleFill = (key: string, on: boolean, bulletId?: string) => {
    setError(null);
    const next = tickFill(fills ?? [], ticked, key, on);
    let edits = bulletEdits;
    if (on && bulletId !== undefined && bulletId in bulletEdits) {
      const { [bulletId]: _replaced, ...rest } = bulletEdits;
      edits = rest;
      setBulletEdits(rest);
    }
    setTicked(next);
    void build(++run.current, arranged(combineEdits(fills, next, baseSkills, edits, skillEdits, wordings)));
  };

  /** Ticked changes to ``bulletId``, unticked. */
  const untickBullet = (bulletId: string): ReadonlySet<string> => {
    const on = tweakOn(fills, ticked, bulletId);
    return on ? tickFill(fills ?? [], ticked, JSON.stringify(["bullet", on.term, bulletId]), false) : ticked;
  };

  /** Use one of the bullet's saved wordings on this resume, in place of its edit or missing-term change. */
  const chooseWording = (bulletId: string, variantId: string) => {
    setError(null);
    const { [bulletId]: _edit, ...edits } = bulletEdits;
    const nextTicked = untickBullet(bulletId);
    const nextWordings = { ...wordings, [bulletId]: variantId };
    setBulletEdits(edits);
    setTicked(nextTicked);
    setWordings(nextWordings);
    void build(++run.current, arranged(combineEdits(fills, nextTicked, baseSkills, edits, skillEdits, nextWordings)));
  };

  /** Use the user's own edits for this job and rebuild. */
  const applyEdits = (
    bullets: Rewordings,
    skills: SkillEdits,
    nextTicked: ReadonlySet<string> = ticked,
    nextArrangement: Arrangement = arrangement,
  ) => {
    setError(null);
    setBulletEdits(bullets);
    setSkillEdits(skills);
    setTicked(nextTicked);
    setArrangement(nextArrangement);
    void build(++run.current, arranged(combineEdits(fills, nextTicked, baseSkills, bullets, skills, wordings), nextArrangement));
  };

  /** Use the user's new arrangement, and rebuild once they stop moving things. */
  const arrange = (next: Arrangement) => {
    setError(null);
    setArrangement(next);
    cancelPending();
    const edits = arranged(combineEdits(fills, ticked, baseSkills, bulletEdits, skillEdits, wordings), next);
    pending.current = setTimeout(() => void build(++run.current, edits), ARRANGE_DELAY_MS);
  };

  const undoEdit = (bulletId: string) => {
    const { [bulletId]: _dropped, ...rest } = bulletEdits;
    applyEdits(rest, skillEdits);
  };

  const onPostingChange = (value: string) => {
    run.current += 1;
    cancelPending();
    setPosting(value);
    setPreview(null);
    setScore(null);
    setBuilt(null);
    setPdf(null);
    setPdfError(null);
    setGaps(null);
    setTicked(NONE);
    setBaseSkills({});
    setBulletEdits({});
    setSkillEdits({});
    setWordings({});
    setSkillLabels({});
    setPlaces({});
    setArrangement(NO_ARRANGEMENT);
    setLetter(null);
    setPreparedNote(null);
    setTailored(false);
    setApplied(NO_EDITS);
    setBusy(null);
  };

  /**
   * Use the posting read from its link, and keep the link for the application; ``fromQueue`` is the
   * queued job's id. A job the prep agent got ready brings its missing-term proposals and cover letter,
   * and is tailored straight away, so only the review is left.
   */
  const takeFetched = (found: FetchedPosting, fromQueue: string | null = null, prepared: PreparedWork | null = null) => {
    fetched.current = found;
    onPostingChange(found.text);
    setQueueId(fromQueue);
    setPostingOpen(true);
    setJobUrl(found.url);
    setCompany((field) => applyGuess(field, found.company));
    setRole((field) => applyGuess(field, found.role));
    if (prepared) {
      setGaps(prepared.gaps);
      setLetter(prepared.letter);
      setPreparedNote(prepared.summary);
      setTailorPrepared(true);
    }
  };
  // Runs after the render that holds the prepared job's posting, so tailoring reads it.
  useEffect(() => {
    if (!tailorPrepared) return;
    setTailorPrepared(false);
    void tailorToPosting();
  }, [tailorPrepared]);
  useCapturedPosting(takeFetched, setError);

  /** Saved or staged: clear this job away for the next one; the limits and one-page choice stay. */
  const startNext = (done: { record: ApplicationRecord } | { attempt: ApplicationAttempt }, opened: boolean) => {
    fetched.current = null;
    onPostingChange("");
    setCompany(EMPTY);
    setRole(EMPTY);
    setPay(EMPTY);
    setJobUrl("");
    setQueueId(null);
    setError(null);
    setPostingOpen(true);
    setSaved({ ...done, opened });
  };

  const stale = built !== null && (built.fitOnePage !== fitOnePage || !sameLimits(built.options, options));
  const guessed = [company, role, pay].some((field) => !field.typed && field.value !== "");
  // Shown in the folded card too, so a rerun's progress stays visible.
  const tailorButton = (
    <button type="button" className="primary" disabled={!posting.trim() || busy !== null} onClick={tailorToPosting}>
      {busy ? BUSY_LABEL[busy] : "Tailor"}
    </button>
  );

  return (
    <section className="tailor-page">
      <PageHeader step="Step 3 · Tailor" title="Tailor to a job" />
      <div className="tailor-layout">
        <div className="tailor-main">
          {saved && "record" in saved && (
            <SavedApplication record={saved.record} opened={saved.opened} onDismiss={() => setSaved(null)} />
          )}
          {saved && "attempt" in saved && (
            <StagedApplication attempt={saved.attempt} opened={saved.opened} onDismiss={() => setSaved(null)} />
          )}
          <div className="card">
            {(postingOpen || !posting.trim()) && (
              <PostingLink url={jobUrl} onUrlChange={setJobUrl} onFetched={(found) => takeFetched(found)} disabled={busy !== null} />
            )}
            {postingOpen || !posting.trim() ? (
              <>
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
                <div className="row">{tailorButton}</div>
              </>
            ) : (
              <div className="posting-folded">
                <span className="posting-title" title={postingTitle(posting)}>
                  {postingTitle(posting)}
                </span>
                <button type="button" onClick={() => setPostingOpen(true)}>
                  Edit posting
                </button>
                {tailorButton}
              </div>
            )}
            <ErrorNotice error={error} />
            {preparedNote && <InfoNotice>{preparedNote}</InfoNotice>}
            <AlreadyApplied company={company.value} role={role.value} url={jobUrl} />
          </div>

          {preview && (
            <>
              <ExportForm
                posting={posting}
                options={options}
                fitOnePage={fitOnePage}
                edits={applied}
                company={company.value}
                role={role.value}
                onCompanyChange={(value) => setCompany(typeInto(value))}
                onRoleChange={(value) => setRole(typeInto(value))}
                pay={pay.value}
                onPayChange={(value) => setPay(typeInto(value))}
                jobUrl={jobUrl}
                onJobUrlChange={setJobUrl}
                guessed={guessed}
                coverLetter={letter?.include ? letter.letter : null}
                letterProblem={letterProblem(letter)}
                queueId={queueId}
                onCreated={(record, opened) => startNext({ record }, opened)}
                onStaged={(attempt, opened) => startNext({ attempt }, opened)}
              />
              <CoverLetterCard
                posting={posting}
                options={pdf?.preview.options ?? options}
                edits={applied}
                company={company.value}
                role={role.value}
                aiAvailable={aiAvailable}
                busy={busy !== null}
                where={bulletPlaces(preview)}
                state={letter}
                onChange={setLetter}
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
              {gaps && (
                <MissingTerms
                  gaps={gaps}
                  ticked={ticked}
                  where={tweakPlaces(preview, places)}
                  categories={preview.skills}
                  busy={busy !== null}
                  onToggle={toggleFill}
                />
              )}
              <TailoredContent
                preview={preview}
                posting={posting}
                aiAvailable={aiAvailable}
                busy={busy !== null}
                fillOn={(bulletId) => tweakOn(fills, ticked, bulletId)}
                addedSkills={addedSkills}
                hasFills={ticked.size > 0}
                filled={gaps !== null}
                bulletEdits={bulletEdits}
                skillEdits={skillEdits}
                skillLabels={skillLabels}
                onChooseWording={chooseWording}
                onFillGaps={fillGaps}
                onApplyEdits={(bullets, skills) => applyEdits(bullets, skills)}
                onUndoEdit={undoEdit}
                onDiscardEdits={() => applyEdits({}, {}, NONE, NO_ARRANGEMENT)}
                onSaved={() => build(++run.current, applied)}
                arrangement={arrangement}
                onArrange={arrange}
              />
            </>
          )}
        </div>
        <ResumePane pdf={pdf?.preview ?? null} fitted={pdf?.fitted ?? fitOnePage} compiling={busy === "pdf"} error={pdfError} />
      </div>
    </section>
  );
}
