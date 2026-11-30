import type { PdfPreview } from "../api/types";
import { ErrorNotice } from "./Notice";
import { PdfFrame } from "./PdfFrame";

interface Props {
  pdf: PdfPreview | null;
  /** Whether content was trimmed to try to fit one page. */
  fitted: boolean;
  compiling: boolean;
  error: string | null;
}

/** The tailored resume as it will be sent, shown beside the controls. */
export function ResumePane({ pdf, fitted, compiling, error }: Props) {
  return (
    <aside className="card resume-pane" aria-label="Tailored resume">
      <h3>Tailored resume</h3>
      {compiling && <p className="hint">Compiling the PDF…</p>}
      {!compiling && !pdf && !error && <p className="hint">Paste a job posting and click Tailor to see it here.</p>}
      <ErrorNotice error={error} />
      {pdf && (
        <>
          <p>
            {pdf.fits ? (
              <span className="tag tag-good">Fits on one page</span>
            ) : (
              <span className="tag tag-bad">
                {pdf.pages} pages{fitted ? ", even after trimming" : ""}
              </span>
            )}{" "}
            <span className="muted">
              {pdf.options.max_bullets_per_entry ?? "all"} bullets per entry, {pdf.options.max_projects ?? "all"} projects
              {pdf.options.max_experience != null && `, ${pdf.options.max_experience} jobs`}
            </span>
          </p>
          <PdfFrame blob={pdf.blob} title="Tailored resume preview" />
        </>
      )}
    </aside>
  );
}
