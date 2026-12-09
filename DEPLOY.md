# DEPLOY.md: Actioned go-live runbook

Everything in this list happens in a browser (Netlify and GitHub) or
a terminal with the Netlify CLI. Work top to bottom; each step
depends on the ones before it. The deadline for the live submission
is **2026-12-14, 23:59 Pacific Time** (Netlify Unwrapped, Track 2).
This is the second Track 2 entry; the first (Year, Reviewed) is
already live from the same account.

## Before you start

- The existing Netlify account and team: **Goodluckigweze's team**,
  free plan. Credits were confirmed on the account when the first
  entry was deployed (300 starting credits). Netlify runs accounts
  on monthly credits, and both Netlify Database and AI Gateway draw
  on them. Demo-scale usage of this app is tiny, but glance at the
  credit balance before relying on it.
- A GitHub account, to host the code repo (the required deploy
  route).
- The project folder: `~/workspace/netlify-unwrapped-2`.

## Step 1. Push the project to GitHub

Create a new repository (suggested name: `actioned`) and push the
project folder to it. `package.json`, `package-lock.json`,
`netlify.toml` and `netlify/database/migrations/` must all be
included. `node_modules/` and `.local-data/` are already covered by
`.gitignore` and must not be committed.

Why Git: Netlify's build installs the dependencies from
`package.json`. That install is what bundles the functions, and the
presence of `@netlify/database` in the dependencies is what makes
Netlify provision the database. Drag-and-drop deploys skip this and
are not recommended.

## Step 2. Create the site from the repo

1. In Netlify, choose **Add new site**, then **Import an existing
   project**.
2. Connect GitHub and pick the `actioned` repository.
3. Build settings should be read from `netlify.toml` automatically:
   publish directory `public`, functions directory
   `netlify/functions`, no build command. If the form asks, leave
   the build command empty.
4. Choose **Deploy site**.

## Step 3. Let the first production deploy finish

This deploy does three jobs at once:

- installs dependencies and bundles the five functions,
- provisions Netlify Database and applies the migration in
  `netlify/database/migrations` (the `meetings`, `decisions`,
  `questions` and `tasks` tables),
- activates Netlify AI Gateway for the site. The gateway does not
  work before the first production deploy, so do not test
  extractions before this step completes.

Wait for the deploy to show **Published**.

## Step 4. Confirm Netlify Database

1. Open the site in the Netlify dashboard and find the database
   section (labelled **Data** or **Database**, under the site's
   extensions or storage area).
2. Confirm a database exists for the site and that the four tables
   are present.
3. If tables are missing, do not stop: the app runs
   `CREATE TABLE IF NOT EXISTS` on first use as a safety net. Carry
   on to Step 6 and let the verification prove the tables work.

## Step 5. Confirm AI Gateway

1. In the site dashboard, open the **AI Gateway** section (under
   site configuration or extensions).
2. Confirm the gateway is enabled for the site and that the account
   has AI credits available.
3. Do **not** add `OPENAI_API_KEY`, `OPENAI_BASE_URL` or any
   provider key as environment variables. Netlify injects them at
   runtime; setting your own disables the injection.
4. No other environment variables are required. Optional: set
   `AI_MODEL` only if extractions fail and the gateway's model list
   in the dashboard shows `gpt-4o-mini` is unavailable; pick a
   listed chat model instead.

## Step 6. Verify the live site (acceptance checklist)

Open the production URL and check each item:

- [ ] The page loads with full styling (Sora headlines, slate
      header band, orange accents).
- [ ] Click **Load the demo workspace**. The banner appears, the
      board shows three meetings from the website relaunch project,
      and the workspace strip reads 3 meetings, 8 decisions, 8
      actions still open, 38% done overall.
- [ ] In the workspace, the **decisions log** lists decisions from
      all three meetings, the **owners** panel shows Tom with 3 open
      actions, and the **due watch** shows at least the domain
      review (due Friday 27 November) as overdue, with this week's
      items beneath it. (Exact due-watch contents depend on the
      date you check; the buckets are computed live.)
- [ ] Click any decisions-log entry. The matching meeting opens.
- [ ] Click **Return to my board**, then paste a short set of notes
      of your own (two decisions, one question, two actions, one
      with a named owner and a "by" date) and click **Extract
      decisions and actions**. The meeting opens with the decisions,
      the question under **Still open**, and the actions listed.
      No yellow "Demonstration mode" note appears. Its absence
      proves the extraction came from AI Gateway. If it appears,
      the gateway variables were not injected; revisit Step 5 and
      redeploy.
- [ ] Tick an action done. The row strikes through and the progress
      bar moves immediately, with no page reload. Reload the page,
      reopen the meeting: the action is still ticked. That proves
      Database writes persist.
- [ ] Add an action of your own with the form at the foot of the
      actions list, then remove it with its **Remove** button.
- [ ] Click **Copy the meeting summary** and paste it somewhere to
      confirm the share text works.
- [ ] Open the site on a phone-sized screen and confirm the layout
      stacks cleanly, then print-preview the meeting view and
      confirm it reads as a clean sheet (no buttons or forms).

## Step 7. Submit to the challenge

On the Netlify Unwrapped challenge page, submit the live production
URL as a **Track 2** entry before **2026-12-14, 23:59 Pacific
Time**. This is the second of the two Track 2 entries the rules
allow for this account; Year, Reviewed is the first. Keep the site
live and unchanged in substance after submitting; judges will visit
it.

## Troubleshooting

| Symptom | Likely cause | Fix |
| --- | --- | --- |
| Extraction fails with "could not be completed" | Gateway not active yet, no AI credits, or model unavailable | Confirm Step 5, check credit balance, redeploy once, or set `AI_MODEL` to another listed model |
| Extracted meeting shows the "Demonstration mode" note | Gateway variables missing, so the app used the local stub | Check Step 5; make sure no manual `OPENAI_` variables are set; redeploy |
| Meetings or workspace fail with a generic error | Database not provisioned | Confirm `@netlify/database` is in `package.json` dependencies and trigger a fresh deploy |
| Meetings vanish between visits | Visitor used a different browser | Expected: the board id lives in that browser's local storage |
| Due watch looks empty | Nothing on the board is overdue or due within seven days | Expected behaviour; the buckets are computed from the stored dates and today |
| Extraction request times out | Slow model response | Retry once; if it repeats, set `AI_MODEL` to a faster listed model |

## What only a live deploy can prove

Local testing (69 automated checks, all passing) proves the
interface, storage behaviour, extraction shape and honesty rules,
workspace aggregation and due-watch classification against the local
fallbacks. These four things can only be proven live, and Step 6
covers each of them: real Database provisioning and persistence,
real AI Gateway injection and model output, function bundling with
dependencies, and public access at the production URL.
