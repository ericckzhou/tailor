import { useCallback, useEffect, useState } from "react";
import { errorMessage } from "../api/client";

export interface Loaded<T> {
  data: T | null;
  error: string | null;
  loading: boolean;
  reload: () => Promise<void>;
  setData: (data: T) => void;
}

/** Load ``fetcher`` on mount; ``reload`` fetches again. Stale responses are ignored. */
export function useLoad<T>(fetcher: () => Promise<T>): Loaded<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [generation, setGeneration] = useState(0);

  useEffect(() => {
    let current = true;
    setLoading(true);
    fetcher()
      .then((value) => {
        if (!current) return;
        setData(value);
        setError(null);
      })
      .catch((err: unknown) => {
        if (current) setError(errorMessage(err));
      })
      .finally(() => {
        if (current) setLoading(false);
      });
    return () => {
      current = false;
    };
    // fetcher is deliberately not a dependency: callers pass inline functions.
  }, [generation]);

  const reload = useCallback(async () => setGeneration((g) => g + 1), []);
  return { data, error, loading, reload, setData };
}
