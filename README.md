# tailor

Local, fact-checked resume tailoring. Import a LaTeX resume (Jake's template), keep several approved wordings per bullet, tailor to a job posting, and export a one-page PDF archived per application. Everything runs on `127.0.0.1`; personal data lives in the git-ignored `private/` folder.

Tailoring never writes new claims. Every wording on the page is either approved by you and fact-checked against the bullet's recorded numbers, technologies and level of ownership, or flagged as unverified.

## Requirements

- Python 3.12 and [uv](https://docs.astral.sh/uv/)
- Node.js 22+
- `pdflatex` on `PATH` (e.g. MiKTeX) for PDF export, page fitting and PDF verification

## Run

```powershell
# once
cd backend; uv venv; uv pip install -e ".[dev]"
cd ../frontend; npm install; npm run build

# start: serves the API and the built UI at http://127.0.0.1:8765
cd ../backend; .venv\Scripts\python -m app.main
```

### Develop the UI with hot reload

```powershell
# terminal 1
cd backend; $env:TAILOR_DEV = "1"; .venv\Scripts\python -m app.main
# terminal 2: http://127.0.0.1:5173, proxied to the API
cd frontend; npm run dev
```

## Configuration

| Variable | Default | Purpose |
|---|---|---|
| `TAILOR_HOME` | `<repo>/private` | Profile and application archive |
| `TAILOR_PORT` | `8765` | API port (loopback only) |
| `TAILOR_DEV` | off | Also accept the Vite dev server's origin |
| `TAILOR_UI_DIR` | `<repo>/frontend/dist` | Built UI to serve |
| `ANTHROPIC_API_KEY` | unset | Turns on AI-suggested rewordings |
| `TAILOR_AI_MODEL` | `claude-opus-5-5` | Model used for suggestions |

AI suggestions are opt-in. When on, only the one bullet being reworded and the posting terms it already claims are sent to the Anthropic API. Suggestions are fact-checked and never saved unless you add them.

## Test

```powershell
cd backend; .venv\Scripts\python -m pytest     # TeX tests skip without pdflatex
cd frontend; npm test; npm run typecheck
```
