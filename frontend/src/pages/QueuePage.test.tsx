import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type { ApplicationAttempt, PrepStatus, QueueSummary } from "../api/types";
import { mockApi } from "../test/mockApi";
import { localDay, QueuePage } from "./QueuePage";

const LINK = "https://job-boards.greenhouse.io/initech/jobs/1";

function job(overrides: Partial<QueueSummary> = {}): QueueSummary {
  return {
    id: "q_waiting0001",
    added_at: "2026-12-02T15:00:00+00:00",
    company: "Initech",
    role: "Backend Developer",
    job_url: LINK,
    application_id: null,
    applied_at: null,
    posting_chars: 1200,
    prep_status: null,
    prep_summary: null,
    ...overrides,
  };
}

const APPLIED = job({
  id: "q_applied0001",
  company: "Globex",
  role: "SRE",
  job_url: null,
  application_id: "2026-12-01_globex_sre",
  applied_at: "2026-12-01T12:00:00+00:00",
});

describe("QueuePage", () => {
  it("says what to do when nothing is waiting", async () => {
    mockApi({ "GET /api/queue": { body: { items: [] } } });
    render(<QueuePage />);
    expect(await screen.findByText(/Nothing waiting/)).toBeInTheDocument();
  });

  it("lists waiting jobs with a Tailor link, and applied ones with their application", async () => {
    mockApi({ "GET /api/queue": { body: { items: [job(), APPLIED] } } });
    render(<QueuePage />);

    const waiting = await screen.findByRole("list", { name: "Jobs waiting" });
    expect(within(waiting).getByRole("link", { name: "Backend Developer" })).toHaveAttribute("href", LINK);
    expect(within(waiting).getByRole("link", { name: "Tailor" })).toHaveAttribute("href", "#tailor/queue/q_waiting0001");

    const applied = screen.getByRole("list", { name: "Jobs applied to" });
    expect(within(applied).getByText("Globex")).toBeInTheDocument();
    expect(within(applied).getByRole("link", { name: "See application" })).toHaveAttribute(
      "href",
      "#applications/2026-12-01_globex_sre",
    );
    expect(document.querySelector(".stats")).toHaveTextContent("1 job waiting/1 applied");
  });

  it("adds a job from its link and lists it", async () => {
    let items: QueueSummary[] = [];
    const calls = mockApi({
      "GET /api/queue": () => ({ body: { items } }),
      "POST /api/queue": () => {
        items = [job()];
        return { status: 201, body: { ...job(), posting: "x" } };
      },
    });
    render(<QueuePage />);
    await screen.findByText(/Nothing waiting/);

    await userEvent.type(screen.getByLabelText(/Job link/), LINK);
    await userEvent.click(screen.getByRole("button", { name: "Add to queue" }));

    expect(await screen.findByRole("link", { name: "Tailor" })).toBeInTheDocument();
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({ job_url: LINK });
    expect(screen.getByLabelText(/Job link/)).toHaveValue("");
  });

  it("offers to paste the posting when the link can't be read, then sends both", async () => {
    let attempts = 0;
    const calls = mockApi({
      "GET /api/queue": { body: { items: [] } },
      "POST /api/queue": () => {
        attempts += 1;
        return attempts === 1
          ? { status: 422, body: { detail: "LinkedIn needs a login. Paste the posting instead." } }
          : { status: 201, body: { ...job(), posting: "Go" } };
      },
    });
    render(<QueuePage />);
    await screen.findByText(/Nothing waiting/);

    await userEvent.type(screen.getByLabelText(/Job link/), "https://www.linkedin.com/jobs/view/1");
    await userEvent.click(screen.getByRole("button", { name: "Add to queue" }));
    expect(await screen.findByText(/Couldn't read that link: LinkedIn needs a login/)).toBeInTheDocument();

    await userEvent.type(screen.getByLabelText("Posting"), "We need Go.");
    await userEvent.click(screen.getByRole("button", { name: "Add to queue" }));
    await screen.findByText(/Nothing waiting/);
    expect(calls.filter((c) => c.method === "POST")[1]?.body).toEqual({
      job_url: "https://www.linkedin.com/jobs/view/1",
      posting: "We need Go.",
    });
  });

  it("lets a different link be added after one fails, while nothing is pasted", async () => {
    let attempts = 0;
    const calls = mockApi({
      "GET /api/queue": { body: { items: [] } },
      "POST /api/queue": () => {
        attempts += 1;
        return attempts === 1
          ? { status: 409, body: { detail: "Zurich Canada is already in your queue" } }
          : { status: 201, body: job() };
      },
    });
    render(<QueuePage />);
    await screen.findByText(/Nothing waiting/);

    const link = screen.getByLabelText(/Job link/);
    await userEvent.type(link, "https://example.com/a");
    await userEvent.click(screen.getByRole("button", { name: "Add to queue" }));
    expect(await screen.findByText(/already in your queue/)).toBeInTheDocument();

    await userEvent.clear(link);
    await userEvent.type(link, LINK);
    expect(screen.queryByText(/already in your queue/)).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Posting")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Add to queue" }));
    await waitFor(() => expect(link).toHaveValue(""));
    expect(calls.filter((c) => c.method === "POST")[1]?.body).toEqual({ job_url: LINK });
  });

  it("removes a job", async () => {
    const calls = mockApi({
      "GET /api/queue": { body: { items: [job()] } },
      "POST /api/queue/q_waiting0001/remove": { body: { removed: "q_waiting0001" } },
    });
    render(<QueuePage />);
    await userEvent.click(await screen.findByRole("button", { name: /Remove Backend Developer at Initech/ }));
    expect(await screen.findByText(/Nothing waiting/)).toBeInTheDocument();
    expect(calls.some((c) => c.path === "/api/queue/q_waiting0001/remove")).toBe(true);
  });

  it("shows where each job's prep stands", async () => {
    const summary = { gaps: 2, letter: true, letter_ok: true, answers: 1, notes: [], error: "" };
    mockApi({
      "GET /api/queue": {
        body: {
          items: [
            job({ prep_status: "ready", prep_summary: summary }),
            job({ id: "q_waiting0002", company: "Hooli", prep_status: "preparing" }),
            job({ id: "q_waiting0003", company: "Globex", prep_status: "failed", prep_summary: { ...summary, error: "AI is off." } }),
            job({ id: "q_waiting0004", company: "Umbrella", prep_status: "ready", prep_summary: { ...summary, letter: false, answers: 0, notes: ["Cover letter: too slow"] } }),
          ],
        },
      },
    });
    render(<QueuePage />);
    expect(await screen.findByText("Prepared: 2 gap fills · cover letter · 1 answer")).toBeInTheDocument();
    expect(screen.getByText("Preparing…")).toBeInTheDocument();
    expect(screen.getByText("Couldn't prepare: AI is off.")).toBeInTheDocument();
    expect(screen.getByText("Prepared: 2 gap fills · 1 step failed")).toHaveAttribute("title", "Cover letter: too slow");
    expect(screen.getAllByRole("link", { name: "Review" })).toHaveLength(2); // the ready jobs
    expect(screen.getAllByRole("link", { name: "Tailor" })).toHaveLength(2);
  });

  it("prepares a job again", async () => {
    let status: PrepStatus = "failed";
    const calls = mockApi({
      "GET /api/queue": () => ({ body: { items: [job({ prep_status: status, prep_summary: { gaps: 0, letter: false, letter_ok: true, answers: 0, notes: [], error: "AI is off." } })] } }),
      "POST /api/queue/q_waiting0001/prepare": () => {
        status = "waiting";
        return { status: 202, body: job({ prep_status: "waiting" }) };
      },
    });
    render(<QueuePage />);
    await userEvent.click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Waiting to be prepared")).toBeInTheDocument();
    expect(calls.some((c) => c.method === "POST" && c.path === "/api/queue/q_waiting0001/prepare")).toBe(true);
  });

  it("turns cover letters for queued jobs off", async () => {
    const calls = mockApi({
      "GET /api/queue": { body: { items: [] } },
      "GET /api/preferences": { body: { auto_reject_days: 7, prep_letters: true } },
      "PUT /api/preferences": (body) => ({ body }),
    });
    render(<QueuePage />);
    const box = await screen.findByRole("checkbox", { name: /cover letter/i });
    expect(box).toBeChecked();
    await userEvent.click(box);
    expect(box).not.toBeChecked();
    expect(calls.find((c) => c.method === "PUT")?.body).toEqual({ auto_reject_days: 7, prep_letters: false });
  });

  it("shows the local day of a timestamp", () => {
    expect(localDay(null)).toBe("");
    expect(localDay("nonsense")).toBe("");
    expect(localDay("2026-12-02T12:00:00")).toBe("2026-12-02");
  });
});

