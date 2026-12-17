/** Options: where Tailor runs, the token it gave this extension, and whether staged forms fill by themselves. */
import { getJson, loadAutoFill, loadSettings, saveAutoFill, saveSettings } from "./api";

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

const autoFill = document.getElementById("auto-fill") as HTMLInputElement;
const autoFillStatus = document.getElementById("auto-fill-status") as HTMLElement;

void loadAutoFill().then((on) => (autoFill.checked = on));

autoFill.addEventListener("change", async () => {
  try {
    await saveAutoFill(autoFill.checked);
    autoFillStatus.className = "hint";
    autoFillStatus.textContent = autoFill.checked ? "Auto-fill is on." : "Auto-fill is off. Use Fill this form in the popup.";
  } catch (error) {
    autoFillStatus.className = "error";
    autoFillStatus.textContent = error instanceof Error ? error.message : String(error);
  }
});
