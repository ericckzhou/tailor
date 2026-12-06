import { Fragment, useEffect, useLayoutEffect, useRef, useState } from "react";
import { errorMessage } from "../api/client";
import { api, links } from "../api/endpoints";
import {
  APPLICATION_STATUSES,
  type ApplicationRecord,
  type ApplicationStatus,
  type CalendarEvent,
  type StatusSuggestion,
} from "../api/types";
import { ApplicationDetails } from "../components/ApplicationDetails";
import { ApplicationTimeline } from "../components/ApplicationTimeline";
import { coverageColor } from "../components/coverage";
import { DownloadButton } from "../components/DownloadButton";
import { Dropdown } from "../components/Dropdown";
import { DateFilter } from "../components/DateFilter";
import { FilterSelect } from "../components/FilterSelect";
import { MailHint } from "../components/MailHint";
import { ErrorNotice, InfoNotice } from "../components/Notice";
import { PageHeader, plural, Stats } from "../components/PageHeader";
import { useLoad } from "../components/useLoad";
import { type CustomBounds, type DatePreset, inRange, rangeFor } from "./dateFilter";
import { formatPay, parseAmount, paysAtLeast } from "./payFilter";
import { inScoreBand, SCORE_BAND_LABELS, SCORE_BANDS, type ScoreBand } from "./scoreFilter";
import { DeleteIcon } from "../components/DeleteIcon";
import { dismiss, isDismissed, loadDismissed, suggestStatus } from "./statusHint";
import {
  describeWhen,
  EVENT_KIND_LABELS,
  kindTagClass,
  linkedApplication,
  localToday,
  milestoneWindow,
  nextMilestone,
  overdueDeadline,
  STATUS_LABELS,
} from "./milestones";

type StatusFilter = ApplicationStatus | "all";
/** Rows a page until the window has been measured, and in tests where layout is empty. */
const PAGE_SIZE = 20;
/** Space kept under the table: the pager (~48px) and main's 72px bottom padding. */
const PAGER_SPACE = 124;
const STATUS_FILTERS: readonly StatusFilter[] = ["all", ...APPLICATION_STATUSES];
const STATUS_FILTER_LABELS: Record<StatusFilter, string> = { all: "All statuses", ...STATUS_LABELS };

function Score({ coverage }: { coverage: number | null }) {
  if (coverage === null) return <span className="muted">—</span>;
  const percent = Math.round(coverage * 100);
  return (
    <span className="score" title="Share of the posting shown on the resume that was sent">
      <span className="score-dot" style={{ background: coverageColor(percent) }} aria-hidden="true" />
      {percent}%
    </span>
  );
}

interface StatusPickerProps {
  application: ApplicationRecord;
  saving: boolean;
  onChange: (status: ApplicationStatus) => void;
}

function StatusPicker({ application, saving, onChange }: StatusPickerProps) {
  return (
    <Dropdown
      className={`status-select status-${application.status}`}
      value={application.status}
      disabled={saving}
      aria-label={`Status of ${application.role} at ${application.company}`}
      options={APPLICATION_STATUSES.map((s) => ({ value: s, label: STATUS_LABELS[s] }))}
      onChange={onChange}
    />
  );
}

interface NextDateProps {
  application: ApplicationRecord;
  events: readonly CalendarEvent[];
  today: string;
  expanded: boolean;
  onToggle: () => void;
}

/**
 * The application's next key date, as the button that opens its key dates; a faint "+ Add" when it has none.
 * A passed offer deadline on an open offer shows as a separate warning beside it.
 */
function NextDate({ application, events, today, expanded, onToggle }: NextDateProps) {
  const next = nextMilestone(events, application.id, today);
  const overdue = overdueDeadline(events, application.id, application.status, today);
  return (
    <span className="milestone-chips">
      {overdue && (
        <span className="tag tag-bad" title="The offer deadline has passed and the status is still Offer">
          Deadline passed {describeWhen({ date: overdue.date, time: null }, today)}
        </span>
      )}
      <button
        type="button"
        className={next ? `next-toggle ${kindTagClass(next.kind)}` : "next-toggle next-empty"}
        aria-expanded={expanded}
        aria-controls={expanded ? `timeline-${application.id}` : undefined}
        aria-label={`Key dates for ${application.role} at ${application.company}`}
        title={expanded ? "Hide key dates" : "Show key dates"}
        onClick={onToggle}
      >
        {next ? `${EVENT_KIND_LABELS[next.kind]} · ${describeWhen(next, today)}` : "+ Add"}
      </button>
    </span>
  );
}

