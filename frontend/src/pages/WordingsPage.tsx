import { ApiError } from "../api/client";
import { api } from "../api/endpoints";
import type { BulletResult, BulletsResponse } from "../api/types";
import { BulletCard, type BulletActions } from "../components/BulletCard";
import { ErrorNotice, InfoNotice } from "../components/Notice";
import { PageHeader, plural, Stats } from "../components/PageHeader";
import { useLoad } from "../components/useLoad";

const HEADER_STEP = "Step 2 · Wording bank";

export function replaceBullet(data: BulletsResponse, result: BulletResult): BulletsResponse {
  return {
    profile_version: result.profile_version,
    entries: data.entries.map((entry) => ({
      ...entry,
      bullets: entry.bullets.map((b) => (b.id === result.bullet.id ? result.bullet : b)),
    })),
  };
}

export function WordingsPage({ aiAvailable }: { aiAvailable: boolean }) {
  const bank = useLoad(api.bullets);

  if (bank.loading && !bank.data) return <p className="loading">Loading…</p>;
  if (!bank.data) {
    return (
      <section>
        <PageHeader step={HEADER_STEP} title="Wordings" />
        {bank.error?.includes("no profile") ? (
          <div className="empty">
            <InfoNotice>Import your resume on the Profile tab first.</InfoNotice>
          </div>
        ) : (
          <ErrorNotice error={bank.error} />
        )}
      </section>
    );
  }
  const data = bank.data;
  const bullets = data.entries.flatMap((entry) => entry.bullets);
  const bulletCount = bullets.length;
  const wordingCount = bullets.reduce((sum, b) => sum + b.variants.length, 0);

  /** Apply a change made against the current version; on a conflict, reload and re-throw. */
  const apply = async (change: (version: string) => Promise<BulletResult>) => {
    try {
      const result = await change(data.profile_version);
      bank.setData(replaceBullet(data, result));
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        await bank.reload();
        throw new ApiError(409, "The profile changed elsewhere and has been reloaded. Please try again.");
      }
      throw err;
    }
  };

  const actions: BulletActions = {
    add: (id, text) => apply((v) => api.addWording(id, text, v)),
    remove: (id, variantId) => apply((v) => api.removeWording(id, variantId, v)),
    retire: (id, retired) => apply((v) => api.retire(id, retired, v)),
  };

  return (
    <section>
      <PageHeader step={HEADER_STEP} title="Wordings">
        <p className="lead">
          Each bullet can have several wordings. Tailoring picks the approved one that best fits a posting. A wording
          may say less than the bullet's facts, never more.
        </p>
        <Stats items={[[bulletCount, plural(bulletCount, "bullet")], [wordingCount, plural(wordingCount, "wording")]]} />
      </PageHeader>
      <ErrorNotice error={bank.error} />
      {data.entries.map((entry) => (
        <article key={entry.id} className="card">
          <div className="entry-head">
            <h3>{entry.title}</h3>
            {entry.org && <span className="entry-org">{entry.org}</span>}
          </div>
          <ul className="bullets">
            {entry.bullets.map((bullet) => (
              <BulletCard key={bullet.id} bullet={bullet} actions={actions} aiAvailable={aiAvailable} />
            ))}
          </ul>
        </article>
      ))}
    </section>
  );
}
