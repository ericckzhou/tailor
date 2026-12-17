# tailor: full guide

The short version is in the [README](../README.md).

## Quick start

### 1. Install the tools

| Tool | Version | Why |
|---|---|---|
| [Python](https://www.python.org/downloads/) | 3.12 | Runs the app |
| [uv](https://docs.astral.sh/uv/getting-started/installation/) | any recent | Installs and runs the Python side |
| [Node.js](https://nodejs.org/) | 22 or newer | Builds the web page |
| [MiKTeX](https://miktex.org/download) or [TeX Live](https://tug.org/texlive/) | any recent | Builds the PDFs (`pdflatex`) |

**MiKTeX users:** open MiKTeX Console → Settings and turn on **Install missing packages on-the-fly**. Otherwise the first PDF build stops to ask about every package.

### 2. Set up (once)

From the repo root:

```powershell
Copy-Item .env.example .env      # macOS/Linux: cp .env.example .env

cd backend
uv sync --extra dev

cd ../frontend
npm install
npm run build
```

The default settings in `.env` work as is.

### 3. Start it

```powershell
cd backend
uv run python -m app.main
```

Open **http://127.0.0.1:8417** in your browser. To stop, press `Ctrl+C` in the terminal.

### 4. Your first tailored resume

1. **Profile tab:** upload your resume's `.tex` file, check what was found, and import it. [Jake's resume template](https://github.com/jakegut/resume) is read directly; for any other template, tailor offers to have Claude read it into a draft that you review before anything is saved.
2. **Tailor tab:** paste a job posting (or its link, then **Fetch posting**) and click **Tailor**. Review the preview, then click **Save application**.
3. **Applications tab:** update each application's status as you hear back.

## Using tailor

### Profile

Your resume's experience, projects, skills and bullets. Each bullet can have several approved wordings:

- Add or edit wordings yourself, or click **Suggest wordings** to have the AI propose some. Every suggestion is fact-checked before you can add it.
- Under **Other wordings**, set a bullet's **Default wording** to use it whenever it fits, instead of the best match.
- Upload a new `.tex` file any time to replace your profile.

### To apply

A list of jobs you mean to apply to. Paste a job's link and click **Add to queue**; the posting is read from it. If the link can't be read (LinkedIn and Indeed need a login), paste the posting instead. With the browser extension, **Add to To apply** queues the posting on the page you're on.

Each job is prepared as soon as it's added, one at a time, when an AI is on: the page is tailored, missing terms get suggested fills, a cover letter is drafted (unless you untick **Draft a cover letter for each job**), and for Greenhouse jobs the application's written questions get draft answers, using your starred answers where a question asks the same thing. Each job shows what was prepared, or why it couldn't be, with **Prepare again**. Nothing is applied or sent: every draft waits for your review.

When you're ready for a job, click **Tailor** (or **Review**, once it's prepared): the Tailor tab opens with its posting. A prepared job comes already tailored, with its missing-term proposals to tick and its cover letter to read, and a note says what was prepared. Saving the application moves the job to **Applied**, with a link to the application.

**Staged, not recorded yet** lists the jobs you staged with **Save and apply** (see [Tailor](#tailor)) and haven't settled. Normally the extension's **I submitted this** settles them from the job's tab; this list is for when that tab is gone:

- **Confirm submitted**: you sent it. The exact staged PDFs are archived as the application and the job moves to Applied. If your profile changed since staging, it is still archived as sent, with a warning noted.
- **Cancel** (staged, not sent): releases the job; nothing is recorded.
- **Not submitted**: for one already approved for sending that you didn't send.
- **Finish saving**: for one confirmed as sent whose files couldn't be saved the first time.

On the application form, the extension's **Draft answers** uses the answers prepared for that job (found by the saved application, or by the form's link being the job's link) instead of asking the AI again; each is fact-checked again first, and only questions that weren't prepared go to the AI.

### Tailor

Paste a posting and click **Tailor**. tailor fills in the company and role, picks the most relevant entries and wordings, and shows:

- a live PDF preview, kept to one page if you like
- a **match score**: how much of what the posting asks for is on the page
- which posting terms your resume covers, and which it's missing

**From a link:** paste the posting's link and click **Fetch posting** instead of copying the text. Greenhouse, Lever, Ashby and Workable postings are read through each board's public API; any other job page is read as a web page. Sites that need a sign-in (LinkedIn, Indeed) can't be read, so paste those postings instead. The link is saved as the application's **Job link**. tailor only fetches public web addresses, never your local network, and sends nothing but the link itself.

**Already applied?** If you've saved an application with the same posting link, or the same company and a similar role ("Sr. Backend Developer" counts as "Backend Developer"), the Tailor tab says so and links to it.

Then you can fine-tune the page:

- **Edit:** change bullets and skills for this resume only. Your profile stays as it is.
- **Fill missing terms:** the AI looks for experience that backs each missing term and proposes a skill line and small bullet changes. Nothing changes until you tick a proposal. Changes show as a diff (struck red = removed, green = added). The proposals are kept, so you don't pay for the same AI run twice.

**Cover letter (optional):** tick **Let Claude read the job posting to write it**, add anything you want it to know ("keep it under 250 words", "I'm relocating to Toronto"), and click **Write cover letter**. Each paragraph names the experience it draws on and is fact-checked against your profile, like a bullet: it may only state numbers from the bullets it cites, technologies those bullets, their projects or your skills section name, and no more ownership than the bullets show ("led" needs a bullet that says led). Edit the paragraphs freely; each is checked again when you click outside it, and **Save application** waits until every paragraph passes or you untick **Send it with this application**. **Save PDF** saves it as `Firstname-Lastname-Cover-Letter.pdf`, with the same header and fonts as your resume.

**Save application or Save and apply:** **Save application** records an application you have already sent. **Save and apply** (shown when there's a job link) stages the resume and cover letter instead, opens the job page in a new tab and clears the Tailor tab for the next job; nothing counts as applied yet. With the browser extension's auto-fill on, opening the job's application form on Greenhouse, Lever, Ashby or Workday attaches the staged PDFs first, waits while the site reads them, and fills the fields still empty. You check the form and click Submit yourself, then click **I submitted this** (on the site's confirmation page, or in the extension's popup): the exact staged PDFs are archived as the application, and the tab closes. See [extension/README.md](../extension/README.md).

Your work on this tab, including the cover letter, survives switching tabs and reloading the page. Clearing the posting starts fresh.

### Applications

Every application you saved, with its date, match score, status (applied, interviewing, offer, rejected, withdrawn) and the exact PDF that was sent, plus the cover letter if you sent one.

### Where exported resumes are saved

**Save application** keeps two things for each application:

- **The PDF**, as a plain file named after the job, all in one folder:

  ```
  private/applications/<date>_<company>_<role>.pdf
  ```

  For example, `private/applications/2026-12-01_acme_software-developer.pdf`. If the same date, company and role come up again, a `-2`, `-3`, and so on is added.

  The **Download** button on the Applications page names your copy `Firstname-Lastname-Resume-Company.pdf`, so the file says whose it is and where it went. If you attach the file straight from `private/applications/`, it keeps the job name, so rename it first.

  A cover letter sent with the application sits next to it as `<date>_<company>_<role>.letter.pdf` and downloads as `Firstname-Lastname-Cover-Letter-Company.pdf`.
- **Everything else**, in one database file, `private/tailor.db`: company, role, link, date, status, match score, the job posting, what was picked, dropped and matched, any bullet and skill edits and missing terms you confirmed for this resume, the cover letter's text, and the LaTeX and resume content the PDF was built from.

To back up your applications, copy the whole `private/` folder. Copy it while tailor is stopped: the database also uses `tailor.db-wal` and `tailor.db-shm` files while it runs.

If you used an older version of tailor, its application folders (with `application.json`, `posting.txt`, `tailoring.json` and so on) are imported into the database the first time tailor starts. Each PDF moves out of its folder to `private/applications/<id>.pdf`, and the other files are moved to `private/applications.imported/` as a backup. You can delete that folder once you've checked the Applications page.

Downloading a PDF also opens a **Save as** dialog in Chrome and Edge, so you can keep an extra copy wherever you like. Firefox and Safari save to your downloads folder unless "Always ask where to save files" is on. The copy in `private/applications/` is always kept either way.

Deleting an application takes it off the list but keeps its details in the database, and moves its PDF to `private/applications/.trash/`. Right after a delete, the Applications page shows an **Undo** button that puts the application and its PDF back. (Moving the file back by hand won't bring it back to the list.)

## Status changes from your mail (optional, with pal)

Tailor can't see your email. [pal](https://github.com/ericckzhou/pal), your own assistant, can: it reads replies to your applications ("next steps", "unfortunately", interview invites) and suggests the new status. Tailor works the same without it.

**Turn it on:** on the **Settings** tab, tick **Let pal suggest statuses**. Then, in pal, add Tailor as a connection and give it this `tailor` folder. pal starts `tailor-mcp` from it (`backend/.venv/Scripts/python -m app.palbridge`), so Tailor doesn't need to be running.

**What pal can do:**

- **See your applications:** each one's company, role, date, status and job link. Nothing else: no resume, posting, cover letter, answers or files.
- **Suggest a status:** assessment, interviewing, offer or rejected, with a one-line reason and a link to the email. A suggestion is only kept when it's a step forward (never back to an earlier stage, never for an application you rejected or withdrew), and each email is suggested once.
- **Give the date:** when the email names a day (and time) for the interview, or the deadline of an assessment or offer, the suggestion shows it. **Set to** then also adds it as a milestone (Interview, Online assessment or Offer deadline), unless the application already has one of that kind on that day.

**What you see:** the suggestion appears on the **Applications** tab under the application's status, with **Open email**, **Set to** and **×**. Nothing changes until you pick **Set to**. If you change the status yourself first, the suggestion goes away.

Tailor keeps only the email's Gmail id, its date, pal's reason and the date it gives, never the email itself. Untick the box to stop pal at once; it's checked on every call.

After updating Tailor, restart it. If pal's `tailor-mcp` upgraded the database first, the running app stops with "restart tailor to load the update".

## AI suggestions (optional)

Pick the source with the **Claude | Local** toggle in the top right. Your choice is remembered.

| Option | How to set it up |
|---|---|
| **Claude, with your Claude plan** | Install [Claude Code](https://claude.com/claude-code) and run `claude` once to sign in. That's it; no API key needed. |
| **Claude, with an API key** | Set `ANTHROPIC_API_KEY` in `.env`. |
| **Local (nothing leaves your computer)** | Install [Ollama](https://ollama.com), run `ollama pull llama3.1`, leave it running, and switch the toggle to *Local*. Models of 7B or more work best; smaller ones fail the fact-check more often. |
| **Off** | Set `TAILOR_AI_PROVIDER=off` in `.env`. |

What the AI sees:

- **Suggest wordings** sends only that one bullet.
- **Fill missing terms** sends the missing terms, the bullets on the page and their technologies, your projects' tech lists and your skill categories. It never sends the posting text or your contact details.
- **Write cover letter** sends the posting text, but only after you tick the box that allows it (or, for jobs on the To apply tab, while **Draft a cover letter for each job** is ticked; it is on by default). It also sends the company and role, the bullets on the page with their job titles and employers, your projects, schools and degrees, your skills, and what you typed under *Anything to add*. It never sends your name, contact details or locations; the header, greeting and sign-off are added on your computer.
- **Draft answers** (in the browser extension) runs only when you click it on an application form. It sends the form's open questions, the company and role, the job's posting (the one saved with the application, or the one on the page), and your experience: bullets with their job titles and employers, projects, schools and degrees, and skills, plus the questions you starred (never their answers). It never sends your name, contact details or locations. Each draft is fact-checked like a cover letter; a question the AI says asks the same thing as a starred one gets your starred answer word for word. The To apply tab's prep does the same for a Greenhouse job's written questions.

- **Import a non-Jake resume** runs only when you click **Send to Anthropic and extract** after the Jake's-template reader can't read your file. It sends the whole `.tex` source (comments blanked out), so this one does include your name and contact details. Every value in the draft must appear in the source as written, and nothing is saved until you approve it.
- **Autofill** (in the browser extension) asks the AI only about form fields its own rules couldn't place. It sends those fields' labels and options and the names of your saved answers (never their values), so nothing personal is sent.

Claude Code runs headless, with no tools, settings, hooks or MCP servers.

## Settings

Settings live in `.env` in the repo root. A variable set in your shell wins over the file, e.g. `$env:TAILOR_PORT = "9000"; uv run python -m app.main`.

| Variable | Default | What it does |
|---|---|---|
| `TAILOR_PORT` | `8417` | Port the app runs on (always `127.0.0.1`) |
| `TAILOR_HOME` | `<repo>/private` | Where your profile and applications are kept |
| `TAILOR_AI_PROVIDER` | `auto` | AI to start with: `auto`, `claude-code`, `anthropic`, `local` or `off` |
| `TAILOR_AI_MODEL` | provider default | Claude model to use |
| `TAILOR_CLAUDE_BIN` | `claude` on `PATH` | Path to the Claude Code program |
| `ANTHROPIC_API_KEY` | unset | Use the Anthropic API directly (`auto` prefers it when set) |
| `TAILOR_LOCAL_LLM_URL` | `http://127.0.0.1:11434/v1` | Local AI server (Ollama). For LM Studio use `http://127.0.0.1:1234/v1`. |
| `TAILOR_LOCAL_LLM_MODEL` | first model listed | Local model, e.g. `llama3.1:8b` |
| `TAILOR_DEV` | `0` | `1` allows the UI dev server (see [For developers](#for-developers)) |
| `TAILOR_UI_DIR` | `<repo>/frontend/dist` | Built UI to serve |

`.env` is git-ignored. Keep it that way if you put an API key in it.

## Updating

After pulling new changes, run `uv sync --extra dev` in `backend/` and `npm install; npm run build` in `frontend/`. Then restart the app.

## Troubleshooting

| Problem | Fix |
|---|---|
| "pdflatex is not installed or not on PATH" | Install MiKTeX or TeX Live, then restart the app. Without it the app runs, but there's no preview, export or saving. |
| The first PDF build hangs (MiKTeX) | Turn on **Install missing packages on-the-fly** in MiKTeX Console. |
| "address already in use" | Another program is using port 8417. Set a different `TAILOR_PORT` in `.env`. |
| "cannot reach the tailor server" | The app isn't running. Start it with `uv run python -m app.main` in `backend/`. In dev mode, also check that `TAILOR_DEV=1`. |
| Blank page or an old version of the page | Rebuild the UI (`cd frontend; npm run build`) and hard-refresh with `Ctrl+Shift+R`. |
| AI suggestions unavailable | Run `claude` once in a terminal to sign in, set `ANTHROPIC_API_KEY`, or switch to *Local*. |

## For developers

### Seeing your code changes

Port 8417 serves a **built copy** of the UI from `frontend/dist`, and the backend doesn't reload on its own:

| You changed | Normal run (port 8417) | Dev mode (port 5417) |
|---|---|---|
| UI code in `frontend/src` | Run `npm run build` in `frontend/`, then hard-refresh (`Ctrl+Shift+R`) | Appears as soon as you save |
| Backend code in `backend/app` | Restart the backend | Restart the backend |

### Dev mode (instant UI updates)

1. Set `TAILOR_DEV=1` in `.env`. Without it the backend refuses the dev server and the page shows "cannot reach the tailor server".
2. Start both servers, in two terminals:

   ```powershell
   # terminal 1: the backend
   cd backend
   uv run python -m app.main

   # terminal 2: the UI dev server
   cd frontend
   npm run dev
   ```

3. Open **http://127.0.0.1:5417** (not 8417).

When you're done, run `npm run build` so port 8417 has your changes too.

### Tests

```powershell
cd backend
uv run pytest            # tests needing pdflatex or your real resume skip when those are missing

cd ../frontend
npm test
npm run typecheck
```

### Project layout

```
backend/      FastAPI app (Python): import, fact-check, tailoring, PDF export, archive
  app/          source by feature: latex/, importing/, profile/, tailor/, rewrite/, letter/, screening/, to_apply/, extension/, export/ (verify/ backs the importer tests)
  tests/
frontend/     React + Vite UI (TypeScript), built into frontend/dist and served by the backend
private/      your data: profile/, applications/, ai.json (git-ignored)
.env.example  settings template; copy it to .env
```
