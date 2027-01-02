# Miniatures dashboard

A dashboard for my miniatures collection and painting backlog: painted vs unpainted by army, what I've worked on this year against what's still in progress, output by year, and how long models take to paint.

Live at **https://ntappin.github.io/miniatures-dashboard/**

## Where the data comes from

For now the data lives in my "toy list" Google Sheet, and I keep editing it there. Every 30 minutes (and on every push), a GitHub Action reads the sheet, writes `public/data/collection.json`, builds the site and publishes it to GitHub Pages.

| Sheet tab | What's read |
|---|---|
| `11th` | The faction table: points total / painted / unpainted, model count and source per army |
| `in progress` | Every unit row: year, faction, unit, state, points, models. A blank year means it's in the backlog |

Time-per-model figures come from `public/data/time-logs.json`. The hours were gathered by hand from logs scattered across several tabs, so they're kept in the repo rather than synced.

The sync only reads those two tabs. Nothing else in the sheet ends up in the repo or on the site.

### Setting up the sheet sync (one time)

1. In [Google Cloud console](https://console.cloud.google.com/), create a project (or pick one), then enable the **Google Sheets API** for it.
2. Under **IAM & Admin → Service accounts**, create a service account. No roles are needed.
3. On the service account, open **Keys → Add key → Create new key → JSON**. A `.json` file downloads.
4. In the toy list sheet, click **Share** and add the service account's email (it ends in `iam.gserviceaccount.com`) as a **Viewer**.
5. In this repo on GitHub, go to **Settings → Secrets and variables → Actions**:
   - **Secrets** tab: add `GOOGLE_SERVICE_ACCOUNT_JSON` and paste the whole contents of the downloaded file.
   - **Variables** tab: add `SHEET_ID` with the id from the sheet's URL (the part between `/d/` and `/edit`).
6. Run the **Sync sheet and deploy** workflow from the **Actions** tab, or wait for the next scheduled run.

Until then the site shows the saved copy in `public/data/collection.json`.

## Points: scraping the Munitorum Field Manual

Unit points come from the official online [Munitorum Field Manual](https://mfm.warhammer-community.com/en). The **Scrape MFM points** workflow runs once a day. It checks the MFM version on the homepage, and when the version has changed it reads every faction page and writes the points to a separate private sheet, "40k datasource". The toy list looks points up from that sheet.

- **Base tier only.** 11th edition prices some units in tiers (e.g. "1st to 2nd units" vs "3rd +"). Only the first tier is used, everywhere. See the note at the top of `src/lib/mfm.ts`.
- **Legends units are included**, flagged in the `legends` column.
- Tabs it writes: `units` (the full table, replaced on each scrape), `changes` (units added, removed or repriced per version) and `meta` (last version, time and row count).
- It refuses to write if any page can't be read or the row count drops sharply, so a change to the MFM's layout can't wipe the sheet. The workflow fails instead.
- The scraped data only goes to the private sheet. Don't commit it to this repo. `tests/fixtures/real/` is git-ignored for local parser checks against real pages.

One-time setup:

1. Share the 40k datasource sheet with the service account's email as **Editor**, with link sharing set to Restricted.
2. In this repo, go to **Settings → Secrets and variables → Actions → Variables** and add `MFM_SHEET_ID` with the sheet's id. It reuses the `GOOGLE_SERVICE_ACCOUNT_JSON` secret.
3. Run **Scrape MFM points** from the **Actions** tab to do the first scrape. Tick **force** to re-scrape when the version hasn't changed.

Locally: `MFM_SHEET_ID=… GOOGLE_SERVICE_ACCOUNT_JSON="$(cat key.json)" npm run scrape-mfm`.

## Base sizes: importing GW's Base Size Guide

Base sizes come from GW's Base Size Guide, part of the Chapter Approved Tournament Companion PDF. The **Import base sizes** workflow runs once a month, or by hand from the **Actions** tab. It downloads the PDF, reads one row per unit, and writes them to the `bases` tab of the 40k datasource sheet.

- GW changes the PDF's link when they update it. Set the `BASE_GUIDE_URL` repo variable to the new link. Without it, the workflow uses the July 2025 link.
- It also makes an empty `extra bases` tab if there isn't one. Type units the guide lacks there. The import never changes that tab.
- It refuses to write if any line can't be read, fewer than 600 units are read, or the count drops below 80% of what's in the tab. Tick **force** to write anyway.
- The guide is GW's content. Don't commit it or its rows to this repo. To test the parser, save the PDF as `tests/fixtures/real/base-size-guide.pdf` (git-ignored).

Locally: `npm run import-bases -- path/to/guide.pdf` prints a summary. Add `MFM_SHEET_ID` and `GOOGLE_SERVICE_ACCOUNT_JSON` to write to the sheet.

## Editing: tasks and sign-in

Anyone can view the site. Only I can change it: **Sign in to edit** signs in with Google, and the app then reads and writes a `tasks` tab in the toy list sheet using my own Google access. Google allows writes only from accounts with edit access to the sheet, so other visitors who sign in can't save anything.

- Signed in, edits save straight to the sheet and show for me immediately.
- The public page picks them up on the next sync (every 30 minutes) or when the workflow is run by hand.
- Signed in, the site opens on the **Bench**: my active projects and their next steps. **Right now** shows the steps that fit where I am and who's around, and **Desk** shows one project with every step and estimate. **Armies** keeps the in-progress list and tasks per army.
- The `tasks` tab is created on the first edit. It can also be edited directly in the sheet: columns are `id, army, title, unit, status, created, done`, with `status` either `todo` or `done`.

### Who can see and change what

| | Anyone | Me, signed in |
|---|---|---|
| Collection, backlog and tasks | See | See and edit |
| Project progress: name, stage, steps done | See | See and edit |
| Average hours a week, by finished month | See, once a month has 5 or more sessions | See |
| Steps, estimates, ideas, answers | No | See and edit |
| Work sessions and their times | No | See and add |

The private parts live in a **separate Google Sheet that's shared with nobody**. Google checks every read and write, so the page's code isn't what keeps people out. Anyone else who signs in gets an error from Google and is signed straight back out.

Two rules keep it that way:

- **Never put private data in the toy list.** Anyone with its link can open it, and its id is in the site's code.
- **Never share the private sheet**, not even with the sync's service account. The app itself copies the public numbers to a `public progress` tab on the toy list, and the sync publishes that tab.

The public numbers are also slowed down, so nobody can work out a session by watching them change. Progress updates at most once a day, when I first sign in. A month's average appears a week after the month ends, and then never changes.

The private sheet's tabs are `projects`, `steps`, `ideas`, `questions`, `sessions` and `dates`. The columns are in `PLAN_TABS` in `src/lib/plan.ts`.

To connect it, add the sheet's id as a repository variable named `PRIVATE_SHEET_ID` (**Settings → Secrets and variables → Actions → Variables**), then run **Sync sheet and deploy**. The id isn't a secret. Without it, the public site still works, but nobody can sign in.

### Setting up Google sign-in (one time)

Use the same Google Cloud project as the sheet sync.

1. **APIs & Services → OAuth consent screen**: choose **External**, fill in the app name and your email, and add the scope `.../auth/spreadsheets`. Leave it in **Testing** and add your own Google account under **Test users**.
2. **APIs & Services → Credentials → Create credentials → OAuth client ID**: type **Web application**. Under **Authorized JavaScript origins** add `https://ntappin.github.io` (and `http://localhost:5173` for local work). No redirect URIs are needed.
3. Copy the **Client ID** (it ends in `.apps.googleusercontent.com`) and add it in this repo under **Settings → Secrets and variables → Actions → Variables** as `GOOGLE_CLIENT_ID`. It isn't secret; it ends up in the page.
4. Run the **Sync sheet and deploy** workflow. **Sign in to edit** appears at the top of the site.

The first sign-in shows Google's "this app isn't verified" screen, because the app is in Testing; continue as the test user.

## Developing

```sh
npm install
npm run dev      # local site at http://localhost:5173/miniatures-dashboard/
npm test         # parser and stats tests
npm run sync     # needs SHEET_ID and GOOGLE_SERVICE_ACCOUNT_JSON in the environment
npm run build
```

Code layout:

- `src/lib/parse.ts`: turns sheet tabs into armies and unit rows
- `src/lib/stats.ts`: totals, this year vs backlog, output by year, pace, time per model
- `src/lib/task-rows.ts`, `src/lib/sheets.ts`: the tasks tab layout, and reading and writing it as the signed-in user
- `src/auth.ts`: Google sign-in
- `src/lib/plan.ts`: the private plan's tabs, step and time totals, and the only numbers the public may see
- `src/lib/private-sheet.ts`: reading and writing the private sheet
- `src/plan.ts`: the Bench, Right now and Desk pages
- `src/lib/worklog.ts`: units still being worked on
- `src/unpainted.ts`, `src/lib/unpainted.ts`: the unpainted models page (`#unpainted`): totals, charts by army and stage, and the table, opened from the Unpainted tile
- `src/main.ts`, `src/dashboard.ts`, `src/army.ts`, `src/workbench.ts`: the dashboard, army pages and the Armies page
- `scripts/sync-sheet.ts`: reads the sheet with the service account and writes the public data files

## Later

More of what's in the sheet can move into the app the same way as tasks: moving units out of the backlog, adding armies. Each one is a tab the app writes with Google sign-in and the sync publishes.
