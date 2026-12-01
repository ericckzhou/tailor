import { useEffect, useMemo, useRef, useState } from "react";
import { errorMessage } from "../../api/client";
import { api } from "../../api/endpoints";
import type { ImportCheck, ImportDraft } from "../../api/types";
import { ErrorNotice } from "../Notice";
import { Decisions } from "./Decisions";
import { DraftForm } from "./DraftForm";
import { SourcePane } from "./SourcePane";
import { clearSession, codePoints, saveSession, type ImportSession } from "./state";

const CHECK_DELAY_MS = 400;

function stateKey(s: ImportSession): string {
  return JSON.stringify([s.draft, s.excluded, s.accepted]);
}

/** Drops decisions the latest check no longer offers, so a stale id never blocks approval. */
function prune(session: ImportSession, result: ImportCheck): ImportSession {
  const segmentIds = new Set(result.segments.map((s) => s.id).filter(Boolean));
  const flagIds = new Set(result.flags.filter((f) => f.acceptable).map((f) => f.id));
  const excluded = session.excluded.filter((id) => segmentIds.has(id));
  const accepted = session.accepted.filter((id) => flagIds.has(id));
  if (excluded.length === session.excluded.length && accepted.length === session.accepted.length) return session;
  return { ...session, excluded, accepted };
}

interface Props {
  session: ImportSession;
  /** The latest check, when the caller already has it (straight after extraction). */
  initial?: ImportCheck;
  /** The current profile's version when one exists. */
  profileVersion: string | null;
  onSession: (session: ImportSession | null) => void;
  onApproved: () => void;
}

/**
 * Review an AI-extracted draft against its source. Every edit is checked
 * again on the server; Approve is enabled only when the server says ready.
 */
export function AiImportReview({ session, initial, profileVersion, onSession, onApproved }: Props) {
  const [result, setResult] = useState<ImportCheck | null>(initial ?? null);
  const [checkedKey, setCheckedKey] = useState<string | null>(initial ? stateKey(session) : null);
  const [checking, setChecking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [discarding, setDiscarding] = useState(false);
  const latest = useRef(0);
  const points = useMemo(() => codePoints(session.tex), [session.tex]);
  const key = stateKey(session);

  useEffect(() => saveSession(session), [session]);

  useEffect(() => {
    if (checkedKey === key) return;
    const ticket = ++latest.current;
    setChecking(true);
    const timer = window.setTimeout(() => {
      const body = { tex: session.tex, draft: session.draft, excluded: session.excluded, accepted: session.accepted };
      api
        .checkImport(body)
        .then((next) => {
          if (ticket !== latest.current) return;
          setResult(next);
          setCheckedKey(key);
          setError(null);
          const pruned = prune(session, next);
          if (pruned !== session) onSession(pruned);
        })
        .catch((err) => ticket === latest.current && setError(errorMessage(err)))
        .finally(() => ticket === latest.current && setChecking(false));
    }, CHECK_DELAY_MS);
    return () => window.clearTimeout(timer);
    // ``key`` captures the draft, exclusions and acceptances.
  }, [key, checkedKey]);

  const update = (patch: Partial<ImportSession>) => onSession({ ...session, ...patch });
  const current = checkedKey === key && !checking;
  const ready = current && result?.ready === true;

  const approve = async () => {
    setBusy(true);
    setError(null);
    const replacing = session.replacing && profileVersion !== null;
    try {
      await api.approveImport({
        tex: session.tex,
        original_draft: session.original,
        draft: session.draft,
        excluded: session.excluded,
        accepted: session.accepted,
        token: session.token,
        expected_version: replacing ? profileVersion : null,
        replacing,
      });
      clearSession();
      onSession(null);
      onApproved();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const discard = () => {
    clearSession();
    onSession(null);
  };

  const leftovers = result?.segments.filter((s) => s.status === "leftover").length ?? 0;
  const remaining = result?.errors.length ?? 0;
  return (
    <div className="card import-review">
      <div className="card-head">
        <h3>Review the import of {session.fileName}</h3>
        <p className="hint">
          Every part of the source must be mapped, formatting, or excluded by you. This shows where each value came
          from; it is not proof that nothing was lost, so read the draft before approving.
        </p>
      </div>
      <div className="row import-status">
        <span className={ready ? "import-ready" : "hint"} role="status">
          {checking || !current
            ? "Checking…"
            : ready
              ? "Ready to approve"
              : `${remaining} ${remaining === 1 ? "thing" : "things"} left${leftovers ? `, ${leftovers} needing a decision` : ""}`}
        </span>
        <button type="button" className="primary" disabled={!ready || busy} onClick={() => void approve()}>
          {session.replacing ? "Approve and replace profile" : "Approve and import"}
        </button>
        {discarding ? (
          <>
            <span className="hint">Discard this draft?</span>
            <button type="button" onClick={discard}>
              Discard
            </button>
            <button type="button" onClick={() => setDiscarding(false)}>
              Keep
            </button>
          </>
        ) : (
          <button type="button" disabled={busy} onClick={() => setDiscarding(true)}>
            Discard draft…
          </button>
        )}
      </div>
      {session.replacing && <p className="hint">Approving replaces your profile and discards wordings you added.</p>}
      <ErrorNotice error={error} />
      {result && (
        <div className="import-panes">
          <SourcePane points={points} segments={result.segments} draft={session.draft} />
          <div>
            <Decisions
              draft={session.draft}
              points={points}
              segments={result.segments}
              flags={result.flags}
              excluded={session.excluded}
              accepted={session.accepted}
              onDraft={(draft: ImportDraft) => update({ draft })}
              onExcluded={(excluded) => update({ excluded })}
              onAccepted={(accepted) => update({ accepted })}
            />
            <DraftForm
              draft={session.draft}
              points={points}
              pieces={result.pieces}
              onChange={(draft) => update({ draft })}
            />
          </div>
        </div>
      )}
    </div>
  );
}
