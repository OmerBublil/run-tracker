import Anthropic from "@anthropic-ai/sdk";
import type { CoachChange, CoachProposal, CoachView, Dashboard } from "../shared/types.ts";
import { planText, statusText } from "./coach-context.ts";
import { load, save, type CoachState } from "./store.ts";

export const COACH_MODEL = "claude-opus-5-5";
const MAX_TOOL_ROUNDS = 3;

export const coachConfigured = () => Boolean(process.env.ANTHROPIC_API_KEY?.trim());

const INSTRUCTIONS = `You are a running coach inside a personal app that tracks a beginner's 10K training plan. The runner talks to you in Hebrew; always answer in Hebrew.

You get the full plan below, and a <status> block with what has happened so far: each workout's state, the run's numbers from the watch (Strava), time in the heart-rate zone, an interval-by-interval breakdown detected from pace, and the runner's own effort score and notes. A new <status> block arrives whenever something changed; the latest one is the truth.

How to answer:
- Ground every statement in the data you were given, and say which run or week you are looking at. If something is not in the data, say so instead of guessing.
- Be concise and practical: a few short paragraphs or a short list. Plain text; "- " bullets and **bold** are fine; no headings or tables.
- Follow the plan's own philosophy: most running easy (the talk test comes before the heart-rate number), walking breaks are part of training, progress only after workouts feel manageable, a too-hard week is repeated or cut by 20-30%, missed workouts are not made up.
- Heart rate above the zone during run intervals in the first weeks is common for beginners; interpret it together with the effort score and notes, not alone.
- You are not a doctor. For pain, dizziness, chest pain or anything that sounds like an injury, tell them to stop and see a medical professional, and do not suggest training through it.

Changing the plan:
- When the runner asks to adapt the plan, or the data clearly calls for it and they agree, use the propose_plan_changes tool. Change only workouts that are not done yet (current, upcoming or missed), name each one by its id (for example w3-2), and write the complete new workout text in the same style and arrow format as the plan.
- The runner sees the proposal with Apply and Dismiss buttons and decides. After proposing, explain the change briefly in your reply; do not repeat the whole list.`;

const PROPOSE_TOOL: Anthropic.Beta.BetaTool = {
  name: "propose_plan_changes",
  description:
    "Propose changes to upcoming workouts. Nothing changes until the runner approves. Each change replaces the full text of one workout.",
  strict: true,
  eager_input_streaming: true,
  input_schema: {
    type: "object",
    properties: {
      summary: { type: "string", description: "One sentence in Hebrew: what changes and why." },
      changes: {
        type: "array",
        items: {
          type: "object",
          properties: {
            workout_id: { type: "string", description: "Workout id from the plan, e.g. w4-2." },
            new_description: {
              type: "string",
              description: "The complete new workout text in Hebrew, in the plan's arrow format.",
            },
            reason: { type: "string", description: "Short reason in Hebrew." },
          },
          required: ["workout_id", "new_description", "reason"],
          additionalProperties: false,
        },
      },
    },
    required: ["summary", "changes"],
    additionalProperties: false,
  },
};

export type CoachEvent =
  | { type: "text"; delta: string }
  | { type: "proposal"; proposal: CoachProposal }
  | { type: "notice"; text: string };

/** The streaming part of the SDK the coach uses; tests pass a fake. */
export interface CoachClient {
  beta: { messages: { stream: Anthropic["beta"]["messages"]["stream"]; create: Anthropic["beta"]["messages"]["create"] } };
}

let client: CoachClient | null = null;
export const getClient = (): CoachClient => (client ??= new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY?.trim() }));
/** Tests only. */
export function setCoachClient(c: CoachClient | null) {
  client = c;
}

function validChanges(input: unknown, dash: Dashboard): { summary: string; changes: CoachChange[] } | string {
  const value = input as { summary?: unknown; changes?: unknown };
  if (typeof value?.summary !== "string" || !Array.isArray(value.changes) || value.changes.length === 0) {
    return "Input must have a summary string and a non-empty changes array.";
  }
  const changes: CoachChange[] = [];
  for (const c of value.changes as Record<string, unknown>[]) {
    if (typeof c?.workout_id !== "string" || typeof c.new_description !== "string" || typeof c.reason !== "string") {
      return "Every change needs workout_id, new_description and reason strings.";
    }
    const w = dash.workouts.find((x) => x.id === c.workout_id);
    if (!w) return `There is no workout ${c.workout_id} in the plan.`;
    if (w.state === "done" || w.state === "skipped") return `${c.workout_id} is already ${w.state}; only upcoming workouts can change.`;
    if (!c.new_description.trim()) return `The new text for ${c.workout_id} is empty.`;
    changes.push({ workout_id: c.workout_id, new_description: c.new_description.trim(), reason: c.reason.trim() });
  }
  return { summary: value.summary.trim(), changes };
}

