/** Options: where Tailor runs and the token it gave this extension. */
import { getJson, loadSettings, saveSettings } from "./api";

const base = document.getElementById("base") as HTMLInputElement;
const token = document.getElementById("token") as HTMLInputElement;
const status = document.getElementById("status") as HTMLElement;
const form = document.getElementById("form") as HTMLFormElement;

void loadSettings().then((settings) => {
  base.value = settings.base;
  token.value = settings.token;
});

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  status.className = "hint";
  status.textContent = "Testing…";
  try {
    await saveSettings({ base: base.value, token: token.value });
    const settings = await loadSettings();
    const hello = await getJson<{ app: string; version: string }>(settings, "/api/ext/hello");
    status.className = "ok";
    status.textContent = `Connected to Tailor ${hello.version}.`;
  } catch (error) {
    status.className = "error";
    status.textContent = error instanceof Error ? error.message : String(error);
  }
});
