import type { Violation } from "./types";

/** An API call failed; ``message`` is readable, ``violations`` set for fact-check refusals. */
export class ApiError extends Error {
  readonly status: number;
  readonly violations: Violation[];

  constructor(status: number, message: string, violations: Violation[] = []) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.violations = violations;
  }
}

// State-changing requests must carry this header; the server refuses them otherwise.
const CLIENT_HEADERS = { "X-Tailor-Client": "ui", "Content-Type": "application/json" };

interface ValidationItem {
  loc?: (string | number)[];
  msg?: string;
}

function describe(detail: unknown, fallback: string): { message: string; violations: Violation[] } {
  if (typeof detail === "string") return { message: detail, violations: [] };
  if (Array.isArray(detail)) {
    const parts = (detail as ValidationItem[]).map((item) => {
      const field = (item.loc ?? []).filter((p) => p !== "body").join(".");
      return field ? `${field}: ${item.msg ?? "invalid"}` : (item.msg ?? "invalid");
    });
    return { message: parts.join("; ") || fallback, violations: [] };
  }
  if (detail && typeof detail === "object") {
    const record = detail as { message?: unknown; violations?: unknown };
    return {
      message: typeof record.message === "string" ? record.message : fallback,
      violations: Array.isArray(record.violations) ? (record.violations as Violation[]) : [],
    };
  }
  return { message: fallback, violations: [] };
}

async function failure(response: Response): Promise<ApiError> {
  const fallback = `request failed (${response.status})`;
  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    // Not JSON (e.g. a proxy error page): keep the status-based message.
  }
  const detail = body && typeof body === "object" ? (body as { detail?: unknown }).detail : undefined;
  const { message, violations } = describe(detail, fallback);
  return new ApiError(response.status, message, violations);
}

async function send(path: string, init?: RequestInit): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(path, init);
  } catch {
    throw new ApiError(0, "cannot reach the tailor server; is it running?");
  }
  if (!response.ok) throw await failure(response);
  return response;
}

export async function getJson<T>(path: string): Promise<T> {
  return (await send(path)).json() as Promise<T>;
}

export async function getBlob(path: string): Promise<Blob> {
  return (await send(path)).blob();
}

export async function postJson<T>(path: string, body: unknown): Promise<T> {
  const response = await send(path, { method: "POST", headers: CLIENT_HEADERS, body: JSON.stringify(body) });
  return response.json() as Promise<T>;
}

export async function putJson<T>(path: string, body: unknown): Promise<T> {
  const response = await send(path, { method: "PUT", headers: CLIENT_HEADERS, body: JSON.stringify(body) });
  return response.json() as Promise<T>;
}

export async function postForResponse(path: string, body: unknown): Promise<Response> {
  return send(path, { method: "POST", headers: CLIENT_HEADERS, body: JSON.stringify(body) });
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}
