import type { Dated, DateRange, EntryDates } from "../api/types";

/** What a dates input holds: month dates (optional) and the dates as written (optional). */
export interface DatesValue {
  start: string;
  end: string;
  present: boolean;
  text: string;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function month(value: string): string {
  if (value === "present") return "Present";
  const [year, m] = value.split("-");
  return `${MONTHS[Number(m) - 1] ?? m} ${year}`;
}

export function formatRange(dates: DateRange): string {
  return `${month(dates.start)} – ${month(dates.end)}`;
}

/** What the resume prints: the dates as written when kept, else the month range, else nothing. */
export function formatDates(entry: EntryDates): string {
  if (entry.dates_text) return entry.dates_text;
  return entry.dates ? formatRange(entry.dates) : "";
}

export function initialDates(entry?: EntryDates): DatesValue {
  const dates = entry?.dates ?? null;
  return {
    start: dates?.start ?? "",
    end: dates && dates.end !== "present" ? dates.end : "",
    present: dates?.end === "present",
    text: entry?.dates_text ?? "",
  };
}

/** Month dates need a start and an end (or "still ongoing"); leaving all of them empty is fine. */
export function datesReady(value: DatesValue): boolean {
  if (!value.start) return !value.end && !value.present;
  return value.present || Boolean(value.end);
}

export function datesPayload(value: DatesValue): Dated {
  const hasRange = Boolean(value.start);
  return {
    start: hasRange ? value.start : null,
    end: hasRange ? (value.present ? "present" : value.end) : null,
    dates_text: value.text.trim() || null,
  };
}

interface Props {
  value: DatesValue;
  onChange: (value: DatesValue) => void;
}

/**
 * Start/end months, both optional, and the dates as written. Month dates let
 * Tailor sort entries and count years of experience; dates as written ("Summer
 * 2023") are what the resume prints when given.
 */
export function DatesFields({ value, onChange }: Props) {
  const set = (patch: Partial<DatesValue>) => onChange({ ...value, ...patch });
  return (
    <>
      <div className="grid">
        <label>
          Start <span className="optional-note">(optional)</span>
          <input type="month" value={value.start} onChange={(e) => set({ start: e.target.value })} />
        </label>
        <label>
          End
          <input
            type="month"
            value={value.end}
            onChange={(e) => set({ end: e.target.value })}
            disabled={value.present}
            required={Boolean(value.start) && !value.present}
          />
        </label>
        <label className="check entry-present">
          <input type="checkbox" checked={value.present} onChange={(e) => set({ present: e.target.checked })} /> Still
          ongoing
        </label>
      </div>
      <label>
        Dates as written <span className="optional-note">(optional, printed instead of the months)</span>
        <input
          value={value.text}
          onChange={(e) => set({ text: e.target.value })}
          maxLength={120}
          placeholder="Summer 2023"
        />
      </label>
      {!datesReady(value) && <p className="hint">Give both a start and an end month, or neither.</p>}
    </>
  );
}
