import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { type Handler, mockApi, type Reply } from "../test/mockApi";
import { ApplicationsPage } from "./ApplicationsPage";
import { localToday, milestoneWindow } from "./milestones";
import { pickOption } from "../test/dropdown";

/** The milestones request the page makes for today's window. */
function eventsRoute(): string {
  const { from, to } = milestoneWindow(localToday());
  return `GET /api/events?from=${from}&to=${to}`;
}

/** mockApi with no milestones unless a test gives some. */
function mockPage(routes: Record<string, Handler | Reply>) {
  return mockApi({ [eventsRoute()]: { body: { events: [] } }, "GET /api/suggestions": { body: { suggestions: [] } }, ...routes });
}

const record = {
  id: "2026-11-30_acme_dev",
  company: "Acme",
  role: "Dev",
  date: "2026-11-30",
  job_url: "https://jobs.example/1",
  created_at: "2026-11-30T10:00:00+00:00",
  profile_version: "0123456789abcdef",
  pdf_filename: "Jane-Doe-Resume.pdf",
  pdf_title: "Jane Doe – Resume",
  pdf_sha256: "0".repeat(64),
  pages: 1,
  tailored: true,
  coverage: 0.8125,
  status: "applied" as const,
  status_updated: null,
  pdf_missing: false,
  salary_min: 120_000,
  salary_max: 150_000,
  salary_currency: "USD",
  salary_period: "year" as const,
};