/**
 * Runs one turn: the runner's message, the current status when it changed, then Claude, looping
 * over proposal tool calls. Works on a copy and stores it only when the turn completed, so a failed
 * turn leaves no half-written history behind.
 */
export async function coachTurn(text: string, dash: Dashboard, today: string, emit: (e: CoachEvent) => void): Promise<void> {
  const db = load();
  if (!dash.plan) throw new Error("אין תוכנית. מעלים קובץ תוכנית קודם.");
  const convo: CoachState = structuredClone(
    db.coach ?? {
      startedAt: new Date().toISOString(),
      system: `${INSTRUCTIONS}\n\n<plan>\n${planText(dash.plan)}\n</plan>`,
      lastStatus: "",
      messages: [],
      proposals: [],
    },
  );

  convo.messages.push({ role: "user", content: text });
  const status = statusText(dash, today);
  if (status !== convo.lastStatus) {
    // A system message after the user's turn: carries operator data without editing earlier history.
    convo.messages.push({ role: "system", content: `<status>\n${status}\n</status>` });
    convo.lastStatus = status;
  }

  for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
    let message: Anthropic.Beta.BetaMessage;
    for (let attempt = 0; ; attempt++) {
      const stream = getClient().beta.messages.stream({
        model: COACH_MODEL,
        max_tokens: 32000,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        thinking: { type: "adaptive" },
        output_config: { effort: "medium" },
        // The instructions and plan are fixed for the conversation, so they and the history cache.
        system: [{ type: "text", text: convo.system, cache_control: { type: "ephemeral" } }],
        cache_control: { type: "ephemeral" },
        tools: [PROPOSE_TOOL],
        messages: convo.messages,
      });
      stream.on("text", (delta) => emit({ type: "text", delta }));
      try {
        message = await stream.finalMessage();
        break;
      } catch (err) {
        // Only a tool input that could not be parsed is retried; API errors go to the caller.
        if (err instanceof Anthropic.APIError || attempt >= 1) throw err;
      }
    }

    convo.messages.push({ role: "assistant", content: message.content });

    if (message.stop_reason === "refusal") {
      emit({ type: "notice", text: "לא אוכל לעזור בשאלה הזאת. אפשר לנסח אותה אחרת." });
      break;
    }
    const toolUses = message.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use");
    if (toolUses.length === 0) break;
    if (message.stop_reason === "max_tokens") {
      emit({ type: "notice", text: "ההצעה נקטעה באמצע ולא נשמרה. אפשר לבקש שוב." });
      break;
    }

    const results: Anthropic.Beta.BetaToolResultBlockParam[] = [];
    for (const call of toolUses) {
      const parsed = call.name === PROPOSE_TOOL.name ? validChanges(call.input, dash) : `Unknown tool ${call.name}.`;
      if (typeof parsed === "string") {
        results.push({ type: "tool_result", tool_use_id: call.id, is_error: true, content: parsed });
        continue;
      }
      const proposal: CoachProposal = { id: call.id, ...parsed, status: "pending" };
      convo.proposals.push(proposal);
      emit({ type: "proposal", proposal });
      results.push({
        type: "tool_result",
        tool_use_id: call.id,
        content: "Shown to the runner as a proposal with Apply and Dismiss buttons. They decide; nothing has changed yet.",
      });
    }
    convo.messages.push({ role: "user", content: results });
  }

  save((d) => {
    d.coach = convo;
  });
}

export function resetCoach() {
  save((d) => {
    d.coach = null;
  });
}

/** Applies or dismisses a proposal. Applying stores each change as a plan edit. */
export function decideProposal(id: string, apply: boolean): CoachProposal | null {
  let decided: CoachProposal | null = null;
  save((d) => {
    const p = d.coach?.proposals.find((x) => x.id === id);
    if (!p || p.status !== "pending") return;
    p.status = apply ? "applied" : "dismissed";
    if (apply) {
      for (const c of p.changes) {
        d.planEdits[c.workout_id] = { description: c.new_description, reason: c.reason, at: new Date().toISOString() };
      }
    }
    decided = p;
  });
  return decided;
}

/** The conversation for display: the runner's messages and Claude's text, without tool plumbing or status blocks. */
export function coachView(): CoachView {
  const c = load().coach;
  const view: CoachView = { configured: coachConfigured(), startedAt: c?.startedAt ?? null, turns: [], proposals: c?.proposals ?? [] };
  for (const m of c?.messages ?? []) {
    if (m.role === "user" && typeof m.content === "string") {
      view.turns.push({ role: "user", text: m.content, proposalIds: [] });
    } else if (m.role === "assistant" && Array.isArray(m.content)) {
      let last = view.turns.at(-1);
      if (last?.role !== "assistant") view.turns.push((last = { role: "assistant", text: "", proposalIds: [] }));
      for (const b of m.content) {
        if (b.type === "text") last.text += (last.text && !last.text.endsWith("\n") ? "\n\n" : "") + b.text;
        if (b.type === "tool_use") last.proposalIds.push(b.id);
      }
    }
  }
  return view;
}
