import { useState } from "react";
import { errorMessage } from "../api/client";
import { ErrorNotice } from "./Notice";

/** Run one async action at a time, keeping its busy flag and error message. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (action: () => Promise<void>): Promise<boolean> => {
    setBusy(true);
    setError(null);
    try {
      await action();
      return true;
    } catch (err) {
      setError(errorMessage(err));
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, run };
}

/** A delete button that asks before acting. */
export function ConfirmDelete({ label, question, onConfirm }: { label: string; question: string; onConfirm: () => Promise<void> }) {
  const [confirming, setConfirming] = useState(false);
  const { busy, error, run } = useAction();
  if (!confirming) {
    return (
      <button type="button" className="small danger" onClick={() => setConfirming(true)}>
        {label}
      </button>
    );
  }
  return (
    <span className="row delete-confirm">
      <span className="hint">{question}</span>
      <button type="button" className="small danger" disabled={busy} onClick={() => void run(onConfirm)}>
        Delete
      </button>
      <button type="button" className="small" disabled={busy} onClick={() => setConfirming(false)}>
        Keep
      </button>
      <ErrorNotice error={error} />
    </span>
  );
}

/** A copy of ``items`` with the one at ``index`` moved ``by`` places (no-op past either end). */
export function move<T>(items: T[], index: number, by: number): T[] {
  const target = index + by;
  if (target < 0 || target >= items.length) return items;
  const copy = [...items];
  [copy[index], copy[target]] = [copy[target]!, copy[index]!];
  return copy;
}

/** Non-empty lines of a textarea, with a leading "-", "*" or "•" dropped. */
export function splitLines(text: string): string[] {
  return text
    .split("\n")
    .map((line) => line.replace(/^\s*[-*•]\s*/, "").trim())
    .filter(Boolean);
}
