/** Seconds spent at each heart rate (bpm → seconds). Compact, and any zone can be read from it later. */
export type HrHistogram = Record<string, number>;

/** Gaps longer than this are pauses (watch stopped, lost contact) and are not counted. */
const MAX_GAP_S = 30;

export function buildHistogram(time: number[], heartrate: number[]): HrHistogram {
  const hist: HrHistogram = {};
  for (let i = 1; i < Math.min(time.length, heartrate.length); i++) {
    const dt = time[i] - time[i - 1];
    if (dt <= 0 || dt > MAX_GAP_S) continue;
    const bpm = String(Math.round(heartrate[i]));
    hist[bpm] = (hist[bpm] ?? 0) + dt;
  }
  return hist;
}

export interface ZoneSplit {
  below: number;
  inZone: number;
  above: number;
  total: number;
}

export function zoneSplit(hist: HrHistogram, zone: { min: number; max: number }): ZoneSplit | null {
  const split = { below: 0, inZone: 0, above: 0, total: 0 };
  for (const [bpm, seconds] of Object.entries(hist)) {
    const hr = Number(bpm);
    if (hr < zone.min) split.below += seconds;
    else if (hr > zone.max) split.above += seconds;
    else split.inZone += seconds;
    split.total += seconds;
  }
  return split.total > 0 ? split : null;
}
