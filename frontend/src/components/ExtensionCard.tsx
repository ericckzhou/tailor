import { useState, type ReactNode } from "react";
import { errorMessage } from "../api/client";
import { api } from "../api/endpoints";
import type { ExtensionStatus } from "../api/types";
import { ErrorNotice } from "./Notice";
import { useLoad } from "./useLoad";

function pairedOn(status: ExtensionStatus): string {
  if (!status.paired_at) return "";
  const when = new Date(status.paired_at);
  return Number.isNaN(when.getTime()) ? "" : ` on ${when.toLocaleDateString()}`;
}

interface PairingProps {
  /** Id of the card's heading. */
  id: string;
  title: string;
  /** What the token is for and how to use it, above the status line. */
  children: ReactNode;
  load: () => Promise<ExtensionStatus>;
  pair: () => Promise<ExtensionStatus>;
  unpair: () => Promise<ExtensionStatus>;
  connectLabel: string;
  /** Under the token: where to paste it. */
  pasteHint: string;
  /** Once connected: what a new token means for the one in use. */
  renewHint: string;
}

/** Make a token something signs in with, show it once, or cut it off. */
export function PairingCard({ id, title, children, load, pair, unpair, connectLabel, pasteHint, renewHint }: PairingProps) {
  const loaded = useLoad(load);
  const [token, setToken] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function act(call: () => Promise<ExtensionStatus>) {
    setBusy(true);
    setError(null);
    setCopied(false);
    try {
      const status = await call();
      loaded.setData(status);
      setToken(status.token ?? null);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      setError("Couldn't copy; select the token and copy it yourself.");
    }
  }

  if (loaded.error) return <ErrorNotice error={loaded.error} />;
  if (!loaded.data) return <p className="loading">Loading…</p>;
  const status = loaded.data;

  return (
    <section className="card settings-card" aria-labelledby={id}>
      <h3 id={id}>{title}</h3>
      {children}
      <p role="status">{status.paired ? `Connected${pairedOn(status)}.` : "Not connected."}</p>
      {token && (
        <div className="extension-token">
          <label>
            Token (shown once)
            <input readOnly value={token} onFocus={(e) => e.currentTarget.select()} aria-describedby={`${id}-token-hint`} />
          </label>
          <button type="button" className="small" onClick={() => void copy(token)}>
            {copied ? "Copied" : "Copy"}
          </button>
          <p id={`${id}-token-hint`} className="hint">
            {pasteHint}
          </p>
        </div>
      )}
      <ErrorNotice error={error} />
      <div className="row">
        <button type="button" className="primary" disabled={busy} onClick={() => void act(pair)}>
          {status.paired ? "Make a new token" : connectLabel}
        </button>
        {status.paired && (
          <button type="button" disabled={busy} onClick={() => void act(unpair)}>
            Disconnect
          </button>
        )}
      </div>
      {status.paired && !token && <p className="hint">{renewHint}</p>}
    </section>
  );
}

/** Connect the browser extension: make the token it signs in with, or cut it off. */
export function ExtensionCard() {
  return (
    <PairingCard
      id="extension-title"
      title="Browser extension"
      load={api.extension}
      pair={api.pairExtension}
      unpair={api.unpairExtension}
      connectLabel="Connect extension"
      pasteHint="Paste it into the extension's options now. It isn't kept anywhere you can see it again."
      renewHint="A new token stops the old one working, so the extension needs the new one pasted in."
    >
      <p className="hint">
        The extension sends a job posting from the page you're on to the Tailor tab, and fills application forms from your
        answers on the Profile tab, attaching the resume and cover letter you made. It never submits a form.
      </p>
      <p className="hint">
        To install it, run <code>npm install</code> and <code>npm run build</code> in the <code>extension</code> folder,
        open <code>chrome://extensions</code>, turn on Developer mode, choose Load unpacked and pick{" "}
        <code>extension/dist</code>. Then paste the token below into the extension's options.
      </p>
    </PairingCard>
  );
}