describe("ApplicationsPage", () => {
  it("lists applications with links", async () => {
    const untailored = { ...record, id: "x", job_url: null, pages: null, tailored: false, role: "Ops" };
    mockPage({ "GET /api/applications": { body: { applications: [record, untailored] } } });
    render(<ApplicationsPage />);
    expect(await screen.findByRole("link", { name: "Dev" })).toHaveAttribute("href", "https://jobs.example/1");
    expect(screen.queryByText(/tailored|as is/)).not.toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Jane-Doe-Resume.pdf" })).toHaveLength(2);
  });

  it("shows 20 applications a page", async () => {
    const many = Array.from({ length: 25 }, (_, i) => ({ ...record, id: `a${i}`, role: `Role ${i}` }));
    mockPage({ "GET /api/applications": { body: { applications: many } } });
    render(<ApplicationsPage />);
    expect(await screen.findByRole("link", { name: "Role 19" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Role 20" })).not.toBeInTheDocument();
    expect(screen.getByText("Page 1 of 2")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Previous page" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Next page" }));
    expect(screen.getByRole("link", { name: "Role 24" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Role 0" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Next page" })).toBeDisabled();
  });

  it("offers the cover letter sent with an application", async () => {
    const withLetter = { ...record, letter_filename: "Jane-Doe-Cover-Letter.pdf" };
    mockPage({ "GET /api/applications": { body: { applications: [withLetter, { ...record, id: "y", letter_filename: null }] } } });
    render(<ApplicationsPage />);
    expect(await screen.findAllByRole("button", { name: "Jane-Doe-Resume.pdf" })).toHaveLength(2);
    expect(screen.getAllByRole("button", { name: "Jane-Doe-Cover-Letter.pdf" })).toHaveLength(1);
  });

  it("says when an application's PDF is missing instead of offering a download", async () => {
    mockPage({ "GET /api/applications": { body: { applications: [{ ...record, pdf_missing: true }] } } });
    render(<ApplicationsPage />);
    expect(await screen.findByText("Jane-Doe-Resume.pdf · PDF missing")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Jane-Doe-Resume.pdf" })).not.toBeInTheDocument();
  });

  it("asks where to save an application's PDF", async () => {
    const calls = mockPage({
      "GET /api/applications": { body: { applications: [record] } },
      "GET /api/applications/2026-11-30_acme_dev/resume.pdf": { raw: "%PDF-1.5" },
    });
    const write = vi.fn(async () => undefined);
    const picker = vi.fn(async () => ({ createWritable: async () => ({ write, close: async () => undefined }) }));
    vi.stubGlobal("showSaveFilePicker", picker);
    onTestFinished(() => {
      vi.unstubAllGlobals();
    });
    const user = userEvent.setup();
    render(<ApplicationsPage />);

    await user.click(await screen.findByRole("button", { name: "Jane-Doe-Resume.pdf" }));

    await waitFor(() => expect(write).toHaveBeenCalled());
    expect(picker).toHaveBeenCalledWith(expect.objectContaining({ suggestedName: "Jane-Doe-Resume.pdf" }));
    expect(calls.map((c) => c.path)).toContain("/api/applications/2026-11-30_acme_dev/resume.pdf");
  });

  it("shows each application's score and status", async () => {
    const untailored = { ...record, id: "x", coverage: null, status: "rejected" as const, role: "Ops" };
    mockPage({ "GET /api/applications": { body: { applications: [record, untailored] } } });
    render(<ApplicationsPage />);
    expect(await screen.findByText("81%")).toBeInTheDocument();
    expect(screen.getByText("—")).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Status of Dev at Acme" })).toHaveAttribute("data-value", "applied");
    expect(screen.getByRole("combobox", { name: "Status of Ops at Acme" })).toHaveAttribute("data-value", "rejected");
  });

  it("saves a status change", async () => {
    const user = userEvent.setup();
    const calls = mockPage({
      "GET /api/applications": { body: { applications: [record] } },
      "PUT /api/applications/2026-11-30_acme_dev/status": (body) => ({
        body: { ...record, ...(body as object), status_updated: "2026-12-01T09:00:00+00:00" },
      }),
    });
    render(<ApplicationsPage />);
    const picker = await screen.findByRole("combobox", { name: "Status of Dev at Acme" });
    await pickOption(user, picker, "interviewing");
    expect(picker).toHaveAttribute("data-value", "interviewing");
    expect(calls.find((c) => c.method === "PUT")?.body).toEqual({ status: "interviewing" });
    expect(screen.getByText("interviewing")).toBeInTheDocument();
  });

  it("keeps the old status and says why when saving fails", async () => {
    const user = userEvent.setup();
    mockPage({
      "GET /api/applications": { body: { applications: [record] } },
      "PUT /api/applications/2026-11-30_acme_dev/status": { status: 404, body: { detail: "no such application" } },
    });
    render(<ApplicationsPage />);
    const picker = await screen.findByRole("combobox", { name: "Status of Dev at Acme" });
    await pickOption(user, picker, "offer");
    expect(await screen.findByRole("alert")).toHaveTextContent("no such application");
    expect(picker).toHaveAttribute("data-value", "applied");
  });

  it("deletes an application after confirming", async () => {
    const user = userEvent.setup();
    const other = { ...record, id: "2026-11-29_beta_ops", company: "Beta", role: "Ops" };
    const calls = mockPage({
      "GET /api/applications": { body: { applications: [record, other] } },
      "POST /api/applications/2026-11-30_acme_dev/remove": { body: { removed: record.id } },
    });
    render(<ApplicationsPage />);
    await user.click(await screen.findByRole("button", { name: "Delete Dev at Acme" }));
    expect(calls.some((c) => c.method === "POST")).toBe(false); // nothing happens until confirmed
    await user.click(screen.getByRole("button", { name: "Confirm delete Dev at Acme" }));
    await waitFor(() => expect(screen.queryByText("Dev")).not.toBeInTheDocument());
    expect(screen.getByText("Ops")).toBeInTheDocument();
    expect(calls.filter((c) => c.method === "POST")).toHaveLength(1);
  });

  async function deleteAcme(user: ReturnType<typeof userEvent.setup>) {
    await user.click(await screen.findByRole("button", { name: "Delete Dev at Acme" }));
    await user.click(screen.getByRole("button", { name: "Confirm delete Dev at Acme" }));
    await waitFor(() => expect(screen.queryByRole("link", { name: "Dev" })).not.toBeInTheDocument());
  }

  it("undoes a delete, putting the application back where it was", async () => {
    const user = userEvent.setup();
    const before = { ...record, id: "2026-12-01_zeta_qa", company: "Zeta", role: "QA" };
    const after = { ...record, id: "2026-11-29_beta_ops", company: "Beta", role: "Ops" };
    const restored = { ...record, id: `${record.id}-2` }; // the old id was taken again
    const calls = mockPage({
      "GET /api/applications": { body: { applications: [before, record, after] } },
      "POST /api/applications/2026-11-30_acme_dev/remove": { body: { removed: record.id } },
      "POST /api/applications/2026-11-30_acme_dev/restore": { body: restored },
    });
    render(<ApplicationsPage />);
    await deleteAcme(user);
    expect(screen.getByText(/Deleted Dev at Acme\./)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Undo" }));
    await screen.findByRole("link", { name: "Dev" });
    const roles = screen.getAllByRole("row").slice(1).map((row) => within(row).getAllByRole("cell")[3]?.textContent);
    expect(roles).toEqual(["QA", "Dev", "Ops"]);
    expect(screen.queryByText(/Deleted Dev at Acme\./)).not.toBeInTheDocument();
    expect(calls.filter((c) => c.method === "POST").map((c) => c.path)).toEqual([
      "/api/applications/2026-11-30_acme_dev/remove",
      "/api/applications/2026-11-30_acme_dev/restore",
    ]);
  });

  it("lets the delete notice be dismissed", async () => {
    const user = userEvent.setup();
    mockPage({
      "GET /api/applications": { body: { applications: [record] } },
      "POST /api/applications/2026-11-30_acme_dev/remove": { body: { removed: record.id } },
    });
    render(<ApplicationsPage />);
    await deleteAcme(user);
    await user.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByText(/Deleted Dev at Acme\./)).not.toBeInTheDocument();
  });

  it("says why when undoing a delete fails", async () => {
    const user = userEvent.setup();
    mockPage({
      "GET /api/applications": { body: { applications: [record] } },
      "POST /api/applications/2026-11-30_acme_dev/remove": { body: { removed: record.id } },
      "POST /api/applications/2026-11-30_acme_dev/restore": {
        status: 404,
        body: { detail: "no deleted application with that id" },
      },
    });
    render(<ApplicationsPage />);
    await deleteAcme(user);
    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("no deleted application with that id");
    expect(screen.queryByRole("link", { name: "Dev" })).not.toBeInTheDocument();
  });

  it("keeps an application when deletion is cancelled", async () => {
    const user = userEvent.setup();
    const calls = mockPage({ "GET /api/applications": { body: { applications: [record] } } });
    render(<ApplicationsPage />);
    await user.click(await screen.findByRole("button", { name: "Delete Dev at Acme" }));
    await user.click(screen.getByRole("button", { name: "Keep" }));
    expect(screen.getByRole("link", { name: "Dev" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Delete Dev at Acme" })).toBeInTheDocument();
    expect(calls.some((c) => c.method === "POST")).toBe(false);
  });

  it("keeps the row and says why when deleting fails", async () => {
    const user = userEvent.setup();
    mockPage({
      "GET /api/applications": { body: { applications: [record] } },
      "POST /api/applications/2026-11-30_acme_dev/remove": { status: 404, body: { detail: "no such application" } },
    });
    render(<ApplicationsPage />);
    await user.click(await screen.findByRole("button", { name: "Delete Dev at Acme" }));
    await user.click(screen.getByRole("button", { name: "Confirm delete Dev at Acme" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("no such application");
    expect(screen.getByRole("link", { name: "Dev" })).toBeInTheDocument();
  });

  describe("date filter", () => {
    const on = (id: string, role: string, date: string) => ({ ...record, id, role, date, job_url: null });
    const applications = [
      on("a", "Today role", "2026-11-30"),
      on("b", "Week role", "2026-11-25"),
      on("c", "Month role", "2026-11-05"),
      on("d", "Year role", "2026-03-01"),
      on("e", "Old role", "2024-06-01"),
    ];

    beforeEach(() => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date(2026, 10, 30, 12));
      mockPage({ "GET /api/applications": { body: { applications } } });
    });
    afterEach(() => vi.useRealTimers());

    const shown = () => screen.queryAllByText(/ role$/).map((el) => el.textContent);

    it("shows every application by default", async () => {
      render(<ApplicationsPage />);
      await screen.findByText("Old role");
      expect(shown()).toHaveLength(5);
      expect(screen.getByRole("button", { name: "All time" })).toHaveAttribute("aria-pressed", "true");
    });

    it("narrows to a preset window", async () => {
      const user = userEvent.setup();
      render(<ApplicationsPage />);
      await screen.findByText("Old role");
      await user.click(screen.getByRole("button", { name: "Today" }));
      expect(shown()).toEqual(["Today role"]);
      await user.click(screen.getByRole("button", { name: "1 week" }));
      expect(shown()).toEqual(["Today role", "Week role"]);
      await user.click(screen.getByRole("button", { name: "1 month" }));
      expect(shown()).toHaveLength(3);
      await user.click(screen.getByRole("button", { name: "1 year" }));
      expect(shown()).toHaveLength(4);
    });

    it("filters by a custom range", async () => {
      const user = userEvent.setup();
      render(<ApplicationsPage />);
      await screen.findByText("Old role");
      expect(screen.queryByLabelText("From")).not.toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "Custom" }));
      fireEvent.change(screen.getByLabelText("From"), { target: { value: "2026-01-01" } });
      fireEvent.change(screen.getByLabelText("To"), { target: { value: "2026-11-10" } });
      expect(shown()).toEqual(["Month role", "Year role"]);
    });

    it("says so when nothing matches", async () => {
      const user = userEvent.setup();
      mockPage({ "GET /api/applications": { body: { applications: [applications[4]] } } });
      render(<ApplicationsPage />);
      await screen.findByText("Old role");
      await user.click(screen.getByRole("button", { name: "Today" }));
      expect(shown()).toHaveLength(0);
      expect(screen.getByText(/No applications match these filters/)).toBeInTheDocument();
    });
  });

  describe("status and score filters", () => {
    const app = (id: string, role: string, status: string, coverage: number | null) => ({
      ...record,
      id,
      role,
      status,
      coverage,
      job_url: null,
    });
    const applications = [
      app("a", "Strong role", "applied", 0.82),
      app("b", "Middling role", "interviewing", 0.55),
      app("c", "Weak role", "rejected", 0.2),
      app("d", "Unscored role", "applied", null),
    ];
    const shown = () => screen.queryAllByText(/ role$/).map((el) => el.textContent);

    it("narrows by status", async () => {
      const user = userEvent.setup();
      mockPage({ "GET /api/applications": { body: { applications } } });
      render(<ApplicationsPage />);
      await screen.findByText("Strong role");
      await pickOption(user, screen.getByRole("combobox", { name: "Filter by status" }), "applied");
      expect(shown()).toEqual(["Strong role", "Unscored role"]);
    });

    it("narrows by score band and combines with status", async () => {
      const user = userEvent.setup();
      mockPage({ "GET /api/applications": { body: { applications } } });
      render(<ApplicationsPage />);
      await screen.findByText("Strong role");
      const score = screen.getByRole("combobox", { name: "Filter by score" });
      await pickOption(user, score, "mid");
      expect(shown()).toEqual(["Middling role"]);
      await pickOption(user, score, "high");
      expect(shown()).toEqual(["Strong role"]);
      await pickOption(user, screen.getByRole("combobox", { name: "Filter by status" }), "rejected");
      expect(shown()).toEqual([]);
      expect(screen.getByText(/No applications match these filters/)).toBeInTheDocument();
    });

    it("does not offer a No score option", async () => {
      mockPage({ "GET /api/applications": { body: { applications } } });
      render(<ApplicationsPage />);
      await screen.findByText("Strong role");
      const score = screen.getByRole("combobox", { name: "Filter by score" });
      await userEvent.setup().click(score);
      expect(within(screen.getByRole("listbox")).queryByRole("option", { name: "No score" })).toBeNull();
    });
  });

  describe("pay", () => {
    const paid = (id: string, role: string, max: number | null, period: "year" | "hour" = "year") => ({
      ...record,
      id,
      role,
      job_url: null,
      salary_min: max === null ? null : max / 2,
      salary_max: max,
      salary_currency: max === null ? null : "USD",
      salary_period: max === null ? null : period,
    });
    const applications = [
      paid("a", "Rich role", 200_000),
      paid("b", "Modest role", 90_000),
      paid("c", "Hourly role", 60, "hour"),
      paid("d", "Unpaid role", null),
    ];
    const shown = () => screen.queryAllByText(/ role$/).map((el) => el.textContent);

    it("shows each application's pay", async () => {
      mockPage({ "GET /api/applications": { body: { applications } } });
      render(<ApplicationsPage />);
      expect(await screen.findByText("$100k–$200k / yr")).toBeInTheDocument();
      expect(screen.getByText("$30–$60 / hr")).toBeInTheDocument();
    });

    it("keeps applications whose pay reaches the minimum a year", async () => {
      const user = userEvent.setup();
      mockPage({ "GET /api/applications": { body: { applications } } });
      render(<ApplicationsPage />);
      await screen.findByText("Rich role");
      const box = screen.getByRole("textbox", { name: "Minimum yearly pay" });

      await user.type(box, "120k");
      expect(shown()).toEqual(["Rich role", "Hourly role"]); // $60/hr is $124,800 a year
      await user.clear(box);
      await user.type(box, "90,000");
      expect(shown()).toEqual(["Rich role", "Modest role", "Hourly role"]);
      await user.clear(box);
      expect(shown()).toHaveLength(4);
    });

    it("ignores a minimum it cannot read", async () => {
      const user = userEvent.setup();
      mockPage({ "GET /api/applications": { body: { applications } } });
      render(<ApplicationsPage />);
      await screen.findByText("Rich role");
      const box = screen.getByRole("textbox", { name: "Minimum yearly pay" });
      await user.type(box, "lots");
      expect(box).toHaveAttribute("aria-invalid", "true");
      expect(shown()).toHaveLength(4);
    });
  });

  it("shows load errors", async () => {
    mockPage({ "GET /api/applications": { status: 500, body: { detail: "disk error" } } });
    render(<ApplicationsPage />);
    expect(await screen.findByRole("alert")).toHaveTextContent("disk error");
  });

  describe("status changes from your mail", () => {
    const suggestion = {
      id: 7,
      application_id: record.id,
      company: "Acme",
      role: "Dev",
      current_status: "applied",
      status: "interviewing",
      reason: "Recruiter asked to book a first interview.",
      email_date: "2026-12-01",
      gmail_url: "https://mail.google.com/mail/u/0/#all/18c2f0a9b7d3e1f4",
      created_at: "2026-12-01T09:00:00+00:00",
    };

    it("shows the suggestion under the status with a link to the email", async () => {
      mockPage({
        "GET /api/applications": { body: { applications: [record] } },
        "GET /api/suggestions": { body: { suggestions: [suggestion] } },
      });
      render(<ApplicationsPage />);
      expect(await screen.findByText(/Recruiter asked to book a first interview/)).toBeInTheDocument();
      expect(screen.getByText(/pal found 1 status change in your mail/)).toBeInTheDocument();
      expect(screen.getByRole("link", { name: "Open email ↗" })).toHaveAttribute("href", suggestion.gmail_url);
      expect(screen.getByRole("button", { name: "Set Dev at Acme to Interviewing" })).toBeInTheDocument();
    });

    it("accepting sets the status and removes the suggestion", async () => {
      const calls = mockPage({
        "GET /api/applications": { body: { applications: [record] } },
        "GET /api/suggestions": { body: { suggestions: [suggestion] } },
        "POST /api/suggestions/7/accept": { body: { ...record, status: "interviewing" } },
      });
      render(<ApplicationsPage />);
      await userEvent.click(await screen.findByRole("button", { name: "Set Dev at Acme to Interviewing" }));
      await waitFor(() => expect(screen.queryByText(/Recruiter asked/)).not.toBeInTheDocument());
      expect(calls.some((c) => c.method === "POST" && c.path === "/api/suggestions/7/accept")).toBe(true);
      expect(calls.some((c) => c.method === "PUT")).toBe(false);
      expect(screen.queryByText(/pal found/)).not.toBeInTheDocument();
    });

    it("shows the date the email gives and loads milestones again once accepted", async () => {
      const dated = { ...suggestion, event_date: "2030-01-15", event_time: "14:30" };
      const calls = mockPage({
        "GET /api/applications": { body: { applications: [record] } },
        "GET /api/suggestions": { body: { suggestions: [dated] } },
        "POST /api/suggestions/7/accept": { body: { ...record, status: "interviewing" } },
      });
      render(<ApplicationsPage />);
      expect(await screen.findByText("Interview: Jan 15, 2030, 14:30")).toBeInTheDocument();
      const button = screen.getByRole("button", { name: "Set Dev at Acme to Interviewing" });
      expect(button).toHaveAttribute("title", "Also adds it to the milestones (Interview: Jan 15, 2030, 14:30)");
      const eventLoads = () => calls.filter((c) => c.method === "GET" && c.path.startsWith("/api/events")).length;
      const before = eventLoads();
      await userEvent.click(button);
      await waitFor(() => expect(eventLoads()).toBeGreaterThan(before));
    });

    it("dismissing leaves the status alone", async () => {
      const calls = mockPage({
        "GET /api/applications": { body: { applications: [record] } },
        "GET /api/suggestions": { body: { suggestions: [suggestion] } },
        "POST /api/suggestions/7/dismiss": { body: { dismissed: 7 } },
      });
      render(<ApplicationsPage />);
      await userEvent.click(
        await screen.findByRole("button", { name: "Dismiss the Interviewing suggestion from your mail for Dev at Acme" }),
      );
      await waitFor(() => expect(screen.queryByText(/Recruiter asked/)).not.toBeInTheDocument());
      expect(calls.some((c) => c.path === "/api/suggestions/7/accept")).toBe(false);
    });

    it("a stale suggestion shows why and is reloaded away", async () => {
      let listed = [suggestion];
      mockPage({
        "GET /api/applications": { body: { applications: [record] } },
        "GET /api/suggestions": () => ({ body: { suggestions: listed } }),
        "POST /api/suggestions/7/accept": () => {
          listed = [];
          return { status: 409, body: { detail: "Acme is already interviewing" } };
        },
      });
      render(<ApplicationsPage />);
      await userEvent.click(await screen.findByRole("button", { name: "Set Dev at Acme to Interviewing" }));
      expect(await screen.findByText(/Acme is already interviewing/)).toBeInTheDocument();
      await waitFor(() => expect(screen.queryByText(/Recruiter asked/)).not.toBeInTheDocument());
    });

    it("takes the place of the calendar hint for that application", async () => {
      mockApi({
        [eventsRoute()]: {
          body: {
            events: [
              { id: 1, application_id: record.id, kind: "offer_deadline", date: "2026-12-20", time: null, title: null,
                notes: null, created_at: "2026-12-01T00:00:00+00:00", company: "Acme", role: "Dev", status: "applied" },
            ],
          },
        },
        "GET /api/applications": { body: { applications: [record] } },
        "GET /api/suggestions": { body: { suggestions: [suggestion] } },
      });
      render(<ApplicationsPage />);
      expect(await screen.findByText(/Recruiter asked/)).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Set Dev at Acme to Offer" })).not.toBeInTheDocument();
    });
  });

  describe("details pane", () => {
    const withLetter = { ...record, letter_filename: "Jane-Doe-Cover-Letter.pdf", tracking_url: "https://portal.example/me" };
    const pdfRoutes = {
      "GET /api/applications/2026-11-30_acme_dev/resume.pdf": { raw: "%PDF resume" },
      "GET /api/applications/2026-11-30_acme_dev/cover-letter.pdf": { raw: "%PDF letter" },
    };
    beforeEach(() => {
      vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:pdf");
      vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    });
    afterEach(() => vi.restoreAllMocks());

    it("opens on a row click with the links, details and the resume preview", async () => {
      mockPage({ "GET /api/applications": { body: { applications: [withLetter] } }, ...pdfRoutes });
      render(<ApplicationsPage />);
      fireEvent.click(await screen.findByText("2026-11-30"));
      const pane = screen.getByRole("dialog", { name: "Application details" });
      expect(within(pane).getByRole("link", { name: "Job posting ↗" })).toHaveAttribute("href", "https://jobs.example/1");
      expect(within(pane).getByRole("link", { name: "Check status ↗" })).toHaveAttribute("href", "https://portal.example/me");
      expect(within(pane).getByText("2026-11-30")).toBeInTheDocument();
      expect(await within(pane).findByTitle("Archived resume")).toHaveAttribute("src", expect.stringMatching(/^blob:pdf/));
      fireEvent.click(within(pane).getByRole("button", { name: "Cover letter" }));
      expect(await within(pane).findByTitle("Archived cover letter")).toBeInTheDocument();
      fireEvent.click(within(pane).getByRole("button", { name: "Close" }));
      expect(screen.queryByRole("dialog", { name: "Application details" })).not.toBeInTheDocument();
    });

    it("opens from the company button, offers no letter tab without one, and closes on Escape", async () => {
      mockPage({ "GET /api/applications": { body: { applications: [record] } }, ...pdfRoutes });
      render(<ApplicationsPage />);
      fireEvent.click(await screen.findByRole("button", { name: "Details for Dev at Acme" }));
      const pane = screen.getByRole("dialog", { name: "Application details" });
      expect(within(pane).queryByRole("button", { name: "Cover letter" })).not.toBeInTheDocument();
      fireEvent.keyDown(document, { key: "Escape" });
      expect(screen.queryByRole("dialog", { name: "Application details" })).not.toBeInTheDocument();
    });

    it("does not open when a link or button in the row is clicked", async () => {
      mockPage({ "GET /api/applications": { body: { applications: [record] } } });
      render(<ApplicationsPage />);
      fireEvent.click(await screen.findByRole("link", { name: "Dev" }));
      fireEvent.click(screen.getByRole("button", { name: "Key dates for Dev at Acme" }));
      expect(screen.queryByRole("dialog", { name: "Application details" })).not.toBeInTheDocument();
    });
  });
});