interface StatusHintProps {
  application: ApplicationRecord;
  events: readonly CalendarEvent[];
  today: string;
  dismissed: ReadonlySet<string>;
  saving: boolean;
  onApply: (status: ApplicationStatus) => void;
  onDismiss: (status: ApplicationStatus) => void;
}

/** Offers the status the milestones point to; nothing changes until the user says so. */
function StatusHint({ application, events, today, dismissed, saving, onApply, onDismiss }: StatusHintProps) {
  const hint = suggestStatus(events, application.id, application.status);
  if (!hint || isDismissed(dismissed, application.id, hint.status)) return null;
  const label = STATUS_LABELS[hint.status];
  const what = `${application.role} at ${application.company}`;
  return (
    <span className="status-hint">
      <span className="muted">
        {EVENT_KIND_LABELS[hint.because.kind]} {hint.because.date < today ? "was" : "is"}{" "}
        {describeWhen(hint.because, today)}.
      </span>{" "}
      <button
        type="button"
        className="link"
        disabled={saving}
        aria-label={`Set ${what} to ${label}`}
        onClick={() => onApply(hint.status)}
      >
        Set to {label}
      </button>
      <button
        type="button"
        className="status-hint-dismiss"
        aria-label={`Dismiss the ${label} suggestion for ${what}`}
        title="Dismiss"
        onClick={() => onDismiss(hint.status)}
      >
        ×
      </button>
    </span>
  );
}

interface DeleteControlProps {
  application: ApplicationRecord;
  busy: boolean;
  onDelete: () => void;
}

/** Delete asks once, in place, before removing the application. */
function DeleteControl({ application, busy, onDelete }: DeleteControlProps) {
  const [confirming, setConfirming] = useState(false);
  const what = `${application.role} at ${application.company}`;
  if (!confirming) {
    return (
      <button
        type="button"
        className="icon-delete"
        aria-label={`Delete ${what}`}
        title="Delete"
        onClick={() => setConfirming(true)}
      >
        <DeleteIcon />
      </button>
    );
  }
  return (
    <span className="row delete-confirm">
      <button type="button" className="small danger" disabled={busy} aria-label={`Confirm delete ${what}`} onClick={onDelete}>
        Delete
      </button>
      <button type="button" className="small" disabled={busy} onClick={() => setConfirming(false)}>
        Keep
      </button>
    </span>
  );
}

/** The last application deleted, and where it sat in the list, so Undo can put it back. */
interface Deleted {
  application: ApplicationRecord;
  index: number;
}

interface UndoNoticeProps {
  deleted: Deleted;
  busy: boolean;
  onUndo: () => void;
  onDismiss: () => void;
}

function UndoNotice({ deleted, busy, onUndo, onDismiss }: UndoNoticeProps) {
  const { role, company } = deleted.application;
  return (
    <p className="notice notice-info row" role="status">
      <span>
        Deleted {role} at {company}.
      </span>
      <button type="button" className="small" disabled={busy} onClick={onUndo}>
        Undo
      </button>
      <button type="button" className="small" disabled={busy} onClick={onDismiss}>
        Dismiss
      </button>
    </p>
  );
}

