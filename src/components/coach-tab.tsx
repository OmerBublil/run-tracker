import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import type { CoachProposal, CoachView, Dashboard } from "../../shared/types.ts";
import { AuthError, coachApi } from "../api.ts";

const SUGGESTIONS = [
  "איך הלכה הריצה האחרונה?",
  "האם אני מוכן/ה להתקדם לשבוע הבא?",
  "הדופק שלי גבוה בקטעי הריצה. מה לעשות?",
  "השבוע עמוס. אפשר להתאים לי אותו לשתי ריצות?",
];

interface Props {
  data: Dashboard;
  onDashboard: (d: Dashboard) => void;
  onAuthError: () => void;
}

export function CoachTab({ data, onDashboard, onAuthError }: Props) {
  const [view, setView] = useState<CoachView | null>(null);
  const [pending, setPending] = useState<{ question: string; answer: string; proposals: CoachProposal[]; notice: string | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const endRef = useRef<HTMLDivElement>(null);

  const fail = (e: unknown) => (e instanceof AuthError ? onAuthError() : setError((e as Error).message));

  useEffect(() => {
    coachApi.get().then(setView, fail);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [view?.turns.length, pending?.answer, pending?.proposals.length]);

  async function send(text: string) {
    const question = text.trim();
    if (!question || pending) return;
    setDraft("");
    setError(null);
    setPending({ question, answer: "", proposals: [], notice: null });
    try {
      const done = await coachApi.send(question, (e) =>
        setPending((p) => {
          if (!p) return p;
          if (e.type === "text") return { ...p, answer: p.answer + e.delta };
          if (e.type === "proposal") return { ...p, proposals: [...p.proposals, e.proposal] };
          return { ...p, notice: e.text };
        }),
      );
      setView(done);
    } catch (e) {
      fail(e);
      setDraft(question); // keep the question so it can be sent again
    } finally {
      setPending(null);
    }
  }

  async function decide(id: string, apply: boolean) {
    try {
      const r = await coachApi.decide(id, apply);
      setView(r.coach);
      onDashboard(r.dashboard);
    } catch (e) {
      fail(e);
    }
  }

  if (!view) return <div className="card">{error ?? "טוען…"}</div>;
  if (!view.configured) return <CoachSetup />;

  const proposals = new Map(view.proposals.map((p) => [p.id, p]));
  const empty = view.turns.length === 0 && !pending;

  return (
    <div className="coach">
      {empty ? (
        <section className="card coach-intro" aria-labelledby="coach-intro-title">
          <h2 id="coach-intro-title">שאלו את המאמן</h2>
          <p className="card-note">
            Claude רואה את התוכנית, את כל הריצות שהגיעו מסטרבה, את ניתוח האינטרוולים ואת ההערות שלך. אפשר לשאול על
            התוצאות, ולבקש להתאים את התוכנית; שינוי נכנס רק אחרי שמאשרים אותו.
          </p>
          <div className="chips">
            {SUGGESTIONS.map((s) => (
              <button key={s} type="button" className="chip" onClick={() => void send(s)}>
                {s}
              </button>
            ))}
          </div>
        </section>
      ) : (
        <div className="coach-head">
          <span className="card-meta">{data.plan?.name}</span>
          <button
            type="button"
            className="btn ghost small"
            disabled={Boolean(pending)}
            onClick={() => {
              if (confirm("להתחיל שיחה חדשה? השיחה הנוכחית תימחק (שינויים שאושרו בתוכנית יישארו).")) {
                coachApi.reset().then(setView, fail);
              }
            }}
          >
            שיחה חדשה
          </button>
        </div>
      )}

      <div className="messages" aria-live="polite">
        {view.turns.map((t, i) =>
          t.role === "user" ? (
            <p key={i} className="msg msg-user">
              {t.text}
            </p>
          ) : (
            <div key={i} className="msg msg-coach">
              <Rich text={t.text} />
              {t.proposalIds.map((id) => {
                const p = proposals.get(id);
                return p ? <ProposalCard key={id} proposal={p} data={data} onDecide={decide} /> : null;
              })}
            </div>
          ),
        )}
        {pending && (
          <>
            <p className="msg msg-user">{pending.question}</p>
            <div className="msg msg-coach">
              {pending.answer ? <Rich text={pending.answer} /> : <p className="thinking">חושב…</p>}
              {pending.proposals.map((p) => (
                <ProposalCard key={p.id} proposal={p} data={data} onDecide={null} />
              ))}
              {pending.notice && <p className="card-note">{pending.notice}</p>}
            </div>
          </>
        )}
        <div ref={endRef} className="messages-end" />
      </div>

      {error && (
        <p className="error-note" role="alert">
          {error}
        </p>
      )}

      <form
        className="composer"
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          void send(draft);
        }}
      >
        <label className="visually-hidden" htmlFor="coach-input">
          הודעה למאמן
        </label>
        <textarea
          id="coach-input"
          rows={1}
          placeholder="שאלה על התוכנית או על ריצה…"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) void send(draft);
          }}
        />
        <button type="submit" className="btn primary" disabled={!draft.trim() || Boolean(pending)}>
          שליחה
        </button>
      </form>
    </div>
  );
}

