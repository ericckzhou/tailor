import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { mockApi } from "../test/mockApi";
import { SettingsPage } from "../pages/SettingsPage";
import { AgentCard } from "./AgentCard";

describe("AgentCard", () => {
  it("connects the agent and shows the token once", async () => {
    const calls = mockApi({
      "GET /api/agent": { body: { paired: false, paired_at: null } },
      "POST /api/agent/pair": { body: { paired: true, paired_at: "2026-12-16T10:00:00+00:00", token: "tla_secret" } },
    });
    const user = userEvent.setup();
    render(<AgentCard />);

    expect(await screen.findByRole("heading", { name: "Agent" })).toBeInTheDocument();
    expect(screen.getByText("Not connected.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Connect agent" }));

    expect(await screen.findByRole("textbox", { name: "Token (shown once)" })).toHaveValue("tla_secret");
    expect(screen.getByText(/^Connected on /)).toBeInTheDocument();
    expect(calls.find((c) => c.method === "POST")?.headers).toMatchObject({ "X-Tailor-Client": "ui" });
  });

  it("disconnects and forgets the shown token", async () => {
    mockApi({
      "GET /api/agent": { body: { paired: true, paired_at: null } },
      "POST /api/agent/unpair": { body: { paired: false, paired_at: null } },
    });
    const user = userEvent.setup();
    render(<AgentCard />);

    await user.click(await screen.findByRole("button", { name: "Disconnect" }));
    await waitFor(() => expect(screen.getByText("Not connected.")).toBeInTheDocument());
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });

  it("sits next to the extension card in Settings", async () => {
    mockApi({
      "GET /api/extension": { body: { paired: false, paired_at: null } },
      "GET /api/agent": { body: { paired: false, paired_at: null } },
      "GET /api/preferences": { body: { auto_reject_days: null } },
    });
    render(<SettingsPage />);
    await screen.findByRole("heading", { name: "Agent" });
    await screen.findByRole("heading", { name: "Browser extension" });
    const names = screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent);
    expect(names.indexOf("Agent")).toBe(names.indexOf("Browser extension") + 1);
  });
});
