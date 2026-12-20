# Autoapply live validation checklist

**Manual. Run only when Strata is idle and with the applicant present and approving each step. The backend runs on a COPY of `private/`, never the live folder.** Nothing in this checklist is automated, and nothing here submits an application by itself: the only submission is one the applicant makes for a job they intend to apply to.

The automated suites (backend pytest, frontend and extension `npm test`, typechecks, extension build) cover the same behaviour against fakes. This checklist is what they can't cover: a real job site, a real resume parser, a real browser.

## Before you start

- [ ] Strata is idle: no benchmark running, no queue item `preparing`.
- [ ] Stop any Tailor backend running on 8417 (`pal serve` on 8765 can keep running).
- [ ] Make a fresh copy of the data folder, outside the repo, and check it:
  ```powershell
  $copy = "$env:USERPROFILE\Documents\Projects\tailor-backups\live-$(Get-Date -Format yyyy-MM-dd)"
  robocopy "$env:USERPROFILE\Documents\Projects\tailor\private" "$copy\private" /E
  ```
- [ ] Build the extension from the merged code (`cd extension; npm run build`) and reload it at `chrome://extensions` in the **job** Chrome profile.

## Steps

1. **Restore check.** Start the backend on the copy:
   ```powershell
   cd backend
   $env:TAILOR_HOME = "$copy\private"; uv run python -m app.main
   ```
   - [ ] It starts without errors, and the database migrates to schema 12.
   - [ ] The Applications tab shows the same number of records as before the copy (40 at the time of writing).
2. **Queue, prep and stage (Hermes, agent token).** Pair the agent in Settings -> Connect agent and give Hermes the token in its environment (`TAILOR_AGENT_TOKEN`). Hermes queues one real Greenhouse posting the applicant intends to apply to.
   - [ ] Prep reaches `ready`; Hermes reports notes, failed letter checks and empty answers.
   - [ ] Hermes stages it (`POST /api/application-attempts`); To apply shows it under **Staged, not recorded yet**.
   - Alternative without Hermes: tailor the job on the Tailor tab and click **Save and apply**. The Tailor tab clears and says the job page opened.
3. **Auto-fill.** The applicant opens the job's application form in the job Chrome profile (Options: **Fill automatically on job forms** is on).
   - [ ] The resume (and cover letter, if any) is attached first, before any text field changes.
   - [ ] Fields the site filled from the resume are left as they are; only empty fields are filled.
   - [ ] The checklist panel appears; nothing is clicked or submitted.
   - [ ] The attached file is the staged one (`Name-Resume-Company.pdf`).
4. **Review and submit (applicant only).** The applicant checks every field and opens the extension to click **Review complete**. The applicant clicks Submit for the posting they chose.
5. **Confirm and close.**
   - [ ] A receipt in the same reviewed document allows **I submitted this** in the popup. Confirming records the application and closes the still-matching tab.
   - [ ] After a redirect or unsupported receipt, the tab stays open. Check independent evidence before confirming from **To apply**. If it is unclear, choose **Unsure if submitted** and verify before sending again.
6. **Verify the archive.**
   - [ ] The Applications tab lists the new record, and the queue item shows Applied.
   - [ ] The archived resume's sha256 equals the staged generation's (`manifest.resume.sha256` from `GET /api/application-attempts/{id}`):
     ```powershell
     Get-FileHash "$copy\private\applications\<record id>.pdf" -Algorithm SHA256
     ```
7. **Agent is refused.** With the agent token, try to approve the (already applied) attempt:
   ```powershell
   Invoke-WebRequest -Method Post -Uri "http://127.0.0.1:8417/api/application-attempts/<id>/approve" `
     -Headers @{ Authorization = "Bearer $env:TAILOR_AGENT_TOKEN" } -ContentType "application/json" `
     -Body '{"generation":1,"manifest_sha256":"<sha>","decision":"approve_for_manual_submission"}'
   ```
   - [ ] It answers 403.

## Optional checks (no submission needed)

- [ ] **Stop:** on another staged job's form, press **Stop filling** during the wait; reload: nothing fills again in that tab.
- [ ] **Off:** turn auto-fill off in Options; opening a staged job's form fills nothing.
- [ ] **Not the job:** a different posting on the same board fills nothing.
- [ ] **Restaged:** stage a job, open its form (files attach), then restage in Tailor before approval. **Review complete** refuses the stale generation. The tab stays open and no application is recorded.
- [ ] **From To apply:** stage a job, close its tab, and use **Cancel** on To apply.

## Afterwards

- Stop the backend and clear `$env:TAILOR_HOME`.
- The live `private/` is untouched. If the run should count, record the real application in the live app afterwards (Save application on the Tailor tab); otherwise delete the copy.
- If anything failed, note the step and what the page showed; nothing needs restoring, since only the copy was used.
