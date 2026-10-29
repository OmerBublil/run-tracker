# Hosting online (free): Render + Neon

This way the app opens from the iPhone anywhere, even when the Mac is off.

- **Render** runs the app. The free plan has no persistent disk, so the data is not stored there.
- **Neon** stores the data in a free Postgres database. The plan, the logs and the runs take less than a megabyte.

Both accounts are free and need no credit card. You can sign up to both with a GitHub account.

> **One thing to know:** a free Render service sleeps after 15 minutes without use. The first visit after it falls asleep takes about a minute; after that everything is fast.

## 1. Neon: the database

1. Sign up at https://neon.com.
2. Create a project: name it `run-tracker`, and for Region choose **Frankfurt**, close to Render's server.
3. Under **Connect**, copy the connection string. It looks like this:
   `postgresql://…@ep-….eu-central-1.aws.neon.tech/neondb?sslmode=require`

Keep it for step 3. It is effectively the database password, so don't share it.

## 2. GitHub: the code

Render pulls the code from GitHub. You need a **private** repository with the project, e.g. `github.com/<your-username>/run-tracker`.

## 3. Render: the app

1. Sign up at https://render.com with GitHub, and give Render access to the `run-tracker` repository.
2. **New → Blueprint**, and pick the repository. Render reads `render.yaml` and asks you to fill in:

   | Variable | What to put |
   |---|---|
   | `SETUP_CODE` | A one-time code for creating the owner account. Something long and random; it is needed only once. |
   | `DATABASE_URL` | The connection string from step 1 |
   | `STRAVA_CLIENT_ID` | From https://www.strava.com/settings/api (can be left empty and filled in later) |
   | `STRAVA_CLIENT_SECRET` | Same place |

   Render fills in `SESSION_SECRET` by itself.
3. **Apply**. The first build takes a few minutes. At the end an address appears, like `https://run-tracker-ab12.onrender.com`.

## 4. Strava

At https://www.strava.com/settings/api, in **Authorization Callback Domain**, replace `localhost` with the Render domain alone, without `https://`, e.g. `run-tracker-ab12.onrender.com`.

(Strava allows one domain per API app. To keep developing locally as well, create a second API app for `localhost`.)

## 5. On the iPhone

1. Open the Render address in Safari. The first visit shows **create the owner account**: name, email, password and the `SETUP_CODE`.
2. Share → **Add to Home Screen**. The phone stays logged in for six months.
3. Upload the plan file, set the race date and connect Strava, all from the phone.

## Inviting friends

Everyone invited gets their own account: the plan, runs, Strava connection, coach and notifications are fully separate.

1. **Strava:** a new API app only authorizes the account of whoever created it. At https://www.strava.com/settings/api, raise **Athlete Capacity** to 10 (no review, no waiting). More than 10 needs approval from Strava.
2. In the app: Settings → **Invite friends** → **Create invite link** → **Send**. Each link is for one person.
3. Whoever gets the link creates an account, uploads their own plan file and connects their own Strava.

The coach uses your API key, so each invited runner is limited to `COACH_DAILY_LIMIT` questions per day (30 by default).

## Moving the data over from the Mac (optional)

If you already logged things on the Mac, you can copy them to the Neon database. This replaces what is there, accounts included. If the Mac already has an account, log in on the site with the same email and password; if not, create the owner account on the site and the data moves to it:

```bash
DATABASE_URL='postgresql://…' npm run push-data
```

Then on Render: **Manual Deploy → Restart service**, so the server reads the data.

## Once the site is live

- **Instant updates:** Settings → Strava → "Turn on instant updates". Strava will report every new run.
- **Notifications:** open the app from the iPhone home screen → Settings → "Turn on notifications" → "Send a test notification".
- **Calendar:** Settings → "Subscribe to the calendar" (from the iPhone).
- **Readiness:** Settings → "Sleep and heart-rate data from the watch", and build the Shortcut following the steps there.

The server clock is set to Israel time (`TZ=Asia/Jerusalem` in `render.yaml`), so "today" rolls over at local midnight.

## Updates

Every push to `main` rebuilds and redeploys the app automatically. The data lives in Neon, so nothing is lost on an update.
