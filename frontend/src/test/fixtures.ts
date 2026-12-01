import type { BulletView, BulletsResponse, TailorPreview } from "../api/types";

export const VERSION = "0123456789abcdef";

export const bullet: BulletView = {
  id: "b.acme.1",
  text: "Cut report time by **35%** with a FastAPI cache.",
  approved: true,
  retired: false,
  preferred: null,
  tags: [],
  claims: [
    { id: "b.acme.1.m1", kind: "metric", value: "35%", about: "" },
    { id: "b.acme.1.t1", kind: "tech", values: ["FastAPI"] },
    { id: "b.acme.1.s1", kind: "scope", level: "built" },
  ],
  variant_count: 1,
  variants: [
    { id: "v1", text: "Cut report time by **35%** with a FastAPI cache.", approved: true, approved_by: "import", violations: [] },
  ],
};

export const bank: BulletsResponse = {
  profile_version: VERSION,
  entries: [
    {
      id: "exp.acme",
      kind: "experience",
      title: "Engineer",
      org: "Acme",
      location: "Toronto, ON",
      url: null,
      tech: [],
      dates: { start: "2024-05", end: "present" },
      dates_text: null,
      bullets: [bullet],
    },
  ],
  skills: [
    { id: "skill.languages", label: "Languages", items: ["Python", "C#"] },
    { id: "skill.tools", label: "Tools", items: ["Docker", "Git"] },
  ],
  education: [],
  custom: [],
  sections: [
    { ref: "education", title: "Education", custom: false },
    { ref: "experience", title: "Experience", custom: false },
    { ref: "projects", title: "Projects", custom: false },
    { ref: "skills", title: "Technical Skills", custom: false },
  ],
};

export const tailored: TailorPreview = {
  profile_version: VERSION,
  left_out: [],
  entries: [
    {
      id: "exp.acme",
      kind: "experience",
      title: "Engineer",
      org: "Acme",
      bullets: [{ id: "b.acme.1", variant_id: "v1", text: "Cut report time by **35%** with a FastAPI cache." }],
    },
  ],
  skills: [{ id: "skills.lang", label: "Languages", items: ["Python", "C#"] }],
  report: {
    matched: [{ term: "FastAPI", weight: 1, required: true, evidence: ["b.acme.1"] }],
    missing: [{ term: "Kubernetes", weight: 0.5, required: false, evidence: [] }],
    coverage: 0.6667,
    dropped_entries: ["proj.old"],
    dropped_bullets: [],
    rejected_variants: [],
    unverified_bullets: [],
    reworded_bullets: [],
    edited_skills: [],
  },
  baseline_coverage: null,
  job: { company: "Acme", role: "Backend Developer", compensation: null },
};
