// Films the demo: starts the demo app (and an empty one for the upload scene), the scripted coach,
// and the stage; then plays every scene against the narration timing in headless Chrome, saving
// screencast frames and the exact time each sentence starts.
// Run: npx tsx video/record.ts
import { spawn, type ChildProcess } from "node:child_process";
import { createReadStream, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { extname, join } from "node:path";
import { chromium, type Frame, type Page } from "playwright-core";
import { createSession } from "../server/auth.ts";
import { ROADMAP, SCENES, type Scene } from "./scenes.ts";

const ROOT = join(import.meta.dirname, "..");
const OUT = join(import.meta.dirname, "out");
const FRAMES = join(OUT, "frames");
const timing: Record<string, number[]> = JSON.parse(readFileSync(join(OUT, "narration", "timing.json"), "utf8")).timing;

const SESSION_SECRET = "demo-video-session-key";
process.env.SESSION_SECRET = SESSION_SECRET;
const APP = "http://localhost:4210";
const EMPTY = "http://localhost:4211";
const STAGE = "http://localhost:4212";
const LEAD = 0.9; // seconds between a scene starting and its first sentence
const GAP = 0.5; // between sentences
const COLD_GAPS = [1.0, 1.0, 1.1, 0.7]; // the opening breathes

// ---------- servers ----------

const children: ChildProcess[] = [];
function start(cmd: string, args: string[], env: Record<string, string>) {
  const child = spawn(cmd, args, { cwd: ROOT, env: { ...process.env, ...env }, stdio: "ignore" });
  children.push(child);
}
async function waitFor(url: string) {
  for (let i = 0; i < 60; i++) {
    try {
      if ((await fetch(url)).ok) return;
    } catch {
      /* not up yet */
    }
    await sleep(500);
  }
  throw new Error(`${url} did not come up`);
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function stageServer() {
  const types: Record<string, string> = { ".html": "text/html; charset=utf-8", ".png": "image/png" };
  return http
    .createServer((req, res) => {
      const path = (req.url ?? "/").split("?")[0];
      const file = path === "/" ? join(import.meta.dirname, "stage", "index.html") : join(ROOT, "public", path.slice(1));
      if (!existsSync(file)) {
        res.writeHead(404).end();
        return;
      }
      res.writeHead(200, { "Content-Type": types[extname(file)] ?? "application/octet-stream" });
      createReadStream(file).pipe(res);
    })
    .listen(4212);
}

// ---------- timeline ----------

interface Planned {
  scene: Scene;
  start: number;
  sentenceStarts: number[];
  end: number;
}
function plan(): Planned[] {
  let t = 0.6;
  return SCENES.map((scene) => {
    const lens = timing[scene.id];
    const starts: number[] = [];
    let s = t + (scene.layout === "cold" ? 1.2 : LEAD);
    lens.forEach((len, i) => {
      starts.push(s);
      s += len + (scene.layout === "cold" ? (COLD_GAPS[i] ?? GAP) : GAP);
    });
    const end = s - GAP + (scene.tail ?? 0.7);
    const planned = { scene, start: t, sentenceStarts: starts, end };
    t = end;
    return planned;
  });
}

// ---------- app helpers ----------

let page: Page;
const app = async (): Promise<Frame> => (await (await page.$("#app"))!.contentFrame())!;
const stage = (fn: string, ...args: unknown[]) => page.evaluate(([f, a]) => (window as never as Record<string, Record<string, (...x: unknown[]) => void>>).stage[f as string](...(a as unknown[])), [fn, args] as const);

async function tap(selector: string, opts: { click?: boolean; nth?: number } = {}) {
  const f = await app();
  const el = f.locator(selector).nth(opts.nth ?? 0);
  await el.scrollIntoViewIfNeeded({ timeout: 1500 }).catch(() => {});
  const box = await el.boundingBox({ timeout: 1500 }).catch(() => null);
  if (box) await stage("ripple", box.x + box.width / 2, box.y + box.height / 2);
  await sleep(180);
  if (opts.click !== false) await el.click({ timeout: 2500 }).catch((e) => console.warn("tap failed", selector, (e as Error).message.split("\n")[0]));
}

/** Smooth scroll of the app (or the open sheet) to an element or a y position, over `ms`. */
async function scrollTo(target: string | number, ms = 900, inSheet = false) {
  const f = await app();
  await f.evaluate(
    async ([t, duration, sheet]) => {
      const box = sheet ? (document.querySelector("dialog[open]") as HTMLElement) : document.scrollingElement!;
      const from = box.scrollTop;
      let to: number;
      if (typeof t === "number") to = t;
      else {
        const el = document.querySelector(t as string) as HTMLElement | null;
        if (!el) return;
        const top = sheet ? el.getBoundingClientRect().top - box.getBoundingClientRect().top + from : el.getBoundingClientRect().top + from;
        to = top - (sheet ? 12 : 92);
      }
      to = Math.max(0, Math.min(to, box.scrollHeight - box.clientHeight));
      const t0 = performance.now();
      await new Promise<void>((done) => {
        const step = (now: number) => {
          const k = Math.min(1, (now - t0) / (duration as number));
          const e = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2;
          box.scrollTop = from + (to - from) * e;
          if (k < 1) requestAnimationFrame(step);
          else done();
        };
        requestAnimationFrame(step);
      });
    },
    [target, ms, inSheet] as const,
  );
}

async function route(hash: string) {
  const f = await app();
  await f.evaluate((h) => {
    if (location.hash !== `#${h}`) location.hash = h;
  }, hash);
  await sleep(450);
}

async function swapApp(src: string) {
  await page.evaluate(() => ((document.getElementById("app") as HTMLElement).style.opacity = "0"));
  await stage("setApp", src);
  await page.waitForTimeout(250);
  await (await app()).waitForSelector(".topbar, .welcome", { timeout: 15000 });
  await sleep(500);
  await page.evaluate(() => {
    const el = document.getElementById("app") as HTMLElement;
    el.style.transition = "opacity .35s";
    el.style.opacity = "1";
  });
}

// ---------- scenes ----------

type At = (seconds: number) => Promise<void>;
const COLD_ROWS: string[][] = [];

const ACTIONS: Record<string, (at: At, s: number[]) => Promise<void>> = {
  "s00-cold": async (at, s) => {
    for (let i = 0; i < 5; i++) {
      await at(s[i] - 0.15);
      await stage("cold", i, COLD_ROWS);
    }
  },
  "s01-logo": async (at, s) => {
    await stage("logo", 0);
    await at(s[1]);
    await stage("logo", 1);
  },
  "s02-upload": async (at, s) => {
    await at(s[0] + 1.6);
    await tap(".dropzone .btn", { click: false });
    const input = (await app()).locator('input[type="file"]');
    await input.setInputFiles({ name: "תוכנית_10קמ.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: readFileSync(join(ROOT, "fixtures", "plan-10k.xlsx")) });
    await at(s[2] + 0.4);
    await tap('.banner input[type="date"]', { click: false });
    await (await app()).locator('.banner input[type="date"]').fill(RACE_DATE);
    await sleep(900);
    await scrollTo(0, 500);
  },
  "s03-today": async (at, s) => {
    await swapApp(`${APP}/?v=today#today`);
    await at(s[0] + 1.2);
    await scrollTo(".hero", 1100);
    await at(s[1] + 2.4);
    await scrollTo(".hero-steps", 900);
    await at(s[2]);
    await scrollTo("#this-week-title", 1000);
  },
  "s04-sync": async (at, s) => {
    await route("plan");
    await at(s[1] + 0.8);
    await scrollTo("#week-5", 900);
    await tap("#week-5 > summary");
    await at(s[2] + 0.3);
    await scrollTo("#week-2", 1100);
    await tap("#week-2 > summary");
    await sleep(1200);
    await scrollTo("#week-5", 1100);
  },
  "s05-analysis": async (at, s) => {
    await at(s[0] + 0.2);
    await tap("#week-5 .row", { nth: 1 });
    await at(s[2] - 0.6);
    await scrollTo(".analysis", 1300, true);
    await at(s[3] - 0.3);
    await scrollTo(".rep-table", 1500, true);
  },
  "s06-debrief": async (at, s) => {
    await (await app()).locator("dialog[open]").press("Escape", { timeout: 1000 }).catch(() => {});
    await route("today");
    await scrollTo(0, 300);
    await at(s[0] + 0.5);
    await stage("notify", "ריצה 3 של שבוע 5 נקלטה ✓", DEBRIEF);
    await at(s[1] + 0.6);
    await stage("hideNotify");
    await scrollTo(".debrief", 900);
  },
  "s07-plan": async (at, s) => {
    await route("plan");
    await at(s[0] + 0.6);
    await scrollTo(99999, 3200);
    await at(s[1] + 1.2);
    await route("settings");
    await scrollTo("#set-cal", 1000);
    await at(s[1] + 4.6);
    await tap("#set-cal ~ .stack .btn.primary", { click: false });
  },
  "s08-progress": async (at, s) => {
    await route("progress");
    await scrollTo(0, 300);
    await at(s[1]);
    await scrollTo("#fitness-title", 1000);
    await at(s[2] + 0.6);
    const f = await app();
    const dots = f.locator(".fitness-dot");
    const n = await dots.count();
    for (const i of [0, Math.floor(n / 2), n - 1]) {
      const b = await dots.nth(i).boundingBox();
      if (b) await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 12 });
      await sleep(700);
    }
    await at(s[3]);
    await page.mouse.move(400, 900);
    await scrollTo(".estimate", 900);
  },
  "s09-coach": async (at, s) => {
    await route("coach");
    await scrollTo(0, 300);
    await at(s[0] + 0.7);
    await tap(".chip");
    await at(s[2] + 0.3);
    await tap("#coach-input");
    await (await app()).locator("#coach-input").pressSequentially("השבוע עמוס בעבודה. אפשר להתאים אותו לשתי ריצות?", { delay: 26 });
    await tap(".composer .btn");
    await at(s[3] + 3.2);
    await tap(".proposal .btn.primary");
  },
  "s10-readiness": async (at, s) => {
    await route("today");
    await scrollTo(0, 300);
    await at(s[1]);
    await tap(".readiness-badge", { click: false });
  },
  "s11-craft": async (at, s) => {
    await at(s[1] + 0.6);
    await page.emulateMedia({ colorScheme: "dark" });
    await stage("dark", true);
    await at(s[1] + 2.6);
    await route("progress");
    await at(s[1] + 4.8);
    await route("plan");
  },
  "s12-next": async (at, s) => {
    await stage("roadmap", 0, ROADMAP);
    for (let i = 1; i < s.length; i++) {
      await at(s[i] - 0.2);
      await stage("roadmap", i);
    }
  },
  "s13-outro": async (at, s) => {
    await stage("outro", 0);
    await at(s[1] - 0.1);
    await stage("outro", 1);
  },
};

let RACE_DATE = "";
let DEBRIEF = "";

async function main() {
  rmSync(FRAMES, { recursive: true, force: true });
  mkdirSync(FRAMES, { recursive: true });

  // Fresh demo data each take (its "last sync" must be recent, or the app would try to sync).
  const data = join(OUT, "demo-data");
  const empty = join(OUT, "empty-data");
  await new Promise((r) => spawn("npx", ["tsx", "video/demo-data.ts", data], { cwd: ROOT, stdio: "inherit" }).on("exit", r));
  await new Promise((r) => spawn("npx", ["tsx", "video/demo-data.ts", empty, "--empty"], { cwd: ROOT, stdio: "inherit" }).on("exit", r));
  const db = JSON.parse(readFileSync(join(data, "users", "demo.json"), "utf8"));
  RACE_DATE = db.settings.raceDate;
  DEBRIEF = db.debriefs["w5-3"].text;
  for (const w of db.plan.weeks.slice(0, 14)) {
    const run = (i: number) => db.plan.workouts.find((x: { week: number; index: number }) => x.week === w.week && x.index === i)?.description ?? "";
    COLD_ROWS.push([String(w.week), w.goal, run(1), run(2), run(3)]);
  }

  const env = { NODE_ENV: "production", STRAVA_CLIENT_ID: "demo", STRAVA_CLIENT_SECRET: "demo", ANTHROPIC_API_KEY: "demo", ANTHROPIC_BASE_URL: "http://localhost:4299", SESSION_SECRET };
  start("npx", ["tsx", "server/index.ts"], { ...env, PORT: "4210", DATA_DIR: data });
  start("npx", ["tsx", "server/index.ts"], { ...env, PORT: "4211", DATA_DIR: empty });
  start("node", ["video/mock-claude.mjs"], {});
  const stageSrv = stageServer();
  await Promise.all([waitFor(`${APP}/api/health`), waitFor(`${EMPTY}/api/health`)]);

  const browser = await chromium.launch({ channel: "chrome", headless: true });
  const context = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1, colorScheme: "light", locale: "he-IL", timezoneId: "Asia/Jerusalem" });
  // tsx compiles functions passed to evaluate() with a __name() helper that pages do not have.
  await context.addInitScript(() => {
    (globalThis as unknown as { __name: (f: unknown) => unknown }).__name = (f) => f;
  });
  // Both demo servers share the session key and the "demo" account, so one cookie signs in to both.
  await context.addCookies([{ name: "rt_session", value: createSession("demo"), domain: "localhost", path: "/" }]);
  page = await context.newPage();
  await page.goto(STAGE);
  await page.evaluate(() => document.fonts.ready);
  await stage("setApp", `${EMPTY}/?v=upload#today`);
  await (await app()).waitForSelector(".welcome", { timeout: 15000 });

  const cdp = await context.newCDPSession(page);
  const frames: { file: string; ts: number }[] = [];
  let n = 0;
  cdp.on("Page.screencastFrame", (f) => {
    const file = `f${String(n++).padStart(6, "0")}.jpg`;
    writeFileSync(join(FRAMES, file), Buffer.from(f.data, "base64"));
    frames.push({ file, ts: f.metadata.timestamp ?? Date.now() / 1000 });
    void cdp.send("Page.screencastFrameAck", { sessionId: f.sessionId }).catch(() => {});
  });
  await cdp.send("Page.startScreencast", { format: "jpeg", quality: 92, maxWidth: 1920, maxHeight: 1080, everyNthFrame: 1 });

  const timeline = plan();
  const t0 = Date.now() / 1000;
  const sentences: { scene: string; index: number; start: number; text: string }[] = [];

  for (const p of timeline) {
    const at: At = async (sec) => {
      const wait = (t0 + p.start + sec) * 1000 - Date.now();
      if (wait > 0) await sleep(wait);
    };
    const rel = p.sentenceStarts.map((x) => x - p.start);
    if (p.scene.layout === "phone") await stage("phone", { kicker: p.scene.kicker, title: p.scene.title, sub: p.scene.sub });
    // Captions run on their own clock so a slow action never delays them.
    const captions = (async () => {
      for (let i = 0; i < rel.length; i++) {
        await at(rel[i]);
        await stage("caption", p.scene.sentences[i]);
        sentences.push({ scene: p.scene.id, index: i, start: p.sentenceStarts[i], text: p.scene.sentences[i] });
      }
      await at(p.end - p.start - 0.25);
      await stage("caption", "");
    })();
    try {
      await ACTIONS[p.scene.id](at, rel);
    } catch (e) {
      console.warn(`scene ${p.scene.id}:`, (e as Error).message);
    }
    await captions;
    if (p.scene.id === "s13-outro") {
      await at(p.end - p.start - 1.6);
      await stage("fade", true);
    }
    await at(p.end - p.start);
    console.log(`${p.scene.id} done at ${(Date.now() / 1000 - t0).toFixed(1)}s (planned ${p.end.toFixed(1)}s)`);
  }

  await sleep(600);
  await cdp.send("Page.stopScreencast");
  const end = timeline.at(-1)!.end;
  writeFileSync(join(OUT, "recording.json"), JSON.stringify({ t0, end, frames, sentences }, null, 1));
  console.log(`frames: ${frames.length}, length ${end.toFixed(1)}s`);
  await browser.close();
  stageSrv.close();
  for (const c of children) c.kill();
}

main().catch((e) => {
  console.error(e);
  for (const c of children) c.kill();
  process.exit(1);
});
