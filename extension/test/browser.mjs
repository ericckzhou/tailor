import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, rm, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";

const playwrightPath = process.env.TAILOR_PLAYWRIGHT;
const { chromium } = await import(playwrightPath ? pathToFileURL(playwrightPath).href : "playwright");
const root = resolve(import.meta.dirname, "../..");
const temp = await mkdtemp(join(tmpdir(), "tailor-p2-"));
const server = spawn(process.env.TAILOR_TEST_PYTHON ?? "python",
  ["-B", join(import.meta.dirname, "browser_fixture.py"), join(temp, "data")],
  { cwd: join(root, "backend"), env: { ...process.env, PYTHONPATH: join(root, "backend") }, stdio: ["ignore", "pipe", "inherit"] });
let context;
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");

try {
  const port = await new Promise((resolve, reject) => {
    let output = "";
    const timer = setTimeout(() => reject(new Error("Fixture backend startup timed out")), 15000);
    server.once("error", reject);
    server.once("exit", (code) => reject(new Error("Fixture backend exited: " + code)));
    server.stdout.on("data", (data) => {
      output += data;
      const match = output.match(/PORT=(\d+)/);
      if (match) { clearTimeout(timer); resolve(match[1]); }
    });
  });
  const base = "http://127.0.0.1:" + port;
  const api = async (path, body, method = "POST", expected = [200, 201]) => {
    const response = await fetch(base + path, body === undefined ? {} : {
      method, headers: { Origin: base, "X-Tailor-Client": "ui", "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    assert(expected.includes(response.status), path + " " + response.status + ": " + (response.ok ? "" : await response.clone().text()));
    return response.headers.get("content-type")?.includes("application/pdf")
      ? Buffer.from(await response.arrayBuffer()) : response.json();
  };
  for (let i = 0; i < 40; i++) {
    try { await api("/api/health"); break; } catch (error) {
      if (i === 39) throw error;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  const { token } = await api("/api/extension/pair", {});
  await api("/api/answers", { answers: {}, custom: [{ question: "Preferred work region?", answer: "Ontario" }] }, "PUT");
  const dist = join(root, "extension", "dist");
  context = await chromium.launchPersistentContext(join(temp, "chromium"), {
    channel: "chromium", executablePath: process.env.TAILOR_TEST_CHROMIUM, headless: true,
    args: ["--disable-extensions-except=" + dist, "--load-extension=" + dist,
      "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost",
      "--disable-background-networking", "--disable-sync"],
  });
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent("serviceworker");
  const origin = "chrome-extension://" + new URL(worker.url()).hostname;
  await worker.evaluate(({ base, token }) => chrome.storage.local.set({ base, token, autoFill: true }), { base, token });
  const control = await context.newPage();
  await control.goto(origin + "/options.html");
  async function message(url, type, data = {}) {
    const tab = context.pages().find((page) => page.url() === url);
    assert(tab, "Fixture tab missing: " + url);
    for (let attempt = 0; attempt < 10; attempt++) {
      if (await control.evaluate(() => chrome.extension.getViews({ type: "popup" }).length > 0)) break;
      await tab.bringToFront();
      try { await worker.evaluate(() => chrome.action.openPopup()); break; }
      catch (error) {
        if (attempt === 9) throw error;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    }
    return control.evaluate(async ({ url, type, data }) => {
      const [tab] = await chrome.tabs.query({ url });
      for (let i = 0; i < 20; i++) {
        const [popup] = chrome.extension.getViews({ type: "popup" });
        if (popup) {
          // Retain the response in this extension window, independent of the popup's lifetime.
          return new Promise((resolve, reject) => {
            const timeout = setTimeout(() => reject(new Error("Popup lost reply for " + type)), 5000);
            popup.chrome.runtime.sendMessage({ type, tabId: tab.id, ...data }, (result) => {
              clearTimeout(timeout);
              const error = popup.chrome.runtime.lastError;
              if (error) reject(new Error(error.message));
              else resolve(result);
            });
          });
        }
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      throw new Error("The extension action popup did not open");
    }, { url, type, data });
  }

  const closePopup = () => control.evaluate(() => { for (const popup of chrome.extension.getViews({ type: "popup" })) popup.close(); });

  const ats = [
    { name: "Greenhouse", url: "https://job-boards.greenhouse.io/fixture/jobs/900001", receipt: "/confirmation",
      names: [["first_name", "First name", "Alex"], ["last_name", "Last name", "Example"]], files: ["resume", "cover_letter"] },
    { name: "Lever", url: "https://jobs.lever.co/fixture/lever-001/apply", receipt: "/thanks",
      names: [["name", "Full name", "Alex Example"]], files: ["resume", "cover_letter"], step: true },
    { name: "Ashby", url: "https://jobs.ashbyhq.com/fixture/ashby-001/application", receipt: "",
      names: [["_systemfield_name", "Full name", "Alex Example"]], files: ["_systemfield_resume", "cover_letter"], embedded: true },
    { name: "Workday", url: "https://fixture.wd5.myworkdayjobs.com/en-US/jobs/job/Engineer_R1001/apply", receipt: "",
      names: [["legalNameSection_firstName", "First name", "Alex"], ["legalNameSection_lastName", "Last name", "Example"]],
      files: ["file-upload-input-ref", "cover_letter"], step: true },
  ];
  const routes = new Map();
  const received = new Map();
  await context.route("https://**/*", async (route) => {
    const url = route.request().url();
    if (new URL(url).pathname.endsWith("/fixture-receive") && route.request().method() === "POST") {
      if (!routes.has(url)) return route.abort();
      const captured = received.get(url) ?? {};
      const kind = route.request().headers()["x-fixture-file"];
      const bucket = captured[kind] ?? [];
      bucket.push(hash(route.request().postDataBuffer()));
      captured[kind] = bucket;
      received.set(url, captured);
      return route.fulfill({ body: "fixture recorded" });
    }
    const html = routes.get(url);
    return html === undefined ? route.abort() : route.fulfill({ contentType: "text/html", body: html });
  });

  for (const site of ats) {
    const body = { company: "P2 " + site.name, role: "Engineer", job_url: site.url, posting: "Python and SQL",
      cover_letter: { paragraphs: [{ text: "Thank you for considering my application." }] } };
    let stage = await api("/api/application-attempts", body);
    const url = site.url;
    const wrong = url.replace(site.name === "Workday" ? "R1001" : site.name === "Greenhouse" ? "900001" : site.name.toLowerCase() + "-001",
      site.name === "Workday" ? "R1002" : site.name === "Greenhouse" ? "900002" : site.name.toLowerCase() + "-002");
    const receive = url + "/fixture-receive";
    const redirectedReceipt = url + "/fixture-receipt";
    if (site.name === "Workday") routes.set(redirectedReceipt, "<main>Application was submitted</main>");
    routes.set(receive, "");
    const expected = [...site.names, ["region", "Preferred work region?", "Ontario"]];
    if (site.step) expected.push(["conditional-region", "Preferred work region?", "Ontario"]);
    const fields = expected.filter(([id]) => id !== "conditional-region").map(([id,label]) =>
      '<label for="' + id + '">' + label + '</label><input required id="' + id + '" name="' + id + '" data-automation-id="' + id + '">').join("");
    const html = `<main><form method="post">
      ${fields}<label>Email <input required name="email" id="email" value="preserve@example.invalid"></label>
      <label>Resume <input required type="file" name="${site.files[0]}" id="${site.files[0]}" data-automation-id="${site.files[0]}"></label>
      <label>Cover letter <input required type="file" name="cover_letter" id="cover_letter"></label>
      <button type="button" id="reveal">Next section</button><div id="conditional"></div>
      <label>Employer-specific certification <input required name="attestation"></label>
      <button type="submit">Send fixture</button></form></main>
      <script>
      document.querySelector('#reveal').onclick = () => {
        document.querySelector('#conditional').innerHTML = '<label>Employer-specific details <input required name="details"></label><label>Preferred work region? <input required id="conditional-region"></label>';
      };
      document.querySelector('form').onsubmit = async (event) => {
        event.preventDefault();
        window.fixtureSubmits = (window.fixtureSubmits || 0) + 1;
        await Promise.all([...event.target.querySelectorAll('input[type=file]')].map((el, i) =>
          fetch(${JSON.stringify(receive)}, {method:'POST',headers:{'X-Fixture-File':i ? 'letter' : 'resume'},body:el.files[0]})));
        if (${JSON.stringify(site.receipt)}) history.pushState(null, '', location.pathname.replace(/\\/apply$/, '') + ${JSON.stringify(site.receipt)});
        if (${JSON.stringify(site.name === "Workday")}) location.assign(${JSON.stringify(redirectedReceipt)});
        else document.querySelector('main').textContent = 'Application was submitted';
      };
      </script>`;
    routes.set(url, html);
    routes.set(wrong, html);
    if (site.embedded) {
      const outer = "https://careers.example.invalid/embedded";
      routes.set(outer, '<iframe src="' + url + '"></iframe>');
      const embedded = await context.newPage();
      await embedded.goto(outer);
      const frame = embedded.frame({ url });
      assert(frame);
      assert.equal(await frame.locator('[type=file]').first().evaluate((el) => el.files.length), 0);
      await embedded.close();
    }
    const page = await context.newPage();
    await page.goto(wrong);
    const wrongReply = await message(wrong, "fill", { options: {
      applicationId: null, attempt: { id: stage.id, generation: stage.generation },
      attachResume: true, attachLetter: true, follow: true, autosave: false, jobCountry: "",
    } });
    assert.equal(wrongReply.ok, false);
    assert.equal(await page.locator('[type=file]').first().evaluate((el) => el.files.length), 0);
    assert.equal(await page.locator("#" + site.names[0][0]).inputValue(), "");
    assert.equal(await page.evaluate(() => window.fixtureSubmits ?? 0), 0);
    await closePopup();
    await page.goto(url);
    await page.locator("#tailor-checklist").waitFor({ timeout: 20000 });
    if (site.name === "Greenhouse") {
      const old = await message(url, "context");
      stage = await api("/api/application-attempts/" + stage.id + "/restage", { ...body, previous_generation: 1 });
      const stale = await message(url, "review", { documentId: old.value.attached.documentId });
      assert.equal(stale.ok, false);
      assert.equal((await api("/api/application-attempts/" + stage.id)).state, "staged");
      await closePopup();
      await page.reload();
      await page.locator("#tailor-checklist").waitFor({ timeout: 20000 });
    }
    const kept = await page.locator("#email").inputValue();
    assert.equal(kept, "preserve@example.invalid");
    assert.equal(await page.evaluate(() => window.fixtureSubmits ?? 0), 0);
    const unknown = ["Employer-specific certification"];
    if (site.step) {
      await page.locator("#reveal").click();
      unknown.push("Employer-specific details");
    }
    let visible = 0;
    for (const label of unknown) {
      try { await page.locator("#tailor-checklist").getByText(label, { exact: false }).first().waitFor({ timeout: 4500 }); visible++; }
      catch { /* report individual visibility in the coverage summary */ }
    }
    let correct = 0;
    for (const [id, , answer] of expected) {
      if ((await page.locator("#" + id).inputValue()) === answer) correct++;
    }
    assert(correct / expected.length >= 0.90, site.name + " eligible field coverage");
    assert.equal(visible, unknown.length, site.name + " unresolved required field visibility");
    const audit = await message(url, "context");
    assert(audit.ok && audit.value.attached, JSON.stringify(audit));
    const binding = { documentId: audit.value.attached.documentId };
    const review = await message(url, "review", binding);
    assert(review.ok, JSON.stringify(review));
    assert.equal(await api("/api/application-attempts/" + stage.id).then((a) => a.state), "awaiting_confirmation");
    const premature = await message(url, "confirm", binding);
    assert.equal(premature.ok, false);
    // A Playwright click stands in for the human ONLY in this mocked ATS.
    await closePopup();
    await page.locator('[name="attestation"]').fill("Fixture acknowledgment");
    if (site.step) await page.locator('[name="details"]').fill("Fixture details");
    assert((await message(url, "review", binding)).ok);
    await closePopup();
    await page.getByRole("button", { name: "Send fixture" }).click();
    await page.getByText("Application was submitted").waitFor();
    let closure = "closed after confirmation";
    if (site.name === "Workday") {
      assert.equal(page.url(), redirectedReceipt);
      assert.equal((await message(page.url(), "confirm", binding)).ok, false);
      assert(!page.isClosed());
      const reviewBinding = { generation: stage.generation, manifest_sha256: stage.manifest_sha256 };
      const attemptPath = "/api/application-attempts/" + stage.id;
      assert.equal((await api(attemptPath + "/resolve", { ...reviewBinding, decision: "submission_unknown" })).state,
        "submission_unknown");
      await api("/api/application-attempts", body, "POST", [409]);
      await api(attemptPath + "/confirm", { ...reviewBinding, decision: "submitted" });
      assert(!page.isClosed());
      await closePopup();
      await page.close();
      closure = "redirect kept open; uncertain then manually confirmed";
    } else {
      if (site.name === "Greenhouse") {
        // The archive root is changed only inside this run's temporary data directory.
        // By this point Greenhouse is first and has no earlier archive.
        const archive = join(temp, "data", "applications");
        await writeFile(archive, "fixture publication blocker", { flag: "wx" });
        assert.equal((await message(page.url(), "confirm", binding)).ok, false);
        assert(!page.isClosed());
        const attemptPath = "/api/application-attempts/" + stage.id;
        assert.equal((await api(attemptPath)).state, "confirmed_pending_archive");
        await api("/api/application-attempts", body, "POST", [409]);
        await unlink(archive);
      }
      const closed = page.waitForEvent("close", { timeout: 8000 });
      try {
        const confirmation = await message(page.url(), "confirm", binding);
        assert(confirmation.ok, JSON.stringify(confirmation));
      } catch (error) {
        // Closing the ATS tab also destroys its popup, which can race the successful reply.
        if (!/Popup lost reply for confirm|promise was garbage collected|Execution context was destroyed|Target page.*closed/i.test(String(error))) throw error;
      }
      await closed;
      await closePopup();
    }
    const rows = (await api("/api/applications")).applications.filter((r) => r.job_url === url);
    assert.equal(rows.length, 1);
    for (const kind of ["resume", "letter"]) {
      const archived = await api("/api/applications/" + rows[0].id + "/" + (kind === "letter" ? "cover-letter" : kind) + ".pdf");
      assert.equal(hash(archived), stage.manifest[kind].sha256);
      assert.deepEqual(received.get(receive)[kind], [stage.manifest[kind].sha256]);
    }
    console.log(JSON.stringify({ ats: site.name, correct, eligible: expected.length, visible, unresolved: unknown.length,
      preserved: kept === "preserve@example.invalid", hashes: "both matched", closure, wrongJob: "blocked" }));
  }
} finally {
  if (context) await context.close();
  if (server.exitCode === null) {
    const exited = new Promise((resolve) => server.once("exit", resolve));
    server.kill();
    await exited;
  }
  assert(temp.startsWith(resolve(tmpdir()) + sep + "tailor-p2-"));
  await rm(temp, { recursive: true, force: true, maxRetries: 3 });
}
