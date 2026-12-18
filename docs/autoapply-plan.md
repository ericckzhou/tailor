# Autoapply implementation plan

P0 verified the `17054aa` working snapshot and the existing `origin/main` baseline at `a7030b3` on December 17, 2026. This plan supersedes the phase sequencing in the local Rev. 3 proposal. The original plans remain useful as design history.

## Verified baseline

- The working tree is still on `17054aa` with its pre-existing edits and untracked files. P0 copied the tracked baseline and overlaid every changed or untracked source file in an isolated snapshot. A separate snapshot came from `git archive a7030b3`. The reconciliation is an isolated comparison and a baseline decision. Applying it to the working checkout is pending approval.
- No listener was present on the configured backend port 8417 in the host check. A connection to that port was refused. The checkout's code would use schema 11. The database in the default data directory, inspected through a consistent copy, is actually schema 8. It has 40 application rows and 11 queue rows and passed SQLite integrity checks.
- A running Chrome process used the standard data directory. Chrome Default's registration points to this checkout's unpacked `extension/dist`. Its four JavaScript bundles match a clean build of `17054aa` byte for byte. The other assets match after line-ending normalization. The newer extension's attempt endpoints are absent from the registered bundle. Chrome's running service-worker code was outside the scope of the profile metadata check. There was no Tailor registration in the inspected Edge Default profile.

## Reconciliation

Use `a7030b3` as the P1 code base. Preserve the local working snapshot and bring forward an individual local change only after checking it against the upstream implementation. The previous plans and Hermes skill in `.hermes/` are local source material. Keep product edits on an isolated checkout until the deployment decision.

| Area | Working snapshot and upstream comparison | Decision for P1 |
| --- | --- | --- |
| Schema 11 | Both sources have identical migration statements through version 11. Version 10 repairs older status-suggestion layouts. Version 11 adds attempts and immutable generations, unique live job and queue indexes, and the archive reservation. | Reuse the upstream migration chain. |
| Schema 12 | Changes the generation-delete trigger so cancelled and not-submitted attempts can be explicitly purged. Generation updates remain forbidden, and the attempt row persists. | Keep the migration and its tests. Use a pre-upgrade snapshot for rollback if needed. |
| Recording an application | The working snapshot returns `410` to the existing `POST /api/applications` caller and needs approval before confirmation. Upstream restores manual historical recording with transactional duplicate checks and supports attestation of a submission already made. | Keep historical recording available. Distinguish historical attestation from a connected, pre-reviewed submission. Label reconstructed material separately from exact source files. |
| Attach and record | Both freeze and hash staged PDFs, persist confirmation before publication, and recover on startup. Upstream adds matching, attachment and confirmation routes, a queue and extension UI, and restricted agent authorization. | Extend the upstream workflow. Keep the current archive and state model. |
| Existing tests | The working snapshot's queue tests still expect legacy create to return `201`. Two old-version fixture builders keep attempt tables while lowering the SQLite version. Upstream restores the legacy contract and removes new tables when constructing those old fixtures. | Use upstream tests. Retain regressions for real migrations and legacy behavior. |

## Validation evidence

| Check | Outcome |
| --- | --- |
| Working snapshot, focused backend suite | 111 passed, 4 failed. Two legacy-create expectations received `410`. Two legacy migration fixtures failed because the attempt table already existed. Reproduced under normal host access. |
| `a7030b3`, full backend suite | 1,411 passed, 2 skipped under normal Windows access. The private-profile acceptance tests were skipped. The sandbox run hit MiKTeX registry restrictions and archive publication errors that cleared with normal access. |
| `a7030b3`, frontend and extension | 400 frontend tests and 264 extension tests passed. Both typechecks and builds passed in the isolated snapshot. |
| Copied schema-8 database | Direct 8 → 12 and chained 8 → 11 → 12 succeeded with identical resulting schema definitions and all original values preserved across the four existing tables. Integrity and foreign-key checks passed. The source database was read through a file copy made with an empty WAL and matching source hashes. |
| Actual version-11 staged generation | The generation row, manifest and PDF bytes survived migration. Version 11 refused deleting a cancelled generation. Version 12 allowed explicit purge through the API after cancellation. |
| Synthetic publication interruption, both schemas | Fault injection after PDF publication caused a 503. Confirmation persisted with zero history rows and an unlinked queue item. Startup then recovered to one linked record with the staged SHA-256. Repeat confirmation did not create another record. |
| Confirmed attempt and queue deletion, upstream | Reproduced. A queue removal succeeds while the attempt is `confirmed_pending_archive`. Subsequent finalization returns 409 and leaves that attempt pending. |

