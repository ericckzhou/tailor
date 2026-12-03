import { useState } from "react";
import { errorMessage } from "../api/client";
import { api } from "../api/endpoints";
import { ErrorNotice } from "./Notice";
import { useLoad } from "./useLoad";

/**
 * The switch that lets pal in. pal starts tailor-mcp from this folder and calls it to read the
 * application list and suggest statuses from your mail; tailor-mcp checks this switch on every
 * call, so turning it off stops pal at once.
 */
export function PalCard() {
  const loaded = useLoad(api.preferences);
  const [error, setError] = useState<string | null>(null);

  async function change(on: boolean) {
    const before = loaded.data;
    if (!before) return;
    loaded.setData({ ...before, pal_suggestions: on });
    setError(null);
    try {
      loaded.setData(await api.savePreferences({ ...before, pal_suggestions: on }));
    } catch (err) {
      loaded.setData(before);
      setError(errorMessage(err));
    }
  }

  if (loaded.error) return <ErrorNotice error={loaded.error} />;
  if (!loaded.data) return null;

  return (
    <section className="card settings-card" aria-labelledby="pal-title">
      <h3 id="pal-title">pal</h3>
      <label className="check">
        <input
          type="checkbox"
          checked={loaded.data.pal_suggestions ?? false}
          onChange={(e) => void change(e.target.checked)}
        />
        Let pal suggest statuses
      </label>
      <p className="hint check-hint">
        pal reads your mail for replies to your applications and suggests a new status, such as Interviewing or
        Rejected. It sees each application's company, role, date, status and job link, nothing else. A suggestion
        shows on the Applications tab and changes nothing until you pick Set to.
      </p>
      <ErrorNotice error={error} />
    </section>
  );
}
