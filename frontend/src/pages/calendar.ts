/**
 * Month-view arithmetic for the Calendar tab. Months are ``YYYY-MM`` strings and days are
 * local ``YYYY-MM-DD`` strings, as in ./milestones; nothing here parses a date string with ``new Date``.
 */
import type { ApplicationStatus, CalendarEvent, EventKind } from "../api/types";
import { addDays } from "./milestones";

const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** How many weeks the month grid shows, so its height never jumps between months. */
export const GRID_DAYS = 42;
/** How far either side of the month the jump buttons look for milestones. */
export const LOOKAROUND_DAYS = 365;
/** The upcoming list covers today and the 13 days after it. */
export const UPCOMING_DAYS = 14;

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

function monthParts(month: string): [number, number] {
  const [y = 0, m = 1] = month.split("-").map(Number);
  return [y, m];
}

export function monthOf(ymd: string): string {
  return ymd.slice(0, 7);
}

export function firstOfMonth(month: string): string {
  return `${month}-01`;
}

export function shiftMonth(month: string, by: number): string {
  const [y, m] = monthParts(month);
  const index = y * 12 + (m - 1) + by;
  return `${Math.floor(index / 12)}-${pad((index % 12) + 1)}`;
}

/** 0 for Sunday through 6 for Saturday. */
export function weekday(ymd: string): number {
  const [y = 0, m = 1, d = 1] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export const WEEKDAY_LABELS: readonly string[] = WEEKDAYS;

/** The 42 days the grid shows: from the Sunday on or before the 1st. */
export function monthGrid(month: string): string[] {
  const first = firstOfMonth(month);
  const start = addDays(first, -weekday(first));
  return Array.from({ length: GRID_DAYS }, (_, i) => addDays(start, i));
}

export function monthLabel(month: string): string {
  const [y, m] = monthParts(month);
  return `${MONTH_NAMES[m - 1]} ${y}`;
}

/** "Thu, Dec 3" — the day heading in the phone-width list. */
export function longDay(ymd: string): string {
  const [, m = 1, d = 1] = ymd.split("-").map(Number);
  return `${WEEKDAYS[weekday(ymd)]}, ${MONTH_NAMES[m - 1]?.slice(0, 3)} ${d}`;
}

export interface DateRange {
  from: string;
  to: string;
}

/** The year before the month and the year after it, where the jump buttons look. */
export function lookaround(month: string): { before: DateRange; after: DateRange } {
  const first = firstOfMonth(month);
  const next = firstOfMonth(shiftMonth(month, 1));
  return {
    before: { from: addDays(first, -LOOKAROUND_DAYS), to: addDays(first, -1) },
    after: { from: next, to: addDays(next, LOOKAROUND_DAYS - 1) },
  };
}

export type KindFilter = EventKind | "all";
/** "open" leaves out applications that were rejected or withdrawn. */
export type StatusScope = ApplicationStatus | "open" | "all";

const CLOSED: ReadonlySet<ApplicationStatus> = new Set(["rejected", "withdrawn"]);

export function matchesFilters(event: CalendarEvent, kind: KindFilter, scope: StatusScope): boolean {
  if (kind !== "all" && event.kind !== kind) return false;
  if (scope === "all") return true;
  if (scope === "open") return !CLOSED.has(event.status);
  return event.status === scope;
}

/** Events by day, keeping the server's order (all-day first, then by time). */
export function groupByDate(events: readonly CalendarEvent[]): Map<string, CalendarEvent[]> {
  const days = new Map<string, CalendarEvent[]>();
  for (const e of events) {
    const day = days.get(e.date);
    if (day) day.push(e);
    else days.set(e.date, [e]);
  }
  return days;
}

/** The month of the latest event before ``month``, or null. */
export function previousEventMonth(events: readonly CalendarEvent[], month: string): string | null {
  const first = firstOfMonth(month);
  let latest: string | null = null;
  for (const e of events) if (e.date < first && (latest === null || e.date > latest)) latest = e.date;
  return latest && monthOf(latest);
}

/** The month of the earliest event after ``month``, or null. */
export function nextEventMonth(events: readonly CalendarEvent[], month: string): string | null {
  const next = firstOfMonth(shiftMonth(month, 1));
  let earliest: string | null = null;
  for (const e of events) if (e.date >= next && (earliest === null || e.date < earliest)) earliest = e.date;
  return earliest && monthOf(earliest);
}
