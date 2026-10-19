/**
 * Splits a run into running and walking stretches from its speed stream. The threshold between the
 * two is learned from the run itself (the gap between its walking speeds and its running speeds), so
 * it works for a slow beginner jog as well as for faster runners.
 */

export interface Segment {
  kind: "run" | "walk";
  /** Seconds from the start of the activity. */
  start: number;
  end: number;
  distanceM: number;
  avgHr: number | null;
  maxHr: number | null;
}

/** A compact copy of the activity, enough to draw it: one point every SERIES_STEP_S seconds. */
export interface Series {
  t: number[];
  /** Speed, km/h, one decimal. */
  kmh: number[];
  hr: (number | null)[];
}

export interface Streams {
  time: number[];
  velocity: number[]; // m/s
  distance: number[]; // m
  heartrate?: number[] | null;
}

const SMOOTH_S = 12; // half-window of the speed smoothing
const MIN_SEGMENT_S = 30; // shorter stretches are noise (traffic light, GPS jitter)
const MIN_GAP_KMH = 1.2; // cluster centres closer than this: no walk/run pattern
const SERIES_STEP_S = 10;
/** Bumped whenever detection changes, so runs analysed by an older version are fetched again. */
export const ANALYSIS_VERSION = 2;
/** Running and walking stretches shorter than these are checked against heart rate. */
const SHORT_RUN_S = 90;
const SHORT_WALK_S = 60;
/** Heart rate trails effort; look this far past a stretch to see its effect. */
const HR_LAG_S = 40;
/** Used when a run has no walking at all (or only walking) to decide which one it is. */
const RUN_ABOVE_KMH = 6.3;

/** Speed averaged over a time window, so a stride or GPS wobble does not flip the label. */
function smooth(time: number[], kmh: number[]): number[] {
  const out: number[] = [];
  let lo = 0;
  let hi = 0;
  let sum = 0;
  for (let i = 0; i < time.length; i++) {
    while (hi < time.length && time[hi] <= time[i] + SMOOTH_S) sum += kmh[hi++];
    while (time[lo] < time[i] - SMOOTH_S) sum -= kmh[lo++];
    out.push(sum / (hi - lo));
  }
  return out;
}

/** Two-cluster split of speeds (1-D k-means). Returns the threshold, or null when there is one cluster. */
export function walkRunThreshold(speeds: number[]): number | null {
  const moving = speeds.filter((s) => s > 1.5).sort((a, b) => a - b);
  if (moving.length < 20) return null;
  let lo = moving[Math.floor(moving.length * 0.15)];
  let hi = moving[Math.floor(moving.length * 0.85)];
  for (let iter = 0; iter < 30; iter++) {
    const mid = (lo + hi) / 2;
    const a = moving.filter((s) => s <= mid);
    const b = moving.filter((s) => s > mid);
    if (!a.length || !b.length) return null;
    const nlo = a.reduce((x, y) => x + y, 0) / a.length;
    const nhi = b.reduce((x, y) => x + y, 0) / b.length;
    if (Math.abs(nlo - lo) < 1e-3 && Math.abs(nhi - hi) < 1e-3) break;
    lo = nlo;
    hi = nhi;
  }
  return hi - lo >= MIN_GAP_KMH ? (lo + hi) / 2 : null;
}

export function detectSegments(s: Streams): Segment[] {
  const n = Math.min(s.time.length, s.velocity.length, s.distance.length);
  if (n < 2) return [];
  const time = s.time.slice(0, n);
  const kmh = smooth(time, s.velocity.slice(0, n).map((v) => v * 3.6));
  const threshold = walkRunThreshold(kmh);
  const median = [...kmh].sort((a, b) => a - b)[Math.floor(n / 2)];
  const isRun = (v: number) => (threshold == null ? median > RUN_ABOVE_KMH : v > threshold);

  // Raw stretches of equal label.
  let stretches: { kind: Segment["kind"]; from: number; to: number }[] = [];
  for (let i = 0; i < n; i++) {
    const kind = isRun(kmh[i]) ? "run" : "walk";
    const last = stretches.at(-1);
    if (last && last.kind === kind) last.to = i;
    else stretches.push({ kind, from: i, to: i });
  }

  // Fold the shortest too-short stretch into its neighbours until none is left.
  const duration = (x: { from: number; to: number }) => time[x.to] - time[x.from];
  for (;;) {
    let shortest = -1;
    stretches.forEach((x, i) => {
      if (stretches.length > 1 && duration(x) < MIN_SEGMENT_S && (shortest < 0 || duration(x) < duration(stretches[shortest]))) {
        shortest = i;
      }
    });
    if (shortest < 0) break;
    const x = stretches[shortest];
    const prev = stretches[shortest - 1];
    const next = stretches[shortest + 1];
    const into = prev && next ? (duration(prev) >= duration(next) ? prev : next) : (prev ?? next);
    into.from = Math.min(into.from, x.from);
    into.to = Math.max(into.to, x.to);
    stretches.splice(shortest, 1);
    // Neighbours that now touch with the same label become one.
    stretches = stretches.reduce<typeof stretches>((acc, cur) => {
      const last = acc.at(-1);
      if (last && last.kind === cur.kind) last.to = Math.max(last.to, cur.to);
      else acc.push({ ...cur });
      return acc;
    }, []);
  }

  const hr = s.heartrate ?? null;
  if (hr) stretches = refineWithHeartRate(stretches, time, hr);
  return stretches.map((x, i) => {
    const endIdx = i < stretches.length - 1 ? stretches[i + 1].from : x.to;
    const rates = hr ? hr.slice(x.from, endIdx + 1).filter((v) => v > 0) : [];
    return {
      kind: x.kind,
      start: time[x.from],
      end: time[endIdx],
      distanceM: Math.round(s.distance[endIdx] - s.distance[x.from]),
      avgHr: rates.length ? Math.round(rates.reduce((a, b) => a + b, 0) / rates.length) : null,
      maxHr: rates.length ? Math.max(...rates) : null,
    };
  });
}

