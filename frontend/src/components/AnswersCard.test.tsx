import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type { AnswersResponse } from "../api/types";
import { mockApi } from "../test/mockApi";
import { AnswersCard, cleanBank, groupFields } from "./AnswersCard";

const FIELDS = [
  { key: "first_name", group: "Contact", label: "First name", description: "" },
  { key: "email", group: "Contact", label: "Email", description: "" },
  { key: "needs_sponsorship", group: "Work", label: "Needs visa sponsorship?", description: "" },
  { key: "gender", group: "Voluntary self-identification", label: "Gender", description: "" },
];

function answers(overrides: Partial<AnswersResponse> = {}): AnswersResponse {
  return { fields: FIELDS, answers: {}, custom: [], from_resume: { email: "alex@example.com" }, ...overrides };
}

describe("AnswersCard helpers", () => {
  it("groups fields in the order given", () => {
    expect(groupFields(FIELDS).map(([group, fields]) => [group, fields.length])).toEqual([
      ["Contact", 2],
      ["Work", 1],
      ["Voluntary self-identification", 1],
    ]);
  });

  it("drops blank answers and questions", () => {
    expect(
      cleanBank({ email: "a@b.c", phone: "  " }, [
        { question: "Why?", answer: "Because" },
        { question: " ", answer: "orphan" },
      ]),
    ).toEqual({ answers: { email: "a@b.c" }, custom: [{ question: "Why?", answer: "Because" }] });
  });
});

describe("AnswersCard", () => {
  it("opens folded, shows resume fallbacks and saves answers and own questions", async () => {
    const calls = mockApi({
      "GET /api/answers": { body: answers() },
      "PUT /api/answers": (body) => ({ body: answers(body as Partial<AnswersResponse>) }),
    });
    const user = userEvent.setup();
    render(<AnswersCard />);

    await user.click(await screen.findByRole("button", { name: "Add answers" }));
    expect(screen.getByRole("textbox", { name: "Email" })).toHaveAttribute("placeholder", "alex@example.com (from your resume)");
    expect(screen.getByRole("textbox", { name: "Gender" })).toHaveAttribute("placeholder", "e.g. Decline to self-identify");

    await user.type(screen.getByRole("textbox", { name: "First name" }), "Alex");
    await user.click(screen.getByRole("combobox", { name: "Needs visa sponsorship?" }));
    await user.click(screen.getByRole("option", { name: "No" }));

    await user.click(screen.getByRole("button", { name: "Add a question" }));
    const own = screen.getByRole("group", { name: "Your own questions" });
    await user.type(within(own).getByRole("textbox", { name: "Question" }), "Why us?");
    await user.type(within(own).getByRole("textbox", { name: "Answer" }), "The mission.");

    await user.click(screen.getByRole("button", { name: "Save answers" }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === "PUT")?.body).toEqual({
        answers: { first_name: "Alex", needs_sponsorship: "No" },
        custom: [{ question: "Why us?", answer: "The mission." }],
      }),
    );
    expect(await screen.findByText("Saved.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Hide" })).toBeInTheDocument();
  });

  it("counts saved answers and deletes an own question", async () => {
    const calls = mockApi({
      "GET /api/answers": { body: answers({ answers: { email: "x@y.z" }, custom: [{ question: "Why?", answer: "So." }] }) },
      "PUT /api/answers": (body) => ({ body: answers(body as Partial<AnswersResponse>) }),
    });
    const user = userEvent.setup();
    render(<AnswersCard />);

    await user.click(await screen.findByRole("button", { name: "Edit 2 saved answers" }));
    await user.click(screen.getByRole("button", { name: "Delete question 1" }));
    await user.click(screen.getByRole("button", { name: "Save answers" }));
    await waitFor(() => expect(calls.find((c) => c.method === "PUT")?.body).toEqual({ answers: { email: "x@y.z" }, custom: [] }));
  });

  it("shows a save failure", async () => {
    mockApi({
      "GET /api/answers": { body: answers() },
      "PUT /api/answers": { status: 422, body: { detail: "answers: too long" } },
    });
    const user = userEvent.setup();
    render(<AnswersCard />);
    await user.click(await screen.findByRole("button", { name: "Add answers" }));
    await user.click(screen.getByRole("button", { name: "Save answers" }));
    expect(await screen.findByText("answers: too long")).toBeInTheDocument();
  });
});
