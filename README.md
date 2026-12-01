# tailor

Local, fact-checked resume tailoring. Import your LaTeX resume once, keep several approved wordings for each bullet, tailor it to a job posting in one click, and save a one-page PDF for every application you send.

Everything runs on your own machine at `127.0.0.1`. Your resume and applications are stored in the git-ignored `private/` folder and are never committed.

Tailoring never makes up claims. Every line on the page is either a wording you approved (fact-checked against the bullet's recorded numbers, technologies and level of ownership) or is flagged as unverified.

## What it does

| Tab | What you do there |
|---|---|
| **Profile** | Import a resume written in [Jake's resume template](https://github.com/jakegut/resume) (`.tex`). Upload the file, then edit entries, skills and the approved wordings for each bullet. Under **Other wordings** you can set a bullet's **Default wording**. Tailoring then uses it instead of the best match, unless you pick a different wording for a particular resume. Upload a new `.tex` file any time to replace it. |
| **Tailor** | Paste a job posting. The company and role are filled in for you, the most relevant entries and wordings are picked, and you see a live PDF preview, a match score and the posting terms your resume does or doesn't cover. Optionally ask Claude or a local model to reword a bullet. Every suggestion is fact-checked, and nothing is saved unless you add it. Then save it as an application. |
| **Applications** | Every application you saved, with its date, match score and status (applied, interviewing, offer, rejected, withdrawn), plus the exact PDF that was sent. |

Each saved application is a folder under `private/applications/` holding the PDF, the LaTeX and resume content it was built from, the posting, and the tailoring report. Deleting an application moves its folder to `private/applications/.trash/`. To restore one, move its folder back and remove the date stamp the trash adds to the end of the folder name.

## Requirements

| Tool | Version | Used for |
|---|---|---|
| [Python](https://www.python.org/downloads/) | 3.12 | the backend |
| [uv](https://docs.astral.sh/uv/getting-started/installation/) | any recent | installing and running the backend |
| [Node.js](https://nodejs.org/) | 22 or newer | building the UI |
| `pdflatex`: [MiKTeX](https://miktex.org/download) or [TeX Live](https://tug.org/texlive/) | any recent | PDF preview, export and one-page fitting |

`pdflatex` is found on `PATH`, or in the standard MiKTeX and TeX Live install folders on Windows. So a fresh install works without restarting your terminal. With MiKTeX, turn on **Install missing packages on-the-fly** (MiKTeX Console → Settings), or the first build stops to ask about each package.

Without `pdflatex` the app still runs, but preview, export and saving applications are unavailable.

## Setup

Run these once, from the repo root:

```powershell
# 1. Settings: copy the example and adjust if you like (the defaults work as is)
Copy-Item .env.example .env          # macOS/Linux: cp .env.example .env

# 2. Backend: creates backend/.venv with all dependencies
cd backend
uv sync --extra dev

# 3. UI: install and build it into frontend/dist
cd ../frontend
npm install
npm run build
```

## Run

```powershell
cd backend
uv run python -m app.main
```

Open **http://127.0.0.1:8417**. The port comes from `TAILOR_PORT` in `.env`, so you don't need to pass it on the command line. Stop the server with `Ctrl+C`.

First time through:

1. **Profile:** upload your `.tex` resume, check what it found, and import it.
2. **Tailor:** paste a job posting, adjust what's on the page, and save it as an application.
3. **Applications:** update each one's status as you hear back.

Every PDF download opens a **Save as** dialog in Chrome and Edge, so you choose the folder. Firefox and Safari save to your download folder unless their "Always ask where to save files" setting is on.

After pulling new changes, run `uv sync --extra dev` in `backend/` and `npm install; npm run build` in `frontend/` again.

### Seeing code changes

Port 8417 serves a **built copy** of the UI from `frontend/dist`, not the source in `frontend/src`. Editing the source does nothing there until you rebuild, and the backend doesn't reload on its own either:

| You changed | On port 8417 (normal run) | On port 5417 (dev mode, below) |
|---|---|---|
| UI code in `frontend/src` | Run `npm run build` in `frontend/`, then hard-refresh the page (`Ctrl+Shift+R`). No restart needed. | Shows up as soon as you save. |
| Backend code in `backend/app` | Restart the backend (`Ctrl+C`, then `uv run python -m app.main`). | Same: restart the backend. |

### Working on the UI (dev mode, instant updates)

Use this while changing the UI, so edits appear as soon as you save.

1. Set `TAILOR_DEV=1` in `.env`. Without it, the backend refuses requests from the dev server and the page shows "cannot reach the tailor server".
2. Start both servers, in two terminals:

   ```powershell
   # terminal 1: the API (restart it after changing backend code)
   cd backend
   uv run python -m app.main

   # terminal 2: the UI, with /api passed through to the backend
   cd frontend
   npm run dev
   ```

3. Open **http://127.0.0.1:5417**, not 8417. Port 8417 still serves the old built copy.

The dev server reads `TAILOR_PORT` from the same `.env`, so both sides agree on the port. When you're done, run `npm run build` so port 8417 picks up your changes, and set `TAILOR_DEV` back to `0` if you like.

## Configuration

Settings are read from `.env` in the repo root (see [.env.example](.env.example)). A variable already set in your shell takes priority over the file, which is handy for a one-off change:

```powershell
$env:TAILOR_PORT = "9000"; uv run python -m app.main
```

| Variable | Default | Purpose |
|---|---|---|
| `TAILOR_PORT` | `8417` | Port the app is served on (always `127.0.0.1`) |
| `TAILOR_DEV` | `0` | `1` lets the Vite dev server (port 5417) call the API |
| `TAILOR_HOME` | `<repo>/private` | Where the profile and application archive are kept |
| `TAILOR_UI_DIR` | `<repo>/frontend/dist` | Built UI to serve |
| `TAILOR_AI_PROVIDER` | `auto` | First-run AI choice: `auto`, `claude-code`, `anthropic`, `local` or `off` |
| `TAILOR_AI_MODEL` | provider default | Claude model for suggestions |
| `TAILOR_CLAUDE_BIN` | `claude` on `PATH` | Claude Code executable |
| `ANTHROPIC_API_KEY` | unset | Use the Anthropic API directly (`auto` prefers it when set) |
| `TAILOR_LOCAL_LLM_URL` | `http://127.0.0.1:11434/v1` | OpenAI-compatible local server (Ollama; LM Studio is `http://127.0.0.1:1234/v1`) |
| `TAILOR_LOCAL_LLM_MODEL` | first model listed | Local model to use, e.g. `llama3.1:8b` |

`.env` is git-ignored. If you put an API key in it, keep it that way.

## AI rewording (optional)

Rewording suggestions are optional. Tailoring works without them, and the top-right **Claude | Local** toggle picks the source. The choice is saved in `private/ai.json`.

- **Claude, no API key:** with `auto`, a logged-in [Claude Code](https://claude.com/claude-code) CLI is used, counting toward your Claude plan. Install it and run `claude` once to sign in. It runs headless with no tools, settings, hooks or MCP servers.
- **Claude, with an API key:** set `ANTHROPIC_API_KEY` in `.env`.
- **Local, nothing leaves your machine:** install [Ollama](https://ollama.com), run `ollama pull llama3.1`, leave it running, and switch the toggle to *Local*. Any OpenAI-compatible server works (set `TAILOR_LOCAL_LLM_URL`). Small models fail the fact-check or return malformed output more often, so a 7B+ instruction model works best.
- **Off:** set `TAILOR_AI_PROVIDER=off`.

Rewording one bullet sends only that bullet and the posting terms it already claims. Every suggestion goes through the same fact-check as your own wordings.

**Fill missing terms** (on the Tailor tab) sends the posting's missing key terms, the bullets on the page with the technologies each claims, the projects' tech lists and your skill categories, but never the posting text or contact details. For each missing term, the AI says whether your resume backs it up and why, then proposes a skill line and small bullet changes. Each bullet change is fact-checked with only that one term allowed. Nothing changes until you tick it, the changes show as a diff (struck red = removed, green = added), and they apply to that resume only.

## Tests

```powershell
cd backend
uv run pytest            # tests that need pdflatex or your real resume skip when those are missing

cd ../frontend
npm test
npm run typecheck
```

## Troubleshooting

| Problem | Fix |
|---|---|
| "pdflatex is not installed or not on PATH" | Install MiKTeX or TeX Live (see [Requirements](#requirements)), then restart the backend. |
| PDF build hangs or fails on first use with MiKTeX | Turn on *Install missing packages on-the-fly* in MiKTeX Console. |
| "address already in use" on start | Something else is using port 8417. Change `TAILOR_PORT` in `.env`. |
| The page loads but shows "cannot reach the tailor server" | The backend isn't running, or (in dev mode) `TAILOR_DEV=1` isn't set. |
| A blank page, an old UI, or UI changes not showing | Port 8417 serves the built copy. Rebuild it (`cd frontend; npm run build`) and hard-refresh, or use [dev mode](#working-on-the-ui-dev-mode-instant-updates) on port 5417. |
| Backend changes not taking effect | The backend doesn't reload on its own. Restart it. |
| Claude suggestions unavailable | Run `claude` once in a terminal to sign in, or set `ANTHROPIC_API_KEY`, or switch to *Local*. |

## Project layout

```
backend/      FastAPI app (Python): import, fact-check, tailoring, PDF export, archive
  app/          source, by feature: latex/, profile/, tailor/, rewrite/, export/ (verify/ backs the importer tests)
  tests/
frontend/     React + Vite UI (TypeScript), built into frontend/dist and served by the backend
private/      your data: profile/, applications/, ai.json (git-ignored)
.env.example  settings template; copy to .env
```
