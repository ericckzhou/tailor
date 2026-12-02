import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type { QueueSummary } from "../api/types";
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

  it("shows the local day of a timestamp", () => {
    expect(localDay(null)).toBe("");
    expect(localDay("nonsense")).toBe("");
    expect(localDay("2026-12-02T12:00:00")).toBe("2026-12-02");
  });
});
