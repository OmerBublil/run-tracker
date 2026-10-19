import type { HrHistogram } from "./heart-rate.ts";
import type { ReadinessAssessment } from "./readiness.ts";
import type { Segment, Series } from "./segments.ts";
import type { Target } from "./targets.ts";

export type WorkoutStatus = "planned" | "optional";

export interface Workout {
  id: string; // "w<week>-<index>"
  week: number;
  index: number;
  type: string;
  description: string;
  intensity: string;
  rule: string;
  status: WorkoutStatus;
  /** Set when the workout was changed (by the coach or by hand): the plan's own text, before the change. */
  originalDescription?: string | null;
  /** Why it was changed. */
  editReason?: string | null;
}

export interface PlanEdit {
  description: string;
  reason: string;
  at: string;
}

export interface CoachChange {
  workout_id: string;
  new_description: string;
  reason: string;
}

export interface CoachProposal {
  id: string;
  summary: string;
  changes: CoachChange[];
  status: "pending" | "applied" | "dismissed";
}

/** The conversation as the app shows it. */
export interface CoachView {
  configured: boolean;
  startedAt: string | null;
  turns: { role: "user" | "assistant"; text: string; proposalIds: string[] }[];
  proposals: CoachProposal[];
}

/** A short summary of a run, written right after it syncs. */
export interface Debrief {
  workoutId: string;
  activityId: number;
  text: string;
  /** "auto" from the numbers alone; "claude" once the coach has written it. */
  source: "auto" | "claude";
  at: string;
}

export interface WeekInfo {
  week: number;
  goal: string;
  note: string;
}

export interface Tip {
  topic: string;
  text: string;
}

export interface Plan {
  name: string;
  uploadedAt: string;
  weeks: WeekInfo[];
  workouts: Workout[];
  tips: Tip[];
  hrZone: { min: number; max: number } | null;
}

export interface Activity {
  id: number;
  name: string;
  sportType: string;
  /** Local wall-clock time of the start, "YYYY-MM-DDTHH:mm:ss" */
  startLocal: string;
  distanceM: number;
  movingS: number;
  elapsedS: number;
  avgHr: number | null;
  maxHr: number | null;
  hasHr?: boolean;
  /** Filled from the heart-rate stream; null once fetched and found empty, absent until then. */
  hrHistogram?: HrHistogram | null;
  /** Running and walking stretches found in the speed stream; absent until the streams are fetched. */
  segments?: Segment[] | null;
  /** The activity thinned to one point every 10 s, for drawing. */
  series?: Series | null;
  /** Which version of the detection produced `segments` (see ANALYSIS_VERSION). */
  analysisVersion?: number;
}

export interface ManualResult {
  date: string;
  distanceKm: number | null;
  minutes: number | null;
  avgHr: number | null;
  maxHr: number | null;
}

export interface WorkoutLog {
  /** Activity pinned by hand; null means "do not auto-match anything here" */
  activityId?: number | null;
  manual?: ManualResult | null;
  skipped?: boolean;
  effort?: number | null;
  notes?: string;
}

export interface Settings {
  raceDate: string | null; // YYYY-MM-DD
  weekStartsOn: 0 | 1; // 0 = Sunday, 1 = Monday
  /** Weekdays (0 = Sunday) the week's runs go on, in order: run 1 on the first, and so on. */
  runDays?: number[];
}

/** Sunday, Tuesday and Friday: an easy day between runs and the long run on the weekend. */
export const DEFAULT_RUN_DAYS = [0, 2, 5];

export interface StravaState {
  configured: boolean;
  connected: boolean;
  athleteName: string | null;
  lastSyncAt: string | null;
}

export type ResolvedState = "done" | "skipped" | "missed" | "current" | "upcoming" | "unscheduled";

export interface ResolvedWorkout extends Workout {
  weekStart: string | null;
  /** The day this workout is planned for, from the run days setting. */
  plannedDate: string | null;
  target: Target | null;
  state: ResolvedState;
  activity: Activity | null;
  matchedBy: "auto" | "manual" | "logged" | null;
  log: WorkoutLog;
}

/** Runs this many days before week 1 still count toward week 1: people often start a day or two early. */
export const EARLY_START_DAYS = 3;

export interface Dashboard {
  plan: Plan | null;
  settings: Settings;
  /** True when the server has APP_PASSWORD set, so the app can offer to sign out. */
  authRequired: boolean;
  /** This morning's readiness, when the Shortcut has sent today's numbers. */
  readiness: ReadinessAssessment | null;
  /** Post-run summaries by workout id. */
  debriefs: Record<string, Debrief>;
  strava: StravaState;
  workouts: ResolvedWorkout[];
  unmatched: Activity[];
  currentWeek: number | null;
}
