import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { BankChange } from "../api/types";
import { bank, VERSION } from "../test/fixtures";
import { mockApi } from "../test/mockApi";
import { EntryBank } from "./EntryBank";
import { draftsToInput } from "./SkillsSection";

const NEXT_VERSION = "fedcba9876543210";

describe("draftsToInput", () => {
  it("splits skills and keeps ids", () => {
    expect(draftsToInput([{ key: "a", id: "skill.a", label: " Tools ", text: "Git, , Docker " }])).toEqual([
      { id: "skill.a", label: "Tools", items: ["Git", "Docker"] },
    ]);
  });

  it("refuses unnamed or empty categories", () => {
    expect(draftsToInput([{ key: "a", id: null, label: " ", text: "Go" }])).toEqual({ error: "Category 1 needs a name." });
    expect(draftsToInput([{ key: "a", id: null, label: "Tools", text: " , " }])).toEqual({
      error: "Tools has no skills. Add some or remove the category.",
    });
  });
});

describe("Skills in the bank", () => {
  it("lists every skill category", async () => {
    mockApi({ "GET /api/profile/bullets": { body: bank } });
    render(<EntryBank aiAvailable={false} />);
    const list = await screen.findByRole("list", { name: "Skills" });
    expect(within(list).getByText("Languages")).toBeInTheDocument();
    expect(within(list).getByText("C#")).toBeInTheDocument();
    expect(within(list).getByText("Docker")).toBeInTheDocument();
  });

  it("edits, reorders, removes and adds categories, then saves", async () => {
    const saved: BankChange = {
  ...bank,
      profile_version: NEXT_VERSION,
      entries: bank.entries,
      skills: [
        { id: "skill.languages", label: "Programming", items: ["Python", "Go"] },
        { id: "skill.cloud", label: "Cloud", items: ["AWS"] },
      ],
    };
    const onChanged = vi.fn();
    const calls = mockApi({
      "GET /api/profile/bullets": { body: bank },
      "PUT /api/profile/skills": { body: saved },
    });
    const user = userEvent.setup();
    render(<EntryBank aiAvailable={false} onChanged={onChanged} />);
    await user.click(await screen.findByRole("button", { name: "Edit skills" }));
    const form = screen.getByRole("form", { name: "Edit skills" });

    await user.click(within(form).getByRole("button", { name: "Move Tools up" }));
    await user.click(within(form).getByRole("button", { name: "Remove Tools" }));
    const [name] = within(form).getAllByLabelText("Category");
    await user.clear(name!);
    await user.type(name!, "Programming");
    const [items] = within(form).getAllByLabelText("Skills (comma separated)");
    await user.clear(items!);
    await user.type(items!, "Python, Go");
    await user.click(within(form).getByRole("button", { name: "+ Add category" }));
    await user.type(within(form).getAllByLabelText("Category")[1]!, "Cloud");
    await user.type(within(form).getAllByLabelText("Skills (comma separated)")[1]!, "AWS");
    await user.click(within(form).getByRole("button", { name: "Save skills" }));

    const list = await screen.findByRole("list", { name: "Skills" });
    expect(within(list).getByText("Cloud")).toBeInTheDocument();
    expect(within(list).queryByText("Tools")).not.toBeInTheDocument();
    expect(calls.find((c) => c.method === "PUT")?.body).toEqual({
      profile_version: VERSION,
      categories: [
        { id: "skill.languages", label: "Programming", items: ["Python", "Go"] },
        { id: null, label: "Cloud", items: ["AWS"] },
      ],
    });
    expect(onChanged).toHaveBeenCalled();
  });

  it("shows the server's error and keeps the editor open", async () => {
    mockApi({
      "GET /api/profile/bullets": { body: bank },
      "PUT /api/profile/skills": { status: 422, body: { detail: "Tools lists 'Git' twice" } },
    });
    const user = userEvent.setup();
    render(<EntryBank aiAvailable={false} />);
    await user.click(await screen.findByRole("button", { name: "Edit skills" }));
    await user.click(screen.getByRole("button", { name: "Save skills" }));
    expect(await screen.findByText("Tools lists 'Git' twice")).toBeInTheDocument();
    expect(screen.getByRole("form", { name: "Edit skills" })).toBeInTheDocument();
  });

  it("checks for empty categories before saving", async () => {
    const calls = mockApi({ "GET /api/profile/bullets": { body: bank } });
    const user = userEvent.setup();
    render(<EntryBank aiAvailable={false} />);
    await user.click(await screen.findByRole("button", { name: "Edit skills" }));
    await user.click(screen.getByRole("button", { name: "+ Add category" }));
    await user.click(screen.getByRole("button", { name: "Save skills" }));
    expect(await screen.findByText("Category 3 needs a name.")).toBeInTheDocument();
    expect(calls.some((c) => c.method === "PUT")).toBe(false);
  });
});
