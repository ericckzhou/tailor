import { useEffect, useRef, useState } from "react";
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
    ? "Not running. Start Ollama (or LM Studio) with a model pulled, then pick it."
    : "Not set up. Install and log in to Claude Code, or set ANTHROPIC_API_KEY.";
}

/** One pickable row: a provider and one of its models (null = the provider's default). */
type Choice = { key: string; provider: AiProviderId; model: string | null; label: string };

function choicesOf(option: AiProvider): Choice[] {
  const base = { provider: option.id };
  if (!option.available) return [{ ...base, key: `${option.id}:`, model: null, label: "Not available" }];
  const models = option.models ?? [];
  const picked = option.model_override;
  // A saved pick the AI no longer lists still shows, so the menu never lies about what runs.
  const listed = picked && !models.includes(picked) ? [picked, ...models] : models;
  return [
    { ...base, key: `${option.id}:`, model: null, label: `Default (${option.default_model ?? "provider default"})` },
    ...listed.map((m) => ({ ...base, key: `${option.id}:${m}`, model: m, label: m })),
  ];
}

/** Top-right dropdown choosing which AI rewords, and which of its models. */
export function AiToggle({ status, onChange }: { status: RewriteStatus; onChange: (status: RewriteStatus) => void }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const options = status.providers.length > 0 ? status.providers : FALLBACK;
  const current = options.find((o) => o.id === status.provider);
  const selectedKey = current && status.available ? `${current.id}:${current.model_override ?? ""}` : null;

  useEffect(() => {
    if (!open) return;
    list.current?.querySelector<HTMLElement>('[aria-selected="true"], [role="option"]')?.focus();
    const onDown = (e: MouseEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  async function choose(choice: Choice) {
    setOpen(false);
    if (busy || choice.key === selectedKey) return;
    setBusy(true);
    setError(null);
    try {
      let result = status;
      if (choice.provider !== status.provider || !status.available) result = await api.setAiProvider(choice.provider);
      const now = result.providers.find((p) => p.id === choice.provider);
      if (now?.available && (now.model_override ?? null) !== choice.model) {
        result = await api.setAiModel(choice.provider, choice.model);
      }
      onChange(result);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  function onListKey(e: React.KeyboardEvent) {
    const items = Array.from(list.current?.querySelectorAll<HTMLElement>('[role="option"]') ?? []);
    const at = items.indexOf(document.activeElement as HTMLElement);
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const step = e.key === "ArrowDown" ? 1 : -1;
      items[(at + step + items.length) % items.length]?.focus();
    } else if (e.key === "Escape" || e.key === "Tab") {
      setOpen(false);
    }
  }

  const buttonLabel = current && status.available ? current.label : "AI off";
  const modelLabel = current && status.available ? (current.model_override ?? "default") : null;

  return (
    <div className="ai-toggle" ref={root}>
      <button
        type="button"
        className="ai-trigger"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`AI for rewording: ${buttonLabel}${modelLabel ? `, ${modelLabel}` : ""}`}
        title={current ? describe(current) : "AI is off"}
        disabled={busy}
        onClick={() => setOpen((o) => !o)}
      >
        <span className={status.available ? "dot dot-on" : "dot"} aria-hidden="true" />
        <span>{busy ? "Switching…" : buttonLabel}</span>
        {modelLabel && !busy && <span className="ai-trigger-model">{modelLabel}</span>}
        <svg className="ai-caret" width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M2.5 4l2.5 2.5L7.5 4" />
        </svg>
      </button>
      {open && (
        <ul ref={list} className="ai-menu" role="listbox" aria-label="AI for rewording" onKeyDown={onListKey}>
          {options.map((option) => (
            <li key={option.id} role="presentation">
              <div className="ai-menu-group" role="presentation">
                <span className={option.available ? "dot dot-on" : "dot"} aria-hidden="true" />
                {option.label}
              </div>
              <ul role="group" aria-label={option.label}>
                {choicesOf(option).map((choice) => {
                  const selected = choice.key === selectedKey;
                  return (
                    <li
                      key={choice.key}
                      role="option"
                      tabIndex={-1}
                      aria-selected={selected}
                      className={option.available ? "ai-menu-item" : "ai-menu-item is-off"}
                      title={option.available ? undefined : describe(option)}
                      onClick={() => void choose(choice)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          void choose(choice);
                        }
                      }}
                    >
                      <span className="ai-menu-label">{choice.label}</span>
                      {selected && (
                        <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <path d="M2.5 6.2l2.3 2.3 4.7-5" />
                        </svg>
                      )}
                    </li>
                  );
                })}
              </ul>
            </li>
          ))}
        </ul>
      )}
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
