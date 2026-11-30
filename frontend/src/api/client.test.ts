import { describe, expect, it, vi } from "vitest";
import { mockApi } from "../test/mockApi";
import { ApiError, errorMessage, getJson, postJson } from "./client";

describe("api client", () => {
  it("sends the client header and JSON on POST", async () => {
    const calls = mockApi({ "POST /api/x": { body: { ok: true } } });
    await expect(postJson("/api/x", { a: 1 })).resolves.toEqual({ ok: true });
    expect(calls[0]?.headers).toMatchObject({ "X-Tailor-Client": "ui", "Content-Type": "application/json" });
    expect(calls[0]?.body).toEqual({ a: 1 });
  });

  it("reads string details", async () => {
    mockApi({ "GET /api/x": { status: 404, body: { detail: "no profile has been imported" } } });
    await expect(getJson("/api/x")).rejects.toMatchObject({ status: 404, message: "no profile has been imported" });
  });

  it("reads fact-check refusals", async () => {
    const violations = [{ kind: "tech", value: "Redis", message: "mentions Redis" }];
    mockApi({ "POST /api/x": { status: 422, body: { detail: { message: "refused", violations } } } });
    const error = await postJson("/api/x", {}).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).violations).toEqual(violations);
  });

  it("summarises validation errors", async () => {
    mockApi({ "POST /api/x": { status: 422, body: { detail: [{ loc: ["body", "company"], msg: "Field required" }] } } });
    await expect(postJson("/api/x", {})).rejects.toThrow("company: Field required");
  });

  it("falls back on non-JSON errors and network failures", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("<html>", { status: 502 })));
    await expect(getJson("/api/x")).rejects.toThrow("request failed (502)");
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("offline"))));
    await expect(getJson("/api/x")).rejects.toThrow("cannot reach the tailor server");
  });

  it("formats unknown errors", () => {
    expect(errorMessage(new Error("boom"))).toBe("boom");
    expect(errorMessage("plain")).toBe("plain");
  });
});

describe("withEdits", () => {
  it("adds rewordings and skills only when there are any", async () => {
    const { withEdits } = await import("./endpoints");
    expect(withEdits({ a: 1 })).toEqual({ a: 1 });
    expect(withEdits({ a: 1 }, { rewordings: {}, skills: {} })).toEqual({ a: 1 });
    expect(withEdits({ a: 1 }, { rewordings: { b: "x" }, skills: {} })).toEqual({ a: 1, rewordings: { b: "x" } });
    expect(withEdits({ a: 1 }, { skills: { s: [] } })).toEqual({ a: 1, skills: { s: [] } });
  });
});
