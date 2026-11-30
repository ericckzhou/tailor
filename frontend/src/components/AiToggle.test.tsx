import { render, screen } from "@testing-library/react";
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

describe("AiToggle", () => {
  it("switches to the local model and shows its name", async () => {
    const calls = mockApi({ "PUT /api/rewrite/provider": { body: LOCAL } });
    render(<Harness initial={CLAUDE} />);
    expect(screen.getByText("claude-x")).toBeInTheDocument();
    expect(screen.getByTestId("name")).toHaveTextContent("Claude");

    await userEvent.setup().click(screen.getByRole("button", { name: "Local" }));

    expect(await screen.findByText("llama3.1:8b")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Local" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Claude" })).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByTestId("name")).toHaveTextContent("Your local model");
    expect(calls.at(-1)).toMatchObject({ method: "PUT", body: { provider: "local" } });
    expect(calls.at(-1)?.headers).toMatchObject({ "X-Tailor-Client": "ui" });
  });

  it("does not call the server when the active option is clicked", async () => {
    const calls = mockApi({});
    render(<Harness initial={CLAUDE} />);
    await userEvent.setup().click(screen.getByRole("button", { name: "Claude" }));
    expect(calls).toHaveLength(0);
  });

  it("explains why an option cannot be used and keeps the current one", async () => {
    mockApi({
      "PUT /api/rewrite/provider": { status: 503, body: { detail: "no local model answered at http://127.0.0.1:11434/v1" } },
    });
    render(<Harness initial={CLAUDE} />);
    const user = userEvent.setup();
    expect(screen.getByRole("button", { name: "Local" })).toHaveAttribute("title", expect.stringMatching(/not running/));

    await user.click(screen.getByRole("button", { name: "Local" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("no local model answered");
    expect(screen.getByRole("button", { name: "Claude" })).toHaveAttribute("aria-pressed", "true");
    await user.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("shows both options as off when no status has loaded", () => {
    mockApi({});
    render(<AiToggle status={AI_OFF} onChange={() => {}} />);
    expect(screen.getByText("AI off")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Claude" })).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("button", { name: "Local" })).toHaveAttribute("aria-pressed", "false");
  });

  it("names the chosen AI for copy", () => {
    expect(aiName(CLAUDE)).toBe("Claude");
    expect(aiName(LOCAL)).toBe("your local model");
    expect(aiName(AI_OFF, true)).toBe("Claude");
  });
});
