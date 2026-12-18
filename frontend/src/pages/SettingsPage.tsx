import { useEffect, useState } from "react";
import { errorMessage } from "../api/client";
import { api } from "../api/endpoints";
import { AgentCard } from "../components/AgentCard";
import { ExtensionCard } from "../components/ExtensionCard";
import { ErrorNotice } from "../components/Notice";
import { PageHeader } from "../components/PageHeader";
import { PalCard } from "../components/PalCard";
import { useLoad } from "../components/useLoad";

const DEFAULT_DAYS = 30;
const MAX_DAYS = 365;

/** A whole number of days from 1 to 365, or null when the text isn't one. */
function parseDays(text: string): number | null {
  if (!/^\d+$/.test(text.trim())) return null;
  const days = Number(text.trim());
  return days >= 1 && days <= MAX_DAYS ? days : null;
}

function AutoReject() {
  const loaded = useLoad(api.preferences);
  const [enabled, setEnabled] = useState(false);
  const [daysText, setDaysText] = useState(String(DEFAULT_DAYS));
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!loaded.data) return;
    const days = loaded.data.auto_reject_days;
    setEnabled(days !== null);
    setDaysText(String(days ?? DEFAULT_DAYS));
  }, [loaded.data]);

  const days = parseDays(daysText);
  const invalid = enabled && days === null;

  async function save() {
    setSaving(true);
    setError(null);
    try {
      const result = await api.savePreferences({ ...(loaded.data ?? { prep_letters: false }), auto_reject_days: enabled ? days : null });
      loaded.setData(result);
      setSaved(true);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  function edited<T>(set: (value: T) => void) {
    return (value: T) => {
      set(value);
      setSaved(false);
    };
  }

  if (loaded.error) return <ErrorNotice error={loaded.error} />;
  if (!loaded.data) return <p className="loading">Loading…</p>;

  return (
    <section className="card settings-card" aria-labelledby="auto-reject-title">
      <h3 id="auto-reject-title">Applications</h3>
      <label className="check">
        <input type="checkbox" checked={enabled} onChange={(e) => edited(setEnabled)(e.target.checked)} />
        Mark applications rejected when there's no reply
      </label>
      <p className="hint check-hint">
        An application still marked Applied is marked Rejected once this many days have passed since its date.
        Applications whose status you've changed yourself are left alone.
      </p>
      <div className="settings-days">
        <input
          id="auto-reject-days"
          type="number"
          min={1}
          max={MAX_DAYS}
          step={1}
          inputMode="numeric"
          aria-label="Days after applying"
          aria-invalid={invalid}
          aria-describedby={invalid ? "auto-reject-days-error" : undefined}
          disabled={!enabled}
          value={daysText}
          onChange={(e) => edited(setDaysText)(e.target.value)}
        />
        <span className="hint">days after applying</span>
      </div>
      {invalid && (
        <p id="auto-reject-days-error" className="field-error">
          Enter a whole number of days from 1 to {MAX_DAYS}.
        </p>
      )}
      <ErrorNotice error={error} />
      <div className="row">
        <button type="button" className="primary" disabled={saving || invalid} onClick={() => void save()}>
          Save
        </button>
        {saved && (
          <span className="hint" role="status">
            Saved.
          </span>
        )}
      </div>
    </section>
  );
}

export function SettingsPage() {
  return (
    <>
      <PageHeader step="Configure" title="Settings">
        <p className="lead">How tailor treats your applications, the browser extension, the agent, and pal.</p>
      </PageHeader>
      <AutoReject />
      <ExtensionCard />
      <AgentCard />
      <PalCard />
    </>
  );
}
