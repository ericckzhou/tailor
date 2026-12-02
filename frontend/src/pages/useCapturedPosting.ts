import { useEffect, useRef } from "react";
import { errorMessage } from "../api/client";
import { api } from "../api/endpoints";
import type { CapturedPosting, FetchedPosting } from "../api/types";

const CAPTURE_HASH = /^#tailor\/capture\/([A-Za-z0-9_-]{1,40})$/;

/** The id in ``#tailor/capture/<id>``, the link the browser extension opens after capturing a posting. */
export function captureId(hash: string): string | null {
  return CAPTURE_HASH.exec(hash)?.[1] ?? null;
}

/** A captured posting in the shape a posting read from its link takes; the page title stands in for the role. */
export function asFetched(capture: CapturedPosting): FetchedPosting {
  return {
    text: capture.text,
    company: capture.company.trim() || null,
    role: capture.title.trim() || null,
    url: capture.url ?? "",
  };
}

/** Hand each posting the extension captures to ``onPosting``, once, whenever the page is opened on its link. */
export function useCapturedPosting(onPosting: (posting: FetchedPosting) => void, onError: (message: string) => void) {
  const handlers = useRef({ onPosting, onError });
  handlers.current = { onPosting, onError };

  useEffect(() => {
    const take = () => {
      const id = captureId(window.location.hash);
      if (!id) return;
      // Drop the id from the address first, so a reload doesn't fetch it again.
      window.history.replaceState(null, "", "#tailor");
      api.capture(id).then(
        (capture) => handlers.current.onPosting(asFetched(capture)),
        (err: unknown) => handlers.current.onError(errorMessage(err)),
      );
    };
    take();
    window.addEventListener("hashchange", take);
    return () => window.removeEventListener("hashchange", take);
  }, []);
}
