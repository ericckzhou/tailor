import { useEffect, useRef } from "react";
import { errorMessage } from "../api/client";
import { api } from "../api/endpoints";
import type { CapturedPosting, FetchedPosting, QueueItem } from "../api/types";
import { preparedWork, type PreparedWork } from "./preparedWork";

const CAPTURE_HASH = /^#tailor\/capture\/([A-Za-z0-9_-]{1,40})$/;

/** The id in ``#tailor/capture/<id>``, the link the browser extension opens after capturing a posting. */
export function captureId(hash: string): string | null {
  return CAPTURE_HASH.exec(hash)?.[1] ?? null;
}

const QUEUE_HASH = /^#tailor\/queue\/(q_[A-Za-z0-9_-]{8,40})$/;

/** The id in ``#tailor/queue/<id>``, the link the "To apply" tab opens to tailor a queued job. */
export function queuedId(hash: string): string | null {
  return QUEUE_HASH.exec(hash)?.[1] ?? null;
}

/** A queued job in the shape a posting read from its link takes. */
export function queuedAsFetched(item: QueueItem): FetchedPosting {
  return { text: item.posting, company: item.company, role: item.role, url: item.job_url ?? "" };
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

/**
 * Hand each posting the extension captures, or each queued job opened from the "To apply" tab, to
 * ``onPosting``, once, whenever the page is opened on its link. ``queueId`` is the queued job's id, and
 * ``prepared`` what the prep agent made for it, when it is ready.
 */
export function useCapturedPosting(
  onPosting: (posting: FetchedPosting, queueId: string | null, prepared: PreparedWork | null) => void,
  onError: (message: string) => void,
) {
  const handlers = useRef({ onPosting, onError });
  handlers.current = { onPosting, onError };

  useEffect(() => {
    const take = () => {
      const hash = window.location.hash;
      const id = captureId(hash);
      const queued = queuedId(hash);
      if (!id && !queued) return;
      // Drop the id from the address first, so a reload doesn't fetch it again.
      window.history.replaceState(null, "", "#tailor");
      const failed = (err: unknown) => handlers.current.onError(errorMessage(err));
      if (id) {
        api.capture(id).then((capture) => handlers.current.onPosting(asFetched(capture), null, null), failed);
      } else if (queued) {
        api.queued(queued).then((item) => handlers.current.onPosting(queuedAsFetched(item), item.id, preparedWork(item)), failed);
      }
    };
    take();
    window.addEventListener("hashchange", take);
    return () => window.removeEventListener("hashchange", take);
  }, []);
}
