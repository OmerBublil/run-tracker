import { useCallback, useEffect, useRef, useState } from "react";
import type { Dashboard, Settings } from "../shared/types.ts";
import { api, EXPORT_URL, STRAVA_CONNECT_URL, type LogPatch } from "./api.ts";
import { Overview, Tips, UnmatchedRuns, WeekRail, WeekSection } from "./components/plan-views.tsx";
import { NextRun } from "./components/next-run.tsx";
import { RaceDateBanner, SettingsDialog, UploadScreen } from "./components/setup.tsx";
import { VolumeChart } from "./components/volume-chart.tsx";

const AUTO_SYNC_AFTER_MS = 15 * 60_000;

const STRAVA_RETURN: Record<string, string> = {
  connected: "סטרבה חוברה. מושכים את הריצות…",
  denied: "החיבור לסטרבה בוטל.",
  scope: "צריך לאשר גישה לפעילויות כדי לסנכרן ריצות.",
};

export function App() {
  const [data, setData] = useState<Dashboard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const scrolled = useRef(false);

  const run = useCallback(async (task: () => Promise<Dashboard>) => {
    try {
      setData(await task());
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  const syncing$ = useRef(false);
  const sync = useCallback(async (quiet = false) => {
    if (syncing$.current) return;
    syncing$.current = true;
    setSyncing(true);
    try {
      const result = await api.sync();
      setData(result);
      if (!quiet) setToast(`סונכרנו ${result.synced} ריצות מסטרבה`);
    } catch (e) {
      setError(`הסנכרון נכשל: ${(e as Error).message}`);
      // The server may have dropped a revoked connection; show the connect button again.
      void api.dashboard().then(setData, () => {});
    } finally {
      syncing$.current = false;
      setSyncing(false);
    }
  }, []);

  /** Reloads the dashboard and syncs when the last sync is old (or Strava was just connected). */
  const refresh = useCallback(
    async (justConnected = false) => {
      try {
        const d = await api.dashboard();
        setData(d);
        const stale = !d.strava.lastSyncAt || Date.now() - Date.parse(d.strava.lastSyncAt) > AUTO_SYNC_AFTER_MS;
        if (d.strava.connected && (stale || justConnected)) void sync(!justConnected);
      } catch (e) {
        setError((e as Error).message);
      }
    },
    [sync],
  );

  useEffect(() => {
    const stravaReturn = new URLSearchParams(location.search).get("strava");
    if (stravaReturn) {
      setToast(STRAVA_RETURN[stravaReturn] ?? null);
      history.replaceState(null, "", location.pathname);
    }
    void refresh(stravaReturn === "connected");
  }, [refresh]);

  // Coming back to the app (switching tabs, reopening it from the iPhone home screen) picks up new runs.
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [refresh]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(t);
  }, [toast]);

  // Land on the current week the first time the plan shows.
  useEffect(() => {
    if (scrolled.current || !data?.currentWeek) return;
    scrolled.current = true;
    document.getElementById(`week-${data.currentWeek}`)?.scrollIntoView({ block: "start" });
  }, [data?.currentWeek]);

  const onLog = (id: string, patch: LogPatch) => run(() => api.log(id, patch));
  const onSettings = (patch: Partial<Settings>) => void run(() => api.settings(patch));
  const onFile = (file: File) =>
    void run(async () => {
      const d = await api.uploadPlan(file);
      setToast(`נטענה התוכנית: ${d.workouts.length} אימונים`);
      setSettingsOpen(false);
      return d;
    });

  if (!data) {
    return <main className="loading">{error ? <ErrorNote message={error} /> : "טוען…"}</main>;
  }
  if (!data.plan) {
    return (
      <>
        {error && <ErrorNote message={error} />}
        <UploadScreen onFile={onFile} />
      </>
    );
  }

  const plan = data.plan;
  const weeks = [...new Set(data.workouts.map((w) => w.week))];

  return (
    <>
      <a className="skip-link" href={data.currentWeek ? `#week-${data.currentWeek}` : "#weeks"}>
        דילוג לאימוני השבוע
      </a>
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true" />
          <h1>{plan.name}</h1>
        </div>
        <div className="topbar-actions">
          <StravaButton data={data} syncing={syncing} onSync={() => void sync()} />
          <a className="btn ghost hide-sm" href={EXPORT_URL} download>
            ייצוא
          </a>
          <button type="button" className="btn ghost" onClick={() => setSettingsOpen(true)}>
            הגדרות
          </button>
        </div>
      </header>

      <main className="page">
        {error && <ErrorNote message={error} onClose={() => setError(null)} />}
        {!data.settings.raceDate && <RaceDateBanner settings={data.settings} onSave={onSettings} />}
        <Overview data={data} />
        <div className="focus-row">
          <NextRun data={data} />
          <VolumeChart workouts={data.workouts} currentWeek={data.currentWeek} />
        </div>
        <WeekRail workouts={data.workouts} currentWeek={data.currentWeek} />
        <UnmatchedRuns data={data} onLog={onLog} />
        <Tips data={data} />
        <div id="weeks" className="weeks">
          {weeks.map((week) => (
            <WeekSection
              key={week}
              week={week}
              info={plan.weeks.find((w) => w.week === week)}
              workouts={data.workouts.filter((w) => w.week === week)}
              data={data}
              isCurrent={week === data.currentWeek}
              onLog={onLog}
            />
          ))}
        </div>
        <p className="disclaimer">זו תוכנית התחלתית ולא מרשם רפואי. בכאב חריג, סחרחורת או כאב בחזה עוצרים ומתייעצים.</p>
      </main>

      <SettingsDialog
        data={data}
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        onSettings={onSettings}
        onFile={onFile}
        onDisconnect={() => void run(api.disconnect)}
        onRemovePlan={() => void run(api.removePlan)}
      />
      <div className="toast-region" role="status" aria-live="polite">
        {toast && <div className="toast">{toast}</div>}
      </div>
    </>
  );
}

function StravaButton({ data, syncing, onSync }: { data: Dashboard; syncing: boolean; onSync: () => void }) {
  const { strava } = data;
  if (!strava.configured) return null;
  if (!strava.connected) {
    return (
      <a className="btn strava" href={STRAVA_CONNECT_URL}>
        חיבור לסטרבה
      </a>
    );
  }
  const last = strava.lastSyncAt
    ? new Intl.DateTimeFormat("he-IL", { hour: "2-digit", minute: "2-digit", day: "numeric", month: "numeric" }).format(
        new Date(strava.lastSyncAt),
      )
    : null;
  return (
    <button type="button" className="btn strava" onClick={onSync} disabled={syncing} aria-busy={syncing}>
      {syncing ? "מסנכרן…" : "סנכרון"}
      {last && !syncing && <small className="hide-sm"> · {last}</small>}
    </button>
  );
}

function ErrorNote({ message, onClose }: { message: string; onClose?: () => void }) {
  return (
    <div className="error-note" role="alert">
      <span>{message}</span>
      {onClose && (
        <button type="button" className="icon-btn" onClick={onClose} aria-label="סגירת ההודעה">
          ✕
        </button>
      )}
    </div>
  );
}
