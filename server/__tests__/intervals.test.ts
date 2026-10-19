import { describe, expect, it } from "vitest";
import { buildReport } from "../../shared/interval-report.ts";
import { plannedBlocks } from "../../shared/plan-steps.ts";
import { detectSegments, toSeries, type Streams } from "../../shared/segments.ts";

const RUN_WALK = "5 דק׳ הליכה לחימום → 5 פעמים: 3 דק׳ ריצה קלה + 2 דק׳ הליכה → 5 דק׳ הליכה לשחרור";

describe("plannedBlocks", () => {
  it("expands repeats into blocks with their rep number", () => {
    const blocks = plannedBlocks(RUN_WALK);
    expect(blocks).toHaveLength(12);
    expect(blocks[0]).toMatchObject({ kind: "walk", minutes: 5, rep: null });
    expect(blocks[1]).toMatchObject({ kind: "run", minutes: 3, rep: 1 });
    expect(blocks[10]).toMatchObject({ kind: "walk", minutes: 2, rep: 5 });
    expect(blocks[11]).toMatchObject({ kind: "walk", minutes: 5, rep: null });
  });

  it("reads intervals, recoveries, distance runs and race day", () => {
    const intervals = plannedBlocks("12 דק׳ חימום קל → 4×(3 דק׳ מאמץ 7/10 + 3 דק׳ התאוששות בהליכה/ריצה קלה) → 8 דק׳ שחרור");
    expect(intervals.map((b) => b.kind)).toEqual(["easy", ...Array(4).fill(["run", "easy"]).flat(), "easy"]);
    expect(plannedBlocks("10 דק׳ חימום קל → 4×(2 דק׳ מהיר מבוקר + 3 דק׳ קל) → 5 דק׳ שחרור")[2]).toMatchObject({ kind: "easy", minutes: 3 });
    expect(plannedBlocks("5 דק׳ הליכה → 5.5 ק״מ במאמץ קל, אפשר 1 דק׳ הליכה כל 5–8 דק׳ → 5 דק׳ הליכה")[1]).toMatchObject({ kind: "run", km: 5.5 });
    expect(plannedBlocks("5 דק׳ הליכה → 22 דק׳ ריצה קלה או 5 דק׳ ריצה/1 דק׳ הליכה → 5 דק׳ הליכה")[1]).toMatchObject({ kind: "run", minutes: 22 });
    expect(plannedBlocks("יום המרוץ: 8–10 דק׳ חימום קל → 10 ק״מ בקצב פתיחה שמרני; אפשר הליכות קצרות → 5–10 דק׳ הליכה")[1]).toMatchObject({ kind: "run", km: 10 });
  });
});

/** One sample a second: [seconds, km/h] pieces, plus heart rate rising while running. */
function stream(pieces: [number, number][]): Streams {
  const s: Streams = { time: [], velocity: [], distance: [], heartrate: [] };
  let t = 0;
  let d = 0;
  let hr = 120;
  for (const [seconds, kmh] of pieces) {
    for (let i = 0; i < seconds; i++) {
      s.time.push(t++);
      s.velocity.push(kmh / 3.6);
      d += kmh / 3.6;
      s.distance.push(d);
      hr += kmh > 6.5 ? (165 - hr) * 0.03 : (125 - hr) * 0.03;
      s.heartrate!.push(Math.round(hr));
    }
  }
  return s;
}

