import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type { BulletResult } from "../api/types";
import { bank, bullet, VERSION } from "../test/fixtures";
import { mockApi } from "../test/mockApi";
import { WordingsPage } from "./WordingsPage";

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

describe("WordingsPage", () => {
  it("asks for an import when there is no profile", async () => {
    mockApi({ "GET /api/profile/bullets": { status: 404, body: { detail: "no profile has been imported" } } });
    render(<WordingsPage aiAvailable={false} />);
    expect(await screen.findByText(/Import your resume on the Profile tab/)).toBeInTheDocument();
  });

  it("checks a wording as you type, then adds it", async () => {
    const calls = mockApi({
      "GET /api/profile/bullets": { body: bank },
      "POST /api/profile/bullets/b.acme.1/variants/check": {
        body: { ok: true, text: NEW_TEXT, error: null, violations: [] },
      },
      "POST /api/profile/bullets/b.acme.1/variants": { status: 201, body: { ...withVariant(), variant_id: "v2" } },
    });
    const user = userEvent.setup();
    render(<WordingsPage aiAvailable={false} />);
    await user.click(await screen.findByRole("button", { name: "Edit wordings" }));
    expect(screen.getByText(/AI suggestions are off/)).toBeInTheDocument();

    await user.type(screen.getByLabelText("New wording for b.acme.1"), NEW_TEXT);
    expect(await screen.findByText("Passes fact-check")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Add wording" }));

    expect(await screen.findByText("Approved by user")).toBeInTheDocument();
    expect(screen.getByText("2 wordings")).toBeInTheDocument();
    const add = calls.find((c) => c.path.endsWith("/variants") && c.method === "POST");
    expect(add?.body).toEqual({ text: NEW_TEXT, profile_version: VERSION });
  });

  it("shows fact-check problems and blocks saving", async () => {
    mockApi({
      "GET /api/profile/bullets": { body: bank },
      "POST /api/profile/bullets/b.acme.1/variants/check": {
        body: {
          ok: false,
          text: "x",
          error: null,
          violations: [{ kind: "tech", value: "Redis", message: "mentions Redis, which this bullet does not claim" }],
        },
      },
    });
    const user = userEvent.setup();
    render(<WordingsPage aiAvailable={false} />);
    await user.click(await screen.findByRole("button", { name: "Edit wordings" }));
    await user.type(screen.getByLabelText("New wording for b.acme.1"), "Used Redis");
    expect(await screen.findByText(/mentions Redis/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add wording" })).toBeDisabled();
  });

  it("shows the server's refusal when saving", async () => {
    mockApi({
      "GET /api/profile/bullets": { body: bank },
      "POST /api/profile/bullets/b.acme.1/variants/check": { body: { ok: true, text: "x", error: null, violations: [] } },
      "POST /api/profile/bullets/b.acme.1/variants": {
        status: 422,
        body: {
          detail: {
            message: "the wording states facts this bullet does not claim",
            violations: [{ kind: "metric", value: "50%", message: "states '50%'" }],
          },
        },
      },
    });
    const user = userEvent.setup();
    render(<WordingsPage aiAvailable={false} />);
    await user.click(await screen.findByRole("button", { name: "Edit wordings" }));
    await user.type(screen.getByLabelText("New wording for b.acme.1"), "Cut time by half");
    await screen.findByText("Passes fact-check");
    await user.click(screen.getByRole("button", { name: "Add wording" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("does not claim");
    expect(screen.getByText("states '50%'")).toBeInTheDocument();
  });

  it("removes a wording and retires a bullet", async () => {
    const calls = mockApi({
      "GET /api/profile/bullets": {
        body: { ...bank, entries: [{ ...bank.entries[0]!, bullets: [withVariant().bullet] }] },
      },
      "POST /api/profile/bullets/b.acme.1/variants/v2/remove": { body: { profile_version: NEXT_VERSION, bullet } },
      "POST /api/profile/bullets/b.acme.1/retire": {
        body: { profile_version: VERSION, bullet: { ...bullet, retired: true } },
      },
    });
    const user = userEvent.setup();
    render(<WordingsPage aiAvailable={false} />);
    await user.click(await screen.findByRole("button", { name: "Edit wordings" }));
    await user.click(screen.getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(screen.getByText("1 wording")).toBeInTheDocument());
    await user.click(screen.getByRole("button", { name: "Retire bullet" }));
    expect(await screen.findByText("Retired")).toBeInTheDocument();
    const retire = calls.find((c) => c.path.endsWith("/retire"));
    expect(retire?.body).toEqual({ retired: true, profile_version: NEXT_VERSION });
  });

  it("reloads after a conflict and explains why", async () => {
    let loads = 0;
    mockApi({
      "GET /api/profile/bullets": () => {
        loads += 1;
        return { body: bank };
      },
      "POST /api/profile/bullets/b.acme.1/retire": { status: 409, body: { detail: "the profile changed" } },
    });
    const user = userEvent.setup();
    render(<WordingsPage aiAvailable={false} />);
    await user.click(await screen.findByRole("button", { name: "Edit wordings" }));
    await user.click(screen.getByRole("button", { name: "Retire bullet" }));
    expect(await screen.findByText(/changed elsewhere and has been reloaded/)).toBeInTheDocument();
    expect(loads).toBe(2);
  });
});
