// Assembles the final video from the recorded frames and the narration: frames → H.264 at 30 fps,
// each sentence placed at the moment its caption appeared, an optional soft music bed that ducks
// under the voice, loudness normalised for the web.
// Run: npx tsx video/build.ts            (writes both versions: with and without music)
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const OUT = join(import.meta.dirname, "out");
const rec = JSON.parse(readFileSync(join(OUT, "recording.json"), "utf8")) as {
  t0: number;
  end: number;
  frames: { file: string; ts: number }[];
  sentences: { scene: string; index: number; start: number }[];
};
const ff = (args: string[]) => execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args], { stdio: "inherit" });

// 1. Video: each frame shown until the next one (screencast frames arrive only when something moves).
const frames = rec.frames.filter((f) => f.ts >= rec.t0 - 0.5).sort((a, b) => a.ts - b.ts);
const lines: string[] = [];
const first = Math.max(frames.findIndex((f) => f.ts >= rec.t0) - 1, 0);
for (let i = first; i < frames.length; i++) {
  const from = Math.max(frames[i].ts, rec.t0);
  const to = i + 1 < frames.length ? frames[i + 1].ts : rec.t0 + rec.end;
  const d = Math.max(to - from, 0.001);
  lines.push(`file '${join(OUT, "frames", frames[i].file)}'`, `duration ${d.toFixed(4)}`);
}
lines.push(`file '${join(OUT, "frames", frames.at(-1)!.file)}'`);
writeFileSync(join(OUT, "frames.txt"), lines.join("\n"));
ff(["-f", "concat", "-safe", "0", "-i", join(OUT, "frames.txt"), "-vf", "fps=30,format=yuv420p", "-t", rec.end.toFixed(2), "-c:v", "libx264", "-preset", "slow", "-crf", "18", "-movflags", "+faststart", join(OUT, "video-only.mp4")]);

// 2. Narration: every sentence at its caption time.
const inputs: string[] = [];
const delays: string[] = [];
rec.sentences.forEach((s, i) => {
  inputs.push("-i", join(OUT, "narration", s.scene, `${String(s.index).padStart(2, "0")}.aiff`));
  const ms = Math.round(s.start * 1000);
  delays.push(`[${i}:a]aresample=48000,adelay=${ms}|${ms}[d${i}]`);
});
const mix = `${delays.join(";")};${rec.sentences.map((_, i) => `[d${i}]`).join("")}amix=inputs=${rec.sentences.length}:normalize=0,apad=whole_dur=${rec.end.toFixed(2)}[v]`;
ff([...inputs, "-filter_complex", mix, "-map", "[v]", "-ac", "1", "-ar", "48000", "-t", rec.end.toFixed(2), join(OUT, "narration.wav")]);

// 3. Music bed: a slow A minor pad (Am–F–C–G, 4 s each) with a soft 120 bpm pulse, made here so there is
//    nothing to license. Quiet, filtered, and ducked whenever the voice speaks.
const D = rec.end.toFixed(2);
const chord = (notes: number[]) => notes.map((f) => `sin(2*PI*${f}*t)+0.35*sin(2*PI*${f * 2}*t)`).join("+");
const env = "min(1,mod(t,4)/1.2)*min(1,(4-mod(t,4))/1.2)";
const pad = `(if(lt(mod(t,16),4),${chord([220, 261.63, 329.63])},if(lt(mod(t,16),8),${chord([174.61, 220, 261.63])},if(lt(mod(t,16),12),${chord([196, 261.63, 329.63])},${chord([196, 246.94, 293.66])}))))*0.045*${env}`;
const bass = `if(lt(mod(t,16),4),sin(2*PI*55*t),if(lt(mod(t,16),8),sin(2*PI*43.65*t),if(lt(mod(t,16),12),sin(2*PI*65.41*t),sin(2*PI*49*t))))*0.10*${env}`;
const pulse = "sin(2*PI*58*t)*exp(-mod(t,0.5)*16)*0.16";
ff([
  "-f", "lavfi", "-i", `aevalsrc='${pad}+${bass}+${pulse}':s=48000:d=${D}`,
  "-af", `lowpass=f=2400,aecho=0.8:0.6:180|360:0.3|0.18,afade=t=in:d=3,afade=t=out:st=${(rec.end - 4).toFixed(2)}:d=4,volume=0.8`,
  "-ac", "2", join(OUT, "music.wav"),
]);

// 4. Final mixes.
const loud = "loudnorm=I=-16:TP=-1.5:LRA=11";
ff([
  "-i", join(OUT, "video-only.mp4"), "-i", join(OUT, "narration.wav"), "-i", join(OUT, "music.wav"),
  "-filter_complex",
  `[1:a]aformat=channel_layouts=stereo,asplit=2[voice][key];[2:a][key]sidechaincompress=threshold=0.015:ratio=8:attack=40:release=500[ducked];[voice][ducked]amix=inputs=2:normalize=0:weights=1 0.55,${loud}[a]`,
  "-map", "0:v", "-map", "[a]", "-c:v", "copy", "-c:a", "aac", "-ar", "48000", "-b:a", "192k", "-shortest", join(OUT, "Run Tracker demo.mp4"),
]);
ff([
  "-i", join(OUT, "video-only.mp4"), "-i", join(OUT, "narration.wav"),
  "-filter_complex", `[1:a]aformat=channel_layouts=stereo,${loud}[a]`,
  "-map", "0:v", "-map", "[a]", "-c:v", "copy", "-c:a", "aac", "-ar", "48000", "-b:a", "192k", "-shortest", join(OUT, "Run Tracker demo (voice only).mp4"),
]);
console.log(`built ${rec.end.toFixed(1)}s from ${frames.length} frames in ${OUT}`);
