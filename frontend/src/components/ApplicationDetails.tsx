import { useState } from "react";
import { getBlob } from "../api/client";
import { links } from "../api/endpoints";
import type { ApplicationRecord } from "../api/types";
import { formatPay } from "../pages/payFilter";
import { STATUS_LABELS } from "../pages/milestones";
import { coverageColor } from "./coverage";
import { DownloadButton } from "./DownloadButton";
import { Modal } from "./Modal";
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

/** A popup with what was sent for one application: its details, links and a preview of the resume and cover letter. */
export function ApplicationDetails({ application: a, onClose }: { application: ApplicationRecord; onClose: () => void }) {
  const [doc, setDoc] = useState<Doc>("resume");
  const shownDoc: Doc = doc === "letter" && a.letter_filename ? "letter" : "resume";
  const pay = formatPay(a);
  return (
    <Modal title="Application details" onClose={onClose} className="modal-wide">
      <div className="details-grid">
        <div className="details-side">
          <div className="details-head">
            <span className="avatar" aria-hidden="true">
              {a.company.trim().charAt(0).toUpperCase() || "?"}
            </span>
            <div>
              <p className="details-company">{a.company}</p>
              <p className="details-role">{a.role}</p>
            </div>
          </div>
          <p className="details-badges">
            <span className={`tag status-${a.status}`}>{STATUS_LABELS[a.status]}</span>
            {a.coverage !== null && (
              <span className="score" title="Share of the posting shown on the resume that was sent">
                <span className="score-dot" style={{ background: coverageColor(Math.round(a.coverage * 100)) }} aria-hidden="true" />
                {Math.round(a.coverage * 100)}% match
              </span>
            )}
          </p>
          <dl className="details-list">
            <dt>Applied</dt>
            <dd>{a.date}</dd>
            {pay && (
              <>
                <dt>Pay</dt>
                <dd>{pay}</dd>
              </>
            )}
            <dt>Document evidence</dt>
            <dd>{a.document_evidence === "browser_reviewed" ? "Browser-reviewed attachments"
              : a.document_evidence === "staged_attestation" ? "Staged documents confirmed by you"
              : "Historical record. The PDF may have been reconstructed."}</dd>
            <dt>Resume</dt>
            <dd>
              {a.tailored ? "Tailored" : "Sent as is"}
              {a.pages !== null && `, ${a.pages} ${a.pages === 1 ? "page" : "pages"}`}
            </dd>
          </dl>
          <p className="row details-links">
            {a.job_url && (
              <a className="button small" href={a.job_url} target="_blank" rel="noopener noreferrer">
                Job posting ↗
              </a>
            )}
            {a.tracking_url && (
              <a className="button small" href={a.tracking_url} target="_blank" rel="noopener noreferrer">
                Check status ↗
              </a>
            )}
          </p>
        </div>
        <div className="details-preview">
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
            <DocPreview key={`r-${a.id}`} path={links.applicationPdf(a.id)} title="Archived resume" />
          ) : (
            <DocPreview key={`l-${a.id}`} path={links.applicationLetterPdf(a.id)} title="Archived cover letter" />
          )}
        </div>
      </div>
    </Modal>
  );
}