describe("detectSegments", () => {
  it("finds the walk/run pattern and ignores a short stop and a short spike", () => {
    const s = stream([
      [150, 5.4], // warm-up walk
      [90, 7.6], [8, 0.5], [90, 7.6], // run with a traffic-light stop inside
      [120, 5.6],
      [180, 7.9],
      [60, 5.5], [10, 9.5], [50, 5.5], // walk with a GPS spike
      [180, 7.4],
      [300, 5.3], // cool-down
    ]);
    const segs = detectSegments(s);
    expect(segs.map((x) => x.kind)).toEqual(["walk", "run", "walk", "run", "walk", "run", "walk"]);
    const runs = segs.filter((x) => x.kind === "run");
    for (const r of runs) expect(Math.abs(r.end - r.start - 180)).toBeLessThanOrEqual(15);
    expect(runs[0].avgHr).toBeGreaterThan(140);
  });

  it("does not take a GPS jump at the start for running when heart rate stays low", () => {
    // Speed jumps around for the first 40 s while the heart rate sits at walking level.
    const s = stream([[40, 8.6], [260, 5.4], [180, 7.8], [120, 5.5], [180, 7.8], [120, 5.5], [180, 7.8], [300, 5.3]]);
    s.heartrate = s.heartrate!.map((h, i) => (i < 300 ? 108 + i / 30 : h)); // the start stays at walking level, as on 19.10
    expect(detectSegments(s).map((x) => x.kind)).toEqual(["walk", "run", "walk", "run", "walk", "run", "walk"]);
  });

  it("keeps short fast intervals that do raise the heart rate", () => {
    const s = stream([[300, 5.5], [60, 9], [120, 5.5], [60, 9], [120, 5.5], [60, 9], [300, 5.5]]);
    // Make the long walks and a long run set the typical rates: walking ~125, running ~165.
    s.heartrate = s.heartrate!.map((h, i) => {
      const t = s.time[i];
      const inRep = [300, 480, 660].some((st) => t >= st && t < st + 60);
      const after = [300, 480, 660].some((st) => t >= st + 60 && t < st + 90);
      return inRep ? 150 + Math.min(20, (t % 60) / 2) : after ? 160 : h;
    });
    const kinds = detectSegments(s).map((x) => x.kind);
    expect(kinds.filter((k) => k === "run")).toHaveLength(3);
  });

  it("calls a steady run with no walking a single run", () => {
    expect(detectSegments(stream([[1500, 8.2]])).map((x) => x.kind)).toEqual(["run"]);
  });

  it("thins the stream to a point every 10 seconds", () => {
    const series = toSeries(stream([[100, 6], [100, 8]]));
    expect(series.t).toHaveLength(20);
    expect(series.kmh[0]).toBe(6);
    expect(series.kmh[19]).toBe(8);
  });
});

describe("buildReport", () => {
  const seg = (kind: "run" | "walk", start: number, end: number, hr = 150) => ({
    kind,
    start,
    end,
    distanceM: Math.round(((end - start) * (kind === "run" ? 7.5 : 5.5)) / 3.6),
    avgHr: hr,
    maxHr: hr + 10,
  });

  it("pairs reps in order, keeps recoveries, and reports an extra rep", () => {
    // The real run of 17.10: 6 runs where the plan had 5.
    const segments = [
      seg("walk", 0, 142), seg("run", 142, 326), seg("walk", 326, 427), seg("run", 427, 625),
      seg("walk", 625, 740), seg("run", 740, 940), seg("walk", 940, 1056), seg("run", 1056, 1226),
      seg("walk", 1226, 1345), seg("run", 1345, 1521), seg("walk", 1521, 1810), seg("run", 1810, 1980),
      seg("walk", 1980, 2409),
    ];
    const r = buildReport(plannedBlocks(RUN_WALK), segments)!;
    expect(r.mode).toBe("intervals");
    expect(r.reps).toHaveLength(5);
    expect(r.reps[0]).toMatchObject({ rep: 1, plannedMin: 3, runS: 184, recoveryS: 101, plannedRecoveryMin: 2 });
    expect(r.reps[4].recoveryS).toBe(289);
    expect(r.extraReps).toHaveLength(1);
    expect(r.extraReps[0]).toMatchObject({ rep: 6, plannedMin: null, recoveryS: null });
    expect(r.warmup).toEqual({ plannedMin: 5, actualS: 142 });
    expect(r.cooldown).toEqual({ plannedMin: 5, actualS: 429 });
    expect(r.runS).toBe(184 + 198 + 200 + 170 + 176 + 170);
  });

  it("summarises a continuous run as running time and walk breaks", () => {
    const blocks = plannedBlocks("5 דק׳ הליכה → 22 דק׳ ריצה קלה → 5 דק׳ הליכה");
    const r = buildReport(blocks, [seg("walk", 0, 300), seg("run", 300, 1000), seg("walk", 1000, 1060), seg("run", 1060, 1620), seg("walk", 1620, 1900)])!;
    expect(r.mode).toBe("continuous");
    expect(r.reps).toEqual([]);
    expect(r).toMatchObject({ runS: 1260, walkBreaks: 1, walkBreakS: 60 });
  });
});
