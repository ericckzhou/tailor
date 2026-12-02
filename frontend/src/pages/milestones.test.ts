import { describe, expect, it } from "vitest";
import type { ApplicationEvent } from "../api/types";
import {
  applicationLink,
  linkedApplication,
  relativeDays,
  addDays,
  describeWhen,
  googleCalendarUrl,
  isHttpUrl,
  localToday,
  milestoneWindow,
  nextMilestone,
  overdueDeadline,
  shortDate,
} from "./milestones";

function event(overrides: Partial<ApplicationEvent> = {}): ApplicationEvent {
  return {
    id: 1,
    application_id: "2026-11-30_acme_dev",
    kind: "interview",
    date: "2026-12-10",
    time: null,
    title: null,
    notes: null,
    created_at: "2026-12-01T10:00:00+00:00",
    updated_at: null,
    ...overrides,
  };
}

describe("local dates", () => {
  it("formats today from local clock fields", () => {
    expect(localToday(new Date(2026, 0, 5, 23, 59))).toBe("2026-01-05");
  });

  it("adds days across months, years and leap days", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
  });

  it("asks for a window from 30 days back to a year ahead", () => {
    expect(milestoneWindow("2026-12-01")).toEqual({
      from: "2026-11-01",
      to: "2027-12-01",
    });
  });

  it("writes short dates without parsing them as UTC", () => {
    expect(shortDate("2026-12-01")).toBe("Dec 1");
    expect(describeWhen(event({ date: "2026-12-10", time: "14:30" }), "2026-12-01")).toBe("Dec 10, 14:30");
    expect(describeWhen(event({ date: "2026-12-01" }), "2026-12-01")).toBe("today");
    expect(describeWhen(event({ date: "2026-12-02", time: "09:00" }), "2026-12-01")).toBe("tomorrow, 09:00");
    expect(describeWhen(event({ date: "2027-01-03" }), "2026-12-01")).toBe("Jan 3, 2027");
  });
});

describe("chips", () => {
  const events = [
    event({ id: 1, date: "2026-11-20", kind: "assessment" }),
    event({ id: 2, date: "2026-12-05", kind: "offer_deadline" }),
    event({ id: 3, date: "2026-12-03" }),
    event({ id: 4, date: "2026-12-02", application_id: "other" }),
  ];

  it("picks the earliest milestone from today on for the application", () => {
    expect(nextMilestone(events, "2026-11-30_acme_dev", "2026-12-01")?.id).toBe(3);
    expect(nextMilestone(events, "2026-11-30_acme_dev", "2026-12-06")).toBeNull();
    expect(nextMilestone([event({ date: "2026-12-01" })], "2026-11-30_acme_dev", "2026-12-01")?.date).toBe("2026-12-01");
  });

  it("flags a passed offer deadline only while the offer is open", () => {
    const passed = [event({ kind: "offer_deadline", date: "2026-11-29" })];
    expect(overdueDeadline(passed, "2026-11-30_acme_dev", "offer", "2026-12-01")?.date).toBe("2026-11-29");
    expect(overdueDeadline(passed, "2026-11-30_acme_dev", "rejected", "2026-12-01")).toBeNull();
    expect(overdueDeadline(passed, "2026-11-30_acme_dev", "offer", "2026-11-29")).toBeNull();
    expect(overdueDeadline([event({ date: "2026-11-29" })], "2026-11-30_acme_dev", "offer", "2026-12-01")).toBeNull();
  });
});

describe("googleCalendarUrl", () => {
  const where = {
    company: "Acme",
    role: "Dev",
    tracking_url: "https://careers.acme.example/me",
  };

  it("makes an all-day event that ends the next day", () => {
    const url = new URL(googleCalendarUrl(event({ date: "2026-12-31", kind: "offer_deadline" }), where));
    expect(url.origin + url.pathname).toBe("https://calendar.google.com/calendar/render");
    expect(url.searchParams.get("action")).toBe("TEMPLATE");
    expect(url.searchParams.get("dates")).toBe("20261231/20270101");
    expect(url.searchParams.get("text")).toBe("Offer deadline · Dev at Acme");
    expect(url.searchParams.get("details")).toBe("Track it: https://careers.acme.example/me");
  });

  it("makes a one-hour event in local time, with the title and notes", () => {
    const url = new URL(
      googleCalendarUrl(
        event({
          date: "2026-12-10",
          time: "23:30",
          title: "Onsite",
          notes: "Bring ID",
        }),
        {
          ...where,
          tracking_url: null,
        },
      ),
    );
    expect(url.searchParams.get("dates")).toBe("20261210T233000/20261211T003000");
    expect(url.searchParams.get("text")).toBe("Onsite · Dev at Acme");
    expect(url.searchParams.get("details")).toBe("Bring ID");
  });
});

describe("isHttpUrl", () => {
  it("accepts only http(s) links without spaces", () => {
    expect(isHttpUrl("https://example.com/a")).toBe(true);
    expect(isHttpUrl("HTTP://example.com")).toBe(true);
    expect(isHttpUrl("javascript:alert(1)")).toBe(false);
    expect(isHttpUrl("https://exa mple.com")).toBe(false);
    expect(isHttpUrl("example.com")).toBe(false);
  });
});

describe("application links", () => {
  it("round-trips an application id through the hash", () => {
    const id = "2026-11-30_acme & co_dev";
    expect(linkedApplication(applicationLink(id))).toBe(id);
  });

  it("ignores other hashes and malformed escapes", () => {
    expect(linkedApplication("#applications")).toBeNull();
    expect(linkedApplication("#calendar")).toBeNull();
    expect(linkedApplication("#applications/%E0%A4%A")).toBeNull();
  });
});

describe("relativeDays", () => {
  it("counts whole days either way, across month ends", () => {
    expect(relativeDays("2026-12-01", "2026-12-01")).toBe("today");
    expect(relativeDays("2026-12-02", "2026-12-01")).toBe("tomorrow");
    expect(relativeDays("2026-11-30", "2026-12-01")).toBe("yesterday");
    expect(relativeDays("2027-01-03", "2026-12-29")).toBe("in 5 days");
    expect(relativeDays("2026-11-28", "2026-12-01")).toBe("3 days ago");
  });
});
