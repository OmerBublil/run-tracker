import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import type { Dashboard, ResolvedWorkout, Settings } from "../shared/types.ts";
import { api, AuthError, coachApi, STRAVA_CONNECT_URL, type LogPatch } from "./api.ts";
import { CoachTab } from "./components/coach-tab.tsx";
import { LoginScreen } from "./components/login-screen.tsx";
import { PlanTab } from "./components/plan-tab.tsx";
import { ProgressTab } from "./components/progress-tab.tsx";
import { SettingsTab, UploadScreen } from "./components/settings-tab.tsx";
import { TodayTab } from "./components/today-tab.tsx";
import { WorkoutSheet } from "./components/workout-sheet.tsx";
import { daysUntil } from "./workout-view.ts";

const AUTO_SYNC_AFTER_MS = 15 * 60_000;

const STRAVA_RETURN: Record<string, string> = {
  connected: "סטרבה חוברה. מושכים את הריצות…",
  denied: "החיבור לסטרבה בוטל.",
  scope: "צריך לאשר גישה לפעילויות כדי לסנכרן ריצות.",
};

type Tab = "today" | "plan" | "coach" | "progress" | "settings";
const TABS: Tab[] = ["today", "plan", "coach", "progress", "settings"];
const tabFromHash = (): Tab => {
  const t = location.hash.slice(1) as Tab;
  return TABS.includes(t) ? t : "today";
};

