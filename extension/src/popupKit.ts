/** Small helpers the popup's views share. */
import type { Reply, Request } from "./messages";

export const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

export async function ask<T>(request: Request): Promise<T> {
  const reply = (await chrome.runtime.sendMessage(request)) as Reply<T> | undefined;
  if (!reply) throw new Error("The extension's background worker didn't answer; try again.");
  if (!reply.ok) throw new Error(reply.error);
  return reply.value;
}

export function showError(error: unknown): void {
  const box = $("error");
  box.textContent = error instanceof Error ? error.message : String(error);
  box.hidden = false;
}

export function clearError(): void {
  $("error").hidden = true;
}

/** Run ``work`` with ``button`` showing ``busy`` and every button disabled. */
export async function busy(button: HTMLButtonElement, label: string, work: () => Promise<void>): Promise<void> {
  const idle = button.textContent;
  const buttons = Array.from(document.querySelectorAll("button"));
  buttons.forEach((b) => (b.disabled = true));
  button.textContent = label;
  clearError();
  try {
    await work();
  } catch (error) {
    showError(error);
  } finally {
    button.textContent = idle;
    buttons.forEach((b) => (b.disabled = false));
  }
}
