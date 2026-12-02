import { useEffect, useState } from "react";
import { errorMessage } from "../api/client";
import { api } from "../api/endpoints";
import { APPLICATION_STATUSES, type CalendarEvent, EVENT_KINDS } from "../api/types";
import { FilterSelect } from "../components/FilterSelect";
import { ErrorNotice } from "../components/Notice";
import { PageHeader } from "../components/PageHeader";
import { useLoad } from "../components/useLoad";
import {
  groupByDate,
  type KindFilter,
  longDay,
  lookaround,
  matchesFilters,
  monthGrid,
  monthLabel,
  monthOf,
  nextEventMonth,
  previousEventMonth,
  shiftMonth,
  type StatusScope,
  UPCOMING_DAYS,
  WEEKDAY_LABELS,
} from "./calendar";
import {
  addDays,
  applicationLink,
  EVENT_KIND_LABELS,
  googleCalendarUrl,
  localToday,
  relativeDays,
  STATUS_LABELS,
} from "./milestones";
import { MilestoneDate } from "../components/MilestoneDate";

const KIND_FILTERS: readonly KindFilter[] = ["all", ...EVENT_KINDS];
const KIND_FILTER_LABELS: Record<KindFilter, string> = { all: "All milestones", ...EVENT_KIND_LABELS };
const STATUS_SCOPES: readonly StatusScope[] = ["open", "all", ...APPLICATION_STATUSES];
const STATUS_SCOPE_LABELS: Record<StatusScope, string> = {
  open: "Open applications",
  all: "All statuses",
  ...STATUS_LABELS,
};

interface MonthEvents {
  month: string;
  /** What the 6-week grid shows. */
  visible: CalendarEvent[];
  /** A year either side of the month, for the jump buttons. */
  around: CalendarEvent[];
}

/** The grid's events and the year either side, fetched again whenever the month changes. */
function useMonthEvents(month: string): { data: MonthEvents | null; error: string | null } {
  const [data, setData] = useState<MonthEvents | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    const grid = monthGrid(month);
    const { before, after } = lookaround(month);
    setError(null);
    Promise.all([
      api.events(grid[0]!, grid[grid.length - 1]!),
      api.events(before.from, before.to),
      api.events(after.from, after.to),
    ])
      .then(([visible, earlier, later]) => {
        if (current) setData({ month, visible: visible.events, around: [...earlier.events, ...later.events] });
      })
      .catch((err: unknown) => {
        if (current) setError(errorMessage(err));
      });
    return () => {
      current = false;
    };
  }, [month]);
  // A previous month's events must never show on this month's days.
  return { data: data?.month === month ? data : null, error };
}

function eventName(event: CalendarEvent): string {
  return event.title ?? EVENT_KIND_LABELS[event.kind];
}

function CalendarEntry({ event }: { event: CalendarEvent }) {
  const closed = event.status === "rejected" || event.status === "withdrawn";
  const when = event.time ?? "all day";
  return (
    <li>
      <a
        className={`cal-event cal-kind-${event.kind}${closed ? " is-closed" : ""}`}
        href={applicationLink(event.application_id)}
        title={`${eventName(event)} · ${event.role} at ${event.company} (${STATUS_LABELS[event.status]})`}
        aria-label={`${eventName(event)}, ${when}: ${event.role} at ${event.company}`}
      >
        {event.time && <span className="cal-event-time">{event.time}</span>}
        <span className="cal-event-company">{event.company}</span>
        <span className="cal-event-kind">{eventName(event)}</span>
      </a>
    </li>
  );
}

interface UpcomingProps {
  events: readonly CalendarEvent[];
  today: string;
  loading: boolean;
}

