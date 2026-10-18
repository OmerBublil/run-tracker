import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type Anthropic from "@anthropic-ai/sdk";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), "run-tracker-coach-"));
process.env.ANTHROPIC_API_KEY = "test-key";

const { dashboard } = await import("../app.ts");
const { coachTurn, coachView, decideProposal, resetCoach, setCoachClient } = await import("../coach.ts");
const { parsePlan } = await import("../plan-parser.ts");
const { load, save } = await import("../store.ts");

type Block = Anthropic.Beta.BetaContentBlock;
type Params = Anthropic.Beta.Messages.MessageCreateParamsStreaming;

/** A stand-in for client.beta.messages.stream that replays scripted replies and records requests. */
function fakeClient(replies: (Block[] | Error)[]) {
  const requests: Params[] = [];
  const stream = (params: Params) => {
    requests.push(structuredClone(params));
    const reply = replies.shift();
    const listeners: ((t: string) => void)[] = [];
    return {
      on(event: string, cb: (t: string) => void) {
        if (event === "text") listeners.push(cb);
        return this;
      },
      async finalMessage() {
        if (!reply || reply instanceof Error) throw reply ?? new Error("no scripted reply");
        for (const b of reply) if (b.type === "text") listeners.forEach((cb) => cb(b.text));
        const toolUse = reply.some((b) => b.type === "tool_use");
        return { content: reply, stop_reason: toolUse ? "tool_use" : "end_turn" } as unknown as Anthropic.Beta.BetaMessage;
      },
    };
  };
  const create = async () => {
    throw new Error("create is not scripted in this test");
  };
  setCoachClient({ beta: { messages: { stream: stream as never, create: create as never } } });
  return requests;
}

const text = (t: string) => ({ type: "text", text: t, citations: null }) as Block;
const toolUse = (id: string, input: unknown) => ({ type: "tool_use", id, name: "propose_plan_changes", input }) as Block;

beforeAll(() => {
  const plan = parsePlan(readFileSync(join(import.meta.dirname, "../../fixtures/plan-10k.xlsx")), "plan.xlsx");
  save((db) => {
    db.plan = plan;
    db.settings = { raceDate: "2027-02-26", weekStartsOn: 0 };
  });
});
beforeEach(() => resetCoach());

describe("coachTurn", () => {
  it("sends the plan in the system prompt and the status after the question", async () => {
    const requests = fakeClient([[text("הריצה הלכה טוב.")]]);
    const deltas: string[] = [];
    await coachTurn("איך הלכה הריצה?", dashboard(), "2026-10-18", (e) => e.type === "text" && deltas.push(e.delta));

    const req = requests[0];
    expect(req.model).toBe("claude-opus-5-5");
    expect(req.fallbacks).toBe("default");
    expect(JSON.stringify(req.system)).toContain("w19-3");
    expect(req.messages.map((m) => m.role)).toEqual(["user", "system"]);
    expect(String(req.messages[1].content)).toContain("Today: 2026-10-18");
    expect(deltas.join("")).toBe("הריצה הלכה טוב.");
    expect(coachView().turns).toEqual([
      { role: "user", text: "איך הלכה הריצה?", proposalIds: [] },
      { role: "assistant", text: "הריצה הלכה טוב.", proposalIds: [] },
    ]);
  });

  it("does not resend an unchanged status, and keeps earlier turns byte for byte", async () => {
    fakeClient([[text("א")]]);
    await coachTurn("שאלה 1", dashboard(), "2026-10-18", () => {});
    const requests = fakeClient([[text("ב")]]);
    await coachTurn("שאלה 2", dashboard(), "2026-10-18", () => {});
    expect(requests[0].messages.map((m) => m.role)).toEqual(["user", "system", "assistant", "user"]);
  });

  it("turns a tool call into a pending proposal and continues the answer", async () => {
    const input = {
      summary: "מקלים את שבוע 2",
      changes: [{ workout_id: "w2-1", new_description: "5 דק׳ הליכה → 5 פעמים: 3 דק׳ ריצה קלה + 2 דק׳ הליכה → 5 דק׳ הליכה", reason: "הדופק גבוה" }],
    };
    const requests = fakeClient([[text("מציע שינוי."), toolUse("tu_1", input)], [text("אפשר לאשר למטה.")]]);
    const proposals: string[] = [];
    await coachTurn("תקל עליי", dashboard(), "2026-10-18", (e) => e.type === "proposal" && proposals.push(e.proposal.id));

    expect(proposals).toEqual(["tu_1"]);
    const toolResult = (requests[1].messages.at(-1)!.content as Anthropic.Beta.BetaToolResultBlockParam[])[0];
    expect(toolResult).toMatchObject({ type: "tool_result", tool_use_id: "tu_1" });
    expect(toolResult.is_error).toBeUndefined();
    const view = coachView();
    expect(view.turns.at(-1)).toEqual({ role: "assistant", text: "מציע שינוי.\n\nאפשר לאשר למטה.", proposalIds: ["tu_1"] });
    expect(view.proposals[0]).toMatchObject({ id: "tu_1", status: "pending" });
  });

  it("answers an invalid proposal with an error result and stores nothing for it", async () => {
    const requests = fakeClient([
      [toolUse("tu_bad", { summary: "x", changes: [{ workout_id: "w99-9", new_description: "y", reason: "z" }] })],
      [text("סליחה.")],
    ]);
    await coachTurn("שנה", dashboard(), "2026-10-18", () => {});
    const result = (requests[1].messages.at(-1)!.content as Anthropic.Beta.BetaToolResultBlockParam[])[0];
    expect(result.is_error).toBe(true);
    expect(String(result.content)).toContain("w99-9");
    expect(coachView().proposals).toEqual([]);
  });

  it("leaves the stored conversation untouched when the turn fails", async () => {
    fakeClient([[text("ראשון")]]);
    await coachTurn("1", dashboard(), "2026-10-18", () => {});
    const before = JSON.stringify(load().coach);
    fakeClient([new Error("network down"), new Error("network down")]);
    await expect(coachTurn("2", dashboard(), "2026-10-18", () => {})).rejects.toThrow("network down");
    expect(JSON.stringify(load().coach)).toBe(before);
  });
});

describe("proposals", () => {
  it("applying one rewrites the workout in the plan and keeps the original text", async () => {
    fakeClient([
      [toolUse("tu_2", { summary: "s", changes: [{ workout_id: "w3-1", new_description: "5 דק׳ הליכה → 20 דק׳ ריצה קלה → 5 דק׳ הליכה", reason: "r" }] })],
      [text("ok")],
    ]);
    await coachTurn("שנה", dashboard(), "2026-10-18", () => {});
    expect(decideProposal("tu_2", true)?.status).toBe("applied");
    const w = dashboard().workouts.find((x) => x.id === "w3-1")!;
    expect(w.description).toContain("20 דק׳ ריצה קלה");
    expect(w.originalDescription).toContain("5 פעמים");
    expect(w.target).toEqual({ km: null, minutes: 30 });
    expect(decideProposal("tu_2", true)).toBeNull(); // already decided
  });
});
