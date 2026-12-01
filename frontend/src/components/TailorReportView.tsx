import type { CSSProperties } from "react";
import type { TailorReport, TermMatch, YearsMatch } from "../api/types";
import { coverageColor } from "./coverage";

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

function yearsLabel(years: number): string {
  return `${years} ${years === 1 ? "year" : "years"}`;
}

/** Each "N years of experience" the posting asks for, against the years the jobs on the page show. */
function Years({ years }: { years: YearsMatch[] }) {
  return (
    <ul className="years-asked">
      {years.map((y) => {
        const enough = y.shown >= y.years;
        const subject = y.term === null ? "of experience" : `with ${y.term}`;
        return (
          <li key={y.term ?? ""} title={y.text}>
            <span className={`tag ${enough ? "tag-good" : "tag-bad"}`}>
              {y.years}+ {y.years === 1 ? "year" : "years"} {subject}
              {y.required ? "" : " (optional)"}
            </span>{" "}
            <span className="muted">
              {y.shown > 0
                ? `your jobs on the page show ${yearsLabel(y.shown)}`
                : y.term === null
                  ? "no jobs on the page"
                  : `no job on the page names ${y.term}`}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

/** How this resume's one-off wordings (the AI's or the user's edits) move the score, compared with the saved ones. */
function Baseline({ percent, baseline }: { percent: number; baseline: number }) {
  const before = Math.round(baseline * 100);
  const change = percent - before;
  const effect =
    change === 0
      ? "the new wordings don't change it"
      : `the new wordings ${change > 0 ? "add" : "cost"} ${Math.abs(change)} point${Math.abs(change) === 1 ? "" : "s"}`;
  return (
    <p className="coverage-baseline">
      With your saved wordings: {before}% ({effect})
    </p>
  );
}

interface Props {
  report: TailorReport;
  /** Coverage with the user's saved wordings, when one-off wordings are in use. */
  baseline?: number | null;
  /** The limits changed since this score was made. */
  stale?: boolean;
  rescoring?: boolean;
  onRescore?: () => void;
}

export function TailorReportView({ report, baseline = null, stale = false, rescoring = false, onRescore }: Props) {
  const percent = Math.round(report.coverage * 100);
  return (
    <div className="card report">
      <div className="report-head">
        <p className="eyebrow section-label">Match</p>
        {onRescore && (
          <div className="report-actions">
            {/* Said in plain sight, not a tooltip: touch and keyboard users never see those, and a
                disabled button gives no hover in every browser. The stale case has its own line below. */}
            {!stale && !rescoring && <span className="hint">Up to date</span>}
            <button
              type="button"
              className={stale ? "small primary" : "small"}
              // Edits and rewordings rebuild on their own; only the limits and the one-page box need this.
              disabled={rescoring || !stale}
              title={stale ? "Rebuild and score this resume with the current limits. The AI isn't asked again." : undefined}
              onClick={onRescore}
            >
              Rescore
            </button>
          </div>
        )}
      </div>
      <div className="coverage">
        <strong className="coverage-figure">{percent}%</strong>
        <div>
          <p>of what the posting asks for is shown on the page.</p>
          {baseline !== null && <Baseline percent={percent} baseline={baseline} />}
        </div>
        <meter
          min={0}
          max={100}
          value={percent}
          aria-label="Posting coverage"
          style={{ "--meter-fill": coverageColor(percent) } as CSSProperties}
        />
      </div>
      {stale && <p className="hint">The limits changed since this score. Rescore to update it and the PDF.</p>}
      <dl className="terms">
        <dt>On the page</dt>
        <dd>
          <Terms terms={report.matched} good />
        </dd>
        <dt>Not in your profile</dt>
        <dd>
          <Terms terms={report.missing} good={false} />
        </dd>
        {report.years && report.years.length > 0 && (
          <>
            <dt>Experience asked</dt>
            <dd>
              <Years years={report.years} />
            </dd>
          </>
        )}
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