export function App() {
  const [data, setData] = useState<Dashboard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [tab, setTab] = useState<Tab>(tabFromHash);
  const [openId, setOpenId] = useState<string | null>(null);
  const [focusWeek, setFocusWeek] = useState<number | null>(null);
  const [needsLogin, setNeedsLogin] = useState(false);

  /** A 401 means the session is missing or expired: show the password screen instead of an error. */
  const fail = useCallback((e: unknown, prefix = "") => {
    if (e instanceof AuthError) setNeedsLogin(true);
    else setError(prefix + (e as Error).message);
  }, []);

  const run = useCallback(async (task: () => Promise<Dashboard>) => {
    try {
      setData(await task());
      setError(null);
    } catch (e) {
      fail(e);
    }
  }, [fail]);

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
      fail(e, "הסנכרון נכשל: ");
      // The server may have dropped a revoked connection; show the connect button again.
      void api.dashboard().then(setData, () => {});
    } finally {
      syncing$.current = false;
      setSyncing(false);
    }
  }, [fail]);

  /** Reloads the dashboard and syncs when the last sync is old (or Strava was just connected). */
  const refresh = useCallback(
    async (justConnected = false) => {
      try {
        const d = await api.dashboard();
        setNeedsLogin(false);
        setData(d);
        const stale = !d.strava.lastSyncAt || Date.now() - Date.parse(d.strava.lastSyncAt) > AUTO_SYNC_AFTER_MS;
        if (d.strava.connected && (stale || justConnected)) void sync(!justConnected);
      } catch (e) {
        fail(e);
      }
    },
    [sync, fail],
  );

  useEffect(() => {
    const stravaReturn = new URLSearchParams(location.search).get("strava");
    if (stravaReturn) {
      setToast(STRAVA_RETURN[stravaReturn] ?? null);
      history.replaceState(null, "", location.pathname + location.hash);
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

  // Tabs live in the URL hash, so the browser's back gesture moves between them.
  useEffect(() => {
    const onHash = () => {
      setTab(tabFromHash());
      setOpenId(null);
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  useEffect(() => {
    if (tab !== "plan") window.scrollTo(0, 0);
  }, [tab]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3500);
    return () => clearTimeout(t);
  }, [toast]);

  const onLog = (id: string, patch: LogPatch) => run(() => api.log(id, patch));
  const onSettings = (patch: Partial<Settings>) => void run(() => api.settings(patch));
  const onFile = (file: File) =>
    void run(async () => {
      const d = await api.uploadPlan(file);
      setToast(`נטענה התוכנית: ${d.workouts.length} אימונים`);
      location.hash = "today";
      return d;
    });
  const openWorkout = (w: ResolvedWorkout) => setOpenId(w.id);
  const showWeek = (week: number) => {
    setFocusWeek(week);
    location.hash = "plan";
  };

  if (needsLogin) {
    return <LoginScreen onSuccess={() => void refresh()} />;
  }
  if (!data) {
    return <main className="loading">{error ? <ErrorNote message={error} /> : <span className="spinner" aria-label="טוען" />}</main>;
  }
  if (!data.plan) {
    return (
      <>
        {error && <ErrorNote message={error} />}
        <UploadScreen onFile={onFile} />
      </>
    );
  }

  const open = openId ? (data.workouts.find((w) => w.id === openId) ?? null) : null;

  return (
    <div className="app">
      <Header data={data} tab={tab} syncing={syncing} onSync={() => void sync()} />

      <main className="page" id="main">
        {error && <ErrorNote message={error} onClose={() => setError(null)} />}
        {tab === "today" && <TodayTab data={data} onOpen={openWorkout} onLog={onLog} onSettings={onSettings} />}
        {tab === "plan" && <PlanTab data={data} focusWeek={focusWeek} onOpen={openWorkout} />}
        {tab === "coach" && <CoachTab data={data} onDashboard={setData} onAuthError={() => setNeedsLogin(true)} />}
        {tab === "progress" && <ProgressTab data={data} onWeek={showWeek} />}
        {tab === "settings" && (
          <SettingsTab
            data={data}
            onSettings={onSettings}
            onFile={onFile}
            onDisconnect={() => void run(api.disconnect)}
            onRemovePlan={() => void run(api.removePlan)}
            onLogout={
              data.authRequired
                ? () =>
                    void api.logout().then(() => {
                      setData(null);
                      setNeedsLogin(true);
                    }, fail)
                : null
            }
          />
        )}
      </main>

      <TabBar tab={tab} />

      <WorkoutSheet
        workout={open}
        data={data}
        onLog={onLog}
        onRevert={(id) => run(() => coachApi.revertEdit(id))}
        onEdit={(id, text) => run(() => coachApi.editWorkout(id, text))}
        onClose={() => setOpenId(null)}
      />

      <div className="toast-region" role="status" aria-live="polite">
        {toast && <div className="toast">{toast}</div>}
      </div>
    </div>
  );
}

const TITLES: Record<Tab, string> = { today: "היום", plan: "התוכנית", coach: "המאמן", progress: "התקדמות", settings: "הגדרות" };

function Header({ data, tab, syncing, onSync }: { data: Dashboard; tab: Tab; syncing: boolean; onSync: () => void }) {
  const raceIn = data.settings.raceDate ? daysUntil(data.settings.raceDate) : null;
  const lastWeek = data.workouts.at(-1)?.week ?? 0;
  const sub =
    tab === "today"
      ? [
          data.currentWeek ? `שבוע ${data.currentWeek} מתוך ${lastWeek}` : data.plan?.name,
          raceIn != null && raceIn >= 0 ? (raceIn === 0 ? "המרוץ היום!" : `עוד ${raceIn} ימים למרוץ`) : null,
        ]
          .filter(Boolean)
          .join(" · ")
      : data.plan?.name;

  return (
    <header className="topbar">
      <div className="topbar-text">
        <h1>{TITLES[tab]}</h1>
        {sub && <p>{sub}</p>}
      </div>
      <SyncButton data={data} syncing={syncing} onSync={onSync} />
    </header>
  );
}

function SyncButton({ data, syncing, onSync }: { data: Dashboard; syncing: boolean; onSync: () => void }) {
  const { strava } = data;
  if (!strava.configured) return null;
  if (!strava.connected) {
    return (
      <a className="btn strava small" href={STRAVA_CONNECT_URL}>
        חיבור לסטרבה
      </a>
    );
  }
  const last = strava.lastSyncAt
    ? new Intl.DateTimeFormat("he-IL", { hour: "2-digit", minute: "2-digit" }).format(new Date(strava.lastSyncAt))
    : null;
  return (
    <button
      type="button"
      className={`sync-btn${syncing ? " spinning" : ""}`}
      onClick={onSync}
      disabled={syncing}
      aria-label={syncing ? "מסנכרן עם סטרבה" : `סנכרון עם סטרבה${last ? `, אחרון ב-${last}` : ""}`}
    >
      <Icon name="sync" />
      {last && !syncing && <span className="sync-time">{last}</span>}
    </button>
  );
}

const TAB_ITEMS: { tab: Tab; label: string; icon: IconName }[] = [
  { tab: "today", label: "היום", icon: "today" },
  { tab: "plan", label: "תוכנית", icon: "plan" },
  { tab: "coach", label: "מאמן", icon: "coach" },
  { tab: "progress", label: "התקדמות", icon: "progress" },
  { tab: "settings", label: "הגדרות", icon: "settings" },
];

function TabBar({ tab }: { tab: Tab }) {
  return (
    <nav className="tabbar" aria-label="ניווט ראשי">
      {TAB_ITEMS.map((item) => (
        <a key={item.tab} href={`#${item.tab}`} className="tab" aria-current={tab === item.tab ? "page" : undefined}>
          <Icon name={item.icon} />
          <span>{item.label}</span>
        </a>
      ))}
    </nav>
  );
}

type IconName = "today" | "plan" | "coach" | "progress" | "settings" | "sync";

const ICONS: Record<IconName, ReactNode> = {
  // sun: "today"
  today: (
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4" />
    </>
  ),
  plan: (
    <>
      <rect x="3.5" y="5" width="17" height="15.5" rx="2.5" />
      <path d="M3.5 10h17M8 3v4M16 3v4M8 14h2M14 14h2M8 17h2" />
    </>
  ),
  coach: (
    <>
      <path d="M4 5.5A2.5 2.5 0 0 1 6.5 3h11A2.5 2.5 0 0 1 20 5.5v8a2.5 2.5 0 0 1-2.5 2.5H11l-4.5 4v-4h0A2.5 2.5 0 0 1 4 13.5z" />
      <path d="M8.5 8.5h7M8.5 11.5h4" />
    </>
  ),
  progress: <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />,
  settings: (
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M12 2.8l1.6 2.4 2.8-.6.6 2.8 2.4 1.6-1.2 2.6 1.2 2.6-2.4 1.6-.6 2.8-2.8-.6L12 21.2l-1.6-2.4-2.8.6-.6-2.8-2.4-1.6L5.8 12 4.6 9.4 7 7.8l.6-2.8 2.8.6z" />
    </>
  ),
  sync: <path d="M20 12a8 8 0 0 1-14.3 4.9M4 12a8 8 0 0 1 14.3-4.9M18.5 3v4.2h-4.2M5.5 21v-4.2h4.2" />,
};

function Icon({ name }: { name: IconName }) {
  return (
    <svg className="icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      {ICONS[name]}
    </svg>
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
