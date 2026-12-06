import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { BankChange, BulletResult } from "../api/types";
import { bank, bullet, VERSION } from "../test/fixtures";
import { mockApi } from "../test/mockApi";
import { EntryBank } from "./EntryBank";
import { formatRange as formatDates } from "./DatesFields";
import { splitBullets, splitList } from "./EntryForm";
import { pickOption } from "../test/dropdown";

const NEW_TEXT = "Built a FastAPI cache, cutting report time by 35%.";
const NEXT_VERSION = "fedcba9876543210";

function withVariant(): BulletResult {
  return {
    profile_version: NEXT_VERSION,
    bullet: {
      ...bullet,
      variants: [...bullet.variants, { id: "v2", text: NEW_TEXT, approved: true, approved_by: "user", violations: [] }],
    },
  };
}

const withProject: BankChange = {
  ...bank,
  profile_version: NEXT_VERSION,
  created_id: "proj.tracker",
  skills: bank.skills,
  entries: [
    ...bank.entries,
    {
      id: "proj.tracker",
      kind: "project",
      title: "Tracker",
      org: null,
      location: null,
      url: "https://example.com",
      tech: ["Python", "Redis"],
      dates: { start: "2026-01", end: "present" },
      dates_text: null,
      bullets: [{ ...bullet, id: "b.tracker.1", text: "Built a Redis cache." }],
    },
  ],
};

describe("EntryBank helpers", () => {
  it("splits bullets and lists", () => {
    expect(splitBullets("- one\n\n• two\n  * three  ")).toEqual(["one", "two", "three"]);
    expect(splitList(" Python, ,React ")).toEqual(["Python", "React"]);
    expect(formatDates({ start: "2024-05", end: "present" })).toBe("May 2024 – Present");
  });
});

