import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type { AnswersResponse } from "../api/types";
import { mockApi } from "../test/mockApi";
import { ApplicationAnswers, cleanBank, groupFields } from "./ApplicationAnswers";
import { repeatedCountries } from "./WorkRights";

const FIELDS = [
  { key: "first_name", group: "Contact", label: "First name", description: "" },
  { key: "email", group: "Contact", label: "Email", description: "" },
  { key: "work_authorization", group: "Work", label: "Authorized to work?", description: "" },
  { key: "needs_sponsorship", group: "Work", label: "Needs visa sponsorship?", description: "" },
  { key: "willing_to_relocate", group: "Work", label: "Willing to relocate?", description: "" },
  { key: "gender", group: "Voluntary self-identification", label: "Gender", description: "" },
];

function answers(overrides: Partial<AnswersResponse> = {}): AnswersResponse {
  return {
    fields: FIELDS,
    answers: {},
    custom: [],
    work_rights: [],
    from_resume: { email: "alex@example.com" },
    ...overrides,
  };
}

function saving(initial: AnswersResponse) {
  return mockApi({
    "GET /api/answers": { body: initial },
    "PUT /api/answers": (body) => ({ body: answers(body as Partial<AnswersResponse>) }),
  });
}

async function choose(user: ReturnType<typeof userEvent.setup>, name: string, option: string) {
  await user.click(screen.getByRole("combobox", { name }));
  await user.click(screen.getByRole("option", { name: option }));
}

describe("ApplicationAnswers helpers", () => {
  it("groups fields in the order given", () => {
    expect(groupFields(FIELDS).map(([group, fields]) => [group, fields.length])).toEqual([
      ["Contact", 2],
      ["Work", 3],
      ["Voluntary self-identification", 1],
    ]);
  });

  it("drops blank answers, questions and countries, and keeps the anywhere-else answers", () => {
    expect(
      cleanBank(
        { email: "a@b.c", phone: "  ", work_authorization: "No" },
        [
          { question: "Why?", answer: "Because" },
          { question: " ", answer: "orphan" },
        ],
        [
          { country: " Canada ", authorized: "Yes", sponsorship: "No" },
          { country: "", authorized: "Yes", sponsorship: "" },
        ],
        { authorized: "", sponsorship: "Yes" },
      ),
    ).toEqual({
      answers: { email: "a@b.c", needs_sponsorship: "Yes" },
      custom: [{ question: "Why?", answer: "Because" }],
      work_rights: [{ country: "Canada", authorized: "Yes", sponsorship: "No" }],
    });
  });

  it("finds a country listed twice", () => {
    const row = (country: string) => ({ country, authorized: "" as const, sponsorship: "" as const });
    expect(repeatedCountries([row("Canada"), row("canada."), row("USA")])).toEqual(["canada."]);
    expect(repeatedCountries([row("Canada"), row(" ")])).toEqual([]);
  });
});

