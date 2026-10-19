import { useEffect, useState, type FormEvent } from "react";
import { api, type SessionInfo } from "../api.ts";

type Mode = "login" | "setup" | "register";

/** The invite code from a link like https://…/?invite=CODE, if this visit came from one. */
export const inviteFromUrl = () => new URLSearchParams(location.search).get("invite");

/**
 * Sign-in, first-time setup (the owner's account) and sign-up from an invite link, in one screen.
 * Asked once per device; the session then lasts 180 days.
 */
export function LoginScreen({ onSuccess }: { onSuccess: () => void }) {
  const invite = inviteFromUrl();
  const [info, setInfo] = useState<SessionInfo | null>(null);
  const [mode, setMode] = useState<Mode>("login");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.session(invite).then(
      (s) => {
        setInfo(s);
        setMode(s.setupNeeded ? "setup" : invite && s.inviteValid ? "register" : "login");
        if (invite && s.inviteValid === false) setError("קישור ההזמנה לא תקף או שכבר השתמשו בו. אפשר להיכנס עם חשבון קיים.");
      },
      (e: Error) => setError(e.message),
    );
  }, [invite]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (mode === "login") await api.login(email, password);
      else if (mode === "setup") await api.setup({ name, email, password, code });
      else await api.register({ name, email, password, invite: invite! });
      // The invite is used up; keep it out of the address from now on.
      if (invite) history.replaceState(null, "", location.pathname + location.hash);
      onSuccess();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  if (!info && !error) return <main className="loading" />;

  const titles: Record<Mode, { title: string; note: string; button: string }> = {
    login: { title: "כניסה", note: "אחרי כניסה אחת המכשיר נשאר מחובר.", button: "כניסה" },
    setup: {
      title: "יצירת החשבון הראשי",
      note: "זה החשבון שלך כבעלים: הנתונים שכבר יש באפליקציה יעברו אליו, וממנו אפשר להזמין אחרים.",
      button: "יצירת החשבון",
    },
    register: {
      title: "הוזמנת להצטרף",
      note: "יוצרים חשבון, מעלים את קובץ התוכנית שלך ומתחברים לסטרבה שלך. הנתונים שלך נפרדים משל כל השאר.",
      button: "הצטרפות",
    },
  };
  const t = titles[mode];

  return (
    <main className="welcome">
      <form className="welcome-card login" onSubmit={submit}>
        <span className="login-mark" aria-hidden="true" />
        <h1>{t.title}</h1>
        <p className="muted">{t.note}</p>
        {mode !== "login" && (
          <label className="field">
            <span>שם</span>
            <input name="name" autoComplete="name" required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
          </label>
        )}
        <label className="field">
          <span>מייל</span>
          <input type="email" name="email" autoComplete="username" dir="ltr" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <label className="field">
          <span>סיסמה{mode !== "login" ? " (8 תווים לפחות)" : ""}</span>
          <input
            type="password"
            name="password"
            autoComplete={mode === "login" ? "current-password" : "new-password"}
            required
            minLength={mode === "login" ? undefined : 8}
            dir="ltr"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? "login-error" : undefined}
          />
        </label>
        {mode === "setup" && info?.setupCodeRequired && (
          <label className="field">
            <span>קוד התקנה (SETUP_CODE מהגדרות השרת)</span>
            <input name="code" autoComplete="off" dir="ltr" required value={code} onChange={(e) => setCode(e.target.value)} />
          </label>
        )}
        {error && (
          <p id="login-error" className="error-note" role="alert">
            {error}
          </p>
        )}
        <button type="submit" className="btn primary block" disabled={busy}>
          {busy ? "רגע…" : t.button}
        </button>
      </form>
    </main>
  );
}
