// Records each narration sentence with macOS `say` (same voice and rate as the DesignSync video) and
// writes video/out/narration/timing.json with every sentence's length.
// Run: npx tsx video/narrate.ts
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { SCENES } from "./scenes.ts";

const OUT = join(import.meta.dirname, "out", "narration");
const RATE = "198";

/** Best installed English voice: Premium, then Enhanced, then Ava, then Samantha. */
function pickVoice(): string {
  const voices = execFileSync("say", ["-v", "?"], { encoding: "utf8" })
    .split("\n")
    .filter((l) => /\sen_(US|GB|AU|IE)\s/.test(l))
    .map((l) => l.replace(/\s+[a-z]{2}_[A-Z]{2}.*$/, "").trim());
  const find = (re: RegExp) => voices.find((v) => re.test(v));
  return find(/^Ava.*Premium/) ?? find(/Premium/) ?? find(/^Ava.*Enhanced/) ?? find(/Enhanced/) ?? find(/^Ava/) ?? find(/^Samantha/) ?? "";
}

function seconds(file: string): number {
  const info = execFileSync("afinfo", [file], { encoding: "utf8" });
  return Number(/estimated duration: ([\d.]+)/.exec(info)![1]);
}

const voice = pickVoice();
console.log(`voice: ${voice || "system default"}`);
const timing: Record<string, number[]> = {};
for (const scene of SCENES) {
  const dir = join(OUT, scene.id);
  mkdirSync(dir, { recursive: true });
  timing[scene.id] = scene.sentences.map((text, i) => {
    const file = join(dir, `${String(i).padStart(2, "0")}.aiff`);
    execFileSync("say", [...(voice ? ["-v", voice] : []), "-r", RATE, "-o", file, text]);
    return seconds(file);
  });
  console.log(scene.id, timing[scene.id].map((s) => s.toFixed(1)).join(" "));
}
writeFileSync(join(OUT, "timing.json"), JSON.stringify({ voice, rate: RATE, timing }, null, 2));
