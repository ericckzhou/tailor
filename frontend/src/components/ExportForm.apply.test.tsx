import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { ApplicationAttempt, ApplicationRecord } from "../api/types";
import { mockApi } from "../test/mockApi";
import { ExportForm } from "./ExportForm";

const RECORD = { id: "2026-12-01_initech_dev", pages: 1, pdf_filename: "A-Resume.pdf", letter_filename: null } as ApplicationRecord;
const LINK = "https://boards.greenhouse.io/initech/jobs/1";
const ATTEMPT = {
  id: "a_0123456789abcdef0123456789abcdef",
  state: "staged",
  queue_id: null,
  generation: 1,
  created_at: "2026-12-16T10:00:00",
  manifest: {
    company: "Initech",
    role: "Dev",
    job_url: LINK,
    date: "2026-12-16",
    resume: { filename: "A-Resume.pdf", bytes: 10, pages: 1, sha256: "0".repeat(64) },
    letter: null,
  },
  manifest_sha256: "1".repeat(64),
} as ApplicationAttempt;

function form(
  jobUrl: string,
  queueId: string | null = null,
  onCreated?: (record: ApplicationRecord) => void,
  onStaged?: (attempt: ApplicationAttempt, opened: boolean) => void,
) {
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
      onCreated={onCreated}
      onStaged={onStaged}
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

  it("stages without recording, then sends the tab it opened on the click to the job link", async () => {
    const calls = mockApi({ "POST /api/application-attempts": { status: 201, body: ATTEMPT } });
    const tab = fakeTab();
    const open = vi.spyOn(window, "open").mockReturnValue(tab as unknown as Window);
    const onCreated = vi.fn();
    const onStaged = vi.fn();
    render(form(LINK, "q_abcdefgh12", onCreated, onStaged));

    await userEvent.click(screen.getByRole("button", { name: "Save and apply" }));
    expect(open).toHaveBeenCalledWith("", "_blank");
    expect(await screen.findByText("Initech · Dev. Not recorded as applied yet.")).toBeInTheDocument();
    expect(screen.getByText(/The Tailor extension attaches these PDFs there and fills the empty fields/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /A-Resume.pdf/ })).toBeInTheDocument();
    expect(tab.location.href).toBe(LINK);
    expect(tab.opener).toBeNull();
    expect(calls.map((call) => call.path)).toEqual(["/api/application-attempts"]);
    expect((calls[0]?.body as { queue_id?: string }).queue_id).toBe("q_abcdefgh12");
    expect(onCreated).not.toHaveBeenCalled();
    expect(onStaged).toHaveBeenCalledWith(ATTEMPT, true);
  });

  it("stages even when the browser blocks the new tab", async () => {
    const calls = mockApi({ "POST /api/application-attempts": { status: 201, body: ATTEMPT } });
    vi.spyOn(window, "open").mockReturnValue(null);
    const onStaged = vi.fn();
    render(form(LINK, null, undefined, onStaged));

    await userEvent.click(screen.getByRole("button", { name: "Save and apply" }));
    expect(await screen.findByRole("heading", { name: "Application staged" })).toBeInTheDocument();
    expect(onStaged).toHaveBeenCalledWith(ATTEMPT, false);
    expect(calls.map((call) => call.path)).toEqual(["/api/application-attempts"]);
  });

  it("closes the opened tab when staging fails", async () => {
    mockApi({ "POST /api/application-attempts": { status: 409, body: { detail: "application attempt already exists" } } });
    const tab = fakeTab();
    vi.spyOn(window, "open").mockReturnValue(tab as unknown as Window);
    render(form(LINK));

    await userEvent.click(screen.getByRole("button", { name: "Save and apply" }));
    expect(await screen.findByText("application attempt already exists")).toBeInTheDocument();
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
