import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { CalendarEvent } from "../api/types";
import { firstOfMonth, monthLabel, monthOf, shiftMonth } from "./calendar";
import { CalendarPage } from "./CalendarPage";
import { addDays, localToday } from "./milestones";
import { pickOption } from "../test/dropdown";

const today = localToday();
const thisMonth = monthOf(today);

let nextId = 1;
function event(date: string, overrides: Partial<CalendarEvent> = {}): CalendarEvent {
  return {
    id: nextId++,
    application_id: "2026-11-30_acme_dev",
    kind: "interview",
    date,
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

/** Answers GET /api/events?from&to from ``events``, like the server; records each range asked for. */
function serve(events: CalendarEvent[], fail = false): string[] {
  const asked: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input), "http://localhost");
      if (url.pathname !== "/api/events") return new Response("{}", { status: 404 });
      if (fail) return new Response(JSON.stringify({ detail: "database is locked" }), { status: 500 });
      const from = url.searchParams.get("from")!;
      const to = url.searchParams.get("to")!;
      asked.push(`${from}..${to}`);
      const found = events.filter((e) => e.date >= from && e.date <= to);
      return new Response(JSON.stringify({ events: found }), { status: 200 });
    }),
  );
  return asked;
}

function grid() {
  return screen.getByRole("list", { name: monthLabel(thisMonth) });
}

describe("CalendarPage", () => {
  it("opens on the current month and links each milestone to its application", async () => {
    serve([event(firstOfMonth(thisMonth), { company: "Globex", kind: "assessment", time: null })]);
    render(<CalendarPage />);
    expect(screen.getByRole("heading", { name: monthLabel(thisMonth) })).toBeInTheDocument();
    const link = await within(grid()).findByRole("link", { name: /Online assessment, all day: Dev at Globex/ });
    expect(link).toHaveAttribute("href", "#applications/2026-11-30_acme_dev");
  });

  it("hides rejected and withdrawn applications until asked for all statuses", async () => {
    serve([
      event(firstOfMonth(thisMonth), { company: "Open Co" }),
      event(firstOfMonth(thisMonth), { company: "Rejected Co", status: "rejected" }),
    ]);
    render(<CalendarPage />);
    expect(await within(grid()).findByText("Open Co")).toBeInTheDocument();
    expect(within(grid()).queryByText("Rejected Co")).not.toBeInTheDocument();
    await pickOption(userEvent, screen.getByLabelText("Filter by application status"), "all");
    expect(within(grid()).getByText("Rejected Co")).toBeInTheDocument();
  });

  it("filters by milestone type", async () => {
    serve([
      event(firstOfMonth(thisMonth), { company: "Interview Co" }),
      event(firstOfMonth(thisMonth), { company: "Deadline Co", kind: "offer_deadline" }),
    ]);
    render(<CalendarPage />);
    expect(await within(grid()).findByText("Deadline Co")).toBeInTheDocument();
    await pickOption(userEvent, screen.getByLabelText("Filter by type"), "offer_deadline");
    expect(within(grid()).queryByText("Interview Co")).not.toBeInTheDocument();
    expect(within(grid()).getByText("Deadline Co")).toBeInTheDocument();
  });

  it("moves a month at a time and back to today, fetching each month's range", async () => {
    const asked = serve([]);
    render(<CalendarPage />);
    const next = shiftMonth(thisMonth, 1);
    await userEvent.click(screen.getByRole("button", { name: "Next month" }));
    expect(screen.getByRole("heading", { name: monthLabel(next) })).toBeInTheDocument();
    expect(await screen.findByText(`No key dates in ${monthLabel(next)}.`)).toBeInTheDocument();
    expect(asked.some((range) => range.includes(firstOfMonth(next)))).toBe(true);
    await userEvent.click(screen.getByRole("button", { name: "Today" }));
    expect(screen.getByRole("heading", { name: monthLabel(thisMonth) })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Today" })).toBeDisabled();
  });

  it("jumps straight to the nearest month with milestones either way", async () => {
    const later = shiftMonth(thisMonth, 5);
    const earlier = shiftMonth(thisMonth, -4);
    serve([event(`${later}-15`, { company: "Later Co" }), event(`${earlier}-02`, { company: "Earlier Co" })]);
    render(<CalendarPage />);
    await userEvent.click(await screen.findByRole("button", { name: `Later dates: ${monthLabel(later)}` }));
    expect(screen.getByRole("heading", { name: monthLabel(later) })).toBeInTheDocument();
    expect(await screen.findByText("Later Co")).toBeInTheDocument();
    await userEvent.click(await screen.findByRole("button", { name: `Earlier dates: ${monthLabel(earlier)}` }));
    expect(await screen.findByText("Earlier Co")).toBeInTheDocument();
  });

  it("disables the jumps when nothing is within a year", async () => {
    serve([]);
    render(<CalendarPage />);
    expect(await screen.findByText(`No key dates in ${monthLabel(thisMonth)}.`)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "No earlier dates" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "No later dates" })).toBeDisabled();
  });

  it("lists the next 14 days with a Google Calendar link each", async () => {
    serve([
      event(addDays(today, 2), { company: "Soon Co", role: "Engineer" }),
      event(addDays(today, 20), { company: "Far Co" }),
    ]);
    render(<CalendarPage />);
    const upcoming = screen.getByRole("region", { name: "Next 14 days" });
    expect(await within(upcoming).findByRole("link", { name: "Engineer at Soon Co" })).toHaveAttribute(
      "href",
      "#applications/2026-11-30_acme_dev",
    );
    expect(within(upcoming).queryByText(/Far Co/)).not.toBeInTheDocument();
    expect(within(upcoming).getByRole("link", { name: /Add to Google Calendar/ }).getAttribute("href")).toContain(
      "calendar.google.com",
    );
  });

  it("says so when there is nothing coming up", async () => {
    serve([]);
    render(<CalendarPage />);
    expect(await screen.findByText("Nothing in the next 14 days.")).toBeInTheDocument();
  });

  it("shows an error when milestones cannot be loaded", async () => {
    serve([], true);
    render(<CalendarPage />);
    expect(await screen.findByText(/Could not load key dates: .*database is locked/)).toBeInTheDocument();
  });
});
