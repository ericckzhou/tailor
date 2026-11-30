import { vi } from "vitest";

export interface Reply {
  status?: number;
  body?: unknown;
  raw?: string; // a non-JSON body (jsdom Blobs cannot be passed to Response)
  headers?: Record<string, string>;
}

export type Handler = (body: unknown) => Reply | Promise<Reply>;

export interface Call {
  method: string;
  path: string;
  body: unknown;
  headers: Record<string, string>;
}

/** Replace fetch with handlers keyed "METHOD /path"; returns the recorded calls. */
export function mockApi(routes: Record<string, Handler | Reply>): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const method = (init?.method ?? "GET").toUpperCase();
      const path = String(input);
      const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
      calls.push({ method, path, body, headers: (init?.headers ?? {}) as Record<string, string> });
      const route = routes[`${method} ${path}`];
      if (!route) return new Response(JSON.stringify({ detail: `no mock for ${method} ${path}` }), { status: 404 });
      const reply = typeof route === "function" ? await route(body) : route;
      const payload = reply.raw ?? JSON.stringify(reply.body ?? {});
      return new Response(payload, { status: reply.status ?? 200, headers: reply.headers });
    }),
  );
  return calls;
}
