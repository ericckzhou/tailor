import { describe, expect, it } from "vitest";
import { annualMax, formatPay, parseAmount, type Pay, paysAtLeast } from "./payFilter";

const pay = (min: number, max: number, period: Pay["salary_period"] = "year", currency = "USD"): Pay => ({
  salary_min: min,
  salary_max: max,
  salary_currency: currency,
  salary_period: period,
});
const NONE: Pay = { salary_min: null, salary_max: null, salary_currency: null, salary_period: null };

describe("parseAmount", () => {
  it.each([
    ["120000", 120_000],
    ["120,000", 120_000],
    ["$120k", 120_000],
    [" 95K ", 95_000],
    ["1.5m", 1_500_000],
    ["CA$80,000", 80_000],
  ])("reads %s", (text, expected) => {
    expect(parseAmount(text)).toBe(expected);
  });

  it.each(["", "  ", "abc", "12-15", "1e9"])("rejects %j", (text) => {
    expect(parseAmount(text)).toBeNull();
  });
});

describe("formatPay", () => {
  it("shows a range in thousands", () => {
    expect(formatPay(pay(120_000, 150_000))).toBe("$120k–$150k / yr");
  });
  it("shows one amount once", () => {
    expect(formatPay(pay(28.5, 28.5, "hour"))).toBe("$28.5 / hr");
  });
  it("keeps odd thousands and other currencies", () => {
    expect(formatPay(pay(85_500, 100_000, "year", "CAD"))).toBe("CA$85.5k–CA$100k / yr");
    expect(formatPay(pay(90_000, 90_000, "year", "CHF"))).toBe("90k CHF / yr");
  });
  it("is null without pay", () => {
    expect(formatPay(NONE)).toBeNull();
  });
});

describe("paysAtLeast", () => {
  it("keeps everything without a minimum", () => {
    expect(paysAtLeast(NONE, null)).toBe(true);
  });
  it("compares the top of the range", () => {
    expect(paysAtLeast(pay(100_000, 130_000), 120_000)).toBe(true);
    expect(paysAtLeast(pay(100_000, 130_000), 130_000)).toBe(true);
    expect(paysAtLeast(pay(100_000, 130_000), 130_001)).toBe(false);
  });
  it("makes hourly and monthly pay yearly", () => {
    expect(annualMax(pay(40, 50, "hour"))).toBe(104_000);
    expect(paysAtLeast(pay(40, 50, "hour"), 100_000)).toBe(true);
    expect(paysAtLeast(pay(8_000, 8_000, "month"), 100_000)).toBe(false);
  });
  it("drops applications without pay once a minimum is set", () => {
    expect(paysAtLeast(NONE, 1)).toBe(false);
  });
});
