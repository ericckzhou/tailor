import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { mockApi } from "../test/mockApi";
import { ExtensionCard } from "./ExtensionCard";

describe("ExtensionCard", () => {
  it("connects the extension and shows the token once", async () => {
    const calls = mockApi({
      "GET /api/extension": { body: { paired: false, paired_at: null } },
      "POST /api/extension/pair": { body: { paired: true, paired_at: "2026-12-01T10:00:00+00:00", token: "tlr_secret" } },
    });
    const user = userEvent.setup();
    render(<ExtensionCard />);

    expect(await screen.findByText("Not connected.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Connect extension" }));

    expect(await screen.findByRole("textbox", { name: "Token (shown once)" })).toHaveValue("tlr_secret");
    expect(screen.getByText(/^Connected on /)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Make a new token" })).toBeInTheDocument();
    expect(calls.find((c) => c.method === "POST")?.headers).toMatchObject({ "X-Tailor-Client": "ui" });
  });

  it("disconnects and forgets the shown token", async () => {
    mockApi({
      "GET /api/extension": { body: { paired: true, paired_at: null } },
      "POST /api/extension/unpair": { body: { paired: false, paired_at: null } },
    });
    const user = userEvent.setup();
    render(<ExtensionCard />);

    await user.click(await screen.findByRole("button", { name: "Disconnect" }));
    await waitFor(() => expect(screen.getByText("Not connected.")).toBeInTheDocument());
    expect(screen.queryByRole("button", { name: "Disconnect" })).not.toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });
});
