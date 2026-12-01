import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { TailorReport, YearsMatch } from "../api/types";
import { TailorReportView } from "./TailorReportView";

const base: TailorReport = {
  matched: [],
  missing: [],
  coverage: 0.5,
  dropped_entries: [],
  dropped_bullets: [],
  rejected_variants: [],
  unverified_bullets: [],
  reworded_bullets: [],
  edited_skills: [],
};

function asked(overrides: Partial<YearsMatch>): YearsMatch {
  return { years: 2, term: null, required: true, text: "", shown: 0, evidence: [], ...overrides };
}

describe("TailorReportView", () => {
  it("shows each years requirement against the years on the page", () => {
    const years = [
      asked({ years: 2, term: ".NET", shown: 0, text: "2+ years of work experience with .NET Core" }),
      asked({ years: 3, shown: 4.9 }),
    ];
    render(<TailorReportView report={{ ...base, years }} />);
    expect(screen.getByText("2+ years with .NET")).toHaveClass("tag-bad");
    expect(screen.getByText("no job on the page names .NET")).toBeInTheDocument();
    expect(screen.getByText("3+ years of experience")).toHaveClass("tag-good");
    expect(screen.getByText("your jobs on the page show 4.9 years")).toBeInTheDocument();
  });

  it("says the score is up to date, in visible text, while there is nothing to rescore", () => {
    const onRescore = () => {};
    const { rerender } = render(<TailorReportView report={base} onRescore={onRescore} />);
    expect(screen.getByRole("button", { name: "Rescore" })).toBeDisabled();
    expect(screen.getByText("Up to date")).toBeVisible();

    rerender(<TailorReportView report={base} stale onRescore={onRescore} />);
    expect(screen.getByRole("button", { name: "Rescore" })).toBeEnabled();
    expect(screen.queryByText("Up to date")).not.toBeInTheDocument();
    expect(screen.getByText(/changed since this score/)).toBeVisible();

    // While it rebuilds, it is neither up to date nor waiting on the user.
    rerender(<TailorReportView report={base} stale rescoring onRescore={onRescore} />);
    expect(screen.queryByText("Up to date")).not.toBeInTheDocument();
  });

  it("leaves the row out for reports saved before years were scored", () => {
    render(<TailorReportView report={base} />);
    expect(screen.queryByText("Experience asked")).not.toBeInTheDocument();
  });
});
