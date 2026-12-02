import { useState, type FormEvent, type InputHTMLAttributes } from "react";
import { errorMessage } from "../api/client";
import { api, links } from "../api/endpoints";
import type { ApplicationRecord, CoverLetter, ResumeEdits, TailorOptions } from "../api/types";
import { DownloadButton } from "./DownloadButton";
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
  onCreated?: (record: ApplicationRecord) => void;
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

/** Archive this tailored resume as an application and offer the PDF to send. */
export function ExportForm(props: Props) {
  const { posting, options, fitOnePage, edits, company, role, onCompanyChange, onRoleChange, pay, onPayChange, jobUrl, onJobUrlChange } = props;
  const { guessed, coverLetter, letterProblem, onCreated } = props;
  const [date, setDate] = useState(today());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [record, setRecord] = useState<ApplicationRecord | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const created = await api.createApplication({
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
      });
      setRecord(created);
      onCreated?.(created);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="card" onSubmit={submit}>
      <h3>Save application and export {coverLetter ? "PDFs" : "PDF"}</h3>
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
        <button type="submit" className="primary" disabled={busy || !company.trim() || !role.trim() || Boolean(letterProblem)}>
          {busy ? "Exporting…" : "Save and export"}
        </button>
      </div>
      {letterProblem && <p className="notice notice-warn">{letterProblem}</p>}
      <ErrorNotice error={error} />
      {record && (
        <p className="notice notice-info">
          Saved as {record.id}
          {record.pages !== null && ` (${record.pages} page${record.pages === 1 ? "" : "s"})`}.{" "}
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
      )}
    </form>
  );
}
