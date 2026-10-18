import { describe, expect, it } from "vitest";
import { checkTarget, targetOf } from "../../shared/targets.ts";

describe("targetOf", () => {
  it.each([
    ["5 דק׳ הליכה לחימום → 5 פעמים: 3 דק׳ ריצה קלה + 2 דק׳ הליכה → 5 דק׳ הליכה לשחרור", null, 35],
    ["5–8 דק׳ הליכה → ריצה קלה/הליכה לפי צורך עד 4.5 ק״מ → 5 דק׳ הליכה", 4.5, 11.5],
    ["5 דק׳ הליכה → 22 דק׳ ריצה קלה או 5 דק׳ ריצה/1 דק׳ הליכה → 5 דק׳ הליכה", null, 32],
    ["10 דק׳ חימום קל → 5×(1 דק׳ מהיר מבוקר + 2 דק׳ הליכה/ריצה קלה) → 5–10 דק׳ שחרור", null, 32.5],
    ["5 דק׳ הליכה → 5.5 ק״מ במאמץ קל, אפשר 1 דק׳ הליכה כל 5–8 דק׳ → 5 דק׳ הליכה", 5.5, 10],
    ["12 דק׳ חימום קל → 4×(3 דק׳ מאמץ 7/10 + 3 דק׳ התאוששות בהליכה/ריצה קלה) → 8 דק׳ שחרור", null, 44],
    ["5 דק׳ הליכה → 10–15 דק׳ ריצה קלה מאוד → 5 דק׳ הליכה; לפחות יום מנוחה לפני המרוץ", null, 22.5],
    ["יום המרוץ: 8–10 דק׳ חימום קל → 10 ק״מ בקצב פתיחה שמרני; אפשר הליכות קצרות → 5–10 דק׳ הליכה", 10, 16.5],
  ])("%s", (description, km, minutes) => {
    expect(targetOf(description)).toEqual({ km, minutes });
  });

  it("returns null when nothing is measurable", () => {
    expect(targetOf("מנוחה")).toBeNull();
  });
});

describe("checkTarget", () => {
  const row = (distanceKm: number | null, minutes: number | null) => ({
    date: "2026-10-18",
    distanceKm,
    minutes,
    pace: "",
    avgHr: null,
    maxHr: null,
  });

  it("judges distance workouts by distance", () => {
    expect(checkTarget({ km: 4, minutes: 11 }, row(3.7, 40))?.verdict).toBe("hit");
    expect(checkTarget({ km: 4, minutes: 11 }, row(3.2, 40))?.verdict).toBe("short");
  });

  it("judges timed workouts by minutes", () => {
    expect(checkTarget({ km: null, minutes: 35 }, row(3, 50))).toEqual({ verdict: "over", actual: 50, goal: 35, unit: "min" });
  });
});
