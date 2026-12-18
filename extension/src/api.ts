/** Talk to the Tailor app on this machine with the paired token. */

export const DEFAULT_BASE = "http://127.0.0.1:8417";

export interface Settings {
  base: string;
  token: string;
}

/** Only the app on this machine: the token must never be sent anywhere else. */
export function checkBase(base: string): string {
  const url = new URL(base.trim());
  if (url.protocol !== "http:" || !["127.0.0.1", "localhost"].includes(url.hostname)) {
    throw new Error("The Tailor address must be http://127.0.0.1:<port> or http://localhost:<port>.");
  }
  return url.origin;
}

export async function loadSettings(): Promise<Settings> {
  const stored = await chrome.storage.local.get(["base", "token"]);
  return {
    base: typeof stored.base === "string" && stored.base ? stored.base : DEFAULT_BASE,
    token: typeof stored.token === "string" ? stored.token : "",
  };
}

export async function saveSettings(settings: Settings): Promise<void> {
  await chrome.storage.local.set({ base: checkBase(settings.base), token: settings.token.trim() });
}

/** Whether to fill a staged application's form by itself when its page opens; enabled explicitly in Options. */
export async function loadAutoFill(): Promise<boolean> {
  const stored = await chrome.storage.local.get("autoFill");
  return stored.autoFill === true;
}

export async function saveAutoFill(on: boolean): Promise<void> {
  await chrome.storage.local.set({ autoFill: on });
}

export class ApiError extends Error {}

async function detail(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { detail?: unknown };
    if (typeof body.detail === "string") return body.detail;
  } catch {
    // not JSON
  }
  return `Tailor answered ${response.status}`;
}

export async function call(settings: Settings, path: string, init: RequestInit = {}): Promise<Response> {
  if (!settings.token) throw new ApiError("Not connected: paste the token from Tailor's Settings tab into the options.");
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${settings.token}`);
  if (init.body !== undefined) headers.set("Content-Type", "application/json");
  let response: Response;
  try {
    response = await fetch(`${checkBase(settings.base)}${path}`, { ...init, headers, credentials: "omit", redirect: "error" });
  } catch {
    throw new ApiError(`Can't reach Tailor at ${settings.base}. Is it running?`);
  }
  if (!response.ok) throw new ApiError(await detail(response));
  return response;
}

export async function getJson<T>(settings: Settings, path: string): Promise<T> {
  return (await call(settings, path)).json() as Promise<T>;
}

export async function postJson<T>(settings: Settings, path: string, body: unknown): Promise<T> {
  return (await call(settings, path, { method: "POST", body: JSON.stringify(body) })).json() as Promise<T>;
}

/** A downloaded file as base64, to hand to a page's file input. */
export async function getBase64(settings: Settings, path: string): Promise<string> {
  const bytes = new Uint8Array(await (await call(settings, path)).arrayBuffer());
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  return btoa(binary);
}
