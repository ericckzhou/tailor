import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { FetchedPosting } from "../api/types";
import { tailored } from "../test/fixtures";
import { mockApi, type Reply } from "../test/mockApi";
import { TailorPage } from "./TailorPage";

const FETCHED: FetchedPosting = {
  text: "Backend Developer\nInitech\nToronto, ON\n\nRequirements: FastAPI",
  company: "Initech",
  role: "Backend Developer",
  url: "https://job-boards.greenhouse.io/initech/jobs/4012345",
};

const fittedPdf: Reply = {
  raw: "%PDF",
  headers: { "content-type": "application/pdf", "x-tailor-pages": "1", "x-tailor-fits": "true", "x-tailor-options": "{}" },
};

beforeEach(() => {
  URL.createObjectURL = vi.fn(() => "blob:preview");
  URL.revokeObjectURL = vi.fn();
});

async function fetchPosting(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText(/Posting link/), "https://boards.greenhouse.io/initech/jobs/4012345");
  await user.click(screen.getByRole("button", { name: "Fetch posting" }));
  await screen.findByDisplayValue(/Requirements: FastAPI/);
}

describe("TailorPage posting link", () => {
  it("clears for the next job after Save and apply, and says the job page opened", async () => {
    const attempt = {
      id: "a_0123456789abcdef0123456789abcdef",
      state: "staged",
      queue_id: null,
      generation: 1,
      created_at: "2026-12-17T10:00:00",
      manifest: {
        company: "Initech",
        role: "Backend Developer",
        job_url: FETCHED.url,
        date: "2026-12-17",
        resume: { filename: "Jane-Doe-Resume-Initech.pdf", bytes: 10, pages: 1, sha256: "0".repeat(64) },
        letter: null,
      },
      manifest_sha256: "1".repeat(64),
    };
    const calls = mockApi({
      "POST /api/tailor/fetch-posting": { body: FETCHED },
      "POST /api/tailor/preview": { body: tailored },
      "POST /api/tailor/pdf": fittedPdf,
      "POST /api/application-attempts": { status: 201, body: attempt },
    });
    const tab = { opener: {} as unknown, location: { href: "" }, close: vi.fn() };
    vi.spyOn(window, "open").mockReturnValue(tab as unknown as Window);
    const user = userEvent.setup();
    render(<TailorPage aiAvailable={false} />);
    await fetchPosting(user);
    await user.click(screen.getByRole("button", { name: "Tailor" }));
    await screen.findByText("Fits on one page");

    await user.click(screen.getByRole("button", { name: "Save and apply" }));
    expect(await screen.findByRole("heading", { name: "Application staged" })).toBeInTheDocument();
    expect(screen.getAllByRole("heading", { name: "Application staged" })).toHaveLength(1);
    expect(screen.getByText(/Opened the job page in a new tab/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Download Jane-Doe-Resume-Initech.pdf" })).toBeInTheDocument();
    expect(tab.location.href).toBe(FETCHED.url);
    // Ready for the next job: the posting, company, role and link are gone, and nothing was recorded as sent.
    expect(screen.getByLabelText("Job posting")).toHaveValue("");
    expect(screen.getByLabelText(/Posting link/)).toHaveValue("");
    expect(screen.queryByLabelText("Company")).not.toBeInTheDocument();
    expect(calls.some((c) => c.path === "/api/applications")).toBe(false);

    await user.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByRole("heading", { name: "Application staged" })).not.toBeInTheDocument();
  });

  it("fills in the posting, company and role from the link, and keeps the link with the application", async () => {
    const calls = mockApi({
      "POST /api/tailor/fetch-posting": { body: FETCHED },
      "POST /api/tailor/preview": { body: tailored }, // its guess says Acme; the board said Initech
      "POST /api/tailor/pdf": fittedPdf,
      "POST /api/applications": { status: 201, body: { id: "x", pdf_filename: "Jane-Doe-Resume.pdf", pages: 1 } },
    });
    const user = userEvent.setup();
    render(<TailorPage aiAvailable={false} />);
    await fetchPosting(user);
    expect(screen.getByLabelText("Job posting")).toHaveValue(FETCHED.text);
    expect(screen.getByLabelText(/Posting link/)).toHaveValue(FETCHED.url);

    await user.click(screen.getByRole("button", { name: "Tailor" }));
    await screen.findByText("Fits on one page");
    expect(screen.getByLabelText("Company")).toHaveValue("Initech");
    expect(screen.getByLabelText("Role")).toHaveValue("Backend Developer");
    expect(screen.getByLabelText(/Job link/)).toHaveValue(FETCHED.url);

    await user.click(screen.getByRole("button", { name: "Save application" }));
    await screen.findByRole("button", { name: "Download Jane-Doe-Resume.pdf" });
    expect(calls.find((c) => c.path === "/api/applications")?.body).toMatchObject({
      company: "Initech",
      role: "Backend Developer",
      posting: FETCHED.text,
      job_url: FETCHED.url,
    });
  });

  it("uses a typed link as the job link even when the posting is pasted", async () => {
    mockApi({ "POST /api/tailor/preview": { body: tailored }, "POST /api/tailor/pdf": fittedPdf });
    const user = userEvent.setup();
    render(<TailorPage aiAvailable={false} />);
    await user.type(screen.getByLabelText(/Posting link/), "https://acme.example/jobs/1");
    await user.type(screen.getByLabelText("Job posting"), "Requirements: FastAPI");
    await user.click(screen.getByRole("button", { name: "Tailor" }));
    await screen.findByText("Fits on one page");
    expect(screen.getByLabelText(/Job link/)).toHaveValue("https://acme.example/jobs/1");
  });

  it("keeps the link across a reload", async () => {
    mockApi({ "POST /api/tailor/fetch-posting": { body: FETCHED } });
    const user = userEvent.setup();
    render(<TailorPage aiAvailable={false} />);
    await fetchPosting(user);
    cleanup(); // the tab is closed; localStorage stays

    render(<TailorPage aiAvailable={false} />);
    expect(screen.getByLabelText(/Posting link/)).toHaveValue(FETCHED.url);
  });

  it("leaves the posting box alone when the link can't be read", async () => {
    mockApi({ "POST /api/tailor/fetch-posting": { status: 422, body: { detail: "the page answered 429. Paste the posting instead." } } });
    const user = userEvent.setup();
    render(<TailorPage aiAvailable={false} />);
    await user.type(screen.getByLabelText("Job posting"), "Already pasted");
    await user.type(screen.getByLabelText(/Posting link/), "https://www.linkedin.com/jobs/view/1");
    await user.click(screen.getByRole("button", { name: "Fetch posting" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Paste the posting instead.");
    expect(screen.getByLabelText("Job posting")).toHaveValue("Already pasted");
  });
});

describe("TailorPage already applied", () => {
  it("warns when the fetched posting was applied to before", async () => {
    const params = new URLSearchParams({ company: "Initech", role: "Backend Developer", url: FETCHED.url });
    mockApi({
      "POST /api/tailor/fetch-posting": { body: FETCHED },
      [`GET /api/applications/earlier?${params}`]: {
        body: {
          applications: [
            { id: "2026-11-20_initech_backend-developer", company: "Initech", role: "Backend Developer", date: "2026-11-20", status: "applied", reason: "url" },
          ],
        },
      },
    });
    const user = userEvent.setup();
    render(<TailorPage aiAvailable={false} />);
    await fetchPosting(user);
    expect(await screen.findByText(/You may have applied for this job already/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Backend Developer at Initech" })).toHaveAttribute(
      "href",
      "#applications/2026-11-20_initech_backend-developer",
    );
  });
});
