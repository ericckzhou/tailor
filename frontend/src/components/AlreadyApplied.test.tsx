import { render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { EarlierApplication } from "../api/types";
import { mockApi } from "../test/mockApi";
import { earlierPath } from "../api/endpoints";
import { AlreadyApplied } from "./AlreadyApplied";

const SAME_LINK: EarlierApplication = {
  id: "2026-11-20_initech_backend-developer",
  company: "Initech",
  role: "Backend Developer",
  date: "2026-11-20",
  status: "interviewing",
  reason: "url",
};
const SIMILAR: EarlierApplication = {
  id: "2026-10-02_initech_sr-backend-developer",
  company: "Initech LLC",
  role: "Sr. Backend Developer",
  date: "2026-10-02",
  status: "rejected",
  reason: "company_role",
};

const query = { company: "Initech", role: "Backend Developer", url: "https://jobs.lever.co/initech/1" };

describe("earlierPath", () => {
  it("asks only for what is known", () => {
    expect(earlierPath(query)).toBe(
      "/api/applications/earlier?company=Initech&role=Backend+Developer&url=https%3A%2F%2Fjobs.lever.co%2Finitech%2F1",
    );
    expect(earlierPath({ company: " Initech ", role: "", url: "" })).toBe("/api/applications/earlier?company=Initech");
  });
});

describe("AlreadyApplied", () => {
  it("warns about earlier applications for the same job and links to each", async () => {
    mockApi({ [`GET ${earlierPath(query)}`]: { body: { applications: [SAME_LINK, SIMILAR] } } });
    render(<AlreadyApplied {...query} delayMs={0} />);
    const notice = await screen.findByText(/You may have applied for this job already/);
    expect(notice).toHaveTextContent("Backend Developer at Initech, 2026-11-20 (interviewing), same posting link");
    expect(notice).toHaveTextContent("Sr. Backend Developer at Initech LLC, 2026-10-02 (rejected)");
    expect(screen.getByRole("link", { name: "Backend Developer at Initech" })).toHaveAttribute(
      "href",
      "#applications/2026-11-20_initech_backend-developer",
    );
    expect(screen.getByRole("link", { name: "Sr. Backend Developer at Initech LLC" })).toHaveAttribute(
      "href",
      "#applications/2026-10-02_initech_sr-backend-developer",
    );
  });

  it("says nothing when there is no earlier application", async () => {
    const calls = mockApi({ [`GET ${earlierPath(query)}`]: { body: { applications: [] } } });
    render(<AlreadyApplied {...query} delayMs={0} />);
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(screen.queryByText(/applied for this job already/)).not.toBeInTheDocument();
  });

  it("doesn't ask until there is a link, or both a company and a role", async () => {
    const calls = mockApi({});
    const { rerender } = render(<AlreadyApplied company="Initech" role="" url="" delayMs={0} />);
    rerender(<AlreadyApplied company="" role="Backend Developer" url="  " delayMs={0} />);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(calls).toHaveLength(0);
  });

  it("stays quiet when the check fails, since it is only a hint", async () => {
    const calls = mockApi({ [`GET ${earlierPath(query)}`]: { status: 500, body: { detail: "boom" } } });
    render(<AlreadyApplied {...query} delayMs={0} />);
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByText(/applied for this job already/)).not.toBeInTheDocument();
  });

  it("forgets the warning when the job changes", async () => {
    const other = { ...query, company: "Globex", url: "" };
    mockApi({
      [`GET ${earlierPath(query)}`]: { body: { applications: [SAME_LINK] } },
      [`GET ${earlierPath(other)}`]: { body: { applications: [] } },
    });
    const { rerender } = render(<AlreadyApplied {...query} delayMs={0} />);
    await screen.findByText(/applied for this job already/);
    rerender(<AlreadyApplied {...other} delayMs={0} />);
    await waitFor(() => expect(screen.queryByText(/applied for this job already/)).not.toBeInTheDocument());
  });
});
