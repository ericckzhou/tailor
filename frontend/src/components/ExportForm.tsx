import { useState, type FormEvent } from "react";
import { errorMessage } from "../api/client";
import { api, links } from "../api/endpoints";
import type { ApplicationRecord, TailorOptions } from "../api/types";
import { ErrorNotice } from "./Notice";

export function today(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

interface Props {
  posting: string;
  options: TailorOptions;
  onCreated?: (record: ApplicationRecord) => void;
}

/** Archive this tailored resume as an application and offer the PDF to send. */
export function ExportForm({ posting, options, onCreated }: Props) {
  const [company, setCompany] = useState("");
  const [role, setRole] = useState("");
  const [date, setDate] = useState(today());
  const [jobUrl, setJobUrl] = useState("");
  const [fit, setFit] = useState(true);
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
        posting,
        options,
        fit_one_page: fit,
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
      <div className="grid">
        <label>
          Company
          <input value={company} onChange={(e) => setCompany(e.target.value)} required maxLength={200} />
        </label>
        <label>
          Role
          <input value={role} onChange={(e) => setRole(e.target.value)} required maxLength={200} />
        </label>
        <label>
          Date
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
        </label>
        <label>
          Job link (optional)
          <input type="url" value={jobUrl} onChange={(e) => setJobUrl(e.target.value)} placeholder="https://…" />
        </label>
      </div>
      <label className="check">
        <input type="checkbox" checked={fit} onChange={(e) => setFit(e.target.checked)} /> Keep it to one page
      </label>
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
          <a href={links.applicationPdf(record.id)} download>
            Download {record.pdf_filename}
          </a>
        </p>
      )}
    </form>
  );
}
