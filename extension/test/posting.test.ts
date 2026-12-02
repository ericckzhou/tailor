import { describe, expect, it } from "vitest";
import { cleanTitle, MAX_POSTING_CHARS, readPosting } from "../src/page/posting";
import { blockText } from "../src/page/text";

function page(html: string, title = ""): Document {
  const doc = document.implementation.createHTMLDocument(title);
  doc.body.innerHTML = html;
  return doc;
}

describe("blockText", () => {
  it("keeps blocks on their own lines and marks list items", () => {
    const doc = page("<h2>About</h2><p>We build   things.</p><ul><li>Go</li><li>SQL</li></ul><script>evil()</script>");
    expect(blockText(doc.body)).toBe("About\nWe build things.\n- Go\n- SQL");
  });
});

describe("readPosting", () => {
  it("prefers JobPosting structured data", () => {
    const data = {
      "@context": "https://schema.org",
      "@graph": [
        { "@type": "Organization", name: "x" },
        { "@type": "JobPosting", title: "Backend Developer", hiringOrganization: { name: "Initech" }, description: "<p>Write Go.</p><ul><li>PostgreSQL</li></ul>" },
      ],
    };
    const doc = page(`<script type="application/ld+json">${JSON.stringify(data)}</script><main>Other text</main>`, "Jobs | Initech");
    expect(readPosting(doc, "https://initech.example/jobs/1")).toEqual({
      url: "https://initech.example/jobs/1",
      title: "Backend Developer",
      company: "Initech",
      text: "Write Go.\n- PostgreSQL",
    });
  });

  it("skips broken structured data and reads a known board", () => {
    const doc = page(
      `<script type="application/ld+json">{not json</script>
       <h1 class="top-card-layout__title">Data Engineer</h1>
       <a class="topcard__org-name-link">Globex</a>
       <div class="description__text"><p>Spark and Airflow.</p></div>`,
    );
    const posting = readPosting(doc, "https://www.linkedin.com/jobs/view/123");
    expect(posting.title).toBe("Data Engineer");
    expect(posting.company).toBe("Globex");
    expect(posting.text).toBe("Spark and Airflow.");
  });

  it("uses a long enough selection over everything else", () => {
    const doc = page("<main>Page text</main>");
    const selection = "Senior engineer wanted. ".repeat(12);
    expect(readPosting(doc, "https://x.example", selection).text).toBe(selection.trim());
    expect(readPosting(doc, "https://x.example", "short").text).toBe("Page text");
  });

  it("falls back to the page without its navigation, and cleans the tab title", () => {
    const doc = page("<nav>Home Jobs</nav><div><p>Role details.</p></div><footer>Legal</footer>", "Platform Engineer - Hooli | Careers");
    const posting = readPosting(doc, "file:///tmp/x.html");
    expect(posting).toEqual({ url: null, title: "Platform Engineer", company: "", text: "Role details." });
  });

  it("caps the text at the server's limit", () => {
    const doc = page(`<main>${"a".repeat(MAX_POSTING_CHARS + 10)}</main>`);
    expect(readPosting(doc, "https://x.example").text).toHaveLength(MAX_POSTING_CHARS);
  });

  it("cleans page titles", () => {
    expect(cleanTitle("Backend Developer – Initech | LinkedIn")).toBe("Backend Developer");
    expect(cleanTitle("Full-Stack Developer")).toBe("Full-Stack Developer");
  });
});
