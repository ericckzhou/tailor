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
- **Auto-fill for staged applications** (on by default; **Fill automatically on job forms** in
  Options): after **Save and apply** in Tailor stages a job, opening that job's application form on
  Greenhouse, Lever, Ashby or Workday fills it by itself. Tailor picks the staged application
  only when its job key is exactly this page's job (never a guess). The resume and cover letter go on
  first; the extension then waits until the page has been still for 1.5 s (15 s at most) while the
  site reads the resume, and fills only what is still empty, so fields the site filled from the
  resume and fields you typed are left alone. On Workday this happens on the step with the upload.
  Each staged version fills once per tab; **Stop filling** turns auto-fill off for that tab. Other
  sites (an embedded form on a company's own page) use **Fill this form**, where staged
  applications are listed first under **Files from** for you to pick.
- **I submitted this**: you check the form and click Submit yourself. Then, on the site's "application
  received" page (or from the popup at any time), **I submitted this** records the documents the
  extension attached in that tab as sent, exactly that version, and closes the tab once Tailor has
  saved it. Only your own click counts: a click made by a page script is ignored. If Tailor refuses
  (say the job was staged again after the files went on), the tab stays open with the reason, and the
  **To apply** page in Tailor can confirm, cancel or mark it not sent.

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
