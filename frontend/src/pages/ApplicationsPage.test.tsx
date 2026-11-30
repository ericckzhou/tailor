import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { mockApi } from "../test/mockApi";
import { ApplicationsPage } from "./ApplicationsPage";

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
};

describe("ApplicationsPage", () => {
  it("lists applications with links", async () => {
    const untailored = { ...record, id: "x", job_url: null, pages: null, tailored: false, role: "Ops" };
    mockApi({ "GET /api/applications": { body: { applications: [record, untailored] } } });
    render(<ApplicationsPage />);
    expect(await screen.findByRole("link", { name: "Dev" })).toHaveAttribute("href", "https://jobs.example/1");
    expect(screen.getByText("tailored · 1p")).toBeInTheDocument();
    expect(screen.getByText("as is")).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: "Jane-Doe-Resume.pdf" })[0]).toHaveAttribute(
      "href",
      "/api/applications/2026-11-30_acme_dev/resume.pdf",
    );
  });

  it("shows load errors", async () => {
    mockApi({ "GET /api/applications": { status: 500, body: { detail: "disk error" } } });
    render(<ApplicationsPage />);
    expect(await screen.findByRole("alert")).toHaveTextContent("disk error");
  });
});
