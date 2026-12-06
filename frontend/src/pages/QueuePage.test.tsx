import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type { PrepStatus, QueueSummary } from "../api/types";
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
