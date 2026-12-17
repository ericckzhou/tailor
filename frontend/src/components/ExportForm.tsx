import { useState, type FormEvent, type InputHTMLAttributes } from "react";
import { errorMessage } from "../api/client";
import { api, links } from "../api/endpoints";
import type { ApplicationAttempt, ApplicationRecord, CoverLetter, ResumeEdits, TailorOptions } from "../api/types";
import { DownloadButton } from "./DownloadButton";
import { DeleteIcon } from "./DeleteIcon";
import { ErrorNotice } from "./Notice";

export function today(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

interface Props {
  posting: string;
  options: TailorOptions;
  fitOnePage: boolean;
  /** One-off wordings and skills (Claude's or the user's edits) and chosen saved wordings used on this resume. */
  edits?: ResumeEdits;
  company: string;
  role: string;
  onCompanyChange: (value: string) => void;
  onRoleChange: (value: string) => void;
  /** The posting's pay as text; the server reads the amounts from it. */
  pay: string;
  onPayChange: (value: string) => void;
  /** Link to the posting, saved as the application's job link. */
  jobUrl: string;
  onJobUrlChange: (value: string) => void;
  /** True when company, role or pay were filled in from the posting, not typed. */
  guessed?: boolean;
  /** Sent with the resume, when the user wrote one. */
  coverLetter?: CoverLetter | null;
  /** Why the cover letter can't be saved yet; saving waits until it's fixed or left out. */
  letterProblem?: string | null;
  /** Called once recorded as sent ("Save application"). */
  onCreated?: (record: ApplicationRecord, opened: boolean) => void;
  /** Called once staged by "Save and apply" (nothing is recorded as sent yet); ``opened`` when the job link opened in a new tab. */
  onStaged?: (attempt: ApplicationAttempt, opened: boolean) => void;
  /** The "To apply" queue job this is for; recording marks it applied, staging only reserves it. */
  queueId?: string | null;
}

type FieldProps = Omit<InputHTMLAttributes<HTMLInputElement>, "onChange" | "value"> & {
  label: string;
  /** Grid area name in .export-fields. */
  area: string;
  value: string;
  onChange: (value: string) => void;
  optional?: boolean;
};

/** One labelled text input placed in a named grid area. */
function Field({ label, area, value, onChange, optional, ...input }: FieldProps) {
  return (
    <label style={{ gridArea: area }}>
      {label}
      {optional && <span className="field-optional"> (optional)</span>}
      <input {...input} value={value} onChange={(e) => onChange(e.target.value)} />
    </label>
  );
}

/** Record this tailored resume as a sent application, or stage it for the extension to put on the job's form. */
export function ExportForm(props: Props) {
  const { posting, options, fitOnePage, edits, company, role, onCompanyChange, onRoleChange, pay, onPayChange, jobUrl, onJobUrlChange } = props;
  const { guessed, coverLetter, letterProblem, onCreated, onStaged, queueId } = props;
  const [date, setDate] = useState(today());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [record, setRecord] = useState<ApplicationRecord | null>(null);
  const [staged, setStaged] = useState<ApplicationAttempt | null>(null);

  /** Record it as sent; or stage it and send ``tab`` (opened on the click, so it isn't blocked as a popup) to the job link. */
  const save = async (mode: "record" | "stage", tab: Window | null = null) => {
    setBusy(true);
    setError(null);
    try {
      const application = {
        company: company.trim(),
        role: role.trim(),
        date,
        job_url: jobUrl.trim() || null,
        compensation: pay.trim() || null,
        posting,
        options,
        fit_one_page: fitOnePage,
        rewordings: edits?.rewordings,
        skills: edits?.skills,
        wordings: edits?.wordings,
        terms: edits?.terms,
        arrangement: edits?.arrangement,
        ...(coverLetter ? { cover_letter: coverLetter } : {}),
        ...(queueId ? { queue_id: queueId } : {}),
      };
      if (mode === "stage") {
        const attempt = await api.stageApplication(application);
        if (tab) {
          tab.opener = null;
          tab.location.href = jobUrl.trim();
        }
        setRecord(null);
        setStaged(attempt);
        onStaged?.(attempt, tab !== null);
      } else {
        const created = await api.createApplication(application);
        setStaged(null);
        setRecord(created);
        onCreated?.(created, false);
      }
    } catch (err) {
      tab?.close();
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    void save("record");
  };
  const link = jobUrl.trim();
  const canApply = /^https?:\/\//i.test(link);
  const ready = !busy && company.trim() !== "" && role.trim() !== "" && !letterProblem;

  return (
    <form className="card" onSubmit={submit}>
      <h3>Save application and {coverLetter ? "PDFs" : "PDF"}</h3>
      {guessed && <p className="hint">Some fields were filled in from the posting. Check them before saving.</p>}
      <div className="export-fields">
        <Field label="Company" area="company" value={company} onChange={onCompanyChange} required maxLength={200} />
        <Field label="Role" area="role" value={role} onChange={onRoleChange} required maxLength={200} />
        <Field label="Date" area="date" type="date" value={date} onChange={setDate} required />
        <Field
          label="Compensation"
          area="pay"
          optional
          value={pay}
          onChange={onPayChange}
          maxLength={200}
          placeholder="$120,000 – $150,000 / year"
        />
        <Field label="Job link" area="link" optional type="url" value={jobUrl} onChange={onJobUrlChange} placeholder="https://…" />
      </div>
      <div className="row">
        <button type="submit" className="primary" disabled={!ready}>
          {busy ? "Saving…" : "Save application"}
        </button>
        {canApply && (
          <button type="button" disabled={!ready} onClick={() => void save("stage", window.open("", "_blank"))}>
            Save and apply
          </button>
        )}
      </div>
      {letterProblem && <p className="notice notice-warn">{letterProblem}</p>}
      <ErrorNotice error={error} />
      {record && <SavedApplication record={record} />}
      {staged && <StagedApplication attempt={staged} />}
    </form>
  );
}

const CHECK_MARK = (
  <span className="saved-card-mark" aria-hidden="true">
    <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3.5 8.5l3 3 6-7" />
    </svg>
  </span>
);

/**
 * Documents staged for the job's form, with the PDFs to download; nothing is recorded as sent yet.
 * ``opened`` when the job link opened in a new tab; ``onDismiss`` adds a close button.
 */
export function StagedApplication({
  attempt,
  opened = false,
  onDismiss,
}: {
  attempt: ApplicationAttempt;
  opened?: boolean;
  onDismiss?: () => void;
}) {
  const { id, generation, manifest } = attempt;
  return (
    <section className="card saved-card" role="status" aria-labelledby={`staged-${id}`}>
      <div className="saved-card-head">
        {CHECK_MARK}
        <h3 id={`staged-${id}`}>Application staged</h3>
        {onDismiss && (
          <button type="button" className="icon-delete" aria-label="Dismiss" title="Dismiss" onClick={onDismiss}>
            <DeleteIcon />
          </button>
        )}
      </div>
      {manifest && (
        <p>
          {manifest.company} · {manifest.role}. Not recorded as applied yet.
        </p>
      )}
      <p className="hint">
        {opened ? "Opened the job page in a new tab. " : "Open the job's application form. "}
        The Tailor extension attaches these PDFs there and fills the empty fields. Check the form and submit it yourself,
        then click <strong>I submitted this</strong> in the extension, or Confirm submitted on the To apply page.
      </p>
      {manifest && (
        <p className="saved-card-files">
          <DownloadButton className="link" path={links.stagedPdf(id, generation, "resume")} filename={manifest.resume.filename}>
            Download {manifest.resume.filename}
          </DownloadButton>
          {manifest.letter && (
            <>
              {" · "}
              <DownloadButton className="link" path={links.stagedPdf(id, generation, "letter")} filename={manifest.letter.filename}>
                Download {manifest.letter.filename}
              </DownloadButton>
            </>
          )}
        </p>
      )}
    </section>
  );
}

/** Where a saved application went, with its PDFs to download; ``onDismiss`` adds a close button. */
export function SavedApplication({
  record,
  opened = false,
  onDismiss,
}: {
  record: ApplicationRecord;
  opened?: boolean;
  onDismiss?: () => void;
}) {
  return (
    <section className="card saved-card" role="status" aria-labelledby={`saved-${record.id}`}>
      <div className="saved-card-head">
        {CHECK_MARK}
        <h3 id={`saved-${record.id}`}>Application saved</h3>
        {onDismiss && (
          <button type="button" className="icon-delete" aria-label="Dismiss" title="Dismiss" onClick={onDismiss}>
            <DeleteIcon />
          </button>
        )}
      </div>
      <p>
        {record.company} · {record.role}, saved as {record.id}
        {record.pages !== null && ` (${record.pages} page${record.pages === 1 ? "" : "s"})`}.
      </p>
      <p className="saved-card-files">
        <DownloadButton className="link" path={links.applicationPdf(record.id)} filename={record.pdf_filename}>
          Download {record.pdf_filename}
        </DownloadButton>
        {record.letter_filename && (
          <>
            {" · "}
            <DownloadButton className="link" path={links.applicationLetterPdf(record.id)} filename={record.letter_filename}>
              Download {record.letter_filename}
            </DownloadButton>
          </>
        )}
      </p>
      {opened && (
        <p className="hint">Opened the job page in a new tab. Click the Tailor extension there to fill the form and attach these PDFs.</p>
      )}
    </section>
  );
}
