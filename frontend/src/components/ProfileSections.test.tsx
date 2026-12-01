import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type { BankChange, CustomSectionView } from "../api/types";
import { bank, VERSION } from "../test/fixtures";
import { mockApi } from "../test/mockApi";
import { datesPayload, datesReady, formatDates, initialDates } from "./DatesFields";
import { EntryBank } from "./EntryBank";
import { move } from "./useAction";

const NEXT = "fedcba9876543210";

const leadership: CustomSectionView = {
  id: "sec.leadership",
  title: "Leadership",
  entries: [
    {
      id: "item.club",
      heading: "Club president",
      subheading: "Robotics Club",
      location: null,
      dates: null,
      dates_text: "2022",
      lines: ["Ran weekly builds"],
    },
    { id: "item.mentor", heading: "Mentor", subheading: null, location: null, dates: null, dates_text: null, lines: [] },
  ],
};

const withLeadership: BankChange = {
  ...bank,
  custom: [leadership],
  sections: [...bank.sections, { ref: "custom:sec.leadership", title: "Leadership", custom: true }],
};

describe("dates helpers", () => {
  it("prefers the dates as written, then the months, then nothing", () => {
    expect(formatDates({ dates: { start: "2024-05", end: "present" }, dates_text: "Summer 2024" })).toBe("Summer 2024");
    expect(formatDates({ dates: { start: "2024-05", end: "present" }, dates_text: null })).toBe("May 2024 – Present");
    expect(formatDates({ dates: null, dates_text: null })).toBe("");
  });

  it("needs both months or neither", () => {
    const empty = initialDates();
    expect(datesReady(empty)).toBe(true);
    expect(datesReady({ ...empty, start: "2024-01" })).toBe(false);
    expect(datesReady({ ...empty, start: "2024-01", present: true })).toBe(true);
    expect(datesReady({ ...empty, end: "2024-01" })).toBe(false);
    expect(datesPayload({ ...empty, text: " 2021 " })).toEqual({ start: null, end: null, dates_text: "2021" });
    expect(datesPayload({ ...empty, start: "2024-01", present: true })).toEqual({
      start: "2024-01",
      end: "present",
      dates_text: null,
    });
  });

  it("moves items without going past either end", () => {
    expect(move([1, 2, 3], 0, 1)).toEqual([2, 1, 3]);
    expect(move([1, 2, 3], 0, -1)).toEqual([1, 2, 3]);
  });
});

describe("education", () => {
  it("adds an entry with details and no location or month dates", async () => {
    const added: BankChange = {
      ...bank,
      profile_version: NEXT,
      created_id: "edu.night-school",
      education: [
        { id: "edu.night-school", school: "Night School", degree: "Certificate", location: null, dates: null,
          dates_text: "2019", details: ["GPA: 4.0"] },
      ],
    };
    const calls = mockApi({
      "GET /api/profile/bullets": { body: bank },
      "POST /api/profile/entries/education": { status: 201, body: added },
    });
    const user = userEvent.setup();
    render(<EntryBank aiAvailable={false} />);
    await user.click(await screen.findByRole("button", { name: "+ Add education" }));
    const form = screen.getByRole("form", { name: "New education" });
    await user.type(within(form).getByLabelText("School"), "Night School");
    await user.type(within(form).getByLabelText("Degree"), "Certificate");
    await user.type(within(form).getByLabelText(/^Dates as written/), "2019");
    await user.type(within(form).getByLabelText(/^Details/), "- GPA: 4.0");
    await user.click(within(form).getByRole("button", { name: "Add education" }));

    const card = await screen.findByRole("article", { name: "Night School" });
    expect(within(card).getByText("2019")).toBeInTheDocument();
    expect(within(card).getByText("GPA: 4.0")).toBeInTheDocument();
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({
      school: "Night School",
      degree: "Certificate",
      location: null,
      start: null,
      end: null,
      dates_text: "2019",
      details: ["GPA: 4.0"],
      profile_version: VERSION,
    });
  });
});

