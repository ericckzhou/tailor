import { useState } from "react";
import { errorMessage } from "../api/client";
import { api, links } from "../api/endpoints";
import type { ImportPreview, ProfileSummary, Reproduction } from "../api/types";
import { EntryBank } from "../components/EntryBank";
import { ErrorNotice } from "../components/Notice";
import { PageHeader, plural, Stats } from "../components/PageHeader";
import { useLoad } from "../components/useLoad";

const CHECK_NAMES: Record<string, string> = {
  source: "LaTeX matches the original",
  roundtrip: "Re-imports identically",
  pages: "Same page count and size",
  pdf_text: "PDF text matches",
  visual: "PDF looks the same",
  links: "PDF links match",
  fonts: "Same fonts",
};

export function ReproductionReport({ report }: { report: Reproduction }) {
  return (
    <div className="report">
      <p className="report-head">
        <strong>Reproduction</strong> <span className={`tag status-${report.overall}`}>{report.overall}</span>
      </p>
      <ul className="checks">
        {Object.entries(report.checks).map(([name, check]) => (
          <li key={name}>
            <span className={`tag status-${check.status}`}>{check.status}</span> {CHECK_NAMES[name] ?? name}
            {check.detail && <pre className="detail">{check.detail}</pre>}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Counts({ summary }: { summary: ProfileSummary }) {
  const { experience, projects, bullets, skill_categories } = summary.counts;
  return (
    <Stats
      items={[
        [experience, plural(experience, "job")],
        [projects, plural(projects, "project")],
        [bullets, plural(bullets, "bullet")],
        [skill_categories, plural(skill_categories, "skill group")],
      ]}
    />
  );
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return parts.length === 0 ? "?" : parts.slice(0, 2).map((p) => p[0]!.toUpperCase()).join("");
}

function ImportPanel({ replacing, onImported }: { replacing: boolean; onImported: () => void }) {
  const [tex, setTex] = useState("");
  const [preview, setPreview] = useState<ImportPreview | null>(null);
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

  const loadFile = async (file: File | undefined) => {
    if (!file) return;
    setTex(await file.text());
    setPreview(null);
  };

  return (
    <div className="card">
      <div className="card-head">
        <h3>{replacing ? "Replace from LaTeX" : "Import your resume"}</h3>
        <p className="hint">Paste your resume's .tex source (Jake's template) or choose the file.</p>
      </div>
      <input type="file" accept=".tex,text/plain" aria-label="LaTeX file" onChange={(e) => loadFile(e.target.files?.[0])} />
      <textarea
        aria-label="LaTeX source"
        rows={8}
        value={tex}
        onChange={(e) => {
          setTex(e.target.value);
          setPreview(null);
        }}
      />
      <div className="row">
        <button type="button" disabled={busy || !tex.trim()} onClick={() => run(async () => setPreview(await api.previewImport(tex)))}>
          Check
        </button>
        <button
          type="button"
          className="primary"
          disabled={busy || !preview}
          onClick={() =>
            run(async () => {
              await api.importProfile(tex, replacing);
              setTex("");
              setPreview(null);
              onImported();
            })
          }
        >
          {replacing ? "Replace profile" : "Import"}
        </button>
        {busy && <span className="hint">Working…</span>}
      </div>
      {replacing && preview && (
        <p className="hint">Replacing discards wordings you added since the last import.</p>
      )}
      <ErrorNotice error={error} />
      {preview && (
        <>
          <p className="report-head" style={{ marginTop: 16 }}>
            Found <strong>{preview.summary.name}</strong>
          </p>
          <Counts summary={preview.summary} />
          <ReproductionReport report={preview.reproduction} />
        </>
      )}
    </div>
  );
}

export function ProfilePage({ aiAvailable = false }: { aiAvailable?: boolean }) {
  const status = useLoad(api.profile);
  const [verification, setVerification] = useState<Reproduction | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const verify = async () => {
    setVerifying(true);
    setError(null);
    try {
      setVerification(await api.verify());
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setVerifying(false);
    }
  };

  if (status.loading && !status.data) return <p className="loading">Loading…</p>;
  const profile = status.data;
  return (
    <section>
      <PageHeader step="Step 1 · Source" title="Profile">
        <p className="lead">
          Your resume and everything else you could put on it. Import it from LaTeX, then grow the bank below and edit
          each bullet's wordings. Everything tailor prints comes from here.
        </p>
      </PageHeader>
      <ErrorNotice error={status.error ?? error} />
      {profile?.exists && (
        <div className="card profile-card">
          <span className="avatar" aria-hidden="true">
            {initials(profile.summary.name)}
          </span>
          <div>
            <h3 className="profile-name">{profile.summary.name}</h3>
            <Counts summary={profile.summary} />
          </div>
          <div className="row">
            <a className="button primary" href={links.profilePdf} download>
              Download PDF
            </a>
            <button type="button" onClick={verify} disabled={verifying}>
              {verifying ? "Verifying…" : "Verify against original"}
            </button>
            <span className="hint">version {profile.profile_version}</span>
          </div>
          {verification && <ReproductionReport report={verification} />}
        </div>
      )}
      {profile?.exists && <EntryBank aiAvailable={aiAvailable} onChanged={() => void status.reload()} />}
      {profile && (
        <ImportPanel
          replacing={profile.exists}
          onImported={() => {
            setVerification(null);
            void status.reload();
          }}
        />
      )}
    </section>
  );
}
