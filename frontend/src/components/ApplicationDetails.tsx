import { useEffect, useState } from "react";
import { getBlob } from "../api/client";
import { links } from "../api/endpoints";
import type { ApplicationRecord } from "../api/types";
import { formatPay } from "../pages/payFilter";
import { STATUS_LABELS } from "../pages/milestones";
import { DownloadButton } from "./DownloadButton";
import { ErrorNotice } from "./Notice";
import { PdfFrame } from "./PdfFrame";
import { useLoad } from "./useLoad";

type Doc = "resume" | "letter";

/** Loads one archived PDF; keyed by path, so a new path loads afresh. */
function DocPreview({ path, title }: { path: string; title: string }) {
  const pdf = useLoad(() => getBlob(path));
  if (pdf.loading) return <p className="hint">Loading the PDF…</p>;
  return (
    <>
      <ErrorNotice error={pdf.error} />
      {pdf.data && <PdfFrame blob={pdf.data} title={title} />}
    </>
  );
}

/** What was sent for one application, with its links and a preview of the resume and cover letter. */
export function ApplicationDetails({ application: a, onClose }: { application: ApplicationRecord; onClose: () => void }) {
  const [doc, setDoc] = useState<Doc>("resume");
  const shownDoc: Doc = doc === "letter" && a.letter_filename ? "letter" : "resume";
  const pay = formatPay(a);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <aside className="card details-pane" aria-label={`${a.role} at ${a.company}`}>
      <div className="pane-head">
        <h3>
          {a.role} <span className="muted">at {a.company}</span>
        </h3>
        <button type="button" className="small" aria-label="Close details" onClick={onClose}>
          ×
        </button>
      </div>
      <dl className="details-list">
        <dt>Applied</dt>
        <dd>{a.date}</dd>
        <dt>Status</dt>
        <dd>{STATUS_LABELS[a.status]}</dd>
        {a.coverage !== null && (
          <>
            <dt>Score</dt>
            <dd>{Math.round(a.coverage * 100)}%</dd>
          </>
        )}
        {pay && (
          <>
            <dt>Pay</dt>
            <dd>{pay}</dd>
          </>
        )}
        <dt>Resume</dt>
        <dd>
          {a.tailored ? "Tailored" : "Sent as is"}
          {a.pages !== null && `, ${a.pages} ${a.pages === 1 ? "page" : "pages"}`}
        </dd>
      </dl>
      <p className="row details-links">
        {a.job_url && (
          <a href={a.job_url} target="_blank" rel="noopener noreferrer">
            Job posting ↗
          </a>
        )}
        {a.tracking_url && (
          <a href={a.tracking_url} target="_blank" rel="noopener noreferrer">
            Check status ↗
          </a>
        )}
      </p>
      <div className="row details-docs">
        <div className="segmented" role="group" aria-label="Preview">
          <button
            type="button"
            className={shownDoc === "resume" ? "segment is-active" : "segment"}
            aria-pressed={shownDoc === "resume"}
            onClick={() => setDoc("resume")}
          >
            Resume
          </button>
          {a.letter_filename && (
            <button
              type="button"
              className={shownDoc === "letter" ? "segment is-active" : "segment"}
              aria-pressed={shownDoc === "letter"}
              onClick={() => setDoc("letter")}
            >
              Cover letter
            </button>
          )}
        </div>
        {shownDoc === "resume" && !a.pdf_missing && (
          <DownloadButton className="small" path={links.applicationPdf(a.id)} filename={a.pdf_filename}>
            Download
          </DownloadButton>
        )}
        {shownDoc === "letter" && a.letter_filename && (
          <DownloadButton className="small" path={links.applicationLetterPdf(a.id)} filename={a.letter_filename}>
            Download
          </DownloadButton>
        )}
      </div>
      {shownDoc === "resume" && a.pdf_missing ? (
        <p className="hint">The resume PDF is no longer at private/applications/{a.id}.pdf.</p>
      ) : shownDoc === "resume" ? (
        <DocPreview key={`r-${a.id}`} path={links.applicationPdf(a.id)} title="Resume sent" />
      ) : (
        <DocPreview key={`l-${a.id}`} path={links.applicationLetterPdf(a.id)} title="Cover letter sent" />
      )}
    </aside>
  );
}
