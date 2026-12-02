import { describe, expect, it } from "vitest";
import { readJobPlace } from "../src/page/jobPlace";
import { countryFor, jobCountryFor } from "../src/page/places";

function page(html: string): Document {
  const doc = document.implementation.createHTMLDocument("");
  doc.body.innerHTML = html;
  return doc;
}

function ld(data: unknown): string {
  return `<script type="application/ld+json">${JSON.stringify(data)}</script>`;
}

describe("jobCountryFor", () => {
  const home = { city: "Toronto", region: "Ontario", country: "Canada" };

  it.each([
    ["Mississauga, ON", "Canada"],
    ["Mississauga", "Canada"], // a Canadian city named alone
    ["North York", "Canada"],
    ["Toronto", "Canada"],
    ["Berlin, Germany", "*"],
    ["Austin, TX", "*"], // a US state, and only Canada is saved
    ["London", ""], // could be anywhere: left to the user
    ["Springfield", ""],
    ["Remote", ""],
    ["", ""],
  ])("%s -> %s", (place, expected) => {
    expect(jobCountryFor(place, ["Canada"], home, "*")).toBe(expected);
  });

  it("puts a place naming the user's own city or region in their country", () => {
    expect(jobCountryFor("Kanata Ontario", ["Canada"], home, "*")).toBe("Canada");
    expect(jobCountryFor("Mississauga", ["Canada"], {}, "*")).toBe("Canada");
    expect(jobCountryFor("Kanata", ["Canada"], {}, "*")).toBe("");
  });

  it("leaves a Canadian city alone to the user when Canada isn't one of the saved countries", () => {
    expect(jobCountryFor("Mississauga", ["United States"], {}, "*")).toBe("");
  });
});

describe("countryFor", () => {
  const mine = ["Canada", "United States"];

  it.each([
    ["Toronto, ON, Canada", "Canada"],
    ["Toronto, ON", "Canada"],
    ["Toronto, ON, CA", "Canada"], // the province comes first
    ["San Francisco, CA", "United States"],
    ["Remote - United States", "United States"],
    ["New York, NY, USA", "United States"],
    ["Vancouver, British Columbia", "Canada"],
    ["London, United Kingdom", ""],
    ["Remote", ""],
    ["", ""],
  ])("%s -> %s", (place, expected) => {
    expect(countryFor(place, mine)).toBe(expected);
  });

  it("matches the user's own spelling of a country", () => {
    expect(countryFor("Austin, TX", ["USA"])).toBe("USA");
    expect(countryFor("London, UK", ["United Kingdom"])).toBe("United Kingdom");
  });

  it("needs the user to list the country", () => {
    expect(countryFor("Toronto, ON", ["United States"])).toBe("");
  });
});

describe("readJobPlace", () => {
  it("reads the job location from structured data, spelling out country codes", () => {
    const doc = page(
      ld({
        "@type": "JobPosting",
        jobLocation: { "@type": "Place", address: { addressLocality: "Toronto", addressRegion: "ON", addressCountry: "CA" } },
      }),
    );
    expect(readJobPlace(doc)).toBe("Toronto, ON, Canada");
  });

  it("reads the countries a remote job hires in", () => {
    const doc = page(
      ld({ "@type": "JobPosting", jobLocationType: "TELECOMMUTE", applicantLocationRequirements: { "@type": "Country", name: "USA" } }),
    );
    expect(readJobPlace(doc)).toBe("USA");
  });

  it("falls back to where a board prints the location", () => {
    const doc = page(`<div data-automation-id="locations"><dd>Ottawa, ON</dd></div>`);
    expect(readJobPlace(doc)).toBe("Ottawa, ON");
  });

  it("returns nothing when the page doesn't say", () => {
    expect(readJobPlace(page("<main>Hello</main>"))).toBe("");
  });
});
