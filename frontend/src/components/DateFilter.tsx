import { type CustomBounds, DATE_PRESETS, type DatePreset, PRESET_LABELS } from "../pages/dateFilter";

interface DateFilterProps {
  preset: DatePreset;
  custom: CustomBounds;
  onPreset: (preset: DatePreset) => void;
  onCustom: (custom: CustomBounds) => void;
}

/** Segmented date-window picker; Custom reveals From / To inputs. */
export function DateFilter({ preset, custom, onPreset, onCustom }: DateFilterProps) {
  return (
    <div className="date-filter">
      <div className="segmented" role="group" aria-label="Filter by date">
        {DATE_PRESETS.map((p) => (
          <button
            key={p}
            type="button"
            className={p === preset ? "segment is-active" : "segment"}
            aria-pressed={p === preset}
            onClick={() => onPreset(p)}
          >
            {PRESET_LABELS[p]}
          </button>
        ))}
      </div>
      {preset === "custom" && (
        <div className="date-range">
          <label>
            From
            <input
              type="date"
              value={custom.from}
              max={custom.to || undefined}
              onChange={(e) => onCustom({ ...custom, from: e.target.value })}
            />
          </label>
          <label>
            To
            <input
              type="date"
              value={custom.to}
              min={custom.from || undefined}
              onChange={(e) => onCustom({ ...custom, to: e.target.value })}
            />
          </label>
        </div>
      )}
    </div>
  );
}
