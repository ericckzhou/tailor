import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { errorMessage } from "../api/client";
import { api } from "../api/endpoints";
import type { Suggestion, TailoredBullet } from "../api/types";
import { useAiName } from "./aiContext";
import { ErrorNotice } from "./Notice";
import { Violations } from "./Violations";
import { WordDiff } from "./WordDiff";

const MAX_INSTRUCTION_CHARS = 300;
/** Each bullet is its own AI call, so a batch stays small. */
export const MAX_SELECTED = 5;
/** How many AI calls run at once. */
const CONCURRENCY = 2;

/** The saved wording the page shows, to start from; a one-off edit starts from the bullet's first wording. */
function startingWording(bullet: TailoredBullet): string | undefined {
  return bullet.wordings?.some((w) => w.id === bullet.variant_id) ? bullet.variant_id : undefined;
}

export type RewordResult =
  | { status: "loading" }
  | { status: "done"; suggestions: Suggestion[] }
  | { status: "error"; error: string };

/**
 * Which bullets are picked for rewording, and each one's AI result. Every bullet is asked separately,
 * at most ``CONCURRENCY`` at a time; one failing leaves the others alone.
 */
export function useRewords(posting: string, order: readonly string[]) {
  const [selected, setSelected] = useState<readonly string[]>([]);
  const [results, setResults] = useState<Readonly<Record<string, RewordResult>>>({});
  const [instruction, setInstruction] = useState("");
  const [limitHit, setLimitHit] = useState(false);
  const anchor = useRef<string | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  // Drop picks and results for bullets the page no longer shows (e.g. after re-tailoring).
  const orderKey = order.join("\n");
  useEffect(() => {
    const shown = new Set(order);
    setSelected((prev) => (prev.every((id) => shown.has(id)) ? prev : prev.filter((id) => shown.has(id))));
    setResults((prev) =>
      Object.keys(prev).every((id) => shown.has(id))
        ? prev
        : Object.fromEntries(Object.entries(prev).filter(([id]) => shown.has(id))),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderKey]);

  /** Pick or unpick a bullet; with ``range``, pick every bullet from the last one clicked to this one. */
  const toggle = useCallback(
    (id: string, range = false) => {
      let next: string[];
      if (range && anchor.current && anchor.current !== id) {
        const a = order.indexOf(anchor.current);
        const b = order.indexOf(id);
        const span = a < 0 || b < 0 ? [id] : order.slice(Math.min(a, b), Math.max(a, b) + 1);
        next = [...selected, ...span.filter((x) => !selected.includes(x))];
      } else {
        next = selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id];
      }
      const over = next.length > MAX_SELECTED;
      setLimitHit(over);
      setSelected(over ? next.slice(0, MAX_SELECTED) : next);
      anchor.current = id;
    },
    [order, selected],
  );

  const clear = useCallback(() => {
    setSelected([]);
    setLimitHit(false);
    anchor.current = null;
  }, []);

  const close = useCallback((id: string) => {
    setResults((prev) => Object.fromEntries(Object.entries(prev).filter(([key]) => key !== id)));
  }, []);

  /** Ask the AI about every picked bullet; the picks clear once the asks go out. */
  const run = useCallback(
    async (bullets: readonly TailoredBullet[]) => {
      const queue = bullets.filter((b) => selected.includes(b.id));
      if (queue.length === 0) return;
      const ask = instruction.trim();
      // Built now: the workers below empty ``queue`` before React runs the updater.
      const loading = Object.fromEntries(queue.map((b) => [b.id, { status: "loading" } as const]));
      setResults((prev) => ({ ...prev, ...loading }));
      clear();
      const settle = (id: string, result: RewordResult) => {
        if (alive.current) setResults((prev) => (id in prev ? { ...prev, [id]: result } : prev));
      };
      const worker = async () => {
        for (let bullet = queue.shift(); bullet; bullet = queue.shift()) {
          try {
            const response = await api.suggest(bullet.id, posting.trim() || null, 3, {
              variantId: startingWording(bullet),
              instruction: ask,
            });
            settle(bullet.id, { status: "done", suggestions: response.suggestions });
          } catch (err) {
            settle(bullet.id, { status: "error", error: errorMessage(err) });
          }
        }
      };
      await Promise.all(Array.from({ length: Math.min(CONCURRENCY, queue.length) }, worker));
    },
    [selected, instruction, posting, clear],
  );

  return { selected, results, instruction, setInstruction, limitHit, toggle, clear, close, run };
}

