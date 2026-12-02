import { describe, expect, it } from "vitest";
import type { CalendarEvent } from "../api/types";
import { dismiss, DISMISSED_KEY, isDismissed, loadDismissed, suggestStatus } from "./statusHint";

function event(overrides: Partial<CalendarEvent> = {}): CalendarEvent {
  return {
    id: 1,
    application_id: "a",
    kind: "interview",
    date: "2026-12-10",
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

describe("suggestStatus", () => {
  it("maps milestone types to the stage they imply", () => {
    expect(suggestStatus([event({ kind: "assessment" })], "a", "applied")?.status).toBe("assessment");
    expect(suggestStatus([event()], "a", "applied")?.status).toBe("interviewing");
    expect(suggestStatus([event({ kind: "offer_deadline" })], "a", "interviewing")?.status).toBe("offer");
  });

  it("ignores follow-ups, other milestones and other applications", () => {
    expect(suggestStatus([event({ kind: "follow_up" }), event({ kind: "other" })], "a", "applied")).toBeNull();
    expect(suggestStatus([event({ application_id: "b" })], "a", "applied")).toBeNull();
  });

  it("only moves forward, and never reopens a closed application", () => {
    expect(suggestStatus([event({ kind: "assessment" })], "a", "interviewing")).toBeNull();
    expect(suggestStatus([event()], "a", "interviewing")).toBeNull();
    expect(suggestStatus([event({ kind: "offer_deadline" })], "a", "rejected")).toBeNull();
    expect(suggestStatus([event({ kind: "offer_deadline" })], "a", "withdrawn")).toBeNull();
  });

  it("picks the furthest stage, citing its earliest milestone", () => {
    const first = event({ id: 2, date: "2026-12-05" });
    const hint = suggestStatus([event({ kind: "assessment" }), event({ id: 3, date: "2026-12-20" }), first], "a", "applied");
    expect(hint).toEqual({ status: "interviewing", because: first });
  });
});

describe("dismissed hints", () => {
  it("remember each application and stage across loads", () => {
    const after = dismiss(loadDismissed(), "a", "interviewing");
    expect(isDismissed(after, "a", "interviewing")).toBe(true);
    expect(isDismissed(after, "a", "offer")).toBe(false);
    expect(isDismissed(loadDismissed(), "a", "interviewing")).toBe(true);
  });

  it("start empty when storage holds junk", () => {
    localStorage.setItem(DISMISSED_KEY, "{not json");
    expect(loadDismissed().size).toBe(0);
    localStorage.setItem(DISMISSED_KEY, JSON.stringify({ a: 1 }));
    expect(loadDismissed().size).toBe(0);
  });
});
