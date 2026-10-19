import { useEffect, useRef, useState, type DragEvent } from "react";
import { DEFAULT_RUN_DAYS, type Dashboard, type Settings } from "../../shared/types.ts";
import { api, EXPORT_URL, STRAVA_CONNECT_URL, type WebhookStatus } from "../api.ts";
import { AccountSection } from "./account.tsx";
import { Notifications } from "./notifications.tsx";

export function PlanDropzone({ onFile, compact = false }: { onFile: (file: File) => void; compact?: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const drop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    const file = e.dataTransfer.files[0];
    if (file) onFile(file);
  };
  return (
    <div
      className={`dropzone${over ? " over" : ""}${compact ? " compact" : ""}`}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={drop}
    >
      <p className="drag-hint">{compact ? "גררו לכאן קובץ Excel חדש, או" : "גררו לכאן את קובץ התוכנית (Excel), או"}</p>
      <button type="button" className="btn primary" onClick={() => input.current?.click()}>
        {compact ? "העלאת קובץ Excel" : "בחירת קובץ Excel"}
      </button>
      <input
        ref={input}
        type="file"
        accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) onFile(file);
          e.target.value = "";
        }}
      />
    </div>
  );
}

export function UploadScreen({
  onFile,
  user,
  onLogout,
}: {
  onFile: (file: File) => void;
  user: Dashboard["user"];
  onLogout: () => void;
}) {
  return (
    <main className="welcome">
      <div className="welcome-card">
        <p className="eyebrow">מעקב תוכנית ריצה</p>
        <h1>מעלים את התוכנית, רצים, והשאר מתעדכן לבד.</h1>
        <p className="muted">
          קובץ Excel עם גיליון אימונים (שבוע, אימון, סוג, תיאור). הריצות מהשעון מגיעות דרך סטרבה ומשויכות לאימוני
          השבוע.
        </p>
        <PlanDropzone onFile={onFile} />
        {user && (
          <p className="welcome-account">
            מחובר/ת בתור {user.name} ·{" "}
            <button type="button" className="text-btn" onClick={onLogout}>
              יציאה
            </button>
          </p>
        )}
      </div>
    </main>
  );
}

export function RaceDateBanner({ settings, onSave }: { settings: Settings; onSave: (patch: Partial<Settings>) => void }) {
  return (
    <section className="banner" aria-labelledby="race-date-title">
      <div>
        <h2 id="race-date-title">מתי המרוץ?</h2>
        <p>לפי תאריך המרוץ התוכנית נפרסת לשבועות, ומזה ידוע איזו ריצה שייכת לאיזה אימון.</p>
      </div>
      <RaceDateField settings={settings} onSave={onSave} />
    </section>
  );
}

function RaceDateField({ settings, onSave }: { settings: Settings; onSave: (patch: Partial<Settings>) => void }) {
  return (
    <div className="race-fields">
      <label className="field">
        <span>תאריך המרוץ</span>
        <input
          type="date"
          defaultValue={settings.raceDate ?? ""}
          // Saved once the date is complete: while the year is typed the value passes through "0002-…".
          onChange={(e) => {
            if (Number(e.target.value.slice(0, 4)) >= 2000) onSave({ raceDate: e.target.value });
          }}
          onBlur={(e) => {
            if (e.target.value !== (settings.raceDate ?? "")) onSave({ raceDate: e.target.value || null });
          }}
        />
      </label>
      <label className="field">
        <span>השבוע מתחיל ביום</span>
        <select value={settings.weekStartsOn} onChange={(e) => onSave({ weekStartsOn: Number(e.target.value) as 0 | 1 })}>
          <option value={0}>ראשון</option>
          <option value={1}>שני</option>
        </select>
      </label>
    </div>
  );
}

const DAY_NAMES = ["א׳", "ב׳", "ג׳", "ד׳", "ה׳", "ו׳", "ש׳"];
const DAY_FULL = ["ראשון", "שני", "שלישי", "רביעי", "חמישי", "שישי", "שבת"];

function RunDays({ settings, onSave }: { settings: Settings; onSave: (patch: Partial<Settings>) => void }) {
  const days = settings.runDays?.length ? settings.runDays : DEFAULT_RUN_DAYS;
  const order = [0, 1, 2, 3, 4, 5, 6].map((i) => (i + settings.weekStartsOn) % 7);
  return (
    <div className="day-picker" role="group" aria-label="ימי ריצה">
      {order.map((d) => {
        const on = days.includes(d);
        return (
          <button
            key={d}
            type="button"
            className={`day${on ? " on" : ""}`}
            aria-pressed={on}
            aria-label={`יום ${DAY_FULL[d]}`}
            onClick={() => {
              const next = on ? days.filter((x) => x !== d) : [...days, d];
              if (next.length) onSave({ runDays: next });
            }}
          >
            {DAY_NAMES[d]}
          </button>
        );
      })}
    </div>
  );
}