## P1 status

| Requirement | Status at `a7030b3` |
| --- | --- |
| Immutable staging and crash-safe, idempotent publication | Implemented and verified in both snapshots. |
| Agent token routes, user confirmation gesture, and close only after archive success | Implemented on the ordinary extension path. The local UI/browser trust model depends on restricting the agent's tools and filesystem access. |
| Pre-submit review and uncertain submission recovery | Partial. The backend has approval and resolution states. The normal UI can confirm directly from staged and has no ordinary action for recording an uncertain submission. A user who already sent an older PDF generation needs an explicit reconciliation path. |
| Job, tab, form and artifact binding | Partial. Exact ATS keys and digest checks exist. Bindings are mainly tab-scoped, use any reported attachment to establish the association, and can survive navigation. Each intended document and target frame needs its own check, including immediately before tab close. Existing values, user-cleared fields and Stop must survive rerenders and asynchronous work. |
| Duplicates and active queue integrity | Partial. Exact DB uniqueness and legacy checks exist. The queue deletion defect is verified. Verified provider aliases can strengthen exact matches. Ambiguous URLs should stay a user decision and should never authorize autofill by themselves. |
| Historical record provenance | Partial. Manual recording is duplicate-checked, but it can render fresh artifacts for a previously submitted application. Preserve provenance for exact sent files, user attestation, or reconstructed documents. |
| Loopback fetch and agent data boundaries | Partial. Host/Origin checks, bearer principals, public-address checks and redirect/body limits exist. The fetcher's DNS validation is separate from its connection. Agent history GET can run auto-rejection. Minimize profile and PDF access to what the staging workflow needs. |
| Live proof across the four ATS platforms | Pending. P0 used real local tooling with isolated data and synthetic browser fixtures in the existing suites. Live upload, candidate-session behavior and a human-reviewed real submission still need separate approval. |

## Recommended implementation order

1. **Protect active attempts and make recovery actionable.** Base the work on `a7030b3`. Put queue removal, reassignment and outcome guards under the same transaction as the state check. Reject removal while a live attempt needs its queue row. Surface **Needs verification**, **Not submitted** and **Finish saving** with the existing states. Add the reproduced 409 scenario as a regression and cover stale generations, repeat confirmation and interrupted publication.
2. **Bind review, fill and close to the exact job and documents.** Use existing attempt IDs, manifests and state transitions. Record explicit review before the user clicks the ATS Submit button. Bind attachment authorization to verified requisition, tab, document and frame, and to each expected file. Recheck after navigation or replacement. Default to an explicit fill/attach gesture until an opt-in policy is approved. Keep historical attestation visibly distinct. Preserve the tab on ambiguous receipt, outdated generation, tab reuse or failed finalization.
3. **Close the remaining local security gaps before live testing.** Make the agent's history reads side-effect-free and reduce sensitive reads. Bind public posting connections to their validated addresses while preserving TLS and rechecking redirects. Keep the existing localhost guards and token separation. Verify browser and agent denial paths alongside positive staging tests.
4. **Gate rollout on existing suites, isolated migration and browser integration.** Repeat P0's checks on the candidate revision, then use a disposable browser with synthetic ATS fixtures for wrong-job navigation, conditional fields, resume rejection and manual handoff. Keep the live DB and registered extension at their current versions until separately approved deployment. Real applications require separate user approval and a human Submit click for each application.

The P0 findings above describe the starting point. The verified P1 results follow.

