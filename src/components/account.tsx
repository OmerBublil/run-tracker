import { useEffect, useState } from "react";
import type { Dashboard } from "../../shared/types.ts";
import { api, type InviteList } from "../api.ts";

const STRAVA_LIMIT = 10;

/** Who is signed in, sign-out, and for the owner: invite links and the runners on this app. */
export function AccountSection({ data, onLogout }: { data: Dashboard; onLogout: () => void }) {
  const user = data.user;
  return (
    <>
      <section className="card" aria-labelledby="set-account">
        <h2 id="set-account">החשבון</h2>
        {user && (
          <p className="card-note">
            {user.name} · <span dir="ltr">{user.email}</span>
            {user.owner ? " · בעלים" : ""}
          </p>
        )}
        <button type="button" className="btn ghost block account-logout" onClick={onLogout}>
          יציאה מהמכשיר הזה
        </button>
      </section>
      {user?.owner && <Invites />}
    </>
  );
}

function Invites() {
  const [list, setList] = useState<InviteList | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api.invites().then(setList, (e: Error) => setError(e.message));
  }, []);

  const share = async (url: string) => {
    const text = "הזמנה לאפליקציית מעקב תוכנית הריצה: נכנסים, יוצרים חשבון, מעלים את קובץ התוכנית ומתחברים לסטרבה.";
    if (navigator.share) {
      await navigator.share({ title: "מעקב תוכנית ריצה", text, url }).catch(() => {});
      return;
    }
    await navigator.clipboard.writeText(url);
    setCopied(url);
    setTimeout(() => setCopied(null), 2000);
  };

  const open = list?.invites.filter((i) => !i.usedBy) ?? [];
  const runners = list?.runners ?? [];
  return (
    <section className="card" aria-labelledby="set-invites">
      <h2 id="set-invites">הזמנת חברים</h2>
      <p className="card-note">
        כל קישור הוא לאדם אחד: הוא יוצר חשבון משלו, מעלה את התוכנית שלו ומתחבר לסטרבה שלו. הנתונים של כל אחד נפרדים.
      </p>
      <button
        type="button"
        className="btn primary block"
        onClick={() => api.createInvite().then(setList, (e: Error) => setError(e.message))}
      >
        יצירת קישור הזמנה
      </button>
      {open.length > 0 && (
        <ul className="invite-list">
          {open.map((i) => (
            <li key={i.code}>
              <code dir="ltr">{i.url.replace(/^https?:\/\//, "")}</code>
              <div className="invite-actions">
                <button type="button" className="btn ghost small" onClick={() => void share(i.url)}>
                  {copied === i.url ? "הועתק" : "שליחה"}
                </button>
                <button
                  type="button"
                  className="btn ghost small"
                  aria-label="מחיקת הקישור"
                  onClick={() => api.deleteInvite(i.code).then(setList, (e: Error) => setError(e.message))}
                >
                  מחיקה
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {runners.length > 0 && (
        <>
          <h3 className="runners-title">
            רצים באפליקציה ({runners.length} מתוך {STRAVA_LIMIT})
          </h3>
          <ul className="runner-list">
            {runners.map((r) => (
              <li key={r.email}>
                {r.name}
                {r.owner ? " (את/ה)" : ""} · <span dir="ltr">{r.email}</span>
              </li>
            ))}
          </ul>
          <p className="card-note">
            אפליקציית API חדשה בסטרבה מאפשרת חשבון אחד. כדי שחברים יוכלו להתחבר: ב-
            <a href="https://www.strava.com/settings/api" target="_blank" rel="noreferrer">
              strava.com/settings/api
            </a>{" "}
            מעלים את המכסה ל-{STRAVA_LIMIT} ספורטאים (בלי בדיקה ובלי המתנה).
          </p>
        </>
      )}
      {error && (
        <p className="error-note" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