function Upcoming({ events, today, loading }: UpcomingProps) {
  return (
    <section className="upcoming" aria-labelledby="upcoming-title">
      <h3 id="upcoming-title" className="timeline-label">
        Next {UPCOMING_DAYS} days
      </h3>
      {events.length === 0 ? (
        <p className="muted">{loading ? "Loading…" : `Nothing in the next ${UPCOMING_DAYS} days.`}</p>
      ) : (
        <ul className="milestones">
          {events.map((e) => (
            <li key={e.id} className={`milestone cal-kind-${e.kind}`}>
              <MilestoneDate date={e.date} time={e.time} today={today} />
              <span className="milestone-what">
                <span className="milestone-line">
                  <span className={e.kind === "offer_deadline" ? "tag tag-edit" : "tag tag-accent"}>
                    {EVENT_KIND_LABELS[e.kind]}
                  </span>
                  <span className="milestone-relative">{relativeDays(e.date, today)}</span>
                </span>
                <a className="milestone-name" href={applicationLink(e.application_id)}>
                  {e.role} at {e.company}
                </a>
                {e.title && <span className="milestone-notes-text">{e.title}</span>}
              </span>
              <span className="row milestone-actions">
                <a
                  className="small-link"
                  href={googleCalendarUrl(e, { company: e.company, role: e.role, tracking_url: null })}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Add to Google Calendar ↗
                </a>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

interface MonthNavProps {
  month: string;
  thisMonth: string;
  /** The nearest months either side with milestones, or null. */
  earlier: string | null;
  later: string | null;
  onMonth: (month: string) => void;
}

function MonthNav({ month, thisMonth, earlier, later, onMonth }: MonthNavProps) {
  return (
    <div className="cal-toolbar">
      <h3 className="cal-month" aria-live="polite">
        {monthLabel(month)}
      </h3>
      <div className="row cal-nav">
        <button
          type="button"
          className="small"
          disabled={!earlier}
          title={earlier ? `Jump to ${monthLabel(earlier)}` : "No earlier milestones within a year"}
          aria-label={earlier ? `Earlier milestones: ${monthLabel(earlier)}` : "No earlier milestones"}
          onClick={() => earlier && onMonth(earlier)}
        >
          «
        </button>
        <button type="button" className="small" aria-label="Previous month" onClick={() => onMonth(shiftMonth(month, -1))}>
          ‹
        </button>
        <button type="button" className="small" disabled={month === thisMonth} onClick={() => onMonth(thisMonth)}>
          Today
        </button>
        <button type="button" className="small" aria-label="Next month" onClick={() => onMonth(shiftMonth(month, 1))}>
          ›
        </button>
        <button
          type="button"
          className="small"
          disabled={!later}
          title={later ? `Jump to ${monthLabel(later)}` : "No later milestones within a year"}
          aria-label={later ? `Later milestones: ${monthLabel(later)}` : "No later milestones"}
          onClick={() => later && onMonth(later)}
        >
          »
        </button>
      </div>
    </div>
  );
}

interface MonthGridProps {
  month: string;
  today: string;
  byDay: Map<string, CalendarEvent[]>;
  loading: boolean;
}

/** Six weeks from Sunday; at phone width CSS turns it into a list of the days with milestones. */
function MonthGrid({ month, today, byDay, loading }: MonthGridProps) {
  return (
    <>
      <div className="cal-weekdays" aria-hidden="true">
        {WEEKDAY_LABELS.map((d) => (
          <span key={d}>{d}</span>
        ))}
      </div>
      <ol className="cal-grid" aria-label={monthLabel(month)} aria-busy={loading}>
        {monthGrid(month).map((day) => {
          const events = byDay.get(day) ?? [];
          const classes = [
            "cal-day",
            monthOf(day) !== month && "is-outside",
            day === today && "is-today",
            events.length > 0 && "has-events",
          ];
          return (
            <li key={day} className={classes.filter(Boolean).join(" ")}>
              <span className="cal-daynum" aria-hidden="true">
                {Number(day.slice(8))}
              </span>
              <span className="cal-daylong">
                {longDay(day)}
                {day === today && " · today"}
              </span>
              {events.length > 0 && (
                <ul className="cal-events">
                  {events.map((e) => (
                    <CalendarEntry key={e.id} event={e} />
                  ))}
                </ul>
              )}
            </li>
          );
        })}
      </ol>
    </>
  );
}

export function CalendarPage() {
  const today = localToday();
  const thisMonth = monthOf(today);
  const [month, setMonth] = useState(thisMonth);
  const [kind, setKind] = useState<KindFilter>("all");
  const [scope, setScope] = useState<StatusScope>("open");
  const monthEvents = useMonthEvents(month);
  const upcoming = useLoad(() => api.events(localToday(), addDays(localToday(), UPCOMING_DAYS - 1)));

  const keep = (e: CalendarEvent) => matchesFilters(e, kind, scope);
  const visible = (monthEvents.data?.visible ?? []).filter(keep);
  const around = (monthEvents.data?.around ?? []).filter(keep);
  const byDay = groupByDate(visible);
  const earlier = previousEventMonth(around, month);
  const later = nextEventMonth(around, month);
  const inMonth = visible.filter((e) => monthOf(e.date) === month).length;
  const loading = monthEvents.data === null && monthEvents.error === null;

  return (
    <section>
      <PageHeader step="Step 3 · Track" title="Calendar" />
      {upcoming.error && <ErrorNotice error={`Could not load upcoming milestones: ${upcoming.error}`} />}
      {monthEvents.error && <ErrorNotice error={`Could not load milestones: ${monthEvents.error}`} />}
      <div className="filters">
        <FilterSelect label="Filter by milestone type" value={kind} options={KIND_FILTERS} labels={KIND_FILTER_LABELS} onChange={setKind} />
        <FilterSelect
          label="Filter by application status"
          value={scope}
          options={STATUS_SCOPES}
          labels={STATUS_SCOPE_LABELS}
          onChange={setScope}
        />
      </div>
      <Upcoming events={(upcoming.data?.events ?? []).filter(keep)} today={today} loading={upcoming.loading} />
      <div className="card cal-card">
        <MonthNav month={month} thisMonth={thisMonth} earlier={earlier} later={later} onMonth={setMonth} />
        <MonthGrid month={month} today={today} byDay={byDay} loading={loading} />
        {!loading && inMonth === 0 && <p className="cal-empty muted">No milestones in {monthLabel(month)}.</p>}
      </div>
    </section>
  );
}