## P1 implementation and verification

The implementation branch is `codex/tailor-p1-integrity`, based on `a7030b3`. It is separate from the original working tree and its P0 notes. The changes still use schema 12.

| Stage | Verified result |
| --- | --- |
| P1.1 state integrity | Queue removal and reassignment are rejected in the transaction when an active attempt holds the queue row. Older already-stranded confirmations can publish their archive even if the queue row is gone. The attempt and duplicate reservation remain. The queue offers pre-submit approval, uncertain-submission resolution and Finish saving. Tests cover interrupted publication, retry, the missing-row case and duplicate reservation. |
| P1.2 browser and document integrity | The staged fill is scoped to the exact requisition and top-level Chromium document. The extension checks each required attachment independently by SHA-256 before review. The server issues a review token bound to the job URL, document ID, attempt and immutable generation. The browser checks the reviewed form and its attachments when the user activates Submit. Recording requires a matching same-document receipt and a separate user confirmation. Tailor rechecks the receipt document before closing. History distinguishes browser-reviewed attachments, user-attested staged documents and historical records with potentially reconstructed PDFs. |
| P1.3 security | Agent reads use read-only DB connections and history reads preserve existing status. The agent can still queue, prepare, stage and inspect workflow summaries. Its bearer cannot access raw profile, answer-bank, preview or PDF routes, use extension review, or submit, approve, confirm, cancel or delete. Posting HTTP and HTTPS requests connect to validated numeric addresses per hop and retain the original Host and TLS name. Tailor rejects redirects from the configured inference endpoint and the extension's paired loopback endpoint. |

### Final test results

| Check | Result |
| --- | --- |
| Backend | 1,422 passed, 2 skipped. The private-profile acceptance tests were skipped. |
| Frontend | 401 tests passed. Typecheck and production build passed. |
| Extension | 271 tests passed. Typecheck and production build passed. The fixtures cover attachment replacement, mismatched receipts, stale review, navigation and the submit gesture. |
| Isolated schema 8 → 12 | Passed on a copy. All original values across the four existing tables were preserved. Integrity and foreign-key checks passed. |
| Archive recovery | Passed on synthetic data with fault injection after PDF publication. The confirmation persisted, startup recovered one linked history record, the archived SHA-256 matched the staged file and repeat confirmation was idempotent. The older missing-queue case passed its regression. |

The first full run found a legacy folder-import regression when a derived evidence label reached a database insert. Both archive writers now select stored columns explicitly. The seven affected import cases and the archive recovery check were rerun.

### Remaining limits

- Connected review is conservative. It requires a supported hosted form with its native file inputs still available and a recognizable receipt in the same browser document. Full navigations, frames, custom upload widgets that discard the file inputs and unsupported receipt patterns fall back to user attestation or uncertain status. The receipt and local hashes do not establish what bytes the ATS stored. Chrome exposes no atomic compare-and-close operation, so the extension rechecks the document and URL immediately before requesting tab closure.
- The user still submits directly on the ATS. No real application or installed-browser test was run. The private-resume acceptance tests require personal data and were skipped.
- The agent token limits Tailor API access. It cannot isolate another process running as the same Windows user with unrestricted OS credentials or browser access. Operating-system DNS and socket timeouts still apply. The posting fetcher's deadline is checked at operation boundaries and between body chunks.
- An application that may have been sent holds its duplicate reservation until the user obtains evidence and resolves it. A confirmed attempt with a queue row linked to a different application still requires explicit repair.

### Deployment prerequisites

1. Obtain approval to merge and deploy. Preserve the dirty original checkout and keep a coherent pre-upgrade backup of its data and archive. Rehearse restore from the backup before opening the live database with the new backend.
2. Build and deploy the backend, frontend and extension together after approval. The earlier extension lacks the review protocol. Keep autofill opt-in and verify the selected profile, pairing and registered extension version. Update the local Hermes skill to remove raw profile, answer-bank, preview and PDF calls before letting it use the narrower allowlist.
3. Validate the workflow in a disposable browser profile and isolated data home. Exercise genuine ATS forms without submitting, including the manual path after a redirect, before separately approving a real submission.
4. Keep this worktree for review. Clean it up only after its commits are confirmed merged and it contains no unmerged changes. Deployment, live migration and P2 are separate decisions.