export function ApplicationsPage() {
  const list = useLoad(api.applications);
  const today = localToday();
  const milestones = useLoad(() => {
    const window = milestoneWindow(localToday());
    return api.events(window.from, window.to);
  });
  // Arriving from the calendar (#applications/<id>) opens and highlights that application.
  const [linked] = useState(() => linkedApplication(window.location.hash));
  const [expanded, setExpanded] = useState<string | null>(linked);
  const [saving, setSaving] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [preset, setPreset] = useState<DatePreset>("all");
  const [custom, setCustom] = useState<CustomBounds>({ from: "", to: "" });
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [scoreBand, setScoreBand] = useState<ScoreBand>("any");
  const [minPay, setMinPay] = useState("");
  const [deleted, setDeleted] = useState<Deleted | null>(null);
  const [dismissedHints, setDismissedHints] = useState(loadDismissed);
  const mail = useLoad(api.suggestions);
  // Bumped when an accepted suggestion added a milestone, so an open timeline loads it again.
  const [timelineVersion, setTimelineVersion] = useState(0);
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(PAGE_SIZE);
  const tableRef = useRef<HTMLDivElement>(null);
  // Fit as many rows as the window holds below the table's top, so the page needs no scrollbar.
  useLayoutEffect(() => {
    const fit = () => {
      const card = tableRef.current;
      if (!card) return;
      const rows = [...card.querySelectorAll("tbody tr")].map((r) => (r as HTMLElement).offsetHeight);
      const rowHeight = Math.max(0, ...rows);
      if (rowHeight === 0) return;
      const header = card.querySelector("thead")?.offsetHeight ?? 0;
      const room = window.innerHeight - (card.getBoundingClientRect().top + window.scrollY) - header - PAGER_SPACE;
      setPageSize(Math.max(5, Math.floor(room / rowHeight)));
    };
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [list.data]);
  const scrolledToLinked = useRef(false);
  useEffect(() => {
    if (!linked || !list.data || scrolledToLinked.current) return;
    // The filters start wide open, so the linked row's index in the full list picks its page.
    const at = list.data.applications.findIndex((a) => a.id === linked);
    if (at >= 0 && Math.floor(at / pageSize) !== page) {
      setPage(Math.floor(at / pageSize));
      return;
    }
    scrolledToLinked.current = true;
    document.getElementById(`application-${linked}`)?.scrollIntoView?.({ block: "center" });
    // Drop the id so a reload or a later visit to the tab doesn't reopen it.
    window.history.replaceState(null, "", "#applications");
  }, [linked, list.data, page, pageSize]);
  if (list.loading && !list.data) return <p className="loading">Loading…</p>;
  const applications = list.data?.applications ?? [];
  const minimum = parseAmount(minPay);
  const range = rangeFor(preset, custom, new Date());
  const visible = applications.filter(
    (a) =>
      inRange(a.date, range) &&
      (statusFilter === "all" || a.status === statusFilter) &&
      inScoreBand(a.coverage, scoreBand) &&
      paysAtLeast(a, minimum),
  );
  const pages = Math.max(1, Math.ceil(visible.length / pageSize));
  // A narrower filter can leave fewer pages than the one shown.
  const shown = Math.min(page, pages - 1);
  const pageRows = visible.slice(shown * pageSize, (shown + 1) * pageSize);
  const selectedApp = applications.find((a) => a.id === selected) ?? null;
  const toggleSelected = (id: string) => setSelected(selected === id ? null : id);
  const companies = new Set(visible.map((a) => a.company.trim().toLowerCase())).size;
  const interviewing = visible.filter((a) => a.status === "interviewing").length;
  const offers = visible.filter((a) => a.status === "offer").length;
  const events = milestones.data?.events ?? [];
  const suggestions = mail.data?.suggestions ?? [];
  const mailFor = new Map<string, StatusSuggestion>();
  for (const s of suggestions) if (!mailFor.has(s.application_id)) mailFor.set(s.application_id, s); // newest first

  function replaceApplication(updated: ApplicationRecord) {
    list.setData({ applications: applications.map((a) => (a.id === updated.id ? updated : a)) });
  }

  async function remove(id: string) {
    setSaving(id);
    setSaveError(null);
    try {
      await api.removeApplication(id);
      const index = applications.findIndex((a) => a.id === id);
      const application = applications[index];
      if (application) setDeleted({ application, index });
      list.setData({ applications: applications.filter((a) => a.id !== id) });
    } catch (err) {
      setSaveError(errorMessage(err));
    } finally {
      setSaving(null);
    }
  }

  async function undoDelete(undo: Deleted) {
    setSaving(undo.application.id);
    setSaveError(null);
    try {
      const restored = await api.restoreApplication(undo.application.id);
      const rest = applications.filter((a) => a.id !== restored.id);
      const at = Math.min(undo.index, rest.length);
      list.setData({ applications: [...rest.slice(0, at), restored, ...rest.slice(at)] });
      setDeleted(null);
      void milestones.reload(); // a restore can give the application a new id
    } catch (err) {
      setSaveError(errorMessage(err));
    } finally {
      setSaving(null);
    }
  }

  function dropSuggestion(id: number) {
    mail.setData({ suggestions: suggestions.filter((s) => s.id !== id) });
  }

  async function acceptSuggestion(suggestion: StatusSuggestion) {
    setSaving(suggestion.application_id);
    setSaveError(null);
    try {
      replaceApplication(await api.acceptSuggestion(suggestion.id));
      dropSuggestion(suggestion.id);
      if (suggestion.event_date) {
        setTimelineVersion((v) => v + 1);
        void milestones.reload();
      }
    } catch (err) {
      setSaveError(errorMessage(err));
      void mail.reload(); // it may have gone stale: the application moved on since
    } finally {
      setSaving(null);
    }
  }

  async function dismissSuggestion(suggestion: StatusSuggestion) {
    setSaving(suggestion.application_id);
    setSaveError(null);
    try {
      await api.dismissSuggestion(suggestion.id);
      dropSuggestion(suggestion.id);
    } catch (err) {
      setSaveError(errorMessage(err));
    } finally {
      setSaving(null);
    }
  }

  async function changeStatus(id: string, status: ApplicationStatus) {
    setSaving(id);
    setSaveError(null);
    try {
      replaceApplication(await api.setApplicationStatus(id, status));
    } catch (err) {
      setSaveError(errorMessage(err));
    } finally {
      setSaving(null);
    }
  }

  return (
    <section>
      <PageHeader step="Step 4 · Track" title="Applications">
        {applications.length > 0 && (
          <Stats
            items={[
              [visible.length, plural(visible.length, "application")],
              [companies, companies === 1 ? "company" : "companies"],
              [interviewing, "interviewing"],
              [offers, plural(offers, "offer")],
            ]}
          />
        )}
      </PageHeader>
      <ErrorNotice error={list.error} />
      <ErrorNotice error={saveError} />
      {milestones.error && <ErrorNotice error={`Could not load key dates: ${milestones.error}`} />}
      {mail.error && <ErrorNotice error={`Could not load status changes from your mail: ${mail.error}`} />}
      {suggestions.length > 0 && (
        <InfoNotice>
          pal found {suggestions.length} {plural(suggestions.length, "status change")} in your mail. Each is shown under its application's
          status; nothing changes until you pick Set to.
        </InfoNotice>
      )}
      {deleted && (
        <UndoNotice
          deleted={deleted}
          busy={saving === deleted.application.id}
          onUndo={() => void undoDelete(deleted)}
          onDismiss={() => setDeleted(null)}
        />
      )}
      {list.data && applications.length === 0 && (
        <div className="empty">
          <InfoNotice>No applications yet. Tailor your resume to a job and save it to start the list.</InfoNotice>
        </div>
      )}
      {applications.length > 0 && (
        <div className="filters">
          <DateFilter preset={preset} custom={custom} onPreset={setPreset} onCustom={setCustom} />
          <FilterSelect
            label="Filter by status"
            value={statusFilter}
            options={STATUS_FILTERS}
            labels={STATUS_FILTER_LABELS}
            onChange={setStatusFilter}
          />
          <FilterSelect
            label="Filter by score"
            value={scoreBand}
            options={SCORE_BANDS}
            labels={SCORE_BAND_LABELS}
            onChange={setScoreBand}
          />
          <input
            className={minimum === null ? "filter-input" : "filter-input is-set"}
            aria-label="Minimum yearly pay"
            title="Shows applications whose pay range reaches this much a year (hourly pay counts as full time)"
            inputMode="decimal"
            placeholder="Min pay, e.g. 120k"
            value={minPay}
            aria-invalid={minPay.trim() !== "" && minimum === null}
            onChange={(e) => setMinPay(e.target.value)}
          />
        </div>
      )}
      {applications.length > 0 && visible.length === 0 && (
        <div className="empty">
          <InfoNotice>No applications match these filters. Widen them to see more.</InfoNotice>
        </div>
      )}
      <div className={selectedApp ? "applications-layout has-details" : "applications-layout"}>
      <div className="applications-main">
      {visible.length > 0 && (
        <div className="card table-card table-wrap" ref={tableRef}>
          <table>
            <thead>
              <tr>
                <th>Date</th>
                <th>Company</th>
                <th>Score</th>
                <th>Role</th>
                <th>Status</th>
                <th>Next</th>
                <th>Pay</th>
                <th>Resume</th>
                <th>
                  <span className="visually-hidden">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {pageRows.map((a) => (
                <Fragment key={a.id}>
                  <tr
                    id={`application-${a.id}`}
                    className={
                      [expanded === a.id && "is-expanded", linked === a.id && "is-linked", selected === a.id && "is-selected"]
                        .filter(Boolean)
                        .join(" ") || undefined
                    }
                    onClick={(e) => {
                      // Links, buttons and pickers in the row do their own thing.
                      if ((e.target as Element).closest("a, button, input, select, textarea, [role=combobox], [role=listbox], [role=option]")) return;
                      toggleSelected(a.id);
                    }}
                  >
                    <td className="date">{a.date}</td>
                    <td>
                      <button
                        type="button"
                        className="company link"
                        aria-expanded={selected === a.id}
                        aria-label={`Details for ${a.role} at ${a.company}`}
                        onClick={() => toggleSelected(a.id)}
                      >
                        <span className="avatar avatar-sm" aria-hidden="true">
                          {a.company.trim().charAt(0).toUpperCase() || "?"}
                        </span>
                        {a.company}
                      </button>
                    </td>
                    <td>
                      <Score coverage={a.coverage} />
                    </td>
                    <td>
                      {a.job_url ? (
                        <a href={a.job_url} target="_blank" rel="noopener noreferrer">
                          {a.role}
                        </a>
                      ) : (
                        a.role
                      )}
                    </td>
                    <td>
                      <StatusPicker
                        application={a}
                        saving={saving === a.id}
                        onChange={(status) => void changeStatus(a.id, status)}
                      />
                      {mailFor.has(a.id) ? (
                        <MailHint
                          suggestion={mailFor.get(a.id)!}
                          today={today}
                          saving={saving === a.id}
                          onAccept={() => void acceptSuggestion(mailFor.get(a.id)!)}
                          onDismiss={() => void dismissSuggestion(mailFor.get(a.id)!)}
                        />
                      ) : (
                        <StatusHint
                          application={a}
                          events={events}
                          today={today}
                          dismissed={dismissedHints}
                          saving={saving === a.id}
                          onApply={(status) => void changeStatus(a.id, status)}
                          onDismiss={(status) => setDismissedHints(dismiss(dismissedHints, a.id, status))}
                        />
                      )}
                      {a.tracking_url && (
                        <a className="small-link tracking" href={a.tracking_url} target="_blank" rel="noopener noreferrer">
                          Check status ↗
                        </a>
                      )}
                    </td>
                    <td>
                      <NextDate
                        application={a}
                        events={events}
                        today={today}
                        expanded={expanded === a.id}
                        onToggle={() => setExpanded(expanded === a.id ? null : a.id)}
                      />
                    </td>
                    <td className="pay">{formatPay(a) ?? <span className="muted">—</span>}</td>
                    <td>
                      <span className="file">
                        {a.pdf_missing ? (
                          <span className="muted" title={`The PDF is no longer at private/applications/${a.id}.pdf`}>
                            {a.pdf_filename} · PDF missing
                          </span>
                        ) : (
                          <DownloadButton className="link" path={links.applicationPdf(a.id)} filename={a.pdf_filename}>
                            {a.pdf_filename}
                          </DownloadButton>
                        )}
                      </span>
                      {a.letter_filename && (
                        <span className="file">
                          <DownloadButton className="link" path={links.applicationLetterPdf(a.id)} filename={a.letter_filename}>
                            {a.letter_filename}
                          </DownloadButton>
                        </span>
                      )}
                    </td>
                    <td className="actions">
                      <span className="row row-actions">
                        <DeleteControl application={a} busy={saving === a.id} onDelete={() => void remove(a.id)} />
                      </span>
                    </td>
                  </tr>
                  {expanded === a.id && (
                    <tr className="row-details" id={`timeline-${a.id}`}>
                      <td colSpan={9}>
                        <ApplicationTimeline
                          key={timelineVersion}
                          application={a}
                          today={today}
                          onApplicationChange={replaceApplication}
                          onEventsChange={() => void milestones.reload()}
                        />
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {pages > 1 && (
        <div className="row" style={{ justifyContent: "center" }}>
          <button type="button" className="small" aria-label="Previous page" disabled={shown === 0} onClick={() => setPage(shown - 1)}>
            ‹
          </button>
          <span className="hint" aria-live="polite">
            Page {shown + 1} of {pages}
          </span>
          <button type="button" className="small" aria-label="Next page" disabled={shown === pages - 1} onClick={() => setPage(shown + 1)}>
            ›
          </button>
        </div>
      )}
      </div>
      {selectedApp && <ApplicationDetails application={selectedApp} onClose={() => setSelected(null)} />}
      </div>
    </section>
  );
}