type Stretch = { kind: Segment["kind"]; from: number; to: number };

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/**
 * Speed alone is fooled by GPS: a jump at the start, or a moment of jogging to cross a street, looks
 * like running. Heart rate tells the truth a little later. A short "run" whose heart rate never climbs
 * toward running levels becomes walking; a short "walk" between runs where it never drops becomes
 * part of the run. Long stretches set what running and walking heart rates look like for this run.
 */
export function refineWithHeartRate(stretches: Stretch[], time: number[], hr: number[]): Stretch[] {
  const seconds = (x: Stretch) => time[x.to] - time[x.from];
  const rates = (x: Stretch, extraS: number) => {
    const until = time[x.to] + extraS;
    const out: number[] = [];
    for (let i = x.from; i < time.length && time[i] <= until; i++) if (hr[i] > 0) out.push(hr[i]);
    return out;
  };
  const avg = (x: Stretch) => {
    const r = rates(x, 0);
    return r.length ? r.reduce((a, b) => a + b, 0) / r.length : null;
  };
  const typical = (kind: Segment["kind"], minS: number) =>
    stretches.filter((x) => x.kind === kind && seconds(x) >= minS).map(avg).filter((v): v is number => v != null);
  const runs = typical("run", SHORT_RUN_S);
  const walks = typical("walk", SHORT_WALK_S);
  if (!runs.length || !walks.length) return stretches;
  const runHr = median(runs);
  const walkHr = median(walks);
  if (runHr - walkHr < 8) return stretches; // heart rate does not separate the two in this run

  const relabelled = stretches.map((x, i) => {
    if (x.kind === "run" && seconds(x) < SHORT_RUN_S) {
      const r = rates(x, HR_LAG_S);
      if (r.length && Math.max(...r) < walkHr + 0.4 * (runHr - walkHr)) return { ...x, kind: "walk" as const };
    }
    const between = i > 0 && i < stretches.length - 1;
    if (x.kind === "walk" && between && seconds(x) < SHORT_WALK_S) {
      const r = rates(x, HR_LAG_S);
      if (r.length && Math.min(...r) > runHr - 0.4 * (runHr - walkHr)) return { ...x, kind: "run" as const };
    }
    return x;
  });
  return relabelled.reduce<Stretch[]>((acc, cur) => {
    const last = acc.at(-1);
    if (last && last.kind === cur.kind) last.to = Math.max(last.to, cur.to);
    else acc.push({ ...cur });
    return acc;
  }, []);
}

/** Thins the streams to one point every SERIES_STEP_S seconds (averaged) for drawing. */
export function toSeries(s: Streams): Series {
  const out: Series = { t: [], kmh: [], hr: [] };
  const n = Math.min(s.time.length, s.velocity.length);
  let bucket = 0;
  let speeds: number[] = [];
  let rates: number[] = [];
  const flush = () => {
    if (!speeds.length) return;
    out.t.push(bucket * SERIES_STEP_S);
    out.kmh.push(Math.round((speeds.reduce((a, b) => a + b, 0) / speeds.length) * 36) / 10);
    out.hr.push(rates.length ? Math.round(rates.reduce((a, b) => a + b, 0) / rates.length) : null);
  };
  for (let i = 0; i < n; i++) {
    const b = Math.floor(s.time[i] / SERIES_STEP_S);
    if (b !== bucket) {
      flush();
      bucket = b;
      speeds = [];
      rates = [];
    }
    speeds.push(s.velocity[i]);
    const h = s.heartrate?.[i];
    if (h && h > 0) rates.push(h);
  }
  flush();
  return out;
}
