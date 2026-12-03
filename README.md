# tailor

A local app that tailors a LaTeX resume to each job posting without ever making things up.

Import your resume once. For each posting, tailor picks your most relevant experience and wordings, fits it on one page, scores the match, and archives the exact PDF you sent. It can also draft a cover letter and screening answers, and queue jobs to prepare in the background.

**Every line the AI writes is fact-checked against your own resume before you can use it.** A bullet, cover-letter paragraph or answer may only state numbers and technologies that appear in the bullets it cites, and may not claim more ownership than they show ("led" needs a bullet that says led). Anything that fails the check never reaches the page.

## Stack

| Part | Tech |
|---|---|
| Backend | Python 3.12, FastAPI, SQLite, `pdflatex` |
| Frontend | React, Vite, TypeScript |
| Browser extension | Fills application forms from your saved answers and drafts answers to their questions |
| AI (optional) | Claude Code CLI, Anthropic API, or a local model through Ollama; tailoring works with none of them |

It runs only on `127.0.0.1`, and your data stays in `private/`, which git ignores.

## Run it

Needs Python 3.12, [uv](https://docs.astral.sh/uv/), Node 22+ and [MiKTeX](https://miktex.org/download) or [TeX Live](https://tug.org/texlive/).

```powershell
Copy-Item .env.example .env
cd backend;  uv sync --extra dev
cd ../frontend;  npm install;  npm run build
cd ../backend;  uv run python -m app.main     # http://127.0.0.1:8417
```

## Test it

```powershell
cd backend;  uv run pytest          # ~800 tests; those needing pdflatex skip without it
cd ../frontend;  npm test;  npm run typecheck
```

## Layout

```
backend/app/   by feature: importing/, tailor/, rewrite/ (AI + fact-check), letter/, screening/, to_apply/, export/, suggestions/ + palbridge/ (pal)
frontend/      React UI, served by the backend from frontend/dist
extension/     browser extension
```

The [full guide](docs/guide.md) covers each screen, what each AI call sends, settings, troubleshooting and dev mode.
