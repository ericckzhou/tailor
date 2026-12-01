import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PdfFrame } from "./PdfFrame";

function setWindow(outerWidth: number, innerWidth: number, devicePixelRatio: number) {
  Object.defineProperty(window, "outerWidth", { configurable: true, value: outerWidth });
  Object.defineProperty(window, "innerWidth", { configurable: true, value: innerWidth });
  Object.defineProperty(window, "devicePixelRatio", { configurable: true, value: devicePixelRatio });
}

describe("PdfFrame", () => {
  beforeEach(() => {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:pdf");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  });
  afterEach(() => setWindow(1024, 1024, 1));

  const frame = () => screen.getByTitle("Resume");

  it("opens at 80% without page zoom", () => {
    setWindow(1920, 1920, 1);
    render(<PdfFrame blob={new Blob()} title="Resume" />);
    expect(frame()).toHaveAttribute("src", "blob:pdf#zoom=80");
  });

  it("cancels out an 80% page zoom", () => {
    setWindow(1920, 2400, 0.8);
    render(<PdfFrame blob={new Blob()} title="Resume" />);
    expect(frame()).toHaveAttribute("src", "blob:pdf#zoom=100");
  });

  it("follows a page zoom change", () => {
    setWindow(1920, 1920, 1);
    render(<PdfFrame blob={new Blob()} title="Resume" />);
    act(() => {
      setWindow(1920, 1536, 1.25);
      window.dispatchEvent(new Event("resize"));
    });
    expect(frame()).toHaveAttribute("src", "blob:pdf#zoom=64");
  });
});
