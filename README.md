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
| `TAILOR_AI_PROVIDER` | `auto` | First-run choice: `auto`, `claude-code`, `anthropic`, `local` or `off` |
| `TAILOR_AI_MODEL` | provider default | Claude model for suggestions |
| `TAILOR_LOCAL_LLM_URL` | `http://127.0.0.1:11434/v1` | OpenAI-compatible local server (Ollama; LM Studio is `http://127.0.0.1:1234/v1`) |
| `TAILOR_LOCAL_LLM_MODEL` | first model listed | Local model to use, e.g. `llama3.1:8b` |
| `ANTHROPIC_API_KEY` | unset | Use the Anthropic API directly (preferred by `auto` when set) |
| `TAILOR_CLAUDE_BIN` | `claude` on PATH | Claude Code executable |

AI suggestions need no API key: with `auto`, a logged-in [Claude Code](https://claude.com/claude-code) CLI is used, counting toward your Claude plan. It runs headless with no tools, settings, hooks or MCP servers. Only the one bullet being reworded and the posting terms it already claims are sent. Suggestions are fact-checked and never saved unless you add them. Set `TAILOR_AI_PROVIDER=off` to disable.

To keep everything on your machine, switch the top-right **Claude | Local** toggle to *Local*. It uses any OpenAI-compatible server; with [Ollama](https://ollama.com), run `ollama pull llama3.1` and leave Ollama running. The toggle's choice is saved in `TAILOR_HOME/ai.json`. Local output goes through the same fact-check; small models more often fail it or return malformed JSON, so a 7B+ instruction model works best.

## Test

```powershell
cd backend; .venv\Scripts\python -m pytest     # TeX tests skip without pdflatex
cd frontend; npm test; npm run typecheck
```
