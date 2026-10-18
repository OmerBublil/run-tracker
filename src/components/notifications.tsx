import { useEffect, useState } from "react";
import { api } from "../api.ts";

type State = "loading" | "unsupported" | "install" | "denied" | "off" | "on";

const isIos = () => /iPhone|iPad|iPod/.test(navigator.userAgent);
const isStandalone = () =>
  matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;

/** The VAPID key as the bytes PushManager.subscribe wants. */
function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const padded = (base64url + "=".repeat((4 - (base64url.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(padded);
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

async function currentSubscription(): Promise<PushSubscription | null> {
  const reg = await navigator.serviceWorker.ready;
  return reg.pushManager.getSubscription();
}

/** Turns run-summary notifications on or off for this device. */
export function Notifications() {
  const [state, setState] = useState<State>("loading");
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (isIos() && !isStandalone()) return setState("install");
    if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) return setState("unsupported");
    if (Notification.permission === "denied") return setState("denied");
    currentSubscription().then((s) => setState(s ? "on" : "off"), () => setState("unsupported"));
  }, []);

  async function enable() {
    setBusy(true);
    setMessage(null);
    try {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        setState(permission === "denied" ? "denied" : "off");
        return;
      }
      const { publicKey } = await api.pushKey();
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) });
      await api.pushSubscribe(sub.toJSON());
      setState("on");
    } catch (e) {
      setMessage(`לא הצלחתי להפעיל: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  }

  async function disable() {
    setBusy(true);
    try {
      const sub = await currentSubscription();
      if (sub) {
        await api.pushUnsubscribe(sub.endpoint);
        await sub.unsubscribe();
      }
      setState("off");
    } finally {
      setBusy(false);
    }
  }

  async function test() {
    setBusy(true);
    try {
      const r = await api.pushTest();
      setMessage(r.sent ? "נשלחה התראת בדיקה." : "אין מכשיר רשום. מפעילים מחדש.");
    } catch (e) {
      setMessage((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (state === "loading") return null;
  return (
    <section className="card" aria-labelledby="set-push">
      <h2 id="set-push">התראות</h2>
      <p className="card-note">אחרי כל ריצה מגיעה התראה עם הסיכום שלה.</p>
      {state === "install" && (
        <p className="card-note">
          באייפון התראות עובדות רק מהאפליקציה שבמסך הבית: בספארי, שיתוף ← <strong>הוספה למסך הבית</strong>, ואז פותחים
          משם ומפעילים כאן.
        </p>
      )}
      {state === "unsupported" && <p className="card-note">הדפדפן הזה לא תומך בהתראות.</p>}
      {state === "denied" && <p className="card-note">ההתראות חסומות בהגדרות המכשיר לאתר הזה. אפשר לאשר אותן שם.</p>}
      {state === "off" && (
        <button type="button" className="btn primary block" disabled={busy} onClick={() => void enable()}>
          הפעלת התראות במכשיר הזה
        </button>
      )}
      {state === "on" && (
        <div className="stack">
          <button type="button" className="btn ghost block" disabled={busy} onClick={() => void test()}>
            שליחת התראת בדיקה
          </button>
          <button type="button" className="btn ghost block" disabled={busy} onClick={() => void disable()}>
            כיבוי ההתראות במכשיר הזה
          </button>
        </div>
      )}
      {message && <p className="card-note" role="status">{message}</p>}
    </section>
  );
}
