import { useState } from "react";
import { errorMessage } from "../api/client";
import { api } from "../api/endpoints";
import type { PdfPreview, TailoredBullet, TailorOptions, TailorPreview } from "../api/types";
import { ExportForm } from "../components/ExportForm";
import { Markup } from "../components/Markup";
import { ErrorNotice } from "../components/Notice";
import { PdfFrame } from "../components/PdfFrame";
import { Suggestions } from "../components/Suggestions";
import { TailorReportView } from "../components/TailorReportView";

const MAX_POSTING = 50_000;

export function parseLimit(value: string): number | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const number = Number(trimmed);
  return Number.isInteger(number) && number >= 0 ? number : null;
}

function TailoredBulletItem(props: {
  bullet: TailoredBullet;
  posting: string;
  aiAvailable: boolean;
  onAdded: () => Promise<void>;
}) {
  const { bullet, posting, aiAvailable, onAdded } = props;
  const [open, setOpen] = useState(false);
  const add = async (text: string) => {
    // A new wording only adds to the bank, so the latest version is safe to use.
    const status = await api.profile();
    if (!status.exists) throw new Error("no profile has been imported");
    await api.addWording(bullet.id, text, status.profile_version);
    await onAdded();
  };
  return (
    <li>
      <Markup text={bullet.text} />{" "}
      <button type="button" className="link" onClick={() => setOpen(!open)} aria-expanded={open}>
        {open ? "Close" : "Reword for this job"}
      </button>
      {open && <Suggestions bulletId={bullet.id} posting={posting} aiAvailable={aiAvailable} onAdd={add} />}
    </li>
  );
}

export function TailorPage({ aiAvailable }: { aiAvailable: boolean }) {
  const [posting, setPosting] = useState("");
  const [maxBullets, setMaxBullets] = useState("");
  const [maxProjects, setMaxProjects] = useState("");
  const [preview, setPreview] = useState<TailorPreview | null>(null);
  const [pdf, setPdf] = useState<PdfPreview | null>(null);
  const [busy, setBusy] = useState<"preview" | "pdf" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const options: TailorOptions = {
    max_bullets_per_entry: parseLimit(maxBullets),
    max_projects: parseLimit(maxProjects),
  };

  const run = async (kind: "preview" | "pdf", action: () => Promise<void>) => {
    setBusy(kind);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const refreshPreview = async () => {
    setPreview(await api.tailorPreview(posting, options));
    setPdf(null);
  };

  return (
    <section>
      <h2>Tailor to a job</h2>
      <div className="card">
        <textarea
          aria-label="Job posting"
          rows={10}
          maxLength={MAX_POSTING}
          value={posting}
          placeholder="Paste the job posting here."
          onChange={(e) => {
            setPosting(e.target.value);
            setPreview(null);
            setPdf(null);
          }}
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
        <div className="row">
          <button type="button" className="primary" disabled={!posting.trim() || busy !== null} onClick={() => run("preview", refreshPreview)}>
            {busy === "preview" ? "Tailoring…" : "Tailor"}
          </button>
          <button
            type="button"
            disabled={!preview || busy !== null}
            onClick={() => run("pdf", async () => setPdf(await api.tailorPdf(posting, options, true)))}
          >
            {busy === "pdf" ? "Compiling…" : "Preview PDF (fit to one page)"}
          </button>
        </div>
        <ErrorNotice error={error} />
      </div>

      {preview && (
        <>
          <TailorReportView report={preview.report} />
          {pdf && (
            <div className="card">
              <p>
                {pdf.fits ? (
                  <span className="tag tag-good">Fits on one page</span>
                ) : (
                  <span className="tag tag-bad">{pdf.pages} pages, even after trimming</span>
                )}{" "}
                <span className="muted">
                  limits used: {pdf.options.max_bullets_per_entry ?? "all"} bullets per entry,{" "}
                  {pdf.options.max_projects ?? "all"} projects
                </span>
              </p>
              <PdfFrame blob={pdf.blob} title="Tailored resume preview" />
            </div>
          )}
          <div className="card">
            <h3>Tailored content</h3>
            {preview.entries.map((entry) => (
              <div key={entry.id}>
                <h4>
                  {entry.title}
                  {entry.org && <span className="muted"> · {entry.org}</span>}
                </h4>
                <ul className="bullets">
                  {entry.bullets.map((b) => (
                    <TailoredBulletItem
                      key={b.id}
                      bullet={b}
                      posting={posting}
                      aiAvailable={aiAvailable}
                      onAdded={refreshPreview}
                    />
                  ))}
                </ul>
              </div>
            ))}
            <h4>Skills</h4>
            <ul>
              {preview.skills.map((c) => (
                <li key={c.id}>
                  <strong>{c.label}:</strong> {c.items.join(", ")}
                </li>
              ))}
            </ul>
          </div>
          <ExportForm posting={posting} options={options} />
        </>
      )}
    </section>
  );
}
