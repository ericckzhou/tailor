import { describe, expect, it } from "vitest";
import type { CalendarEvent } from "../api/types";
import {
  groupByDate,
  longDay,
  lookaround,
  matchesFilters,
  monthGrid,
  monthLabel,
  nextEventMonth,
  previousEventMonth,
  shiftMonth,
  weekday,
} from "./calendar";

function event(date: string, overrides: Partial<CalendarEvent> = {}): CalendarEvent {
  return {
    id: 1,
    application_id: "a",
    kind: "interview",
    date,
    time: null,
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

describe("shiftMonth", () => {
  it("moves across year boundaries both ways", () => {
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
    expect(shiftMonth("2027-01", -1)).toBe("2026-12");
    expect(shiftMonth("2026-03", -15)).toBe("2024-12");
    expect(shiftMonth("2026-03", 0)).toBe("2026-03");
  });
});

describe("monthGrid", () => {
  it("starts on the Sunday on or before the 1st and covers six weeks", () => {
    const grid = monthGrid("2026-12"); // Dec 1, 2026 is a Tuesday
    expect(grid).toHaveLength(42);
    expect(grid[0]).toBe("2026-11-29");
    expect(weekday(grid[0]!)).toBe(0);
    expect(grid[2]).toBe("2026-12-01");
    expect(grid[41]).toBe("2027-01-09");
  });

  it("starts on the 1st when the month begins on a Sunday", () => {
    expect(monthGrid("2026-11")[0]).toBe("2026-11-01");
  });

  it("handles leap-year February", () => {
    expect(monthGrid("2028-02")).toContain("2028-02-29");
  });
});

describe("labels", () => {
  it("names the month and the day", () => {
    expect(monthLabel("2026-12")).toBe("December 2026");
    expect(longDay("2026-12-03")).toBe("Thu, Dec 3");
  });
});

describe("lookaround", () => {
  it("covers a year either side of the month, inside the API's 400-day limit", () => {
    expect(lookaround("2026-12")).toEqual({
      before: { from: "2025-12-01", to: "2026-11-30" },
      after: { from: "2027-01-01", to: "2027-12-31" },
    });
  });
});

describe("matchesFilters", () => {
  it("leaves out rejected and withdrawn applications when showing open ones", () => {
    expect(matchesFilters(event("2026-12-01"), "all", "open")).toBe(true);
    expect(matchesFilters(event("2026-12-01", { status: "rejected" }), "all", "open")).toBe(false);
    expect(matchesFilters(event("2026-12-01", { status: "withdrawn" }), "all", "open")).toBe(false);
    expect(matchesFilters(event("2026-12-01", { status: "rejected" }), "all", "all")).toBe(true);
  });

  it("filters by one status and by milestone type", () => {
    expect(matchesFilters(event("2026-12-01", { status: "offer" }), "all", "offer")).toBe(true);
    expect(matchesFilters(event("2026-12-01"), "all", "offer")).toBe(false);
    expect(matchesFilters(event("2026-12-01"), "interview", "all")).toBe(true);
    expect(matchesFilters(event("2026-12-01"), "assessment", "all")).toBe(false);
  });
});

describe("groupByDate", () => {
  it("keeps each day's events in the order given", () => {
    const a = event("2026-12-01", { id: 1 });
    const b = event("2026-12-02", { id: 2 });
    const c = event("2026-12-01", { id: 3 });
    const days = groupByDate([a, b, c]);
    expect(days.get("2026-12-01")).toEqual([a, c]);
    expect(days.get("2026-12-02")).toEqual([b]);
  });
});

describe("jump targets", () => {
  const events = [event("2026-08-15"), event("2026-10-31"), event("2026-12-10"), event("2027-01-01"), event("2027-03-02")];

  it("finds the nearest month with events before and after, skipping the month itself", () => {
    expect(previousEventMonth(events, "2026-12")).toBe("2026-10");
    expect(nextEventMonth(events, "2026-12")).toBe("2027-01");
  });

  it("returns null when there is nothing that way", () => {
    expect(previousEventMonth(events, "2026-08")).toBeNull();
    expect(nextEventMonth(events, "2027-03")).toBeNull();
  });
});
