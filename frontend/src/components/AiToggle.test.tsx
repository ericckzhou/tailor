import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import type { RewriteStatus } from "../api/types";
import { mockApi } from "../test/mockApi";
import { AiContext, AI_OFF, aiName, useAiName } from "./aiContext";
import { AiToggle } from "./AiToggle";

const providers = (localUp: boolean) => [
  { id: "claude" as const, label: "Claude", available: true, model: "claude-x" },
  { id: "local" as const, label: "Local", available: localUp, model: localUp ? "llama3.1:8b" : null },
];
const CLAUDE: RewriteStatus = { available: true, model: "claude-x", provider: "claude", providers: providers(false) };
const LOCAL: RewriteStatus = { available: true, model: "llama3.1:8b", provider: "local", providers: providers(true) };

function Name() {
  return <span data-testid="name">{useAiName(true)}</span>;
}

function Harness({ initial }: { initial: RewriteStatus }) {
  const [status, setStatus] = useState(initial);
  return (
    <AiContext.Provider value={status}>
      <AiToggle status={status} onChange={setStatus} />
      <Name />
    </AiContext.Provider>
  );
}

const trigger = () => screen.getByRole("button", { name: /^AI for rewording/ });

async function openMenu(user = userEvent.setup()) {
  await user.click(trigger());
  return user;
}

const withModels = (override: string | null): RewriteStatus => ({
  available: true,
  model: override ?? "Claude Code (default model)",
  provider: "claude",
  providers: [
    {
      id: "claude",
      label: "Claude",
      available: true,
      model: override ?? "Claude Code (default model)",
      models: ["claude-opus-5-5", "claude-haiku-5-5"],
      default_model: "Claude Code (default model)",
      model_override: override,
    },
    providers(false)[1]!,
  ],
});

describe("AiToggle", () => {
  it("names the active AI and model on the button", () => {
    mockApi({});
    render(<Harness initial={withModels("claude-haiku-5-5")} />);
    expect(trigger()).toHaveAccessibleName("AI for rewording: Claude, claude-haiku-5-5");
    expect(trigger()).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });

  it("lists each AI's models and marks the one in use", async () => {
    mockApi({});
    render(<Harness initial={withModels(null)} />);
    await openMenu();
    const claude = within(screen.getByRole("group", { name: "Claude" }));
    expect(claude.getByRole("option", { name: "Default (Claude Code (default model))" })).toHaveAttribute("aria-selected", "true");
    expect(claude.getByRole("option", { name: "claude-opus-5-5" })).toHaveAttribute("aria-selected", "false");
    const local = within(screen.getByRole("group", { name: "Local" }));
    expect(local.getByRole("option", { name: "Not available" })).toHaveAttribute("title", expect.stringMatching(/not running/i));
  });

  it("picks a Claude model, then goes back to the default", async () => {
    const calls = mockApi({ "PUT /api/rewrite/model": { body: withModels("claude-opus-5-5") } });
    render(<Harness initial={withModels(null)} />);
    const user = await openMenu();
    await user.click(screen.getByRole("option", { name: "claude-opus-5-5" }));
    expect(calls.at(-1)).toMatchObject({ method: "PUT", body: { provider: "claude", model: "claude-opus-5-5" } });
    expect(await screen.findByRole("button", { name: "AI for rewording: Claude, claude-opus-5-5" })).toBeInTheDocument();
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();

    mockApi({ "PUT /api/rewrite/model": { body: withModels(null) } });
    await openMenu(user);
    await user.click(screen.getByRole("option", { name: /^Default/ }));
    expect(await screen.findByRole("button", { name: "AI for rewording: Claude, default" })).toBeInTheDocument();
  });

  it("switches to the local model", async () => {
    const calls = mockApi({ "PUT /api/rewrite/provider": { body: LOCAL } });
    render(<Harness initial={CLAUDE} />);
    expect(screen.getByTestId("name")).toHaveTextContent("Claude");
    const user = await openMenu();
    await user.click(within(screen.getByRole("group", { name: "Local" })).getByRole("option"));
    expect(await screen.findByRole("button", { name: "AI for rewording: Local, default" })).toBeInTheDocument();
    expect(screen.getByTestId("name")).toHaveTextContent("Your local model");
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ method: "PUT", body: { provider: "local" } });
    expect(calls[0]?.headers).toMatchObject({ "X-Tailor-Client": "ui" });
  });

  it("does not call the server when the current choice is picked", async () => {
    const calls = mockApi({});
    render(<Harness initial={CLAUDE} />);
    const user = await openMenu();
    await user.click(screen.getByRole("option", { name: /^Default/ }));
    expect(calls).toHaveLength(0);
  });

  it("explains why an AI cannot be used and keeps the current one", async () => {
    mockApi({
      "PUT /api/rewrite/provider": { status: 503, body: { detail: "no local model answered at http://127.0.0.1:11434/v1" } },
    });
    render(<Harness initial={CLAUDE} />);
    const user = await openMenu();
    await user.click(screen.getByRole("option", { name: "Not available" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("no local model answered");
    expect(trigger()).toHaveAccessibleName("AI for rewording: Claude, default");
    await user.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("closes on Escape and on a click outside, and moves with the arrow keys", async () => {
    mockApi({});
    render(<Harness initial={withModels(null)} />);
    const user = await openMenu();
    expect(screen.getByRole("option", { name: /^Default/ })).toHaveFocus();
    await user.keyboard("{ArrowDown}");
    expect(screen.getByRole("option", { name: "claude-opus-5-5" })).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    await openMenu(user);
    await user.click(screen.getByTestId("name"));
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });

  it("shows AI off when no status has loaded", () => {
    mockApi({});
    render(<AiToggle status={AI_OFF} onChange={() => {}} />);
    expect(trigger()).toHaveAccessibleName("AI for rewording: AI off");
  });

  it("names the chosen AI for copy", () => {
    expect(aiName(CLAUDE)).toBe("Claude");
    expect(aiName(LOCAL)).toBe("your local model");
    expect(aiName(AI_OFF, true)).toBe("Claude");
  });
});