function CalendarLink() {
  const [url, setUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    api.links().then((l) => setUrl(l.calendar), () => setUrl(null));
  }, []);
  if (!url) return null;
  const webcal = url.replace(/^https?:/, "webcal:");
  const local = /\/\/(localhost|127\.)/.test(url);
  return (
    <section className="card" aria-labelledby="set-cal">
      <h2 id="set-cal">ביומן</h2>
      <p className="card-note">
        כל האימונים מופיעים ביומן בימי הריצה, עם השלבים והיעד, ומתעדכנים לבד (כל שעה בערך) כשמשהו משתנה.
      </p>
      <div className="stack">
        <a className="btn primary block" href={webcal}>
          הרשמה ליומן
        </a>
        <button
          type="button"
          className="btn ghost block"
          onClick={() =>
            void navigator.clipboard.writeText(url).then(() => {
              setCopied(true);
              setTimeout(() => setCopied(false), 2000);
            })
          }
        >
          {copied ? "הקישור הועתק" : "העתקת הקישור"}
        </button>
      </div>
      {local && <p className="card-note">הכתובת הזאת עובדת רק במחשב הזה. באייפון היא תעבוד אחרי שהאתר יעלה לאינטרנט.</p>}
      <p className="card-note">הקישור פרטי: מי שמחזיק בו רואה את התוכנית, אז לא לשתף.</p>
    </section>
  );
}

/** How to send this morning's Apple Health numbers with the Shortcuts app. Tested by hand only. */
function HealthShortcut() {
  const [url, setUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    api.links().then((l) => setUrl(l.readiness), () => setUrl(null));
  }, []);
  if (!url) return null;
  return (
    <details className="card health-shortcut">
      <summary>
        <h2>נתוני שינה ודופק מהשעון</h2>
      </summary>
      <p className="card-note">
        סטרבה לא מעבירה שינה, HRV ודופק במנוחה. קיצור באייפון יכול לשלוח אותם כל בוקר, ואז מופיע כרטיס "מוכנות" במסך
        היום, והמאמן מתחשב בהם.
      </p>
      <button
        type="button"
        className="btn ghost block"
        onClick={() =>
          void navigator.clipboard.writeText(url).then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
          })
        }
      >
        {copied ? "הכתובת הועתקה" : "העתקת הכתובת לקיצור"}
      </button>
      <ol className="setup-list">
        <li>
          באפליקציית <strong>קיצורים</strong>: קיצור חדש.
        </li>
        <li>
          פעולה <strong>חיפוש דגימות בריאות</strong> (Find Health Samples): סוג <em>השתנות קצב הלב (HRV)</em>, תאריך התחלה
          ביום האחרון, מיון מהחדש לישן, הגבלה ל-1. אחריה <strong>קבלת פרטים של דגימת בריאות</strong> ← <em>ערך</em>.
        </li>
        <li>אותו דבר עם <em>דופק במנוחה</em> (Resting Heart Rate).</li>
        <li>
          לשינה: חיפוש דגימות מסוג <em>ניתוח שינה</em> (Sleep Analysis) ביום האחרון, שהערך שלהן <em>ישן</em> (Asleep, או
          Core/Deep/REM), ואז <strong>קבלת פרטים</strong> ← <em>משך</em>, ו<strong>חישוב סטטיסטיקה</strong> ← <em>סכום</em>.
        </li>
        <li>
          פעולה <strong>קבלת תוכן של URL</strong>: מדביקים את הכתובת שהועתקה, שיטה <em>POST</em>, גוף בקשה <em>JSON</em> עם
          שלושה שדות: <code dir="ltr">hrv</code>, <code dir="ltr">restingHr</code>, <code dir="ltr">sleep</code> (כל
          אחד מהערכים שלמעלה).
        </li>
        <li>
          בלשונית <strong>אוטומציה</strong>: אוטומציה אישית ← שעה ביום (למשל 07:00, כל יום) ← הפעלת הקיצור ← בלי לשאול.
        </li>
      </ol>
      <p className="card-note">
        השינה יכולה להגיע בשעות, בדקות או בשניות; השרת מזהה לבד. הכתובת פרטית: מי שמחזיק בה יכול לשלוח נתונים, אז לא
        לשתף. באייפון היא תעבוד אחרי שהאתר יעלה לאינטרנט.
      </p>
    </details>
  );
}

interface SettingsProps {
  data: Dashboard;
  onSettings: (patch: Partial<Settings>) => void;
  onFile: (file: File) => void;
  onDisconnect: () => void;
  onRemovePlan: () => void;
  onLogout: () => void;
}

