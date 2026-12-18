# Tailor browser extension

A Chrome/Edge extension (Manifest V3) that works alongside Tailor on your machine:

- **Send posting to Tailor**: reads the job posting on the page you're on and opens it on Tailor's
  Tailor tab, with the job link and the title and company it could find. This also works on LinkedIn
  and Indeed, which block Tailor from fetching a link itself. Highlight the posting first if the page
  shows more than one.
- **Fill this form**: fills an application form from the answers on Tailor's Profile tab (Application
  answers), with your resume header filling any gaps. It attaches the resume and cover letter of the
  application you pick (the one matching the page is picked for you). It fills empty fields only,
  never clicks a button and never submits.
- **Keep filling each step as I go** (on by default): multi-step forms like Workday's are filled one
  step at a time as you press Next yourself. Each new step is filled once, when its fields appear;
  a field Tailor already tried is never touched again, so a box you empty stays empty, and nothing
  is filled while you have a dropdown open. A form that loads a new page per step is filled again
  on the same site. **Stop filling** on the checklist (or on any new fill without the box ticked)
  ends it.
- **The checklist on the page**: a small panel in the corner says how many fields were filled
  (outlined in blue) and lists what is left for you on this step, required ones first, each with
  why it was left. Press an item to jump to its field; it ticks itself off once you answer it.
  Items of a step you've left drop off the list.
- **Ask AI about N fields**: for questions its own rules didn't recognise, Tailor's AI says which
  saved answer each one asks for. The AI sees the questions and the *names* of your saved answers,
  never the answers themselves.
- **Draft answers to N questions**: for the written questions still left ("Why do you want to work
  here?", "Tell us about a project"), Tailor's AI drafts an answer from your resume and the job's
  posting. Each draft is fact-checked like a cover letter: numbers, technologies and how much you
  owned must match the experience it cites, and a draft that doesn't is flagged. Questions only you
  can answer (start date, salary, a yes/no) come back empty, with the reason. Edit a draft and it is
  checked again; **Put in form** fills that one field (never over text you typed), and **Save to my
  answers** keeps it on the Profile tab so the next form with that question fills without the AI.
  Drafting takes a while, so you can close the popup: the drafts are there when you open it again on
  the same page.
- **Fill and attach for staged jobs**: open the exact hosted application page and choose **Fill this form**.
  Tailor checks the requisition before giving the top-level document its staged PDFs. **Fill automatically
  on job forms** is an opt-in in Options. The ATS may start uploading as soon as the files are selected.
- **Review complete**: check the final form yourself, then use the popup to verify each staged PDF in
  that form. A changed field, attachment or document can require a fresh review. Click Submit yourself.
- **I submitted this**: offered when a receipt is visible in the same reviewed document after your
  Submit action. Tailor saves that generation, then closes the still-matching tab. For a redirect,
  embedded form, upload widget that removes its file inputs, or an ambiguous result, use **To apply**
  to confirm receipt or mark the submission uncertain. Verify the files yourself when attaching them manually.

Clicking it uses `activeTab`. Auto-fill and the confirmation only run on the job sites in the
manifest's host permissions, which it already had; it asks for no new permission. It only ever talks
to Tailor on `127.0.0.1` or `localhost`, and it never clicks Submit or Next.

## Install

```sh
cd extension
npm install
npm run build
```

1. Open `chrome://extensions` (or `edge://extensions`) and turn on **Developer mode**.
2. Choose **Load unpacked** and pick `extension/dist`.
3. In Tailor, open **Settings → Browser extension → Connect extension** and copy the token.
4. Open the extension's options, paste the token (and change the address if Tailor isn't on
   `http://127.0.0.1:8417`), then **Save and test**.

After `npm run build` again, click the reload icon on the extension's card.

## How it fills forms

1. **Tracking-system field names** for Greenhouse, Lever, Ashby and Workday (`src/page/adapters.ts`).
2. **Label rules** (`src/page/classify.ts`): the field's label, nearby text, `name`/`id` and
   `autocomplete`. Your own questions match when they're asked in nearly the same words.
3. **Options** (`src/page/options.ts`): selects and radio buttons get the option that says the same
   as your answer. "Yes"/"No" match options starting with them, any way of declining matches
   "Decline to self-identify", and "Male" never picks "Female". A place's short and long names
   both count: "ON" picks "Ontario", "USA" picks "United States of America".
4. **Custom dropdowns** (`src/page/widgets.ts`): Workday's list buttons and search prompts, and
   type-to-search boxes like react-select. The extension opens one, types your answer if it
   searches, presses the matching option and closes it again; if no option matches, it clears
   what it typed and lists the field under "Left for you". Country is filled first, because
   choosing it redraws the address fields under it.

5. **Experience step** (`src/page/history.ts`): sections headed Work Experience, Education and
   Skills get one entry per job and school, from the picked application's tailored resume (else
   your profile). It fills an empty entry or presses the section's Add button, types the month and
   year boxes, ticks "I currently work here" for a current job, and puts the job's bullets in its
   description. A job or school the page already lists (Workday copies them in from an uploaded
   resume) is skipped, and nothing is ever deleted. The degree is matched by level ("BASc" picks
   "Bachelors"); your saved *Degree level* and *Field of study* win for the first school. Skills are
   added only under their exact name, so "JavaScript" never adds "JavaScript API".
6. **Answers worked out for you:** "over N years of experience?" is answered from your saved years
   (left for you when "2+" can't settle "more than 2"); GPA, graduation date and internship count
   default to what your resume says.

"Have you worked for X before?" is never answered when X is a company on your resume; that one is
yours. Embedded forms in frames on the tracking systems above are filled too.

## Develop

```sh
npm test          # vitest + jsdom
npm run typecheck
npm run watch     # rebuild on change
```
