/** Date-window filtering for the Applications list. Dates are local YYYY-MM-DD strings,
 * which order correctly as plain strings. */

export const DATE_PRESETS = ["all", "today", "week", "month", "year", "custom"] as const;
export type DatePreset = (typeof DATE_PRESETS)[number];

export const PRESET_LABELS: Record<DatePreset, string> = {
  all: "All time",
  today: "Today",
  week: "1 week",
  month: "1 month",
  year: "1 year",
  custom: "Custom",
};

/** Inclusive bounds; null means open on that side. */
export interface DateRange {
  from: string | null;
  to: string | null;
}

/** The raw values of the custom From / To inputs ("" when blank). */
export interface CustomBounds {
  from: string;
  to: string;
}

const pad = (n: number) => String(n).padStart(2, "0");

export function isoDay(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Moves back whole months, clamping to the last day when the target month is shorter. */
function monthsBefore(date: Date, months: number): Date {
  const target = new Date(date.getFullYear(), date.getMonth() - months, 1);
  const lastDay = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
  return new Date(target.getFullYear(), target.getMonth(), Math.min(date.getDate(), lastDay));
}

export function presetRange(preset: Exclude<DatePreset, "custom">, today: Date): DateRange {
  const to = isoDay(today);
  switch (preset) {
    case "all":
      return { from: null, to: null };
    case "today":
      return { from: to, to };
    case "week":
      return { from: isoDay(new Date(today.getFullYear(), today.getMonth(), today.getDate() - 7)), to };
    case "month":
      return { from: isoDay(monthsBefore(today, 1)), to };
    case "year":
      return { from: isoDay(monthsBefore(today, 12)), to };
  }
}

export function rangeFor(preset: DatePreset, custom: CustomBounds, today: Date): DateRange {
  if (preset !== "custom") return presetRange(preset, today);
  const from = custom.from || null;
  const to = custom.to || null;
  return from && to && from > to ? { from: to, to: from } : { from, to };
}

export function inRange(date: string, range: DateRange): boolean {
  return (range.from === null || date >= range.from) && (range.to === null || date <= range.to);
}
