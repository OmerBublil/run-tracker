import { useEffect, useRef, useState, type DragEvent } from "react";
import type { Dashboard, Settings } from "../../shared/types.ts";
import { EXPORT_URL, STRAVA_CONNECT_URL } from "../api.ts";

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
      <p>{compact ? "גררו לכאן קובץ Excel חדש" : "גררו לכאן את קובץ התוכנית (Excel)"}</p>
      <button type="button" className="btn primary" onClick={() => input.current?.click()}>
        בחירת קובץ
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

export function UploadScreen({ onFile }: { onFile: (file: File) => void }) {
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
          onChange={(e) => e.target.value && onSave({ raceDate: e.target.value })}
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

interface SettingsProps {
  data: Dashboard;
  open: boolean;
  onClose: () => void;
  onSettings: (patch: Partial<Settings>) => void;
  onFile: (file: File) => void;
  onDisconnect: () => void;
  onRemovePlan: () => void;
}

export function SettingsDialog({ data, open, onClose, onSettings, onFile, onDisconnect, onRemovePlan }: SettingsProps) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  return (
    <dialog ref={ref} className="dialog" onClose={onClose} aria-labelledby="settings-title">
      <header className="dialog-head">
        <h2 id="settings-title">הגדרות</h2>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="סגירה">
          ✕
        </button>
      </header>

      <section>
        <h3>מרוץ ושבועות</h3>
        <RaceDateField settings={data.settings} onSave={onSettings} />
      </section>

      <section>
        <h3>סטרבה</h3>
        <StravaSetup data={data} onDisconnect={onDisconnect} />
      </section>

      <section>
        <h3>התוכנית</h3>
        <p className="muted">
          העלאת גרסה מעודכנת שומרת את התיעוד שלך: הוא נשמר לפי שבוע ומספר אימון.
        </p>
        <PlanDropzone onFile={onFile} compact />
        <div className="actions">
          <a className="btn ghost" href={EXPORT_URL} download>
            ייצוא ל-Excel עם התוצאות
          </a>
          <button
            type="button"
            className="btn danger"
            onClick={() => {
              if (confirm("למחוק את התוכנית ואת כל התיעוד הידני? ריצות סטרבה יישארו.")) onRemovePlan();
            }}
          >
            מחיקת התוכנית
          </button>
        </div>
      </section>
    </dialog>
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
      <a className="btn strava" href={STRAVA_CONNECT_URL}>
        התחברות לסטרבה
      </a>
    );
  }
  return (
    <div className="actions">
      <span>מחובר{strava.athleteName ? ` בתור ${strava.athleteName}` : ""}</span>
      <button type="button" className="btn ghost" onClick={onDisconnect}>
        ניתוק
      </button>
    </div>
  );
}
