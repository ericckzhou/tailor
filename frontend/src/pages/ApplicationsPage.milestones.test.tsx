import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type { ApplicationRecord, CalendarEvent } from "../api/types";
import { type Handler, mockApi, type Reply } from "../test/mockApi";
import { ApplicationsPage } from "./ApplicationsPage";
import { addDays, applicationLink, localToday, milestoneWindow } from "./milestones";
import { pickOption } from "../test/dropdown";

const today = localToday();
const ID = "2026-11-30_acme_dev";
const BASE = `/api/applications/${ID}`;

const record: ApplicationRecord = {
  id: ID,
  company: "Acme",
  role: "Dev",
  date: "2026-11-30",
  job_url: null,
  created_at: "2026-11-30T10:00:00+00:00",
  profile_version: "0123456789abcdef",
  pdf_filename: "Jane-Doe-Resume.pdf",
  pdf_title: "Jane Doe – Resume",
  pdf_sha256: "0".repeat(64),
  pages: 1,
  tailored: true,
  coverage: 0.8,
  status: "applied",
  status_updated: null,
  pdf_missing: false,
  salary_min: null,
  salary_max: null,
  salary_currency: null,
  salary_period: null,
  tracking_url: null,
  letter_filename: null,
};

function event(overrides: Partial<CalendarEvent> = {}): CalendarEvent {
  return {
    id: 1,
    application_id: ID,
    kind: "interview",
    date: addDays(today, 3),
    time: "14:30",
    title: null,
    notes: null,
    created_at: "2026-12-01T10:00:00+00:00",
    updated_at: null,
    company: "Acme",
    role: "Dev",
    status: "applied",
    ...overrides,
  };
}

function eventsPath(): string {
  const { from, to } = milestoneWindow(today);
  return `/api/events?from=${from}&to=${to}`;
}

function mock({ application = record, window = [] as CalendarEvent[] } = {}, routes: Record<string, Handler | Reply> = {}) {
  return mockApi({
    "GET /api/applications": { body: { applications: [application] } },
    [`GET ${eventsPath()}`]: { body: { events: window } },
    ...routes,
  });
}