describe("QueuePage staged applications", () => {
  const ROOT = "/api/application-attempts";
  function attempt(overrides: Partial<ApplicationAttempt> = {}): ApplicationAttempt {
    return {
      id: "a_" + "1".repeat(32),
      state: "staged",
      queue_id: "q_waiting0001",
      generation: 2,
      created_at: "2026-12-17T10:00:00",
      manifest: {
        company: "Initech",
        role: "Backend Developer",
        job_url: LINK,
        date: "2026-12-17",
        resume: { filename: "R.pdf", bytes: 10, pages: 1, sha256: "0".repeat(64) },
        letter: null,
      },
      manifest_sha256: "f".repeat(64),
      ...overrides,
    };
  }
  const BINDING = { generation: 2, manifest_sha256: "f".repeat(64) };
  const A = attempt().id;

  it("lists only the open ones", async () => {
    mockApi({
      "GET /api/queue": { body: { items: [job()] } },
      [`GET ${ROOT}`]: {
        body: {
          attempts: [
            attempt(),
            attempt({ id: "a_" + "2".repeat(32), state: "applied" }),
            attempt({ id: "a_" + "3".repeat(32), state: "cancelled" }),
          ],
        },
      },
    });
    render(<QueuePage />);
    const staged = await screen.findByRole("list", { name: "Staged applications" });
    expect(within(staged).getAllByRole("listitem")).toHaveLength(1);
    expect(within(staged).getByText("Not sent yet")).toBeInTheDocument();
  });

  it("confirms a staged one as sent, bound to exactly that generation", async () => {
    let attempts = [attempt()];
    const calls = mockApi({
      "GET /api/queue": { body: { items: [job()] } },
      [`GET ${ROOT}`]: () => ({ body: { attempts } }),
      [`POST ${ROOT}/${A}/confirm`]: () => {
        attempts = [attempt({ state: "applied" })];
        return { body: { attempt: attempts[0], record: { id: "2026-12-17_initech_dev" } } };
      },
    });
    render(<QueuePage />);
    await userEvent.click(await screen.findByRole("button", { name: "Confirm submitted: Backend Developer at Initech" }));
    await waitFor(() => expect(screen.queryByRole("list", { name: "Staged applications" })).not.toBeInTheDocument());
    const posts = calls.filter((c) => c.method === "POST");
    expect(posts.map((c) => c.path)).toEqual([`${ROOT}/${A}/confirm`]);
    expect(posts[0]!.body).toEqual({ ...BINDING, decision: "submitted" });
    expect(calls.filter((c) => c.path === "/api/queue")).toHaveLength(2); // the job moves to Applied
  });

  it("shows why it couldn't confirm and keeps the item", async () => {
    mockApi({
      "GET /api/queue": { body: { items: [] } },
      [`GET ${ROOT}`]: { body: { attempts: [attempt()] } },
      [`POST ${ROOT}/${A}/confirm`]: { status: 409, body: { detail: "the documents confirmed are not the current generation (it was staged again)" } },
    });
    render(<QueuePage />);
    await userEvent.click(await screen.findByRole("button", { name: /Confirm submitted/ }));
    expect(await screen.findByText(/not the current generation/)).toBeInTheDocument();
    expect(screen.getByRole("list", { name: "Staged applications" })).toBeInTheDocument();
  });

  it("cancels a staged one", async () => {
    const calls = mockApi({
      "GET /api/queue": { body: { items: [] } },
      [`GET ${ROOT}`]: { body: { attempts: [attempt()] } },
      [`POST ${ROOT}/${A}/resolve`]: { body: attempt({ state: "cancelled" }) },
    });
    render(<QueuePage />);
    await userEvent.click(await screen.findByRole("button", { name: "Cancel Backend Developer at Initech" }));
    await waitFor(() => expect(calls.some((c) => c.path === `${ROOT}/${A}/resolve`)).toBe(true));
    expect(calls.find((c) => c.path === `${ROOT}/${A}/resolve`)!.body).toEqual({ ...BINDING, decision: "cancelled" });
    expect(screen.queryByRole("button", { name: /Not submitted/ })).not.toBeInTheDocument();
  });

  it("says an approved one wasn't sent, or confirms it", async () => {
    const awaiting = attempt({ state: "awaiting_confirmation" });
    const calls = mockApi({
      "GET /api/queue": { body: { items: [] } },
      [`GET ${ROOT}`]: { body: { attempts: [awaiting] } },
      [`POST ${ROOT}/${A}/resolve`]: { body: attempt({ state: "not_submitted" }) },
      [`POST ${ROOT}/${A}/confirm`]: { body: { attempt: attempt({ state: "applied" }), record: {} } },
    });
    render(<QueuePage />);
    expect(await screen.findByText("Approved for sending, not confirmed yet")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Cancel/ })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Not submitted: Backend Developer at Initech" }));
    await waitFor(() => expect(calls.some((c) => c.path === `${ROOT}/${A}/resolve`)).toBe(true));
    expect(calls.find((c) => c.path === `${ROOT}/${A}/resolve`)!.body).toEqual({ ...BINDING, decision: "not_submitted" });
    await userEvent.click(screen.getByRole("button", { name: /Confirm submitted/ }));
    await waitFor(() => expect(calls.some((c) => c.path === `${ROOT}/${A}/confirm`)).toBe(true));
    expect(calls.some((c) => c.path.endsWith("/approve"))).toBe(false);
  });

  it("holds an uncertain application for resolution", async () => {
    let pending = attempt({ state: "awaiting_confirmation" });
    const calls = mockApi({
      "GET /api/queue": { body: { items: [] } },
      [`GET ${ROOT}`]: () => ({ body: { attempts: [pending] } }),
      [`POST ${ROOT}/${A}/resolve`]: () => {
        pending = attempt({ state: "submission_unknown" });
        return { body: pending };
      },
    });
    render(<QueuePage />);
    await userEvent.click(await screen.findByRole("button", { name: "Unsure if submitted" }));
    expect(await screen.findByText("Not sure it was sent")).toBeInTheDocument();
    expect(calls.find((c) => c.path === `${ROOT}/${A}/resolve`)?.body).toEqual({
      ...BINDING, decision: "submission_unknown",
    });
    expect(screen.queryByRole("button", { name: /^Cancel/ })).not.toBeInTheDocument();
  });

  it("finishes saving one confirmed but not yet archived", async () => {
    const calls = mockApi({
      "GET /api/queue": { body: { items: [] } },
      [`GET ${ROOT}`]: { body: { attempts: [attempt({ state: "confirmed_pending_archive" })] } },
      [`POST ${ROOT}/${A}/finalize`]: { body: { attempt: attempt({ state: "applied" }), record: {} } },
    });
    render(<QueuePage />);
    await userEvent.click(await screen.findByRole("button", { name: "Finish saving Backend Developer at Initech" }));
    await waitFor(() => expect(calls.find((c) => c.path === `${ROOT}/${A}/finalize`)?.body).toEqual({}));
  });
});