describe("custom sections", () => {
  it("shows entries as written", async () => {
    mockApi({ "GET /api/profile/bullets": { body: withLeadership } });
    render(<EntryBank aiAvailable={false} />);
    const card = await screen.findByRole("article", { name: "Leadership" });
    expect(within(card).getByText("Club president")).toBeInTheDocument();
    expect(within(card).getByText("2022")).toBeInTheDocument();
    expect(within(card).getByText("Ran weekly builds")).toBeInTheDocument();
  });

  it("reorders, removes and adds entries, then saves the whole section", async () => {
    const calls = mockApi({
      "GET /api/profile/bullets": { body: withLeadership },
      "PUT /api/profile/sections/custom/sec.leadership": { body: { ...withLeadership, profile_version: NEXT } },
    });
    const user = userEvent.setup();
    render(<EntryBank aiAvailable={false} />);
    const card = await screen.findByRole("article", { name: "Leadership" });
    await user.click(within(card).getByRole("button", { name: "Edit" }));
    const form = screen.getByRole("form", { name: "Edit Leadership" });

    await user.click(within(form).getByRole("button", { name: "Move Mentor up" }));
    const club = within(form).getByRole("group", { name: "Club president" });
    await user.click(within(club).getByRole("button", { name: "Remove entry" }));
    await user.click(within(form).getByRole("button", { name: "+ Add entry" }));
    const fresh = within(form).getByRole("group", { name: "Entry 2" });
    await user.type(within(fresh).getByLabelText(/^Lines/), "Dean's List{Enter}Top 5%");
    await user.click(within(form).getByRole("button", { name: "Save section" }));

    await screen.findByRole("button", { name: "Edit" });
    const body = calls.find((c) => c.method === "PUT")?.body as { entries: { id: string | null; lines: string[] }[] };
    expect(body.entries.map((e) => e.id)).toEqual(["item.mentor", null]);
    expect(body.entries[1]?.lines).toEqual(["Dean's List", "Top 5%"]);
  });

  it("won't save an entry with neither a heading nor lines", async () => {
    mockApi({ "GET /api/profile/bullets": { body: withLeadership } });
    const user = userEvent.setup();
    render(<EntryBank aiAvailable={false} />);
    const card = await screen.findByRole("article", { name: "Leadership" });
    await user.click(within(card).getByRole("button", { name: "Edit" }));
    const form = screen.getByRole("form", { name: "Edit Leadership" });
    await user.click(within(form).getByRole("button", { name: "+ Add entry" }));
    expect(within(form).getByRole("button", { name: "Save section" })).toBeDisabled();
    expect(within(form).getByText("Give this entry a heading or at least one line.")).toBeInTheDocument();
  });

  it("adds a section, then deletes it after confirming", async () => {
    const empty: CustomSectionView = { id: "sec.awards", title: "Awards", entries: [] };
    const added: BankChange = {
      ...bank,
      profile_version: NEXT,
      created_id: "sec.awards",
      custom: [empty],
      sections: [...bank.sections, { ref: "custom:sec.awards", title: "Awards", custom: true }],
    };
    const calls = mockApi({
      "GET /api/profile/bullets": { body: bank },
      "POST /api/profile/sections/custom": { status: 201, body: added },
      "POST /api/profile/sections/custom/sec.awards/remove": { body: { ...bank, profile_version: VERSION } },
    });
    const user = userEvent.setup();
    render(<EntryBank aiAvailable={false} />);
    await user.click(await screen.findByRole("button", { name: "+ Add section" }));
    await user.type(screen.getByLabelText("Section title"), "Awards");
    await user.click(screen.getByRole("button", { name: "Add section" }));

    const card = await screen.findByRole("article", { name: "Awards" });
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({ title: "Awards", profile_version: VERSION });
    await user.click(within(card).getByRole("button", { name: "Delete section" }));
    await user.click(within(card).getByRole("button", { name: "Delete" }));
    expect(await screen.findByText(/Leadership, awards, publications/)).toBeInTheDocument();
    expect(screen.queryByRole("article", { name: "Awards" })).not.toBeInTheDocument();
  });
});

describe("section order", () => {
  it("moves a section and saves the new order", async () => {
    const calls = mockApi({
      "GET /api/profile/bullets": { body: withLeadership },
      "PUT /api/profile/sections/order": {
        body: { ...withLeadership, sections: [withLeadership.sections[4]!, ...withLeadership.sections.slice(0, 4)] },
      },
    });
    const user = userEvent.setup();
    render(<EntryBank aiAvailable={false} />);
    const list = await screen.findByRole("list", { name: "Section order" });
    for (let i = 0; i < 4; i += 1) await user.click(within(list).getByRole("button", { name: "Move Leadership up" }));
    await user.click(screen.getByRole("button", { name: "Save order" }));
    expect(calls.find((c) => c.method === "PUT")?.body).toEqual({
      order: ["custom:sec.leadership", "education", "experience", "projects", "skills"],
      profile_version: VERSION,
    });
    expect(await screen.findByRole("list", { name: "Section order" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save order" })).not.toBeInTheDocument();
  });
});
