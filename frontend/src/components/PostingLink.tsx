import { useState, type FormEvent } from "react";
import { errorMessage } from "../api/client";
import { api } from "../api/endpoints";
import type { FetchedPosting } from "../api/types";
import { ErrorNotice } from "./Notice";

interface Props {
  url: string;
  onUrlChange: (url: string) => void;
  onFetched: (posting: FetchedPosting) => void;
  /** The page is busy tailoring, so the posting mustn't change under it. */
  disabled?: boolean;
}

/** A link to the job posting, and a button that reads the posting from it. */
export function PostingLink({ url, onUrlChange, onFetched, disabled = false }: Props) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!url.trim() || busy || disabled) return;
    setBusy(true);
    setError(null);
    try {
      onFetched(await api.fetchPosting(url.trim()));
    } catch (err) {
      setError(`Couldn't read that link: ${errorMessage(err)}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <form className="posting-link" onSubmit={submit}>
        <label>
          Posting link<span className="field-optional"> (optional)</span>
          <input
            type="url"
            value={url}
            maxLength={2000}
            onChange={(e) => onUrlChange(e.target.value)}
            placeholder="https://… Greenhouse, Lever, Ashby, Workable or any job page"
          />
        </label>
        <button type="submit" disabled={!url.trim() || busy || disabled}>
          {busy ? "Fetching…" : "Fetch posting"}
        </button>
      </form>
      <ErrorNotice error={error} />
    </>
  );
}
