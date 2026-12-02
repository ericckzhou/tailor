import { render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { FetchedPosting } from "../api/types";
import { mockApi } from "../test/mockApi";
import { asFetched, captureId, queuedId, useCapturedPosting } from "./useCapturedPosting";

function Probe({ onPosting, onError }: { onPosting: (p: FetchedPosting, q: string | null) => void; onError: (m: string) => void }) {
  useCapturedPosting(onPosting, onError);
  return null;
}

afterEach(() => {
  window.history.replaceState(null, "", "#");
});

describe("captured postings", () => {
  it("reads the id from the extension's link only", () => {
    expect(captureId("#tailor/capture/abc_DEF-1")).toBe("abc_DEF-1");
    expect(captureId("#tailor")).toBeNull();
    expect(captureId("#tailor/capture/")).toBeNull();
    expect(captureId("#tailor/capture/a/b")).toBeNull();
    expect(captureId("#profile/capture/abc")).toBeNull();
  });

  it("uses the page title as the role and blanks as unknown", () => {
    expect(asFetched({ url: null, title: " Backend Dev ", company: "", text: "Go" })).toEqual({
      text: "Go",
      company: null,
      role: "Backend Dev",
      url: "",
    });
  });

  it("hands over the posting once and clears the link", async () => {
    window.history.replaceState(null, "", "#tailor/capture/k1");
    const calls = mockApi({
      "GET /api/captures/k1": { body: { url: "https://jobs.example.com/1", title: "Dev", company: "Initech", text: "We need Go." } },
    });
    const onPosting = vi.fn();
    render(<Probe onPosting={onPosting} onError={vi.fn()} />);

    await waitFor(() =>
      expect(onPosting).toHaveBeenCalledWith({ text: "We need Go.", company: "Initech", role: "Dev", url: "https://jobs.example.com/1" }, null, null),
    );
    expect(window.location.hash).toBe("#tailor");
    expect(calls).toHaveLength(1);
  });

  it("picks up a capture opened while the page is already showing", async () => {
    mockApi({ "GET /api/captures/k2": { body: { url: null, title: "", company: "", text: "Later." } } });
    const onPosting = vi.fn();
    render(<Probe onPosting={onPosting} onError={vi.fn()} />);
    expect(onPosting).not.toHaveBeenCalled();

    window.history.replaceState(null, "", "#tailor/capture/k2");
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    await waitFor(() => expect(onPosting).toHaveBeenCalledWith(expect.objectContaining({ text: "Later." }), null, null));
  });

  it("reports a capture that is gone", async () => {
    window.history.replaceState(null, "", "#tailor/capture/old");
    mockApi({ "GET /api/captures/old": { status: 404, body: { detail: "that captured posting is gone; capture it again" } } });
    const onError = vi.fn();
    render(<Probe onPosting={vi.fn()} onError={onError} />);
    await waitFor(() => expect(onError).toHaveBeenCalledWith("that captured posting is gone; capture it again"));
  });

  it("reads a queued job's id from the To apply tab's link only", () => {
    expect(queuedId("#tailor/queue/q_abcDEF-123")).toBe("q_abcDEF-123");
    expect(queuedId("#tailor/queue/abcdefgh")).toBeNull();
    expect(queuedId("#tailor/queue/q_ab")).toBeNull();
    expect(queuedId("#tailor/capture/q_abcdefgh")).toBeNull();
  });

  it("hands over a queued job with its id", async () => {
    window.history.replaceState(null, "", "#tailor/queue/q_abcdefgh12");
    mockApi({
      "GET /api/queue/q_abcdefgh12": {
        body: { id: "q_abcdefgh12", posting: "We need Go.", company: "Initech", role: null, job_url: null,
                added_at: "2026-12-02T10:00:00+00:00", application_id: null, applied_at: null },
      },
    });
    const onPosting = vi.fn();
    render(<Probe onPosting={onPosting} onError={vi.fn()} />);
    await waitFor(() =>
      expect(onPosting).toHaveBeenCalledWith({ text: "We need Go.", company: "Initech", role: null, url: "" }, "q_abcdefgh12", null),
    );
    expect(window.location.hash).toBe("#tailor");
  });

  it("reports a queued job that is gone", async () => {
    window.history.replaceState(null, "", "#tailor/queue/q_gonegone12");
    mockApi({ "GET /api/queue/q_gonegone12": { status: 404, body: { detail: "that job is not in your queue" } } });
    const onError = vi.fn();
    render(<Probe onPosting={vi.fn()} onError={onError} />);
    await waitFor(() => expect(onError).toHaveBeenCalledWith(expect.stringContaining("not in your queue")));
  });
});
