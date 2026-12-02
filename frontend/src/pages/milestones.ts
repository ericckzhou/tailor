/**
 * Milestone dates, kept as the user's local wall-clock strings: ``YYYY-MM-DD`` and ``HH:MM``.
 *
 * Never ``new Date("YYYY-MM-DD")``: that parses as UTC midnight and shows the previous day
 * west of Greenwich. Day arithmetic here goes through ``Date.UTC`` on the parts instead.
 */
import type { ApplicationEvent, ApplicationStatus, EventKind } from "../api/types";

export const EVENT_KIND_LABELS: Record<EventKind, string> = {
  assessment: "Online assessment",
  interview: "Interview",
  offer_deadline: "Offer deadline",
  follow_up: "Follow-up",
  other: "Other",
};

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAY_MS = 86_400_000;

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

function parts(ymd: string): [number, number, number] {
  const [y = 0, m = 1, d = 1] = ymd.split("-").map(Number);
  return [y, m, d];
}

/** Today on the user's own clock. */
export function localToday(now: Date = new Date()): string {
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export function addDays(ymd: string, days: number): string {
  const [y, m, d] = parts(ymd);
  const moved = new Date(Date.UTC(y, m - 1, d) + days * DAY_MS);
  return `${moved.getUTCFullYear()}-${pad(moved.getUTCMonth() + 1)}-${pad(moved.getUTCDate())}`;
}

/** What the Applications page asks for: recent passed deadlines and a year ahead (the API allows 400 days). */
export function milestoneWindow(today: string): { from: string; to: string } {
  return { from: addDays(today, -30), to: addDays(today, 365) };
}

export function shortDate(ymd: string, withYear = false): string {
  const [y, m, d] = parts(ymd);
  return withYear ? `${MONTHS[m - 1]} ${d}, ${y}` : `${MONTHS[m - 1]} ${d}`;
}

/** "today", "tomorrow, 09:00", "Dec 10, 14:30" or "Jan 3, 2027" relative to ``today``. */
export function describeWhen(event: Pick<ApplicationEvent, "date" | "time">, today: string): string {
  let day: string;
  if (event.date === today) day = "today";
  else if (event.date === addDays(today, 1)) day = "tomorrow";
  else day = shortDate(event.date, event.date.slice(0, 4) !== today.slice(0, 4));
  return event.time ? `${day}, ${event.time}` : day;
}

type Dated = Pick<ApplicationEvent, "application_id" | "kind" | "date" | "time">;

/** Sort key: by date, all-day before timed, then by time. */
function when(e: Pick<Dated, "date" | "time">): string {
  return `${e.date} ${e.time ?? ""}`;
}

/** The application's earliest milestone from today on. */
export function nextMilestone<T extends Dated>(events: readonly T[], applicationId: string, today: string): T | null {
  let best: T | null = null;
  for (const e of events) {
    if (e.application_id !== applicationId || e.date < today) continue;
    if (best === null || when(e) < when(best)) best = e;
  }
  return best;
}

/** The latest offer deadline that has passed while the offer is still open, if any. */
export function overdueDeadline<T extends Dated>(
  events: readonly T[],
  applicationId: string,
  status: ApplicationStatus,
  today: string,
): T | null {
  if (status !== "offer") return null;
  let latest: T | null = null;
  for (const e of events) {
    if (e.application_id !== applicationId || e.kind !== "offer_deadline" || e.date >= today) continue;
    if (latest === null || when(e) > when(latest)) latest = e;
  }
  return latest;
}

function compact(ymd: string): string {
  return ymd.replaceAll("-", "");
}

interface CalendarContext {
  company: string;
  role: string;
  tracking_url: string | null;
}

/**
 * A link that opens Google Calendar with the event filled in; nothing is synced.
 * Timed events last an hour in the calendar's own time zone; all-day events end the next day.
 */
export function googleCalendarUrl(
  event: Omit<ApplicationEvent, "id" | "created_at" | "updated_at">,
  where: CalendarContext,
): string {
  let dates: string;
  if (event.time) {
    const [h = 0, min = 0] = event.time.split(":").map(Number);
    const endDate = h === 23 ? addDays(event.date, 1) : event.date;
    const start = `${compact(event.date)}T${pad(h)}${pad(min)}00`;
    const end = `${compact(endDate)}T${pad((h + 1) % 24)}${pad(min)}00`;
    dates = `${start}/${end}`;
  } else {
    dates = `${compact(event.date)}/${compact(addDays(event.date, 1))}`;
  }
  const details = [event.notes, where.tracking_url && `Track it: ${where.tracking_url}`].filter(Boolean).join("\n\n");
  const params = new URLSearchParams({
    action: "TEMPLATE",
    text: `${event.title ?? EVENT_KIND_LABELS[event.kind]} · ${where.role} at ${where.company}`,
    dates,
  });
  if (details) params.set("details", details);
  return `https://calendar.google.com/calendar/render?${params}`;
}

/** The same rule the server applies to links: http(s) and no whitespace. */
export function isHttpUrl(value: string): boolean {
  return /^https?:\/\/\S+$/i.test(value);
}

export const STATUS_LABELS: Record<ApplicationStatus, string> = {
  applied: "Applied",
  assessment: "Assessment",
  interviewing: "Interviewing",
  offer: "Offer",
  rejected: "Rejected",
  withdrawn: "Withdrawn",
};

/** Where the calendar sends a click: the Applications tab with that application's milestones open. */
export function applicationLink(applicationId: string): string {
  return `#applications/${encodeURIComponent(applicationId)}`;
}

/** The application ``applicationLink`` named, if the hash is one. */
export function linkedApplication(hash: string): string | null {
  const match = /^#?applications\/(.+)$/.exec(hash);
  if (!match?.[1]) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return null; // a malformed %-escape typed by hand
  }
}

/** "today", "tomorrow", "in 5 days", "yesterday" or "3 days ago", counted from ``today``. */
export function relativeDays(ymd: string, today: string): string {
  const [y1 = 0, m1 = 1, d1 = 1] = ymd.split("-").map(Number);
  const [y0 = 0, m0 = 1, d0 = 1] = today.split("-").map(Number);
  const days = Math.round((Date.UTC(y1, m1 - 1, d1) - Date.UTC(y0, m0 - 1, d0)) / DAY_MS);
  if (days === 0) return "today";
  if (days === 1) return "tomorrow";
  if (days === -1) return "yesterday";
  return days > 0 ? `in ${days} days` : `${-days} days ago`;
}

/** The tag style for a milestone type: offer deadlines stand out, the rest share the accent. */
export function kindTagClass(kind: EventKind): string {
  return kind === "offer_deadline" ? "tag tag-edit" : "tag tag-accent";
}
