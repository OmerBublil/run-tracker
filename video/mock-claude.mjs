// A stand-in for the Claude Messages API (streaming) used only to film the coach scene: it answers
// the two scripted questions with text written from the demo data. Port 4299.
import http from "node:http";

const ANSWER_1 = `הריצה של יום שישי (שבוע 5, ריצה 3) הייתה הטובה ביותר שלך עד עכשיו:
- 5.5 ק״מ ברציפות, בלי הפסקות הליכה
- קצב 7:58 בדופק 152, לעומת 8:31 בדופק 155 בשבוע הראשון
- סימנת מאמץ 5/10 וכתבת שזו הריצה הכי טובה עד עכשיו

**המשמעות:** אותו מאמץ מביא היום קצב מהיר יותר. השבוע הזמנים מתארכים קצת, אז שומרים על אותו מאמץ קל.`;

const ANSWER_2_BEFORE = "בטח. לפי כללי התוכנית, כשיש רק שתי ריצות שומרים על ריצה 1 ועל הארוכה. אני מציע להחליף את ריצת האיכות של יום שלישי בהליכה קלה, כדי להגיע רעננים לריצה הארוכה.";
const ANSWER_2_AFTER = "אם השבוע יתפנה, אפשר לחזור לתוכנית המקורית מהחלונית של האימון.";
const PROPOSAL = {
  summary: "שבוע עמוס: שתי ריצות במקום שלוש",
  changes: [
    {
      workout_id: "w6-2",
      new_description: "20–30 דק׳ הליכה קלה, או מנוחה מלאה",
      reason: "שומרים כוח לריצה הארוכה של יום שישי",
    },
  ],
};

const sse = (res, type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function streamText(res, index, text, perWordMs) {
  sse(res, "content_block_start", { index, content_block: { type: "text", text: "" } });
  for (const piece of text.split(/(?<=\s)/)) {
    await wait(perWordMs);
    sse(res, "content_block_delta", { index, delta: { type: "text_delta", text: piece } });
  }
  sse(res, "content_block_stop", { index });
}

http
  .createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", async () => {
      const params = JSON.parse(body || "{}");
      const last = params.messages.at(-1);
      const question = [...params.messages].reverse().find((m) => m.role === "user" && typeof m.content === "string")?.content ?? "";
      const afterTool = Array.isArray(last.content) && last.content[0]?.type === "tool_result";
      res.writeHead(200, { "content-type": "text/event-stream" });
      sse(res, "message_start", { message: { id: "msg_demo", type: "message", role: "assistant", model: params.model, content: [], stop_reason: null, usage: { input_tokens: 1, output_tokens: 0 } } });
      await wait(700); // a moment of "thinking"
      let stop = "end_turn";
      if (afterTool) {
        await streamText(res, 0, ANSWER_2_AFTER, 45);
      } else if (/שתי ריצות|עמוס/.test(question)) {
        await streamText(res, 0, ANSWER_2_BEFORE, 40);
        const input = JSON.stringify(PROPOSAL);
        sse(res, "content_block_start", { index: 1, content_block: { type: "tool_use", id: "toolu_demo_1", name: "propose_plan_changes", input: {} } });
        sse(res, "content_block_delta", { index: 1, delta: { type: "input_json_delta", partial_json: input } });
        sse(res, "content_block_stop", { index: 1 });
        stop = "tool_use";
      } else {
        await streamText(res, 0, ANSWER_1, 45);
      }
      sse(res, "message_delta", { delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 100 } });
      sse(res, "message_stop", {});
      res.end();
    });
  })
  .listen(4299, () => console.log("demo claude on 4299"));
