import ExcelJS from "exceljs";
import type { ResolvedState, ResolvedWorkout } from "../shared/types.ts";
import { resultOf } from "../shared/format.ts";

const STATE_TEXT: Record<ResolvedState, string> = {
  done: "כן",
  skipped: "דילגתי",
  missed: "לא",
  current: "השבוע",
  upcoming: "",
  unscheduled: "",
};

const COLUMNS: Partial<ExcelJS.Column>[] = [
  { header: "שבוע", key: "week", width: 7 },
  { header: "אימון", key: "index", width: 7 },
  { header: "סוג", key: "type", width: 20 },
  { header: "בדיוק מה עושים", key: "description", width: 60 },
  { header: "תאריך", key: "date", width: 12 },
  { header: "בוצע?", key: "done", width: 9 },
  { header: "מרחק ק״מ", key: "km", width: 10 },
  { header: "זמן בדקות", key: "minutes", width: 10 },
  { header: "קצב דק׳/ק״מ", key: "pace", width: 11 },
  { header: "דופק ממוצע", key: "avgHr", width: 11 },
  { header: "דופק מרבי", key: "maxHr", width: 10 },
  { header: "מאמץ 1–10", key: "effort", width: 10 },
  { header: "הערות", key: "notes", width: 40 },
];

/** The plan with every result filled in, as a right-to-left workbook. */
export async function exportWorkbook(workouts: ResolvedWorkout[]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("מעקב תוצאות", {
    views: [{ rightToLeft: true, state: "frozen", ySplit: 1 }],
  });
  ws.columns = COLUMNS;
  ws.getRow(1).font = { bold: true };

  for (const w of workouts) {
    const r = resultOf(w);
    ws.addRow({
      week: w.week,
      index: w.index,
      type: w.type,
      description: w.description,
      date: r?.date ?? null,
      done: STATE_TEXT[w.state],
      km: r?.distanceKm ?? null,
      minutes: r?.minutes ?? null,
      pace: r?.pace || null,
      avgHr: r?.avgHr ?? null,
      maxHr: r?.maxHr ?? null,
      effort: w.log.effort ?? null,
      notes: w.log.notes || null,
    });
  }
  ws.getColumn("description").alignment = { wrapText: true, vertical: "top" };
  return Buffer.from(await wb.xlsx.writeBuffer());
}