export function SettingsTab({ data, onSettings, onFile, onDisconnect, onRemovePlan, onLogout }: SettingsProps) {
  return (
    <>
      <section className="card" aria-labelledby="set-race">
        <h2 id="set-race">מרוץ ושבועות</h2>
        <RaceDateField settings={data.settings} onSave={onSettings} />
      </section>

      <section className="card" aria-labelledby="set-days">
        <h2 id="set-days">ימי ריצה</h2>
        <p className="card-note">באילו ימים בשבוע רצים. ריצה 1 נופלת על היום הראשון, ריצה 2 על השני, וכן הלאה.</p>
        <RunDays settings={data.settings} onSave={onSettings} />
      </section>

      <Notifications />

      <CalendarLink />

      <HealthShortcut />

      <section className="card" aria-labelledby="set-strava">
        <h2 id="set-strava">סטרבה</h2>
        <StravaSetup data={data} onDisconnect={onDisconnect} />
      </section>

      <section className="card" aria-labelledby="set-plan">
        <h2 id="set-plan">התוכנית</h2>
        <p className="card-note">{data.plan?.name}. העלאת גרסה מעודכנת שומרת את התיעוד שלך.</p>
        <PlanDropzone onFile={onFile} compact />
        <div className="stack">
          <a className="btn ghost block" href={EXPORT_URL} download>
            ייצוא ל-Excel עם התוצאות
          </a>
          <button
            type="button"
            className="btn danger block"
            onClick={() => {
              if (confirm("למחוק את התוכנית ואת כל התיעוד הידני? ריצות סטרבה יישארו.")) onRemovePlan();
            }}
          >
            מחיקת התוכנית
          </button>
        </div>
      </section>

      <section className="card" aria-labelledby="set-iphone">
        <h2 id="set-iphone">באייפון</h2>
        <p className="card-note">
          בספארי: כפתור השיתוף ← <strong>הוספה למסך הבית</strong>. האפליקציה תיפתח במסך מלא, כמו אפליקציה רגילה.
        </p>
      </section>

      <AccountSection data={data} onLogout={onLogout} />

      <p className="disclaimer">זו תוכנית התחלתית ולא מרשם רפואי. בכאב חריג, סחרחורת או כאב בחזה עוצרים ומתייעצים.</p>
    </>
  );
}

function StravaSetup({ data, onDisconnect }: { data: Dashboard; onDisconnect: () => void }) {
  const { strava } = data;
  if (!strava.configured) {
    return (
      <div className="setup-steps">
        <p>חיבור חד-פעמי, כ-3 דקות:</p>
        <ol>
          <li>
            באייפון: אפליקציית Strava ← הגדרות ← אפליקציות, שירותים ומכשירים ← Health ← להפעיל העלאה אוטומטית. כך כל
            ריצה מהאפל ווטש מגיעה לסטרבה.
          </li>
          <li>
            ליצור אפליקציית API ב-
            <a href="https://www.strava.com/settings/api" target="_blank" rel="noreferrer">
              strava.com/settings/api
            </a>
            , ובשדה Authorization Callback Domain לכתוב <code dir="ltr">localhost</code>.
          </li>
          <li>
            להעתיק את <code dir="ltr">.env.example</code> ל-<code dir="ltr">.env</code>, למלא את Client ID ו-Client Secret,
            ולהפעיל מחדש את <code dir="ltr">npm run dev</code>.
          </li>
        </ol>
      </div>
    );
  }
  if (!strava.connected) {
    return (
      <a className="btn strava block" href={STRAVA_CONNECT_URL}>
        התחברות לסטרבה
      </a>
    );
  }
  return (
    <>
      <div className="strava-connected">
        <span>✓ מחובר{strava.athleteName ? ` בתור ${strava.athleteName}` : ""}</span>
        <button type="button" className="btn ghost" onClick={onDisconnect}>
          ניתוק
        </button>
      </div>
      <InstantSync />
    </>
  );
}

/** Strava's webhook: new runs arrive within a minute, without opening the app. */
function InstantSync() {
  const [status, setStatus] = useState<WebhookStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api.webhook().then(setStatus, (e: Error) => setError(e.message));
  }, []);
  if (!status && !error) return null;
  const toggle = (on: boolean) => {
    setBusy(true);
    setError(null);
    api
      .setWebhook(on)
      .then(setStatus, (e: Error) => setError(e.message))
      .finally(() => setBusy(false));
  };
  return (
    <div className="instant-sync">
      <p className="card-note">
        <strong>עדכון מיידי:</strong>{" "}
        {status?.enabled
          ? "פעיל. ריצה חדשה נקלטת תוך כדקה, והסיכום נשלח אוטומטית."
          : "סטרבה תודיע לאפליקציה על כל ריצה חדשה, בלי לחכות לפתיחה שלה."}
      </p>
      {status && !status.available && <p className="card-note">{status.reason}</p>}
      {status?.available && (
        <button type="button" className="btn ghost block" disabled={busy} onClick={() => toggle(!status.enabled)}>
          {status.enabled ? "כיבוי העדכון המיידי" : "הפעלת עדכון מיידי"}
        </button>
      )}
      {error && (
        <p className="error-note" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
