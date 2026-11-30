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

/** Top-right switch between Claude and a local model for rewording and tailoring. */
export function AiToggle({ status, onChange }: { status: RewriteStatus; onChange: (status: RewriteStatus) => void }) {
  const [busy, setBusy] = useState<AiProviderId | null>(null);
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
      <span className="ai-model" title={status.model ?? undefined}>
        {status.available ? status.model : "AI off"}
      </span>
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
