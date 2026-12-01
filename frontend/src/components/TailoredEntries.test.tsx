import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Entry, TailoredBullet } from "../api/types";
import { tailored } from "../test/fixtures";
import { ContentSection, TailoredEntries } from "./TailoredEntries";

const entries: Entry<TailoredBullet>[] = [
  {
    id: "proj.pal",
    kind: "project",
    title: "Pal",
    org: null,
    bullets: [{ id: "b.pal.1", variant_id: "v1", text: "Built a self-hosted assistant." }],
  },
  ...tailored.entries,
  {
    id: "proj.recognizer",
    kind: "project",
    title: "Recognizer",
    org: null,
    bullets: [
      { id: "b.rec.1", variant_id: "v1", text: "Trained a KNN classifier." },
      { id: "b.rec.2", variant_id: "v1", text: "Forked worker processes." },
    ],
  },
];

function renderEntries(shown: Entry<TailoredBullet>[] = entries) {
  render(<TailoredEntries entries={shown} renderBullet={(b) => <li key={b.id}>{b.text}</li>} />);
}

describe("TailoredEntries", () => {
  it("groups entries under Experience then Projects, as on the resume", () => {
    renderEntries();
    const experience = screen.getByRole("region", { name: "Experience" });
    const projects = screen.getByRole("region", { name: "Projects" });
    expect(experience.compareDocumentPosition(projects) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(experience).getByRole("region", { name: "Engineer" })).toBeInTheDocument();
    expect(within(experience).queryByRole("region", { name: "Pal" })).not.toBeInTheDocument();
    const projectTitles = within(projects)
      .getAllByRole("heading", { level: 5 })
      .map((h) => h.textContent);
    expect(projectTitles).toEqual(["Pal", "Recognizer"]);
  });

  it("heads each entry's own bullets with its title and org", () => {
    renderEntries();
    const engineer = screen.getByRole("region", { name: "Engineer" });
    expect(within(engineer).getByRole("heading", { level: 5, name: "Engineer" })).toBeInTheDocument();
    expect(within(engineer).getByText("Acme")).toBeInTheDocument();
    expect(within(engineer).getAllByRole("listitem")).toHaveLength(1);

    const recognizer = screen.getByRole("region", { name: "Recognizer" });
    const bullets = within(recognizer)
      .getAllByRole("listitem")
      .map((li) => li.textContent);
    expect(bullets).toEqual(["Trained a KNN classifier.", "Forked worker processes."]);
  });

  it("leaves out a section with no entries", () => {
    renderEntries(tailored.entries);
    expect(screen.getByRole("region", { name: "Experience" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Projects" })).not.toBeInTheDocument();
  });
});

describe("ContentSection", () => {
  it("is a region named by its label", () => {
    render(
      <ContentSection label="Skills">
        <p>Python, C#</p>
      </ContentSection>,
    );
    const skills = screen.getByRole("region", { name: "Skills" });
    expect(within(skills).getByRole("heading", { level: 4, name: "Skills" })).toBeInTheDocument();
    expect(within(skills).getByText("Python, C#")).toBeInTheDocument();
  });
});
