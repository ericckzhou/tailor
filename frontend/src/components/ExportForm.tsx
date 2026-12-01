import { useState, type FormEvent } from "react";
import { errorMessage } from "../api/client";
import { api, links } from "../api/endpoints";
import type { ApplicationRecord, ResumeEdits, TailorOptions } from "../api/types";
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
  /** True when company, role or pay were filled in from the posting, not typed. */
  guessed?: boolean;
  onCreated?: (record: ApplicationRecord) => void;
}

/** Archive this tailored resume as an application and offer the PDF to send. */
export function ExportForm(props: Props) {
  const { posting, options, fitOnePage, edits, company, role, onCompanyChange, onRoleChange, pay, onPayChange, guessed, onCreated } =
    props;
  const [date, setDate] = useState(today());
  const [jobUrl, setJobUrl] = useState("");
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
      <h3>Save application and export PDF</h3>
      {guessed && <p className="hint">Some fields were filled in from the posting. Check them before saving.</p>}
      <div className="grid">
        <label>
          Company
          <input value={company} onChange={(e) => onCompanyChange(e.target.value)} required maxLength={200} />
        </label>
        <label>
          Role
          <input value={role} onChange={(e) => onRoleChange(e.target.value)} required maxLength={200} />
        </label>
        <label>
          Date
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
        </label>
        <label>
          Compensation (optional)
          <input value={pay} onChange={(e) => onPayChange(e.target.value)} maxLength={200} placeholder="$120,000 – $150,000 / year" />
        </label>
        <label>
          Job link (optional)
          <input type="url" value={jobUrl} onChange={(e) => setJobUrl(e.target.value)} placeholder="https://…" />
        </label>
      </div>
      <div className="row">
        <button type="submit" className="primary" disabled={busy || !company.trim() || !role.trim()}>
          {busy ? "Exporting…" : "Save and export"}
        </button>
      </div>
      <ErrorNotice error={error} />
      {record && (
        <p className="notice notice-info">
          Saved as {record.id}
          {record.pages !== null && ` (${record.pages} page${record.pages === 1 ? "" : "s"})`}.{" "}
          <DownloadButton className="link" path={links.applicationPdf(record.id)} filename={record.pdf_filename}>
            Download {record.pdf_filename}
          </DownloadButton>
        </p>
      )}
    </form>
  );
}
