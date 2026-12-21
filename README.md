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

Needs Python 3.12, [uv](https://docs.astral.sh/uv/), Node 24 LTS (24.15 or newer) and [MiKTeX](https://miktex.org/download) or [TeX Live](https://tug.org/texlive/).

On Windows, double-click `run-tailor.cmd` or run it from the repo root:

```powershell
.\run-tailor.cmd
```

The launcher installs missing dependencies, builds the frontend and extension, and runs the backend,
which also serves the frontend at `http://127.0.0.1:8417` by default. Use Ctrl+C to stop it.
Tailor reads its existing `.env` if present; the launcher does not change it.

In Chrome or Edge, [load and pair the unpacked extension](extension/README.md#install) from
`extension/dist` once. On later runs, click **Reload** on the extension card to pick up the rebuilt files.

## Test it

```powershell
cd backend;  uv run pytest          # ~800 tests; those needing pdflatex skip without it
cd ../frontend;  npm test;  npm run typecheck
```

## Security

Tailor listens on `127.0.0.1` only, and every request names one of three callers:

- **the app** (`X-Tailor-Client: ui`): everything, including recording, approving and confirming an application;
- **the browser extension** (`Authorization: Bearer tlr_...`, from Settings -> Connect extension): only `/api/ext/...`;
- **an agent** such as Hermes (`Authorization: Bearer tla_...`, from Settings -> Connect agent, shown once; keep it in the agent's own environment, e.g. `TAILOR_AGENT_TOKEN`): only the routes in `AGENT_ALLOW` in `backend/app/core/security.py`. It can queue, prepare and stage documents, and read workflow summaries. Raw profiles, answer banks, PDF contents and submission actions are restricted to the app or extension where applicable. Sent with `X-Tailor-Client` or an `Origin`, it is refused.

**Save and apply** stages the documents. Use the extension to fill the exact job's form and attach the PDFs. Check the final form, then click **Review complete** in the extension and submit on the ATS yourself. Use **I submitted this** when the extension sees a receipt in the reviewed document. For redirects, unsupported forms or lost browser state, use **Confirm submitted** or **Unsure if submitted** in To apply as appropriate. [Implementation and deployment notes](docs/autoapply-plan.md)

### Limits of protection against your own processes

The agent token stops **accidental** unauthorized operations, such as a wrong skill step or a mistake by the model. It is **not a security boundary** against a hostile process running as your Windows user. Such a process can:
- send `X-Tailor-Client: ui` (with or without a made-up `Origin`) and reach every UI endpoint, including approve and confirm;
- read the extension token from Chrome's extension storage on disk, and read `<home>/agent.json` digests, `private/`, the database and the Chrome profile;
- drive the browser through screen input.

Separating Windows users or sandboxing Hermes is **deferred** until a threat assessment justifies it. Origin checks and SKILL.md instructions are **not** counted as boundaries anywhere in this plan. What actually protects you:
1. The extension structurally cannot click Submit.
2. Hermes has no actuator in application tabs.
3. Agent requests are refused on the server even when the model asks for something else.

## Layout

```
backend/app/   by feature: importing/, tailor/, rewrite/ (AI + fact-check), letter/, screening/, to_apply/, export/, suggestions/ + palbridge/ (pal)
frontend/      React UI, served by the backend from frontend/dist
extension/     browser extension
```

The [full guide](docs/guide.md) covers each screen, what each AI call sends, settings, troubleshooting and dev mode.

## Licensing and distribution

Tailor is licensed under the [GNU Affero General Public License, version 3 only](LICENSE).
The backend includes an adapted LaTeX template with its own [MIT notices](backend/THIRD_PARTY_NOTICES.md).
The frontend and extension builds include the project license and their third-party notices.
Inter and Source Serif 4 remain under the SIL Open Font License.

For a source release, export a reviewed commit with `git archive`. The backend's
standard packages are built with `uv build` from `backend/`. Build the frontend
and extension separately with `npm ci` and `npm run build` in each directory.
Distribute their `dist/` directories with the notices intact and provide the
Corresponding Source for the exact distributed revision under the AGPL.
For modified versions that users can access over a network, provide those users
with the source offer required by section 13.

Python dependencies, browsers, TeX distributions, inference runtimes and model
weights are obtained separately. Application data, configuration secrets and
browser profiles belong outside the release artifacts.
