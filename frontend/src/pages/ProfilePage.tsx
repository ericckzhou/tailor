import { useState, type ReactNode } from "react";
import { ApiError, errorMessage } from "../api/client";
import { api, links } from "../api/endpoints";
import type { ImportCheck, ProfileSummary } from "../api/types";
import { ApplicationAnswers } from "../components/ApplicationAnswers";
import { AiImportOffer } from "../components/aiImport/AiImportOffer";
import { AiImportReview } from "../components/aiImport/AiImportReview";
import { loadSession, type ImportSession } from "../components/aiImport/state";
import { DownloadButton } from "../components/DownloadButton";
import { EntryBank } from "../components/EntryBank";
import { ErrorNotice } from "../components/Notice";
import { PageHeader, plural, Stats } from "../components/PageHeader";
import { useLoad } from "../components/useLoad";

/** "years of experience", noting jobs without month dates, which can't be counted. */
function yearsLabel(summary: ProfileSummary): string {
  const label = `${plural(summary.experience_years, "year")} of experience`;
  const undated = summary.experience_undated;
  return undated > 0 ? `${label} (${undated} ${plural(undated, "job")} without month dates not counted)` : label;
}

function Counts({ summary }: { summary: ProfileSummary }) {
  const { experience, projects, bullets, skill_categories } = summary.counts;
  return (
    <>
      <Stats items={[[summary.experience_years, yearsLabel(summary)]]} />
      <Stats
        items={[
          [experience, plural(experience, "job")],
          [projects, plural(projects, "project")],
          [bullets, plural(bullets, "bullet")],
          [skill_categories, plural(skill_categories, "skill group")],
        ]}
      />
    </>
  );
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return parts.length === 0 ? "?" : parts.slice(0, 2).map((p) => p[0]!.toUpperCase()).join("");
}

interface Pending {
  tex: string;
  fileName: string;
  summary: ProfileSummary;
}

/**
 * Choose a .tex file, see what it holds, then import it. ``children`` sit in
 * the same row before the file button; ``note`` after it.
 */
function ResumeUpload({
  replacing,
  onImported,
  aiImport,
  onExtracted,
  children,
  note,
}: {
  replacing: boolean;
  onImported: () => void;
  /** Whether a file Tailor can't read may be offered to the AI import instead. */
  aiImport: boolean;
  onExtracted: (session: ImportSession, check: ImportCheck) => void;
  children?: ReactNode;
  note?: ReactNode;
}) {
  const [pending, setPending] = useState<Pending | null>(null);
  const [offer, setOffer] = useState<{ tex: string; fileName: string; reason: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const choose = (input: HTMLInputElement) => {
    const file = input.files?.[0];
    input.value = ""; // choosing the same file again still fires a change
    if (!file) return;
    setPending(null);
    setOffer(null);
    void run(async () => {
      const tex = await file.text();
      try {
        const { summary } = await api.previewImport(tex);
        setPending({ tex, fileName: file.name, summary });
      } catch (err) {
        if (!(aiImport && err instanceof ApiError && err.status === 422)) throw err;
        // Not Jake's template: the AI offer explains it, so the parser's reason is a detail, not an error.
        setOffer({ tex, fileName: file.name, reason: errorMessage(err) });
      }
    });
  };

  const confirm = (tex: string) =>
    run(async () => {
      await api.importProfile(tex, replacing);
      setPending(null);
      onImported();
    });

  return (
    <>
      <div className="row">
        {children}
        <label className={`button${replacing ? "" : " primary"}`} aria-disabled={busy || undefined}>
          {replacing ? "Replace resume…" : "Choose .tex file…"}
          <input
            type="file"
            accept=".tex"
            className="visually-hidden"
            aria-label="Resume .tex file"
            disabled={busy}
            onChange={(e) => choose(e.currentTarget)}
          />
        </label>
        {busy && <span className="hint">Working…</span>}
        {note}
      </div>
      <ErrorNotice error={error} />
      {offer && (
        <AiImportOffer
          tex={offer.tex}
          fileName={offer.fileName}
          reason={offer.reason}
          replacing={replacing}
          onCancel={() => setOffer(null)}
          onExtracted={(session, check) => {
            setOffer(null);
            setError(null);
            onExtracted(session, check);
          }}
        />
      )}
      {pending && (
        <div className="import-preview">
          <p className="import-found">
            Found <strong>{pending.summary.name}</strong> in {pending.fileName}
          </p>
          <Counts summary={pending.summary} />
          {replacing && <p className="hint">Replacing discards wordings you added since the last import.</p>}
          <div className="row">
            <button type="button" className="primary" disabled={busy} onClick={() => void confirm(pending.tex)}>
              {replacing ? "Replace profile" : "Import"}
            </button>
            <button type="button" disabled={busy} onClick={() => setPending(null)}>
              Cancel
            </button>
          </div>
        </div>
      )}
    </>
  );
}

export function ProfilePage({ aiAvailable = false }: { aiAvailable?: boolean }) {
  const status = useLoad(api.profile);
  const [review, setReview] = useState<{ session: ImportSession; initial?: ImportCheck } | null>(() => {
    const session = loadSession();
    return session ? { session } : null;
  });
  const [imports, setImports] = useState(0);

  if (status.loading && !status.data) return <p className="loading">Loading…</p>;
  const profile = status.data;
  const reload = () => void status.reload();
  // A new resume replaces the whole bank, so the bank must load afresh, not just the summary.
  const imported = () => {
    setImports((n) => n + 1);
    reload();
  };
  const aiImport = profile?.ai_import_available === true;
  const startReview = (session: ImportSession, initial: ImportCheck) => setReview({ session, initial });
  const reviewCard = review && profile && (
    <AiImportReview
      key={review.session.token}
      session={review.session}
      initial={review.initial}
      profileVersion={profile.exists ? profile.profile_version : null}
      onSession={(session) => setReview(session ? { session } : null)}
      onApproved={imported}
    />
  );
  return (
    <section>
      <PageHeader step="Step 1 · Source" title="Profile">
        <p className="lead">
          Your resume and everything else you could put on it. Upload its .tex source (Jake's template), then grow the
          bank below and edit each bullet's wordings. Everything tailor prints comes from here.
        </p>
      </PageHeader>
      <ErrorNotice error={status.error} />
      {profile?.exists && (
        <div className="card profile-card">
          <span className="avatar" aria-hidden="true">
            {initials(profile.summary.name)}
          </span>
          <div>
            <h3 className="profile-name">{profile.summary.name}</h3>
            <Counts summary={profile.summary} />
          </div>
          <ResumeUpload
            replacing
            onImported={imported}
            aiImport={aiImport && !review}
            onExtracted={startReview}
            note={<span className="hint">version {profile.profile_version}</span>}
          >
            <DownloadButton className="primary" path={links.profilePdf} filename={profile.pdf_filename}>
              Download PDF
            </DownloadButton>
            <ApplicationAnswers key={`answers-${imports}`} />
          </ResumeUpload>
        </div>
      )}
      {profile?.exists && reviewCard}
      {profile?.exists && <EntryBank key={imports} aiAvailable={aiAvailable} onChanged={reload} />}
      {profile && !profile.exists && reviewCard}
      {profile && !profile.exists && !review && (
        <div className="card">
          <div className="card-head">
            <h3>Import your resume</h3>
            <p className="hint">Choose your resume's .tex source, written with Jake's template.</p>
          </div>
          <ResumeUpload replacing={false} onImported={imported} aiImport={aiImport} onExtracted={startReview} />
        </div>
      )}
    </section>
  );
}