function workoutName(id: string, data: Dashboard): string {
  const w = data.workouts.find((x) => x.id === id);
  return w ? `שבוע ${w.week} · ריצה ${w.index}` : id;
}

function ProposalCard({
  proposal: p,
  data,
  onDecide,
}: {
  proposal: CoachProposal;
  data: Dashboard;
  onDecide: ((id: string, apply: boolean) => void) | null;
}) {
  return (
    <section className={`proposal proposal-${p.status}`} aria-label="הצעה לשינוי בתוכנית">
      <p className="proposal-title">הצעה לשינוי: {p.summary}</p>
      <ul>
        {p.changes.map((c) => (
          <li key={c.workout_id}>
            <strong>{workoutName(c.workout_id, data)}</strong>
            <span>{c.new_description}</span>
            <small>{c.reason}</small>
          </li>
        ))}
      </ul>
      {p.status === "pending" && onDecide && (
        <div className="proposal-actions">
          <button type="button" className="btn primary" onClick={() => onDecide(p.id, true)}>
            לאשר את השינוי
          </button>
          <button type="button" className="btn ghost" onClick={() => onDecide(p.id, false)}>
            לא עכשיו
          </button>
        </div>
      )}
      {p.status === "applied" && <p className="proposal-state">✓ אושר והתוכנית עודכנה</p>}
      {p.status === "dismissed" && <p className="proposal-state">לא אושר</p>}
    </section>
  );
}

/** The little formatting the coach is asked to use: paragraphs, "- " bullets and **bold**. */
function Rich({ text }: { text: string }) {
  const inline = (s: string): ReactNode[] =>
    s.split(/(\*\*[^*]+\*\*)/g).map((part, i) =>
      part.startsWith("**") && part.endsWith("**") ? <strong key={i}>{part.slice(2, -2)}</strong> : part,
    );
  // Runs of "- " lines become a list, other lines a paragraph, so "intro:\n- a\n- b" renders as both.
  const isBullet = (l: string) => /^\s*[-•*]\s+/.test(l);
  const groups: { list: boolean; lines: string[] }[] = [];
  for (const block of text.trim().split(/\n{2,}/)) {
    let current: { list: boolean; lines: string[] } | null = null;
    for (const line of block.split("\n")) {
      const list = isBullet(line);
      if (!current || current.list !== list) groups.push((current = { list, lines: [] }));
      current.lines.push(list ? line.replace(/^\s*[-•*]\s+/, "") : line);
    }
  }
  return (
    <>
      {groups.map((g, i) =>
        g.list ? (
          <ul key={i}>
            {g.lines.map((l, j) => (
              <li key={j}>{inline(l)}</li>
            ))}
          </ul>
        ) : (
          <p key={i}>
            {g.lines.map((l, j) => (
              <span key={j}>
                {j > 0 && <br />}
                {inline(l)}
              </span>
            ))}
          </p>
        ),
      )}
    </>
  );
}

function CoachSetup() {
  return (
    <section className="card" aria-labelledby="coach-setup-title">
      <h2 id="coach-setup-title">חיבור המאמן (Claude)</h2>
      <p className="card-note">המאמן עונה על שאלות על התוכנית והריצות, ומציע התאמות. צריך מפתח API של Anthropic:</p>
      <ol className="setup-list">
        <li>
          נכנסים ל-
          <a href="https://console.anthropic.com/settings/keys" target="_blank" rel="noreferrer">
            console.anthropic.com
          </a>{" "}
          ← API Keys ← Create Key.
        </li>
        <li>
          בקובץ <code dir="ltr">.env</code> בתיקיית הפרויקט מוסיפים שורה <code dir="ltr">ANTHROPIC_API_KEY=…</code> (וב-Render:
          משתנה סביבה באותו שם).
        </li>
        <li>מפעילים את השרת מחדש.</li>
      </ol>
      <p className="card-note">
        עלות משוערת: כמה סנטים לשאלה (המודל Claude Opus 5.5; התוכנית והשיחה נשמרות במטמון כדי לחסוך).
      </p>
    </section>
  );
}
