/**
 * The demo video, scene by scene: what is said (one entry per sentence, so captions line up with the
 * voice), what the left-hand titles say, and which app screen is on the phone. narrate.ts turns the
 * sentences into audio; record.ts plays the scenes against those audio lengths.
 */

export interface Scene {
  id: string;
  /** "phone": app in an iPhone frame beside titles. Others are full-screen motion graphics. */
  layout: "phone" | "cold" | "logo" | "roadmap" | "outro";
  kicker?: string;
  title?: string;
  sub?: string;
  /** Hash route on the demo app, for phone scenes. */
  route?: string;
  sentences: string[];
  /** Seconds of quiet after the last sentence. */
  tail?: number;
}

export const SCENES: Scene[] = [
  {
    id: "s00-cold",
    layout: "cold",
    sentences: [
      "Nineteen weeks.",
      "Fifty-seven workouts.",
      "One race day.",
      "Every training plan starts the same way: in a spreadsheet.",
      "And every run ends somewhere else. On your wrist.",
    ],
    tail: 0.6,
  },
  {
    id: "s01-logo",
    layout: "logo",
    sentences: [
      "This is Run Tracker.",
      "It takes the plan you already have, connects it to every run you record, and turns the two into a coach that knows exactly where you stand.",
    ],
    tail: 0.8,
  },
  {
    id: "s02-upload",
    layout: "phone",
    kicker: "Start in seconds",
    title: "Your plan,\nstraight from Excel",
    sub: "Every week, every workout and every rule your coach wrote.",
    route: "upload",
    sentences: [
      "Getting started takes one file.",
      "Drop in your plan, straight from Excel, and Run Tracker reads every week, every workout, and every rule your coach wrote.",
      "Set your race date, and the whole plan snaps into place.",
    ],
  },
  {
    id: "s03-today",
    layout: "phone",
    kicker: "Today",
    title: "Only what matters\nright now",
    sub: "The next run, its steps, its target and your heart-rate zone.",
    route: "today",
    sentences: [
      "Open the app, and Today tells you the only thing that matters right now.",
      "Your next run, in big type, with every step, your target, and your heart-rate zone.",
      "No digging. No spreadsheets.",
    ],
  },
  {
    id: "s04-sync",
    layout: "phone",
    kicker: "Apple Watch + Strava",
    title: "Run.\nIt syncs itself.",
    sub: "Matched to the right workout, even when real life gets in the way.",
    route: "plan",
    sentences: [
      "Then you run.",
      "Your Apple Watch sends the workout to Strava, and Run Tracker picks it up on its own.",
      "It matches every run to the right workout, even if you ran a day early, skipped the optional one, or started your watch by mistake.",
    ],
  },
  {
    id: "s05-analysis",
    layout: "phone",
    kicker: "Interval analysis",
    title: "Every rep.\nEvery heartbeat.",
    sub: "Run and walk intervals detected from your pace, lined up against the plan.",
    route: "analysis",
    sentences: [
      "And this is where it gets interesting.",
      "Run Tracker doesn't just log the distance.",
      "It reads your pace and heart rate second by second, finds every run and walk interval, and lines them up against the plan.",
      "Every interval gets its time, its pace, its heart rate, and the walk that followed.",
    ],
  },
  {
    id: "s06-debrief",
    layout: "phone",
    kicker: "After every run",
    title: "Your debrief,\nwaiting for you",
    sub: "What went well, what to watch, and what comes next.",
    route: "debrief",
    sentences: [
      "A minute after you finish, a summary is waiting on your phone.",
      "What went well, what to watch, and what comes next.",
    ],
  },
  {
    id: "s07-plan",
    layout: "phone",
    kicker: "The plan",
    title: "Nineteen weeks.\nOne clean timeline.",
    sub: "And every workout in your iPhone calendar, on the days you run.",
    route: "plan-scroll",
    sentences: [
      "The whole plan lives in one clean timeline.",
      "Weeks fold away, the current one stays open, and every workout lands in your iPhone calendar, on the days you actually run.",
    ],
  },
  {
    id: "s08-progress",
    layout: "phone",
    kicker: "Progress",
    title: "Watch yourself\nget fitter",
    sub: "Pace at the same heart rate, week after week, and a race-day estimate.",
    route: "progress",
    sentences: [
      "Progress shows more than mileage.",
      "Run Tracker measures your aerobic fitness: how fast you run at the same heart rate, week after week.",
      "When that number drops, you're getting fitter, even on the days it doesn't feel like it.",
      "And it turns that trend into a realistic estimate for race day.",
    ],
  },
  {
    id: "s09-coach",
    layout: "phone",
    kicker: "AI coach · Claude",
    title: "A coach that\nknows every run",
    sub: "Ask anything. Plan changes only happen when you approve them.",
    route: "coach",
    sentences: [
      "Have a question? Ask the coach.",
      "Powered by Claude, it sees your plan, every run, every interval, and every note you wrote.",
      "Ask how your week went, or whether you're ready to move on.",
      "And when your plan needs to change, the coach proposes it, and nothing moves until you approve.",
    ],
    tail: 0.8,
  },
  {
    id: "s10-readiness",
    layout: "phone",
    kicker: "Morning readiness",
    title: "Listens to your body\nbefore you lace up",
    sub: "Sleep, HRV and resting heart rate from Apple Health.",
    route: "readiness",
    sentences: [
      "Every morning, your sleep, heart-rate variability and resting heart rate flow in from Apple Health.",
      "If your body needs an easier day, Run Tracker tells you, before you lace up.",
    ],
  },
  {
    id: "s11-craft",
    layout: "phone",
    kicker: "Built with care",
    title: "Made for the phone\nin your hand",
    sub: "Home-screen app · light and dark · right-to-left Hebrew · accessible.",
    route: "craft",
    sentences: [
      "It's built for the phone in your hand.",
      "It installs to your home screen, works in light and dark, reads right to left in Hebrew, and is built to accessibility standards on every screen.",
    ],
  },
  {
    id: "s12-next",
    layout: "roadmap",
    sentences: [
      "And this is just the start.",
      "Next up: live interval cues, right on your Apple Watch.",
      "Weather-aware pacing for the hot days.",
      "A race-day mode with your splits.",
      "Injury tracking that slows the plan down when your body asks.",
      "And when you cross that finish line, a brand new plan, built from everything you've learned.",
    ],
    tail: 0.6,
  },
  {
    id: "s13-outro",
    layout: "outro",
    sentences: ["Run Tracker.", "The plan you have, finally talking to the runs you do."],
    tail: 2.5,
  },
];

/** Roadmap cards, shown one per sentence after the first. */
export const ROADMAP = [
  { icon: "⌚", title: "Live cues on Apple Watch", text: "Run · walk · repeat, on your wrist" },
  { icon: "☀️", title: "Weather-aware pacing", text: "Heat and humidity built into every target" },
  { icon: "🏁", title: "Race-day mode", text: "Your splits, warm-up and checklist" },
  { icon: "🩹", title: "Injury tracking", text: "The plan slows down when your body asks" },
  { icon: "🔁", title: "Your next plan", text: "Built from everything you learned" },
];
