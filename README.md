# Run Tracker

Upload a training plan as an Excel file, set a race date, and your Apple Watch runs arrive through Strava and are matched to the week's workouts.

Built for the iPhone first (the UI is in Hebrew, right to left), with four tabs at the bottom:

- **Today**: the next run in large type (target, steps, heart-rate range), this week's runs, and runs that were not matched.
- **Plan**: every week, folded; the current week is open.
- **Progress**: completion percentage, stats, a weekly volume chart against the plan, and a map of the weeks.
- **Settings**: race date, Strava, uploading a new version of the plan, export to Excel.

**Run analysis against the plan:** from a run's pace and heart rate (from Strava) the app finds the running and walking stretches and compares them with the workout description. An interval workout gets a table of every rep (time against the plan, pace, heart rate, the walk after it); a continuous run gets its running time and its walking breaks. The threshold between walking and running is learned from each run, so it works at a slow pace too.

**The coach (Claude):** a chat tab where Claude sees the plan, the runs, the interval analysis and the notes, and answers questions. Asked to adjust the plan, it proposes a change to upcoming workouts, and the change applies only after tapping "Approve". A changed workout is marked and can be reverted to the original plan. Needs an Anthropic API key in `ANTHROPIC_API_KEY` (in `.env` and on Render); without it the tab shows how to set it up.

**Runs on its own:**
- **A debrief after every run:** as soon as a new run comes in, a summary is written (target, intervals, Zone 2, what's next). With a Claude key the coach writes it, and a notification is sent to the iPhone.
- **Instant updates from Strava (webhook):** a new run arrives within about a minute, without opening the app. Turned on in Settings once the app is online.
- **Calendar:** every workout in the iPhone calendar on your run days (default: Sunday, Tuesday, Friday), kept up to date automatically.
- **Morning readiness:** an iPhone Shortcut sends HRV, resting heart rate and sleep from Health every morning; the app compares them with your personal baseline and suggests an easier day when needed, and the coach sees it.
- **Aerobic fitness:** pace at heart rate 150 over time, and from three runs on, a trend and a rough 10 km time estimate.

Tapping a workout opens a bottom sheet: the target and whether the run met it, distance, time, pace, heart rate and how much of the time was in Zone 2, perceived effort 1–10, notes, skipping, matching a run, or logging one by hand.

## Running it

```bash
npm install
npm run dev        # http://localhost:5173
```

## Connecting Strava (once)

1. **Apple Watch → Strava:** in the Strava app on the iPhone: Settings → Applications, Services, and Devices → Health → Auto-upload.
2. **API app:** create an app at https://www.strava.com/settings/api, and set *Authorization Callback Domain* to `localhost`.
3. `cp .env.example .env`, fill in `STRAVA_CLIENT_ID` and `STRAVA_CLIENT_SECRET`, and restart.
4. In the app, **from the Mac**: **Connect to Strava**. The connection itself must go through `localhost`; after that, sync works from the phone too.

Sync runs on its own whenever the app is opened or brought back (if 15 minutes have passed), or with the **Sync** button. Each sync also fetches the heart rate of up to 40 new runs (Strava allows 100 requests per 15 minutes; the rest come in the next sync).

## Online (recommended for the iPhone)

The app can be hosted for free (Render, with the data on Neon) with accounts and email + password login, so it opens from the phone anywhere, and you can invite friends who each manage their own plan. Full instructions in [DEPLOY.md](DEPLOY.md).

## From the iPhone on the home network

```bash
npm run serve      # builds and serves on port 4100, and prints an address for the phone
```

Open the printed address in Safari on the iPhone (e.g. `http://192.168.1.20:4100`), then Share → **Add to Home Screen**. The Mac must be on and on the same Wi-Fi network. For development: `npm run dev:lan` (port 5173).

The first visit creates the owner account, and any existing data moves to it. Invite links for friends can then be created in Settings.

## How a run is matched to a workout

- The plan is laid out backwards from the race date: the last week of the plan is the week of the race.
- In each week, the runs (Run / Trail Run / Virtual Run, not walks) fill the week's workouts in order: the first to run 1, the second to run 2, and so on.
- Runs from up to 3 days before the plan starts count toward week 1. Activities that are too short (under 500 m or 4 minutes) are not counted.
- A run can be matched by hand, unmatched, returned to automatic matching, or a workout marked as skipped. Extra runs appear under "Runs not matched to a workout".

## Targets

The target is read from the workout description: a distance block ("up to 4 km") makes it a distance workout; otherwise all time blocks are added up, including repeats ("5×(…)", "5 times:"). Alternatives after "or" and notes after a comma are not counted, and a range like "5–10 min" counts as its midpoint. A run between 90% and 130% of the target counts as meeting it. In the volume chart, distance blocks are converted to minutes at your median pace.

## File format

A sheet with the columns **week, workout, type, exactly what to do** (Hebrew headers; optional: intensity, key rule, status). A "weekly overview" sheet (week, goal, note) and a "how to do it" sheet (topic, instruction) are read if present, and the Zone 2 heart-rate range is taken from the tips. If there is only a weekly overview with "run 1/2/3" columns, the workouts are built from it. Uploading an updated version keeps the logged data (it is stored by week and workout number).

## Structure

- `server/`: Express. `app.ts` the routes, `auth.ts` accounts, invites and login (`SETUP_CODE`), `store.ts` storage: a shared document and one document per runner (`data/global.json`, `data/users/`, or Postgres when `DATABASE_URL` is set), `xlsx-reader.ts` reads the file, `schedule.ts` matches runs, `strava.ts` syncs, `export.ts` exports.
- `shared/`: types and calculations shared by both sides: targets, weekly volume, time in zone.
- `src/`: React (Vite), Hebrew RTL, dark/light mode, meets WCAG AA (checked with axe).
- `npm test`: tests for file parsing, matching, targets, volume, heart rate and Strava sync (against a mocked fetch).
- `npm run icons`: regenerates the icons.