/** The bar that appears once bullets are picked: one ask for all of them. */
export function RewordBar(props: {
  count: number;
  limitHit: boolean;
  instruction: string;
  busy: boolean;
  onInstruction: (text: string) => void;
  onReword: () => void;
  onClear: () => void;
}) {
  const aiName = useAiName();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    props.onReword();
  };
  return (
    <form className="reword-bar" aria-label="Reword the selected bullets" onSubmit={submit}>
      <span className="reword-count" role="status">
        <strong>{props.count}</strong> selected
        {props.limitHit && <span className="reword-limit"> · max {MAX_SELECTED} at a time</span>}
      </span>
      <input
        aria-label="How to reword (optional)"
        placeholder="Optional: how to reword, e.g. shorter, lead with the result"
        maxLength={MAX_INSTRUCTION_CHARS}
        value={props.instruction}
        onChange={(e) => props.onInstruction(e.target.value)}
      />
      <button type="submit" className="small primary" disabled={props.busy}>
        Reword
      </button>
      <button type="button" className="small" onClick={props.onClear}>
        Clear
      </button>
      <p className="hint reword-bar-hint">
        Sends only these bullets, their facts and the job's matching terms to {aiName}. Each rewording is fact-checked; your
        ask can't add facts.
      </p>
    </form>
  );
}

/** One bullet's AI rewordings: only fact-checked ones can be used or saved. */
export function RewordResults({
  bullet,
  result,
  busy,
  onUse,
  onSave,
  onClose,
}: {
  bullet: TailoredBullet;
  result: RewordResult;
  busy: boolean;
  /** Use a wording on this resume only. */
  onUse: (text: string) => void;
  /** Save a wording to the bullet's bank; resolves once saved. */
  onSave: (text: string) => Promise<void>;
  onClose: () => void;
}) {
  const [saving, setSaving] = useState<string | null>(null);
  const [saved, setSaved] = useState<ReadonlySet<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const aiName = useAiName();

  const save = async (text: string) => {
    setSaving(text);
    setError(null);
    try {
      await onSave(text);
      setSaved((prev) => new Set([...prev, text]));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(null);
    }
  };

  return (
    <div className="bullet-reword" aria-busy={result.status === "loading"}>
      <div className="bullet-reword-head">
        <span className="hint">
          {result.status === "loading" ? (
            <>
              <span className="spinner" aria-hidden="true" /> Asking {aiName}…
            </>
          ) : (
            "Rewordings"
          )}
        </span>
        <button type="button" className="icon-close" aria-label="Close rewordings" onClick={onClose}>
          ×
        </button>
      </div>
      {result.status === "error" && <ErrorNotice error={result.error} />}
      <ErrorNotice error={error} />
      {result.status === "done" && result.suggestions.length === 0 && (
        <p className="hint">No new wordings came back. Try again or change the ask.</p>
      )}
      {result.status === "done" && result.suggestions.length > 0 && (
        <ul className="suggestion-list">
          {result.suggestions.map((s) => (
            <li key={s.text} className={s.ok ? "suggestion" : "suggestion suggestion-bad"}>
              <p>
                <WordDiff before={bullet.text} after={s.text} />
              </p>
              {s.error && <p className="hint">{s.error}</p>}
              <Violations violations={s.violations} />
              {s.ok && (
                <div className="row">
                  <button type="button" className="primary" disabled={busy} onClick={() => onUse(s.text)}>
                    Use on this resume
                  </button>
                  {saved.has(s.text) ? (
                    <span className="tag tag-good">Saved to wordings</span>
                  ) : (
                    <button type="button" disabled={saving !== null} onClick={() => void save(s.text)}>
                      {saving === s.text ? "Saving…" : "Save to my wordings"}
                    </button>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