describe("ApplicationAnswers", () => {
  it("opens a dialog, shows resume fallbacks and saves answers and own questions", async () => {
    const calls = saving(answers());
    const user = userEvent.setup();
    render(<ApplicationAnswers />);

    await user.click(await screen.findByRole("button", { name: "Application answers" }));
    const dialog = screen.getByRole("dialog", { name: "Application answers" });
    expect(within(dialog).getByRole("textbox", { name: "Email" })).toHaveAttribute(
      "placeholder",
      "alex@example.com (from your resume)",
    );
    expect(screen.getByRole("textbox", { name: "Gender" })).toHaveAttribute("placeholder", "e.g. Decline to self-identify");
    // Work questions live in the per-country table, not the plain grid.
    expect(screen.queryByRole("combobox", { name: "Needs visa sponsorship?" })).not.toBeInTheDocument();

    await user.type(screen.getByRole("textbox", { name: "First name" }), "Alex");
    await choose(user, "Willing to relocate?", "Yes");

    await user.click(screen.getByRole("button", { name: "Add a question" }));
    const own = screen.getByRole("group", { name: "Your own questions" });
    await user.type(within(own).getByRole("textbox", { name: "Question" }), "Why us?");
    await user.type(within(own).getByRole("textbox", { name: "Answer" }), "The mission.");

    await user.click(screen.getByRole("button", { name: "Save answers" }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === "PUT")?.body).toEqual({
        answers: { first_name: "Alex", willing_to_relocate: "Yes" },
        custom: [{ question: "Why us?", answer: "The mission." }],
        work_rights: [],
      }),
    );
    expect(await screen.findByText("Saved.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Done" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Application answers (3)" })).toBeInTheDocument();
  });

  it("saves work authorization per country and for anywhere else", async () => {
    const calls = saving(answers({ answers: { needs_sponsorship: "Yes" } }));
    const user = userEvent.setup();
    render(<ApplicationAnswers />);

    await user.click(await screen.findByRole("button", { name: "Application answers (1)" }));
    expect(screen.getByRole("combobox", { name: "Needs visa sponsorship anywhere else?" })).toHaveTextContent("Yes");

    await user.click(screen.getByRole("button", { name: "Add a country" }));
    await user.type(screen.getByRole("cell", { name: "Country 1" }), "Canada");
    await choose(user, "Authorized to work in Canada?", "Yes");
    await choose(user, "Needs visa sponsorship in Canada?", "No");
    await choose(user, "Authorized to work anywhere else?", "No");

    await user.click(screen.getByRole("button", { name: "Save answers" }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === "PUT")?.body).toEqual({
        answers: { work_authorization: "No", needs_sponsorship: "Yes" },
        custom: [],
        work_rights: [{ country: "Canada", authorized: "Yes", sponsorship: "No" }],
      }),
    );
  });

  it("won't save a country listed twice", async () => {
    saving(answers({ work_rights: [{ country: "Canada", authorized: "Yes", sponsorship: "No" }] }));
    const user = userEvent.setup();
    render(<ApplicationAnswers />);
    await user.click(await screen.findByRole("button", { name: "Application answers (1)" }));
    await user.click(screen.getByRole("button", { name: "Add a country" }));
    await user.type(screen.getByRole("cell", { name: "Country 2" }), "canada");
    expect(screen.getByText("canada is listed twice under work authorization.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save answers" })).toBeDisabled();
  });

  it("asks before closing with unsaved changes and deletes an own question", async () => {
    const calls = saving(answers({ answers: { email: "x@y.z" }, custom: [{ question: "Why?", answer: "So." }] }));
    const user = userEvent.setup();
    render(<ApplicationAnswers />);

    await user.click(await screen.findByRole("button", { name: "Application answers (2)" }));
    await user.click(screen.getByRole("button", { name: "Delete question 1" }));
    await user.keyboard("{Escape}");
    expect(screen.getByText("Close without saving your changes?")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Keep editing" }));

    await user.click(screen.getByRole("button", { name: "Save answers" }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === "PUT")?.body).toEqual({ answers: { email: "x@y.z" }, custom: [], work_rights: [] }),
    );
  });

  it("discards unsaved changes when asked", async () => {
    const calls = saving(answers());
    const user = userEvent.setup();
    render(<ApplicationAnswers />);
    await user.click(await screen.findByRole("button", { name: "Application answers" }));
    await user.type(screen.getByRole("textbox", { name: "First name" }), "Alex");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await user.click(screen.getByRole("button", { name: "Discard changes" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(calls.some((c) => c.method === "PUT")).toBe(false);
  });

  it("shows a save failure", async () => {
    mockApi({
      "GET /api/answers": { body: answers() },
      "PUT /api/answers": { status: 422, body: { detail: "answers: too long" } },
    });
    const user = userEvent.setup();
    render(<ApplicationAnswers />);
    await user.click(await screen.findByRole("button", { name: "Application answers" }));
    await user.click(screen.getByRole("button", { name: "Save answers" }));
    expect(await screen.findByText("answers: too long")).toBeInTheDocument();
  });
});
