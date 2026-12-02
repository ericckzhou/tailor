import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { ApplicationRecord } from "../api/types";
import { mockApi } from "../test/mockApi";
import { ExportForm } from "./ExportForm";

const RECORD = { id: "2026-12-01_initech_dev", pages: 1, pdf_filename: "A-Resume.pdf", letter_filename: null } as ApplicationRecord;
const LINK = "https://boards.greenhouse.io/initech/jobs/1";

function form(jobUrl: string, queueId: string | null = null) {
  const noop = () => {};
  return (
    <ExportForm
      posting="Dev at Initech"
      options={{ max_bullets_per_entry: null, max_projects: null }}
      fitOnePage
      company="Initech"
      role="Dev"
      onCompanyChange={noop}
      onRoleChange={noop}
      pay=""
      onPayChange={noop}
      jobUrl={jobUrl}
      onJobUrlChange={noop}
      queueId={queueId}
    />
  );
}

function fakeTab() {
  return { opener: {} as unknown, location: { href: "" }, close: vi.fn() };
}

describe("ExportForm Save and apply", () => {
  it("is only offered with a job link", () => {
    mockApi({});
    render(form(""));
    expect(screen.queryByRole("button", { name: "Save and apply" })).not.toBeInTheDocument();
  });

  it("saves, then sends the tab it opened on the click to the job link", async () => {
    mockApi({ "POST /api/applications": { status: 201, body: RECORD } });
    const tab = fakeTab();
    const open = vi.spyOn(window, "open").mockReturnValue(tab as unknown as Window);
    render(form(LINK));

    await userEvent.click(screen.getByRole("button", { name: "Save and apply" }));
    expect(open).toHaveBeenCalledWith("", "_blank");
    expect(await screen.findByText(/Opened the job page in a new tab/)).toBeInTheDocument();
    expect(tab.location.href).toBe(LINK);
    expect(tab.opener).toBeNull();
  });

  it("closes the opened tab when saving fails", async () => {
    mockApi({ "POST /api/applications": { status: 422, body: { detail: "role: too long" } } });
    const tab = fakeTab();
    vi.spyOn(window, "open").mockReturnValue(tab as unknown as Window);
    render(form(LINK));

    await userEvent.click(screen.getByRole("button", { name: "Save and apply" }));
    expect(await screen.findByText("role: too long")).toBeInTheDocument();
    expect(tab.close).toHaveBeenCalled();
    expect(tab.location.href).toBe("");
  });

  it("names the queued job it was opened from, and only then", async () => {
    const calls = mockApi({ "POST /api/applications": { status: 201, body: RECORD } });
    const { unmount } = render(form("", "q_abcdefgh12"));
    await userEvent.click(screen.getByRole("button", { name: /^Save/ }));
    await screen.findByText(/A-Resume.pdf/);
    expect((calls[0]?.body as { queue_id?: string }).queue_id).toBe("q_abcdefgh12");
    unmount();

    render(form(""));
    await userEvent.click(screen.getByRole("button", { name: /^Save/ }));
    await screen.findByText(/A-Resume.pdf/);
    expect(calls[1]?.body).not.toHaveProperty("queue_id");
  });
});