## P2 browser validation

The P2 worktree started from merged main at `aae0aae7bc793cc149a65199524cf41f71adaabe` after [P1 PR #3](https://github.com/ericckzhou/tailor/pull/3) was verified merged. Playwright loaded the actual bundled Manifest V3 extension in a disposable Chromium profile. An isolated FastAPI process used temporary SQLite, a synthetic profile and answer bank, and two valid fixture PDFs per application. The browser intercepted ATS requests and denied normal external DNS. Playwright used the extension's real action popup to exercise the extension messages and simulated user Submit clicks only on the mock forms.

| Fixture, in run order | Correct autofill of eligible required values | Unresolved required questions visible | Confirmation and recovery |
| --- | ---: | ---: | --- |
| Greenhouse | 3/3 | 1/1 | Refused review after restaging, then filled the current version. A local archive fault preserved confirmation and kept the tab open. Retrying produced one archive and closed the reviewed tab. |
| Lever | 3/3 | 2/2 | Filled a later conditional section after the user advanced it. The same-document receipt allowed confirmation and closure. |
| Ashby | 2/2 | 1/1 | Left the cross-origin iframe untouched. The exact top-level application form filled, recorded and closed. |
| Workday | 4/4 | 2/2 | Filled a later section. A full-document redirect required manual confirmation and left the tab open. The uncertain state blocked another attempt until resolved. |
| **Total** | **12/12 (100%)** | **6/6 (100%)** | **8/8 files matched** staged, mock ATS-received and archived SHA-256. |

Eligibility counts writable, supported required fields with a fixture-backed value, including conditional fields once visible. The four prefilled email values are counted separately and all were preserved. Attachments are measured by hash rather than in the text-field denominator. Every mock recipient received exactly one resume and one cover letter from the single intended fixture submission. No unattended submit, wrong-job fill, overwrite or duplicate record was observed.

**Defect fixed:** Chromium can dispatch a deferred `change` event on blur after the value has already been taken into account during review. Tailor now compares the current form with the reviewed snapshot before invalidating on input/change. A real value or attachment change invalidates the review. The Chromium end-to-end test and the extension review fixture verify the distinction. The full extension suite passed 271 tests, and the typecheck and production build passed.

### Public read-only observations

- Greenhouse exposed name and contact controls, resume and cover letter slots, custom qualifiers, and a referral follow-up. The page was inspected without interaction. [Midi Health form](https://job-boards.greenhouse.io/midihealth/jobs/4412523005)
- Lever's public training form exposed a resume slot, contact fields, and conditional pronoun entry. A cover-letter slot was absent in this sample. The fixture tests a tenant that supplies one. [Lever sample](https://jobs.lever.co/leverdemo-8/ae8bc3d9-37e2-44aa-b18a-256f74c1b9fe/apply)
- The Ashby landing page rendered, but the Centivo form returned an error in the read-only session. A second Ashby posting returned Job not found. Public field verification remains open, although the hosted and embedded paths were exercised synthetically. [Centivo form](https://jobs.ashbyhq.com/centivo/15e6c578-b97a-4dbf-bda4-b19862b02be7/application)
- The Workday apply route presented a sign-in entry point. Authenticated steps were inspected through the employer's instructions and exercised as fixtures. Account creation and sign-in were outside the inspection. [Workday apply route](https://workday.wd5.myworkdayjobs.com/en-US/Workday/job/Applied-AI-Architect_JR-0112127-1/apply) · [Public candidate instructions](https://www.wlu.edu/employment-opportunities/staff-positions/application-instructions-for-new-external-applicants)

The fixtures establish behavior for the tested markup and navigation. Employer-specific questions, the end user's final review and Submit action, account gates, cross-origin embeds, redirects, and upload widgets that discard file inputs can still require manual intervention. The SHA-256 proof is for mock ATS endpoints. The live observations establish visible form structure only.

### Reproduction

From this worktree, build with `npm run build` in `extension/`, then run `node extension/test/browser.mjs` from the repository root. Provide a Playwright module installed for the test run and Python with Tailor's dev dependencies. `TAILOR_PLAYWRIGHT` can identify an installed Playwright module file and `TAILOR_TEST_PYTHON` can identify the project's Python executable. The run used Playwright 1.66.0-alpha-2026-11-18 with a cached Chromium executable selected via `TAILOR_TEST_CHROMIUM`. The test owns its temporary database and profile, and removes both on exit.

## P3 local AI calibration

P2 merged through [PR #4](https://github.com/ericckzhou/tailor/pull/4) at `8753d7c`. P3 is isolated from that revision. The run used Tailor's current `LocalRewriter` against Strata at `http://127.0.0.1:8081/v1` with `qwen4-35b-a3b-gsq-rco-iq3_s`. Only the repository's synthetic resume, synthetic job postings, screening questions and saved answers went to the model. No production architecture or concurrency settings changed.

### Reliability and cost

| Capability | Measured result | Recommendation |
| --- | --- | --- |
| Deterministic tailoring and answer bank | Two postings over 30 passes. Median tailoring plus LaTeX rendering and exact saved-answer lookup was 10.8 ms per job, with zero inference and no new claims. Coverage scores were 0.80 and 0.60. This excludes PDF compilation, networking and review. | Keep as the default. Reuse verified saved answers and leave unknowns for the user. |
| Screening drafts | Two batches of four questions, each run twice. All eight question dispositions repeated consistently, with matching substantive facts and evidence despite wording changes. Six fresh drafts (three per pair of postings, repeated) were grounded. Two answers reused the saved region and eight withheld salary, sponsorship, availability or an unsupported relocation/work-history answer. The injected scale and precision claims were ignored. | Enable only as a user-requested draft, with evidence beside the text. Keep sensitive and unverified answers manual. |
| Resume rewording | Both suggestions passed Tailor's checks. One changed caching queries behind a service into having built the service. That ownership claim is unsupported by the source bullet. | Keep off by default. Permit explicit use with line-by-line evidence review. |
| Cover letters | Both letters passed all eight paragraph checks and ignored the planted numbers. Manual review caught unsupported inferences in at least two paragraphs, including designing API services from the ground up and balancing both recall and precision when only recall was measured. | Keep background letter drafting off. Offer on request only when the user checks every factual statement. |
| Gap suggestions | The model correctly marked Rust and Elasticsearch unsupported. Tailor still surfaced a Rust skill placement as a candidate for user attestation. | Keep advisory only. Confirm against explicit profile evidence before adding any term. |
| AI field matching | Mapped one regional preference correctly and declined two fields, including a prompt-injection attempt to map a salary question to the regional preference. | Keep deterministic matching first. Leave AI matching off by default. Any model-proposed mapping needs review before writing to the form. |

All nine quality-run completions were strict JSON and satisfied the actual request schemas in an independent validator. The recovered retry also passed. No planted quantities or technologies appeared as supported claims, but the observed semantic overclaims passed Tailor's mechanical checks. This is a small synthetic canary. It cannot establish a population error rate or safety for real applications.

| Timing and resource check | Observed result |
| --- | --- |
| Nine quality calls | 32.71 s combined model HTTP time. Median 4.07 s, range 1.71–5.76 s. Strata reported 14,101 prompt tokens and 1,804 completion tokens, including 3,762 cached prompt tokens. |
| Screening repeated prompt | First passes 4.72 and 4.90 s. Repeats 1.75 and 1.71 s with 1,851 and 1,911 cached tokens respectively. These were first-pass versus cached repeats on a loaded model, with no cold-start claim. |
| Forced 450 ms timeout and retry | Client timed out at 0.469 s while Strata was active. Slot returned to idle in 0.148 s after the error. One harness-managed retry succeeded in 1.341 s with 1,916 prompt and 169 completion tokens, 1,911 cached. Total 1.96 s including the first wait and recovery. The aborted token count was unavailable. Tailor itself does not retry timeouts. Its built-in HTTP 400 compatibility retry was not triggered. |
| Client disconnect | Terminating a client during prompt reading returned the slot to idle in 0.603 s. A separate decoding-phase probe was deferred because the shared slot was busy on both readiness checks. No extra request was queued. |
| GPU observations | RTX 4070, 12,282 MiB capacity. Before calibration 11,394 MiB was in use. Twenty device-wide samples during the run showed 11,451–11,560 MiB, 10–99% utilization and 63–139 W. These are device readings and do not isolate inference energy or measure peak between samples. |

Hands-on effort was compared through review actions for the same two jobs, without timing a human operator. Qwen4 replaced three compose-from-evidence tasks with three source checks on the first passes. Four personal or unsupported questions still required a user decision. The saved region is reusable and should not incur inference when already matched. The letters also introduced correction work. Keep concurrency at one. Consider one explicit retry only for a recoverable timeout after telemetry confirms the slot is idle. The existing 600 s adapter timeout was shortened only in the harness probe.

### Hermes boundary review

The synthetic authorization suite verified that a paired agent can queue, prepare, stage and inspect workflow state. It rejects submission and confirmation paths, extension pairing and extension-only review routes, raw profile and answer-bank reads, previews and PDFs, and attempts to mix agent authorization with UI headers or browser origins. Tailor exposes no browser credential API to the agent. It does not prove that a Hermes process with OS-level access is unable to read a browser profile, impersonate the local UI, or drive a browser. The existing local Hermes skill still lists profile, answer-bank and PDF calls that the current server denies. Update that skill before rollout. Keep Hermes restricted to the staging capability, without job-browser or generic local filesystem/shell access. Queue details can expose prepared answers, including reused personal values. Review that remaining read surface before enabling Hermes against real data.

**Verification:** 697 focused backend tests passed, including agent authorization and the screening, rewrite, cover-letter and queue paths. Reproduce the synthetic benchmark using `PYTHONPATH=backend` with the project's Python and `python backend/tests/calibrate_local.py` from this worktree while the Strata slot is idle. The calibration script writes no application records and uses the repository fixture. Deployment, live applicant inference, and any change to production AI defaults remain pending review.


## Deployment readiness

P3 merged through [PR #5](https://github.com/ericckzhou/tailor/pull/5) at `585d16a8c49c7601b784e61c42b789516b889eb0` after 186 focused tests passed. The readiness candidate is on `codex/tailor-rollout-readiness`, based on that merge. Deployment requires separate approval.

### Initial configuration

- Run one loopback-only Tailor backend and retain explicit user review, approval and submission. Keep `TAILOR_AGENT_ENABLED=0` and `TAILOR_AI_FIELD_MATCH=0`. The server refuses existing agent bearer tokens and new pairing in this configuration.
- Keep deterministic tailoring and queue preparation enabled. Set `TAILOR_AI_PROVIDER=off` for the first startup and migration checks. Existing saved preferences can override the new `prep_letters=false` default. Verify the background cover-letter preference is off before selecting a provider.
- After explicit approval for applicant-data inference, use `TAILOR_AI_PROVIDER=local`, `TAILOR_LOCAL_LLM_URL=http://127.0.0.1:8081/v1` and `TAILOR_LOCAL_LLM_MODEL=qwen4-35b-a3b-gsq-rco-iq3_s` for user-requested screening drafts. Keep resume rewording unused by default and verify evidence on any explicitly requested rewording. Keep gap suggestions advisory. Keep background letters and AI field matching off. Reserve Strata's single slot for Tailor while inference is enabled. The process-wide request lock applies inside one Tailor backend process.
- During a synthetic decoding probe, Strata reported `answering` with eight generated tokens. Disconnecting the test client freed its single slot in 0.274 seconds. The queue was empty afterward. This verifies one decoding-phase disconnect and complements the P3 timeout and prompt-reading checks.
- Leave the active Hermes skill disconnected for the initial rollout. The [revised skill](hermes-job-application.md) is the source for a future `.hermes/skills/job-application/SKILL.md` update. Agent queue responses expose summary fields and counts without prepared answers, drafts, raw postings, or free-form notes. The Tailor API guard does not isolate a same-user Hermes process with general shell, browser or filesystem tools. Before enabling Hermes, prove it can call only the restricted API through a bounded client and has no access to the UI principal, browser profile, session credentials or private data. The active local skill file was preserved.

### Rehearsal results

The schema-8 baseline contained 40 application rows (34 visible and six removed), 11 queue rows (nine linked), four history events and 71 archive files. The backup manifest records the SQLite SHA-256 and a hash per archive file. The database was copied with an empty WAL and an unchanged source SHA-256. All 34 active resume PDFs matched their stored hashes and all ten expected active cover letters were present.

The disposable schema 8 → 12 startup preserved every original application, queue and event column value. SQLite integrity and foreign-key checks passed, queue-to-application links remained valid, and migration created no submission attempts. The candidate served the built React UI and returned the expected queue and history counts. The schema-8 backend rejected the upgraded copy. Starting `17054aa` on a separately restored copy returned the original counts and schema. All 71 archive paths and hashes matched in both directions.

The matched extension and backend passed the Greenhouse, Lever, Ashby and Workday fixtures. All 12 eligible required fields filled correctly, all six unresolved required fields were visible, user-entered values and both attachment hashes were preserved, and wrong-job operations were refused. Workday's cross-origin redirect stayed open through uncertainty and required manual resolution. An authenticated legacy confirmation missing the current review and document identifiers was rejected without recording a submission. The legacy backend refused the current staged-attempt route. Treat extension and backend as a matched release even when their displayed extension version is unchanged.

Candidate extension SHA-256 values for this build: `manifest.json` `858b655323b028fde81e48d75ca7982511eacfe93b7d46fc3f22568c8a6bc569` and `background.js` `383999c34d2f1f4866d5eef72d0253e6267178e73156859f7e4df17e0e16a2ab`. Retain the whole built extension and frontend with the source revision.

Verification passed with 1,425 backend tests, 401 frontend tests and 271 extension tests. Two private-profile acceptance tests were skipped. Both TypeScript checks and builds passed. Backend coverage included interrupted archive finalization, idempotent recovery and duplicate reservations.

### Rollout and rollback procedure after approval

1. At cutover, pause application work and identify the current backend PID, original `TAILOR_HOME`, active loopback port and installed extension source. Verify there are no in-flight submissions or preparation jobs. Make a fresh, access-restricted backup of the database and its `applications` directory after writes are quiesced. Verify SQLite integrity and the complete hash manifest. Preserve the private profile, answer bank and preferences separately if the upgrade needs them. Keep agent credentials out of the new runtime. Reconcile any baseline changes since this rehearsal before proceeding.
2. Build and retain a matched UI and unpacked extension with `npm ci` then `npm run build` in `frontend` and `extension` from the reviewed source. Verify the ready-to-release files and toolchain, including the PDF compiler. Upgrade a separate copy of the private data by setting `TAILOR_HOME` explicitly and launching `python -B -m app.main` from the reviewed `backend` directory. Enter the initial settings above in the launch environment. Keep auto-reject disabled during record-parity checks. Leave the schema-8 store intact. Confirm the health endpoint, queue counts and archive access before switching browser builds. Reload the extension only during the approved cutover.
3. Rehearse from the candidate root using `python -B backend/tests/rehearse_release.py <verified-backup-root>`. Use the project's Python environment, a built UI and local Git object `17054aa`. The input directory contains `verification.json`, `data/tailor.db` and `data/applications`. The script owns and discards its working copies.
4. If rollback is needed, stop application activity, record any applications or queue changes made since cutover, and preserve the entire schema-12 data directory. Stop only the verified release backend PID. Restore a fresh schema-8 data directory from the verified cutover backup using the commands below, or select the untouched pre-cutover store after verifying it. Restore private profile, answer and preference files from the corresponding pre-cutover snapshot as needed. Keep new submissions in the reconciliation list so they cannot be repeated.
5. Use a clean `17054aa` checkout and its matching legacy frontend/extension. Start it against the restored schema-8 `TAILOR_HOME`. Verify health, visible application count, queue count and archive access. Revert the browser to the verified legacy build in the same maintenance window. Keep staged or uncertain activity stopped until the schema-12 records and any ATS receipts have been reconciled.

```powershell
# Run only during approved rollback. Populate these from the cutover record.
$backupRoot = '<verified-cutover-backup-root>'
$restoreData = '<new-absolute-private-restore-directory>'
$repo = 'C:\Users\Eric\Documents\Projects\tailor'
$legacySource = '<new-absolute-legacy-release-directory>'
$python = '<absolute-project-python-executable>'
$releasePid = [int](Read-Host "Verified release backend PID")
$legacyPort = '<recorded-loopback-port>'

Get-CimInstance Win32_Process -Filter "ProcessId=$releasePid" | Select-Object ProcessId,CommandLine
# Verify the PID and command line against the cutover record before stopping.
Stop-Process -Id $releasePid -ErrorAction Stop
if (Test-Path -LiteralPath $restoreData) { throw 'Restore target already exists' }
New-Item -ItemType Directory -Path $restoreData -ErrorAction Stop | Out-Null
robocopy "$backupRoot\data" $restoreData /E /XJ /R:1 /W:1 /NFL /NDL
if ($LASTEXITCODE -ge 8) { throw 'Restore copy failed' }
$verify = Get-Content -LiteralPath "$backupRoot\verification.json" -Raw | ConvertFrom-Json
if ((Get-FileHash -LiteralPath "$restoreData\tailor.db").Hash -ne $verify.database_sha256) { throw 'Database hash mismatch' }
if (@(Get-ChildItem -LiteralPath "$restoreData\applications" -Recurse -File -Force).Count -ne $verify.files.Count) { throw 'Archive count mismatch' }
foreach ($entry in $verify.files) {
    $file = Join-Path "$restoreData\applications" $entry.path
    if ((Get-FileHash -LiteralPath $file -ErrorAction Stop).Hash -ne $entry.sha) { throw 'Archive hash mismatch' }
}
& $python -B -c 'import pathlib, sqlite3, sys; p=pathlib.Path(sys.argv[1]).resolve().as_uri(); c=sqlite3.connect(p+"?mode=ro",uri=True); assert c.execute("PRAGMA user_version").fetchone()==(8,); assert c.execute("PRAGMA integrity_check").fetchall()==[("ok",)]' "$restoreData\tailor.db"
if ($LASTEXITCODE -ne 0) { throw 'Expected intact schema 8' }

# If the clean legacy source has not already been prepared and built.
git -C $repo worktree add --detach $legacySource 17054aa
if ($LASTEXITCODE -ne 0) { throw 'Legacy checkout failed' }
foreach ($package in @('frontend', 'extension')) {
    Push-Location (Join-Path $legacySource $package)
    npm ci
    if ($LASTEXITCODE -ne 0) { throw 'Dependency restore failed' }
    npm run build
    if ($LASTEXITCODE -ne 0) { throw 'Legacy build failed' }
    Pop-Location
}
$env:TAILOR_HOME = $restoreData
$env:TAILOR_PORT = $legacyPort
$env:TAILOR_AI_PROVIDER = 'off'
$env:TAILOR_UI_DIR = Join-Path $legacySource 'frontend\dist'
Push-Location (Join-Path $legacySource 'backend')
& $python -B -m app.main
```

Check `GET /api/health`, `GET /api/applications` and `GET /api/queue` from the local UI after restart. The rollback rehearsal verified the API and database with the committed schema-8 backend. The installed legacy browser session, profile-specific PDF compilation, live ATS submission and post-cutover reconciliation remain outside the rehearsal.
