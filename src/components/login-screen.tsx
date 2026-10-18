import { useState, type FormEvent } from "react";
import { api } from "../api.ts";

/** Asked once per device; the session then lasts 180 days. */
export function LoginScreen({ onSuccess }: { onSuccess: () => void }) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.login(password);
      onSuccess();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <main className="welcome">
      <form className="welcome-card login" onSubmit={submit}>
        <span className="login-mark" aria-hidden="true" />
        <h1>מעקב תוכנית ריצה</h1>
        <p className="muted">הכניסה מוגנת בסיסמה. אחרי כניסה אחת המכשיר נשאר מחובר.</p>
        {/* Lets iOS Keychain save the password under a name. */}
        <input type="text" name="username" autoComplete="username" value="run-tracker" readOnly hidden />
        <label className="field">
          <span>סיסמה</span>
          <input
            type="password"
            name="password"
            autoComplete="current-password"
            required
            autoFocus
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? "login-error" : undefined}
          />
        </label>
        {error && (
          <p id="login-error" className="error-note" role="alert">
            {error}
          </p>
        )}
        <button type="submit" className="btn primary block" disabled={busy || !password}>
          {busy ? "נכנסים…" : "כניסה"}
        </button>
      </form>
    </main>
  );
}
