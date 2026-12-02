import * as XLSX from "xlsx";
import { SAMPLE_QUIZ_CSV, parseCsvRows, parseQuizCsv, type ParsedImportQuestion } from "@kaho/shared";

export async function parseSpreadsheetFile(file: File): Promise<ParsedImportQuestion[]> {
  const lower = file.name.toLowerCase();
  if (lower.endsWith(".csv")) {
    return parseQuizCsv(await file.text());
  }

  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { type: "array" });
  const firstSheet = wb.SheetNames[0];
  if (!firstSheet) return [];
  const csv = XLSX.utils.sheet_to_csv(wb.Sheets[firstSheet]);
  return parseQuizCsv(csv);
}

export function downloadSampleExcel(): void {
  const rows = parseCsvRows(SAMPLE_QUIZ_CSV);
  const ws = XLSX.utils.aoa_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Questions");
  XLSX.writeFile(wb, "kaho-sample-quiz.xlsx");
}

interface SessionReportResponse {
  session: {
    id: string;
    quiz_title: string;
    pin: string;
    host_email: string;
    player_count: number;
    started_at: number;
    ended_at: number | null;
  };
  results: Array<{
    player_id: string;
    rank: number;
    nickname: string;
    score: number;
    correct_count: number;
  }>;
  answers: Array<{
    player_id: string;
    question_index: number;
    prompt: string;
    answer_text: string;
    is_correct: number;
    points_earned: number;
  }>;
}

export async function downloadSessionExcelReport(sessionId: string): Promise<void> {
  const res = await fetch(`/api/admin/sessions/${sessionId}/report`);
  if (!res.ok) {
    throw new Error("Could not load session report");
  }
  const data = (await res.json()) as SessionReportResponse;

  // Sheet 1: Leaderboard
  const sheet1Rows: Array<Array<string | number>> = [
    ["Hang", "Ten nguoi choi", "Tong diem", "So cau dung"],
    ...data.results.map((r) => [r.rank, r.nickname, r.score, r.correct_count]),
  ];

  // Sheet 2: Detailed per-player x per-question matrix
  const playerMap = new Map(data.results.map((r) => [r.player_id, r.nickname]));
  const sheet2Rows: Array<Array<string | number>> = [
    ["Nguoi choi", "Cau hoi #", "Noi dung cau hoi", "Dap an da chon", "Dung/Sai", "Diem cong"],
    ...data.answers.map((a) => [
      playerMap.get(a.player_id) || a.player_id,
      a.question_index + 1,
      a.prompt,
      a.answer_text,
      a.is_correct === 1 ? "Dung" : "Sai",
      a.points_earned,
    ]),
  ];

  // Sheet 3: Question accuracy statistics
  const qStats = new Map<number, { prompt: string; total: number; correct: number }>();
  for (const a of data.answers) {
    const entry = qStats.get(a.question_index) ?? { prompt: a.prompt, total: 0, correct: 0 };
    entry.total += 1;
    if (a.is_correct === 1) entry.correct += 1;
    qStats.set(a.question_index, entry);
  }
  const sheet3Rows: Array<Array<string | number>> = [
    ["Cau hoi #", "Noi dung", "Tong tra loi", "So nguoi dung", "Ty le dung (%)"],
    ...[...qStats.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([idx, stat]) => [
        idx + 1,
        stat.prompt,
        stat.total,
        stat.correct,
        stat.total > 0 ? Math.round((stat.correct / stat.total) * 100) : 0,
      ]),
  ];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(sheet1Rows), "BangXepHang");
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(sheet2Rows), "ChiTietTungCau");
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(sheet3Rows), "ThongKeCauHoi");

  const safePin = data.session.pin.replace(/[^0-9a-zA-Z_-]/g, "");
  XLSX.writeFile(wb, `kaho-report-${safePin}.xlsx`);
}
