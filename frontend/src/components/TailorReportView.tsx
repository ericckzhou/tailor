import type { TailorReport, TermMatch } from "../api/types";

function Terms({ terms, good }: { terms: TermMatch[]; good: boolean }) {
  if (terms.length === 0) return <span className="muted">none</span>;
  return (
    <>
      {terms.map((t) => (
        <span
          key={t.term}
          className={`tag ${good ? "tag-good" : "tag-bad"}`}
          title={t.required ? "required by the posting" : "nice to have"}
        >
          {t.term}
          {t.required ? "" : " (optional)"}
        </span>
      ))}
    </>
  );
}

export function TailorReportView({ report }: { report: TailorReport }) {
  const percent = Math.round(report.coverage * 100);
  return (
    <div className="card report">
      <p className="eyebrow section-label">Match</p>
      <div className="coverage">
        <strong className="coverage-figure">{percent}%</strong>
        <p>of what the posting asks for is shown on the page.</p>
        <meter min={0} max={100} value={percent} aria-label="Posting coverage" />
      </div>
      <dl className="terms">
        <dt>On the page</dt>
        <dd>
          <Terms terms={report.matched} good />
        </dd>
        <dt>Not in your profile</dt>
        <dd>
          <Terms terms={report.missing} good={false} />
        </dd>
      </dl>
      {report.missing.length > 0 && (
        <p className="hint">Missing terms are never added for you. Only claim them if they are true and in your profile.</p>
      )}
      {(report.dropped_entries.length > 0 || report.dropped_bullets.length > 0) && (
        <p className="muted">
          Left out as least relevant: {[...report.dropped_entries, ...report.dropped_bullets].join(", ")}
        </p>
      )}
      {report.unverified_bullets.length > 0 && (
        <p className="notice notice-error">
          No approved, fact-checked wording for: {report.unverified_bullets.join(", ")}. Their first wording is used as
          is.
        </p>
      )}
      {report.rejected_variants.length > 0 && (
        <details>
          <summary>{report.rejected_variants.length} wording(s) skipped by fact-check</summary>
          <ul>
            {report.rejected_variants.map((r) => (
              <li key={`${r.bullet_id}/${r.variant_id}`}>
                {r.bullet_id} {r.variant_id}: {r.violations.map((v) => v.message).join("; ")}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