describe("ApplicationsPage milestones", () => {
  it("shows the next milestone in the row", async () => {
    const soon = event({ date: addDays(today, 1), time: "09:00", kind: "assessment" });
    mock({ window: [event({ id: 2, date: addDays(today, 5) }), soon] });
    render(<ApplicationsPage />);
    expect(await screen.findByText("Online assessment · tomorrow, 09:00")).toBeInTheDocument();
  });

  it("warns separately when an open offer's deadline has passed", async () => {
    const passed = event({ kind: "offer_deadline", date: addDays(today, -2), time: null });
    mock({ application: { ...record, status: "offer" }, window: [passed, event({ id: 2 })] });
    render(<ApplicationsPage />);
    expect(await screen.findByText(/^Deadline passed/)).toHaveClass("tag-bad");
    expect(screen.getByText(/^Interview ·/)).toBeInTheDocument();
  });

  it("opens and highlights the application a calendar link names, then tidies the hash", async () => {
    mock({}, { [`GET ${BASE}/events`]: { body: { events: [] } } });
    window.history.replaceState(null, "", applicationLink(ID));
    try {
      render(<ApplicationsPage />);
      expect(await screen.findByRole("button", { name: "Key dates for Dev at Acme" })).toHaveAttribute(
        "aria-expanded",
        "true",
      );
      expect(document.getElementById(`application-${ID}`)).toHaveClass("is-linked");
      expect(document.getElementById(`timeline-${ID}`)).toBeInTheDocument();
      expect(window.location.hash).toBe("#applications");
    } finally {
      window.history.replaceState(null, "", "#");
    }
  });

  it("suggests the status a milestone implies without changing it", async () => {
    const calls = mock({ window: [event({ date: addDays(today, 2), time: null })] });
    render(<ApplicationsPage />);
    expect(await screen.findByRole("button", { name: "Set Dev at Acme to Interviewing" })).toBeInTheDocument();
    expect(screen.getByText(/^Interview is /)).toBeInTheDocument();
    expect(calls.some((c) => c.method === "PUT")).toBe(false);
    expect(screen.getByLabelText("Status of Dev at Acme")).toHaveAttribute("data-value", "applied");
  });

  it("applies the suggestion only when asked", async () => {
    const calls = mock(
      { window: [event()] },
      { [`PUT ${BASE}/status`]: (body) => ({ body: { ...record, ...(body as object) } }) },
    );
    render(<ApplicationsPage />);
    await userEvent.click(await screen.findByRole("button", { name: "Set Dev at Acme to Interviewing" }));
    expect(calls.find((c) => c.method === "PUT")?.body).toEqual({ status: "interviewing" });
    await waitFor(() => expect(screen.getByLabelText("Status of Dev at Acme")).toHaveAttribute("data-value", "interviewing"));
    expect(screen.queryByRole("button", { name: /Set Dev at Acme to/ })).not.toBeInTheDocument();
  });

  it("stays dismissed after a reload", async () => {
    mock({ window: [event()] });
    const { unmount } = render(<ApplicationsPage />);
    await userEvent.click(await screen.findByRole("button", { name: "Dismiss the Interviewing suggestion for Dev at Acme" }));
    expect(screen.queryByRole("button", { name: /Set Dev at Acme to/ })).not.toBeInTheDocument();
    unmount();
    render(<ApplicationsPage />);
    expect(await screen.findByText(/^Interview ·/)).toBeInTheDocument(); // milestones loaded
    expect(screen.queryByRole("button", { name: /Set Dev at Acme to/ })).not.toBeInTheDocument();
  });

  it("opens the add form from the panel header, leaving one Add milestone button", async () => {
    mock({}, { [`GET ${BASE}/events`]: { body: { events: [] } } });
    render(<ApplicationsPage />);
    await userEvent.click(await screen.findByRole("button", { name: "Key dates for Dev at Acme" }));
    const panel = await screen.findByRole("region", { name: "Key dates" });
    expect(within(panel).getByText(/No dates yet/)).toBeInTheDocument();
    await userEvent.click(within(panel).getByRole("button", { name: "Add date" }));
    expect(within(panel).getByLabelText("Type")).toBeInTheDocument();
    expect(within(panel).queryByText(/No dates yet/)).not.toBeInTheDocument();
    expect(within(panel).getAllByRole("button", { name: "Add date" })).toHaveLength(1); // the form's submit
  });

  it("links to the tracking page from the row", async () => {
    mock({ application: { ...record, tracking_url: "https://careers.acme.example/me" } });
    render(<ApplicationsPage />);
    expect(await screen.findByRole("link", { name: "Check status ↗" })).toHaveAttribute(
      "href",
      "https://careers.acme.example/me",
    );
  });

  it("says when milestones could not be loaded and still lists applications", async () => {
    mockApi({ "GET /api/applications": { body: { applications: [record] } } });
    render(<ApplicationsPage />);
    expect(await screen.findByText(/Could not load key dates/)).toBeInTheDocument();
    expect(screen.getByText("Acme")).toBeInTheDocument();
  });

  it("adds a milestone from the expanded row and refreshes the chips", async () => {
    const added = event({ id: 7, date: addDays(today, 2), time: null, kind: "offer_deadline", title: "Decide" });
    let window: CalendarEvent[] = [];
    const calls = mockApi({
      "GET /api/applications": { body: { applications: [record] } },
      [`GET ${eventsPath()}`]: () => ({ body: { events: window } }),
      [`GET ${BASE}/events`]: { body: { events: [] } },
      [`POST ${BASE}/events`]: () => {
        window = [added];
        return { status: 201, body: added };
      },
    });
    const user = userEvent.setup();
    render(<ApplicationsPage />);
    const toggle = await screen.findByRole("button", { name: "Key dates for Dev at Acme" });
    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    await user.click(await screen.findByRole("button", { name: "Add date" }));
    await pickOption(user, screen.getByLabelText("Type"), "offer_deadline");
    const date = screen.getByLabelText("Date");
    await user.clear(date);
    await user.type(date, added.date);
    await user.type(screen.getByLabelText(/^Title/), "Decide");
    await user.click(screen.getByRole("button", { name: "Add date" }));

    expect(await screen.findByText("Decide")).toBeInTheDocument();
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({
      kind: "offer_deadline",
      date: added.date,
      time: null,
      title: "Decide",
      notes: null,
    });
    expect(await screen.findByText(/^Offer deadline · /)).toBeInTheDocument();
    const google = screen.getByRole("link", { name: "Add to Google Calendar ↗" });
    expect(new URL(google.getAttribute("href") ?? "").searchParams.get("text")).toBe("Decide · Dev at Acme");
  });

  it("edits and deletes a milestone", async () => {
    const existing = event({ id: 3, title: "Phone screen" });
    const calls = mock(
      {},
      {
        [`GET ${BASE}/events`]: { body: { events: [existing] } },
        [`PUT ${BASE}/events/3`]: (body) => ({ body: { ...existing, ...(body as object), updated_at: "x" } }),
        [`POST ${BASE}/events/3/remove`]: { body: { removed: 3 } },
      },
    );
    const user = userEvent.setup();
    render(<ApplicationsPage />);
    await user.click(await screen.findByRole("button", { name: "Key dates for Dev at Acme" }));
    await screen.findByText("Phone screen");

    await user.click(screen.getByRole("button", { name: "Edit" }));
    const title = screen.getByLabelText(/^Title/);
    await user.clear(title);
    await user.type(title, "Technical screen");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Technical screen")).toBeInTheDocument();
    expect(calls.find((c) => c.method === "PUT")?.body).toMatchObject({ title: "Technical screen", time: "14:30" });

    await user.click(screen.getByRole("button", { name: "Delete" }));
    await user.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(screen.queryByText("Technical screen")).not.toBeInTheDocument());
    expect(screen.getByText(/No dates yet/)).toBeInTheDocument();
  });

  it("saves a tracking link, refusing anything but http(s)", async () => {
    const calls = mock(
      {},
      {
        [`GET ${BASE}/events`]: { body: { events: [] } },
        [`PUT ${BASE}/tracking-url`]: (body) => ({ body: { ...record, ...(body as object) } }),
      },
    );
    const user = userEvent.setup();
    render(<ApplicationsPage />);
    await user.click(await screen.findByRole("button", { name: "Key dates for Dev at Acme" }));
    await user.click(await screen.findByRole("button", { name: "Add tracking link" }));
    const input = screen.getByLabelText("Tracking link");
    await user.type(input, "javascript:alert(1)");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByText(/starts with http/)).toBeInTheDocument();
    expect(calls.some((c) => c.method === "PUT")).toBe(false);

    await user.clear(input);
    await user.type(input, "https://careers.acme.example/me");
    await user.click(screen.getByRole("button", { name: "Save" }));
    const details = document.getElementById(`timeline-${ID}`) as HTMLElement;
    expect(await within(details).findByRole("link", { name: "Check status ↗" })).toHaveAttribute(
      "href",
      "https://careers.acme.example/me",
    );
    expect(screen.getAllByRole("link", { name: "Check status ↗" })).toHaveLength(2); // the row shows it too
  });
});