describe("EntryBank", () => {
  it("shows entries with their details", async () => {
    mockApi({ "GET /api/profile/bullets": { body: bank } });
    render(<EntryBank aiAvailable={false} />);
    const entry = await screen.findByRole("article", { name: "Engineer" });
    expect(within(entry).getByText("Acme")).toBeInTheDocument();
    expect(within(entry).getByText("May 2024 – Present")).toBeInTheDocument();
    expect(within(entry).getByText("1 bullet")).toBeInTheDocument();
  });

  it("edits a bullet's wordings in place", async () => {
    const calls = mockApi({
      "GET /api/profile/bullets": { body: bank },
      "POST /api/profile/bullets/b.acme.1/variants/check": {
        body: { ok: true, text: NEW_TEXT, error: null, violations: [] },
      },
      "POST /api/profile/bullets/b.acme.1/variants": { status: 201, body: { ...withVariant(), variant_id: "v2" } },
    });
    const user = userEvent.setup();
    render(<EntryBank aiAvailable={false} />);
    await user.click(await screen.findByRole("button", { name: "Edit Engineer" }));
    await user.click(screen.getByRole("button", { name: "Other wordings" }));
    await user.type(screen.getByLabelText("New wording for b.acme.1"), NEW_TEXT);
    expect(await screen.findByText("Passes fact-check")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Add wording" }));
    expect(await screen.findByText("Approved by user")).toBeInTheDocument();
    const add = calls.find((c) => c.path.endsWith("/variants") && c.method === "POST");
    expect(add?.body).toEqual({ text: NEW_TEXT, profile_version: VERSION });
  });

  it("says how to fix a wording that fails the fact-check", async () => {
    mockApi({
      "GET /api/profile/bullets": { body: bank },
      "POST /api/profile/bullets/b.acme.1/variants/check": {
        body: {
          ok: false,
          text: NEW_TEXT,
          error: null,
          violations: [{ kind: "tech", value: "Kubernetes", message: "mentions Kubernetes, which this bullet does not claim" }],
        },
      },
    });
    const user = userEvent.setup();
    render(<EntryBank aiAvailable={false} />);
    await user.click(await screen.findByRole("button", { name: "Edit Engineer" }));
    await user.click(screen.getByRole("button", { name: "Other wordings" }));
    await user.type(screen.getByLabelText("New wording for b.acme.1"), NEW_TEXT);
    expect(await screen.findByText(/mentions Kubernetes/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add wording" })).toBeDisabled();
    expect(screen.getByText(/Add wording stays off until then/)).toBeInTheDocument();
  });

  it("sets and clears a bullet's default wording", async () => {
    const withDefault = (preferred: string | null): BulletResult => ({
      profile_version: NEXT_VERSION,
      bullet: { ...withVariant().bullet, preferred },
    });
    const withTwo = { ...bank, entries: [{ ...bank.entries[0]!, bullets: [withVariant().bullet] }] };
    const calls = mockApi({
      "GET /api/profile/bullets": { body: withTwo },
      "POST /api/profile/bullets/b.acme.1/preferred": (body) =>
        ({ body: withDefault((body as { variant_id: string | null }).variant_id) }),
    });
    const user = userEvent.setup();
    render(<EntryBank aiAvailable={false} />);
    await user.click(await screen.findByRole("button", { name: "Edit Engineer" }));
    await user.click(screen.getByRole("button", { name: "Other wordings (1)" }));
    const select = screen.getByRole("combobox", { name: "Default wording for bullet 1" });
    expect(select).toHaveAttribute("data-value", "");

    await pickOption(user, select, "Other wording 1");
    await waitFor(() => expect(select).toHaveAttribute("data-value", "v2"));
    expect(screen.getByText("Default: other wording 1")).toBeInTheDocument();
    const posts = calls.filter((c) => c.path.endsWith("/preferred"));
    expect(posts.at(-1)?.body).toEqual({ variant_id: "v2", profile_version: VERSION });

    await pickOption(user, select, "Best match for each posting");
    await waitFor(() => expect(select).toHaveAttribute("data-value", ""));
    expect(screen.queryByText(/^Default:/)).not.toBeInTheDocument();
    expect(calls.filter((c) => c.path.endsWith("/preferred")).at(-1)?.body).toEqual({
      variant_id: null,
      profile_version: NEXT_VERSION,
    });
  });

  it("adds a project with bullets", async () => {
    const onChanged = vi.fn();
    const calls = mockApi({
      "GET /api/profile/bullets": { body: bank },
      "POST /api/profile/entries/projects": { status: 201, body: withProject },
    });
    const user = userEvent.setup();
    render(<EntryBank aiAvailable={false} onChanged={onChanged} />);
    await user.click(await screen.findByRole("button", { name: "+ Add project" }));
    const form = screen.getByRole("form", { name: "New project" });
    await user.type(within(form).getByLabelText("Project name"), "Tracker");
    await user.type(within(form).getByLabelText("Technologies (comma separated)"), "Python, Redis");
    await user.type(within(form).getByLabelText(/^Start/), "2026-01");
    await user.click(within(form).getByLabelText("Still ongoing"));
    await user.type(within(form).getByLabelText("Bullets (one per line)"), "- Built a Redis cache.");
    await user.click(within(form).getByRole("button", { name: "Add project" }));

    expect(await screen.findByRole("article", { name: "Tracker" })).toBeInTheDocument();
    const post = calls.find((c) => c.path === "/api/profile/entries/projects");
    expect(post?.body).toEqual({
      name: "Tracker",
      url: null,
      tech: ["Python", "Redis"],
      start: "2026-01",
      end: "present",
      dates_text: null,
      bullets: ["Built a Redis cache."],
      profile_version: VERSION,
    });
    expect(onChanged).toHaveBeenCalled();
  });

  it("adds a bullet and removes an entry after confirming", async () => {
    const afterBullet: BankChange = {
      ...bank,
      profile_version: NEXT_VERSION,
      created_id: "b.acme.2",
      skills: bank.skills,
      entries: [{ ...bank.entries[0]!, bullets: [bullet, { ...bullet, id: "b.acme.2", text: "Wrote tests." }] }],
    };
    const calls = mockApi({
      "GET /api/profile/bullets": { body: bank },
      "POST /api/profile/entries/exp.acme/bullets": { status: 201, body: afterBullet },
      "POST /api/profile/entries/exp.acme/remove": { body: { ...bank, profile_version: "1111111111111111", entries: [], skills: [] } },
    });
    const user = userEvent.setup();
    render(<EntryBank aiAvailable={false} />);
    await user.click(await screen.findByRole("button", { name: "Edit Engineer" }));
    await user.type(screen.getByLabelText("New bullet for Engineer"), "Wrote tests.");
    await user.click(screen.getByRole("button", { name: "+ Add bullet" }));
    expect(await screen.findByText("2 bullets")).toBeInTheDocument();
    expect(calls.find((c) => c.path.endsWith("/bullets") && c.method === "POST")?.body).toEqual({
      text: "Wrote tests.",
      profile_version: VERSION,
    });

    await user.click(screen.getByRole("button", { name: "Delete experience" }));
    await user.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(screen.queryByRole("article", { name: "Engineer" })).not.toBeInTheDocument());
    expect(calls.find((c) => c.path.endsWith("/remove"))?.body).toEqual({ profile_version: NEXT_VERSION });
  });

  it("reloads on a conflict and says so", async () => {
    mockApi({
      "GET /api/profile/bullets": { body: bank },
      "POST /api/profile/entries/exp.acme/bullets": { status: 409, body: { detail: "stale" } },
    });
    const user = userEvent.setup();
    render(<EntryBank aiAvailable={false} />);
    await user.click(await screen.findByRole("button", { name: "Edit Engineer" }));
    await user.type(screen.getByLabelText("New bullet for Engineer"), "Wrote tests.");
    await user.click(screen.getByRole("button", { name: "+ Add bullet" }));
    expect(await screen.findByText(/changed elsewhere and has been reloaded/)).toBeInTheDocument();
  });

  it("shows one Edit per entry and no per-bullet controls until editing", async () => {
    mockApi({ "GET /api/profile/bullets": { body: bank } });
    render(<EntryBank aiAvailable={false} />);
    const entry = await screen.findByRole("article", { name: "Engineer" });
    expect(within(entry).getAllByRole("button")).toHaveLength(1);
    expect(within(entry).getByRole("button", { name: "Edit Engineer" })).toBeInTheDocument();
  });

  it("saves an entry's details without its bullets", async () => {
    const renamed: BankChange = { ...bank, profile_version: NEXT_VERSION, entries: [{ ...bank.entries[0]!, title: "Lead" }] };
    const calls = mockApi({
      "GET /api/profile/bullets": { body: bank },
      "PUT /api/profile/entries/experience/exp.acme": { body: renamed },
    });
    const user = userEvent.setup();
    render(<EntryBank aiAvailable={false} />);
    await user.click(await screen.findByRole("button", { name: "Edit Engineer" }));
    const details = screen.getByRole("form", { name: "Details of Engineer" });
    const title = within(details).getByLabelText("Job title");
    await user.clear(title);
    await user.type(title, "Lead");
    await user.click(within(details).getByRole("button", { name: "Save details" }));
    expect(await screen.findByRole("article", { name: "Lead" })).toBeInTheDocument();
    expect(calls.find((c) => c.method === "PUT")?.body).toEqual({
      title: "Lead",
      company: "Acme",
      location: "Toronto, ON",
      start: "2024-05",
      end: "present",
      dates_text: null,
      profile_version: VERSION,
    });
  });

  it("saves unsaved details when Done is clicked, and only closes when nothing changed", async () => {
    const renamed: BankChange = { ...bank, profile_version: NEXT_VERSION, entries: [{ ...bank.entries[0]!, title: "Lead" }] };
    const calls = mockApi({
      "GET /api/profile/bullets": { body: bank },
      "PUT /api/profile/entries/experience/exp.acme": { body: renamed },
    });
    const user = userEvent.setup();
    render(<EntryBank aiAvailable={false} />);
    await user.click(await screen.findByRole("button", { name: "Edit Engineer" }));
    await user.click(screen.getByRole("button", { name: "Done editing Engineer" }));
    expect(screen.getByRole("button", { name: "Edit Engineer" })).toBeInTheDocument();
    expect(calls.some((c) => c.method === "PUT")).toBe(false);

    await user.click(screen.getByRole("button", { name: "Edit Engineer" }));
    const title = within(screen.getByRole("form", { name: "Details of Engineer" })).getByLabelText("Job title");
    await user.clear(title);
    await user.type(title, "Lead");
    await user.click(screen.getByRole("button", { name: "Done editing Engineer" }));
    expect(await screen.findByRole("button", { name: "Edit Lead" })).toBeInTheDocument();
    expect(calls.find((c) => c.method === "PUT")?.body).toMatchObject({ title: "Lead" });
  });

  it("rewrites a bullet's text and deletes a bullet after confirming", async () => {
    const edited: BankChange = {
      ...bank,
      profile_version: NEXT_VERSION,
      entries: [{ ...bank.entries[0]!, bullets: [{ ...bullet, text: "Shipped it." }] }],
    };
    const calls = mockApi({
      "GET /api/profile/bullets": { body: bank },
      "PUT /api/profile/bullets/b.acme.1/text": { body: edited },
      "POST /api/profile/bullets/b.acme.1/remove": { body: { ...edited, entries: [{ ...bank.entries[0]!, bullets: [] }] } },
    });
    const user = userEvent.setup();
    render(<EntryBank aiAvailable={false} />);
    await user.click(await screen.findByRole("button", { name: "Edit Engineer" }));
    const text = screen.getByLabelText("Text of bullet 1");
    await user.clear(text);
    await user.type(text, "Shipped it.");
    await user.click(screen.getByRole("button", { name: "Save text" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Save text" })).not.toBeInTheDocument());
    expect(calls.find((c) => c.method === "PUT")?.body).toEqual({ text: "Shipped it.", profile_version: VERSION });

    await user.click(screen.getByRole("button", { name: "Delete bullet 1" }));
    await user.click(screen.getByRole("button", { name: "Delete" }));
    expect(await screen.findByText("No bullets yet.")).toBeInTheDocument();
    expect(calls.find((c) => c.path.endsWith("/b.acme.1/remove"))?.body).toEqual({ profile_version: NEXT_VERSION });
  });
});
