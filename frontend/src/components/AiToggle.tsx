import { useState } from "react";
import { errorMessage } from "../api/client";
import { api } from "../api/endpoints";
import type { AiProvider, AiProviderId, RewriteStatus } from "../api/types";

const FALLBACK: AiProvider[] = [
  { id: "claude", label: "Claude", available: false, model: null },
  { id: "local", label: "Local", available: false, model: null },
];

function describe(option: AiProvider): string {
  if (option.available) return `${option.label}: ${option.model ?? "default model"}`;
  return option.id === "local"
    ? "Local model: not running. Start Ollama (or LM Studio) with a model pulled, then click to switch."
    : "Claude: not set up. Install and log in to Claude Code, or set ANTHROPIC_API_KEY.";
}

const DEFAULT = ""; // the menu value for "no model picked": TAILOR_AI_MODEL or the provider's default

/** Which model the active AI uses: a menu when it offers several, else just the name. */
function ModelMenu({ status, busy, onPick }: { status: RewriteStatus; busy: boolean; onPick: (model: string | null) => void }) {
  const active = status.providers.find((p) => p.id === status.provider);
  const models = active?.models ?? [];
  if (!status.available || !active || models.length === 0) {
    return (
      <span className="ai-model" title={status.model ?? undefined}>
        {status.available ? status.model : "AI off"}
      </span>
    );
  }
  const picked = active.model_override ?? DEFAULT;
  // A saved pick the AI no longer lists still shows, so the menu never lies about what runs.
  const listed = picked === DEFAULT || models.includes(picked) ? models : [picked, ...models];
  return (
    <select
      className="status-select ai-model-select"
      aria-label={`${active.label} model`}
      title={`Model ${active.label} uses. Default comes from TAILOR_AI_MODEL in .env, else the provider's own default.`}
      value={picked}
      disabled={busy}
      onChange={(e) => onPick(e.target.value === DEFAULT ? null : e.target.value)}
    >
      <option value={DEFAULT}>Default ({active.default_model ?? "provider default"})</option>
      {listed.map((m) => (
        <option key={m} value={m}>
          {m}
        </option>
      ))}
    </select>
  );
}

/** Top-right switch between Claude and a local model for rewording and tailoring, and which model it uses. */
export function AiToggle({ status, onChange }: { status: RewriteStatus; onChange: (status: RewriteStatus) => void }) {
  const [busy, setBusy] = useState<AiProviderId | "model" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const options = status.providers.length > 0 ? status.providers : FALLBACK;

  async function choose(id: AiProviderId) {
    if (busy || (id === status.provider && status.available)) return;
    setBusy(id);
    setError(null);
    try {
      onChange(await api.setAiProvider(id));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function pickModel(model: string | null) {
    if (busy || status.provider === null) return;
    setBusy("model");
    setError(null);
    try {
      onChange(await api.setAiModel(status.provider, model));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="ai-toggle">
      <div className="ai-switch" role="group" aria-label="AI for rewording">
        {options.map((option) => {
          const active = option.id === status.provider;
          return (
            <button
              key={option.id}
              type="button"
              className={active ? "ai-option is-active" : "ai-option"}
              aria-pressed={active}
              title={describe(option)}
              disabled={busy !== null}
              onClick={() => void choose(option.id)}
            >
              <span className={active && option.available ? "dot dot-on" : "dot"} aria-hidden="true" />
              {busy === option.id ? "Switching…" : option.label}
            </button>
          );
        })}
      </div>
      <ModelMenu status={status} busy={busy !== null} onPick={(model) => void pickModel(model)} />
      {error && (
        <p className="ai-error" role="alert">
          {error}
          <button type="button" className="ai-error-close" aria-label="Dismiss" onClick={() => setError(null)}>
            ×
          </button>
        </p>
      )}
    </div>
  );
}
