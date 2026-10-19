import ExcelJS from "exceljs";

/**
 * The downloadable Excel reports on /services (see GET /api/services/reports). Everything here is
 * pure — rows in, aggregates / a workbook out — so the route only has to load rows and pick a
 * report. A service's "month" is the month it was registered (createdAt), judged in IST like the
 * rest of the app (see working-days.ts), so a complaint logged at 1am on the 1st isn't counted in
 * the previous month just because the server runs on UTC.
 */

export interface ServiceReportRow {
  id: string;
  title: string;
  description: string | null;
  clientId: string;
  clientName: string;
  clientPhone: string;
  registeredAt: Date;
  completedAt: Date | null;
  statusLabel: string;
  attendedBy: string | null;
  amount: number | null;
  issueType: string | null;
}

export const SERVICE_REPORT_TYPES = ["monthly", "attended", "repeat-clients", "spend", "issues", "all"] as const;
export type ServiceReportType = (typeof SERVICE_REPORT_TYPES)[number];

export const SERVICE_REPORT_TITLES: Record<ServiceReportType, string> = {
  monthly: "Monthly service report",
  attended: "Total service attended report",
  "repeat-clients": "Repeated services by client",
  spend: "Total spend amount",
  issues: "Common issues",
  all: "All service reports",
};

export const NOT_ASSIGNED = "Not assigned";
export const NOT_SPECIFIED = "Not specified";

const IST_OFFSET_MS = (5 * 60 + 30) * 60 * 1000;
const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "YYYY-MM" of `date`'s calendar month in IST. */
export function istMonthKey(date: Date): string {
  const ist = new Date(date.getTime() + IST_OFFSET_MS);
  return `${ist.getUTCFullYear()}-${String(ist.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** "2026-10" -> "Oct 2026". */
export function monthLabel(key: string): string {
  const [year, month] = key.split("-").map(Number);
  return `${MONTH_SHORT[month - 1]} ${year}`;
}

/** `date`'s IST calendar day as a UTC-midnight Date — what an Excel date cell should hold, since
 *  Excel shows the stored UTC value and would otherwise put late-evening IST timestamps on the
 *  previous day. */
function istCalendarDay(date: Date): Date {
  const ist = new Date(date.getTime() + IST_OFFSET_MS);
  return new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate()));
}

/** Rows registered within [from, to] (inclusive "YYYY-MM" months; either end may be open). */
export function filterByMonthRange(rows: ServiceReportRow[], from: string | null, to: string | null): ServiceReportRow[] {
  return rows.filter((row) => {
    const key = istMonthKey(row.registeredAt);
    return (!from || key >= from) && (!to || key <= to);
  });
}

export function describePeriod(from: string | null, to: string | null): string {
  if (!from && !to) return "All time";
  if (from && to) return from === to ? monthLabel(from) : `${monthLabel(from)} – ${monthLabel(to)}`;
  return from ? `From ${monthLabel(from)}` : `Up to ${monthLabel(to!)}`;
}

const sumAmount = (rows: ServiceReportRow[]) => rows.reduce((total, row) => total + (row.amount ?? 0), 0);
const byRegistered = (a: ServiceReportRow, b: ServiceReportRow) => a.registeredAt.getTime() - b.registeredAt.getTime();

function groupBy<K>(rows: ServiceReportRow[], key: (row: ServiceReportRow) => K): Map<K, ServiceReportRow[]> {
  const groups = new Map<K, ServiceReportRow[]>();
  for (const row of rows) {
    const k = key(row);
    const list = groups.get(k) ?? [];
    list.push(row);
    groups.set(k, list);
  }
  return groups;
}

export interface MonthSummary {
  month: string;
  services: number;
  completed: number;
  attended: number;
  amount: number;
}

/** One line per registration month, oldest first. "Attended" = a contractor is recorded. */
export function summariseByMonth(rows: ServiceReportRow[]): MonthSummary[] {
  return [...groupBy(rows, (r) => istMonthKey(r.registeredAt)).entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([month, list]) => ({
      month,
      services: list.length,
      completed: list.filter((r) => r.completedAt !== null).length,
      attended: list.filter((r) => r.attendedBy !== null).length,
      amount: sumAmount(list),
    }));
}

export interface ContractorSummary {
  contractor: string;
  services: number;
  completed: number;
  amount: number;
}

/** One line per contractor (busiest first), with services nobody's been recorded against last. */
export function summariseByContractor(rows: ServiceReportRow[]): ContractorSummary[] {
  return [...groupBy(rows, (r) => r.attendedBy).entries()]
    .sort(([a, la], [b, lb]) => nullsLast(a, b) || lb.length - la.length || (a ?? "").localeCompare(b ?? ""))
    .map(([contractor, list]) => ({
      contractor: contractor ?? NOT_ASSIGNED,
      services: list.length,
      completed: list.filter((r) => r.completedAt !== null).length,
      amount: sumAmount(list),
    }));
}

/** Sort helper: a null key (not assigned / not specified) after every real one. */
function nullsLast(a: string | null, b: string | null): number {
  return Number(a === null) - Number(b === null);
}

export interface IssueSummary {
  issueType: string;
  services: number;
  share: number;
  clients: number;
  repeatClients: number;
  amount: number;
}

/** One line per issue type, most frequent first ("Not specified" always last). `repeatClients`
 *  counts clients who came back with the *same* issue more than once — the strongest signal that
 *  something keeps failing. */
export function summariseByIssueType(rows: ServiceReportRow[]): IssueSummary[] {
  return [...groupBy(rows, (r) => r.issueType).entries()]
    .sort(([a, la], [b, lb]) => nullsLast(a, b) || lb.length - la.length || (a ?? "").localeCompare(b ?? ""))
    .map(([issueType, list]) => {
      const perClient = groupBy(list, (r) => r.clientId);
      return {
        issueType: issueType ?? NOT_SPECIFIED,
        services: list.length,
        share: rows.length === 0 ? 0 : list.length / rows.length,
        clients: perClient.size,
        repeatClients: [...perClient.values()].filter((l) => l.length > 1).length,
        amount: sumAmount(list),
      };
    });
}

export interface RepeatClient {
  clientName: string;
  clientPhone: string;
  services: ServiceReportRow[];
  firstServiceOn: Date;
  /** Who attended this client first — the earliest of their services with a contractor recorded,
   *  so a first visit logged before anyone was assigned doesn't blank it out. */
  firstAttendedBy: string | null;
  latestServiceOn: Date;
  amount: number;
}

/** Clients with more than one service, most services first. */
export function findRepeatClients(rows: ServiceReportRow[]): RepeatClient[] {
  return [...groupBy(rows, (r) => r.clientId).values()]
    .filter((list) => list.length > 1)
    .map((list) => {
      const services = [...list].sort(byRegistered);
      return {
        clientName: services[0].clientName,
        clientPhone: services[0].clientPhone,
        services,
        firstServiceOn: services[0].registeredAt,
        firstAttendedBy: services.find((s) => s.attendedBy !== null)?.attendedBy ?? null,
        latestServiceOn: services[services.length - 1].registeredAt,
        amount: sumAmount(services),
      };
    })
    .sort((a, b) => b.services.length - a.services.length || a.clientName.localeCompare(b.clientName));
}

// ---------------------------------------------------------------------------------------------
// Workbook
// ---------------------------------------------------------------------------------------------

const HEADER_FILL = "FFD9E2F3";
const TITLE_FILL = "FFFFE699";
const BAND_FILL = "FFEEF2F7";
const TOTAL_FILL = "FFF2F2F2";
const AMOUNT_FMT = "#,##0.00";
const DATE_FMT = "dd-mmm-yyyy";
const PERCENT_FMT = "0%";

type CellValue = string | number | Date | null;
interface Column {
  header: string;
  width: number;
  format?: string;
}

const DETAIL_COLUMNS: Column[] = [
  { header: "SL", width: 5 },
  { header: "Registered on", width: 14, format: DATE_FMT },
  { header: "Client", width: 24 },
  { header: "Phone", width: 14 },
  { header: "Service", width: 24 },
  { header: "Issue type", width: 22 },
  { header: "Description", width: 36 },
  { header: "Who attended", width: 20 },
  { header: "Amount (₹)", width: 14, format: AMOUNT_FMT },
  { header: "Status", width: 18 },
  { header: "Completed on", width: 14, format: DATE_FMT },
];

function detailCells(row: ServiceReportRow, sl: number): CellValue[] {
  return [
    sl,
    istCalendarDay(row.registeredAt),
    row.clientName,
    row.clientPhone,
    row.title,
    row.issueType ?? NOT_SPECIFIED,
    row.description ?? "",
    row.attendedBy ?? NOT_ASSIGNED,
    row.amount,
    row.statusLabel,
    row.completedAt ? istCalendarDay(row.completedAt) : null,
  ];
}

/** Builds one worksheet in the app's export style (see the installation schedule export): a
 *  highlighted title row, then one or more titled tables. */
class SheetWriter {
  private sheet: ExcelJS.Worksheet;
  private widths: number[] = [];

  constructor(workbook: ExcelJS.Workbook, name: string, title: string, period: string) {
    this.sheet = workbook.addWorksheet(name);
    const titleRow = this.sheet.addRow([`${title} — ${period}`]);
    titleRow.getCell(1).font = { bold: true, size: 13 };
    titleRow.getCell(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: TITLE_FILL } };
    titleRow.height = 22;
    this.sheet.addRow([`Generated ${new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeZone: "Asia/Kolkata" }).format(new Date())}`]).getCell(1).font = {
      italic: true,
      size: 9,
      color: { argb: "FF666666" },
    };
  }

  /** A bold caption line above a table, when a sheet holds more than one. */
  caption(text: string) {
    this.sheet.addRow([]);
    this.sheet.addRow([text]).getCell(1).font = { bold: true, size: 11 };
  }

  table(
    columns: Column[],
    rows: CellValue[][],
    opts: { totals?: CellValue[]; bands?: { before: number; label: string }[]; emptyText?: string } = {}
  ) {
    columns.forEach((col, i) => (this.widths[i] = Math.max(this.widths[i] ?? 0, col.width)));
    const header = this.sheet.addRow(columns.map((c) => c.header));
    header.eachCell((cell) => {
      cell.font = { bold: true, size: 10 };
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: HEADER_FILL } };
      cell.alignment = { vertical: "middle", wrapText: true };
      cell.border = { bottom: { style: "thin", color: { argb: "FF9AA5B1" } } };
    });

    const bands = new Map((opts.bands ?? []).map((b) => [b.before, b.label]));
    rows.forEach((cells, index) => {
      const band = bands.get(index);
      if (band !== undefined) {
        const bandRow = this.sheet.addRow([band]);
        bandRow.getCell(1).font = { bold: true, size: 10 };
        for (let c = 1; c <= columns.length; c++) {
          bandRow.getCell(c).fill = { type: "pattern", pattern: "solid", fgColor: { argb: BAND_FILL } };
        }
      }
      this.writeRow(columns, cells);
    });

    if (rows.length === 0) {
      this.sheet.addRow([opts.emptyText ?? "No services in this period."]).getCell(1).font = { italic: true, size: 10, color: { argb: "FF666666" } };
    }
    if (opts.totals) {
      const totalRow = this.writeRow(columns, opts.totals);
      totalRow.eachCell({ includeEmpty: true }, (cell, col) => {
        if (col > columns.length) return;
        cell.font = { bold: true, size: 10 };
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: TOTAL_FILL } };
      });
    }
  }

  private writeRow(columns: Column[], cells: CellValue[]): ExcelJS.Row {
    const row = this.sheet.addRow(cells.map((v) => (v === null ? "" : v)));
    columns.forEach((col, i) => {
      const cell = row.getCell(i + 1);
      cell.font = { size: 10 };
      cell.alignment = { vertical: "top", wrapText: typeof cells[i] === "string" };
      if (col.format && cells[i] !== null && typeof cells[i] !== "string") cell.numFmt = col.format;
    });
    return row;
  }

  finish() {
    this.widths.forEach((width, i) => (this.sheet.getColumn(i + 1).width = width));
    this.sheet.views = [{ state: "frozen", ySplit: 2 }];
  }
}

function detailTable(writer: SheetWriter, rows: ServiceReportRow[], groupKey?: (row: ServiceReportRow) => string, groupOrder?: string[]) {
  let ordered = [...rows].sort(byRegistered);
  const bands: { before: number; label: string }[] = [];
  if (groupKey) {
    const groups = groupBy(ordered, groupKey);
    const keys = groupOrder ?? [...groups.keys()].sort();
    ordered = [];
    for (const key of keys) {
      const list = groups.get(key);
      if (!list) continue;
      bands.push({ before: ordered.length, label: `${key} — ${list.length} service${list.length === 1 ? "" : "s"}` });
      ordered.push(...list);
    }
  }
  writer.table(
    DETAIL_COLUMNS,
    ordered.map((row, i) => detailCells(row, i + 1)),
    { bands, totals: ["", "", "Total", "", `${ordered.length} services`, "", "", "", sumAmount(ordered), "", ""] }
  );
}

function addMonthlySheets(workbook: ExcelJS.Workbook, rows: ServiceReportRow[], period: string) {
  const months = summariseByMonth(rows);
  const summary = new SheetWriter(workbook, "Monthly summary", SERVICE_REPORT_TITLES.monthly, period);
  summary.table(
    [
      { header: "Month", width: 14 },
      { header: "Services", width: 11 },
      { header: "Completed", width: 11 },
      { header: "Open", width: 9 },
      { header: "Attended (labour recorded)", width: 16 },
      { header: "Total amount (₹)", width: 16, format: AMOUNT_FMT },
    ],
    months.map((m) => [monthLabel(m.month), m.services, m.completed, m.services - m.completed, m.attended, m.amount]),
    {
      totals: [
        "Total",
        rows.length,
        rows.filter((r) => r.completedAt !== null).length,
        rows.filter((r) => r.completedAt === null).length,
        rows.filter((r) => r.attendedBy !== null).length,
        sumAmount(rows),
      ],
    }
  );
  summary.finish();

  const detail = new SheetWriter(workbook, "Services by month", SERVICE_REPORT_TITLES.monthly, period);
  detailTable(detail, rows, (r) => monthLabel(istMonthKey(r.registeredAt)), months.map((m) => monthLabel(m.month)));
  detail.finish();
}

function addAttendedSheets(workbook: ExcelJS.Workbook, rows: ServiceReportRow[], period: string) {
  const attended = rows.filter((r) => r.attendedBy !== null);
  const summary = new SheetWriter(workbook, "Attended summary", SERVICE_REPORT_TITLES.attended, period);
  summary.table(
    [
      { header: "Total services", width: 16 },
      { header: "Attended (labour recorded)", width: 18 },
      { header: "Not assigned yet", width: 16 },
      { header: "Completed", width: 12 },
    ],
    [[rows.length, attended.length, rows.length - attended.length, rows.filter((r) => r.completedAt !== null).length]]
  );
  summary.caption("By contractor");
  const byContractor = summariseByContractor(rows);
  summary.table(
    [
      { header: "Contractor", width: 24 },
      { header: "Services attended", width: 16 },
      { header: "Completed", width: 12 },
      { header: "Total amount (₹)", width: 16, format: AMOUNT_FMT },
    ],
    byContractor.map((c) => [c.contractor, c.services, c.completed, c.amount]),
    { totals: ["Total", rows.length, rows.filter((r) => r.completedAt !== null).length, sumAmount(rows)] }
  );
  summary.finish();

  const detail = new SheetWriter(workbook, "Attended services", SERVICE_REPORT_TITLES.attended, period);
  detailTable(detail, rows, (r) => r.attendedBy ?? NOT_ASSIGNED, byContractor.map((c) => c.contractor));
  detail.finish();
}

function addRepeatClientSheets(workbook: ExcelJS.Workbook, rows: ServiceReportRow[], period: string) {
  const repeats = findRepeatClients(rows);
  const summary = new SheetWriter(workbook, "Repeated clients", SERVICE_REPORT_TITLES["repeat-clients"], period);
  summary.table(
    [
      { header: "SL", width: 5 },
      { header: "Client", width: 24 },
      { header: "Phone", width: 14 },
      { header: "No. of services", width: 12 },
      { header: "First service on", width: 14, format: DATE_FMT },
      { header: "First attended by", width: 20 },
      { header: "Latest service on", width: 14, format: DATE_FMT },
      { header: "Issue types", width: 30 },
      { header: "Total amount (₹)", width: 16, format: AMOUNT_FMT },
    ],
    repeats.map((c, i) => [
      i + 1,
      c.clientName,
      c.clientPhone,
      c.services.length,
      istCalendarDay(c.firstServiceOn),
      c.firstAttendedBy ?? NOT_ASSIGNED,
      istCalendarDay(c.latestServiceOn),
      [...new Set(c.services.map((s) => s.issueType ?? NOT_SPECIFIED))].join(", "),
      c.amount,
    ]),
    {
      totals: [
        "",
        `${repeats.length} clients`,
        "",
        repeats.reduce((n, c) => n + c.services.length, 0),
        "",
        "",
        "",
        "",
        repeats.reduce((n, c) => n + c.amount, 0),
      ],
      emptyText: "No client has more than one service in this period.",
    }
  );
  summary.finish();

  const detail = new SheetWriter(workbook, "Repeated client services", SERVICE_REPORT_TITLES["repeat-clients"], period);
  const repeatIds = new Set(repeats.flatMap((c) => c.services.map((s) => s.id)));
  detailTable(
    detail,
    rows.filter((r) => repeatIds.has(r.id)),
    (r) => `${r.clientName} (${r.clientPhone})`,
    repeats.map((c) => `${c.clientName} (${c.clientPhone})`)
  );
  detail.finish();
}

function addSpendSheets(workbook: ExcelJS.Workbook, rows: ServiceReportRow[], period: string) {
  const summary = new SheetWriter(workbook, "Spend summary", SERVICE_REPORT_TITLES.spend, period);
  const withAmount = rows.filter((r) => r.amount !== null);
  summary.table(
    [
      { header: "Total spend (₹)", width: 18, format: AMOUNT_FMT },
      { header: "Services", width: 12 },
      { header: "With an amount recorded", width: 16 },
      { header: "Average per service (₹)", width: 18, format: AMOUNT_FMT },
    ],
    [[sumAmount(rows), rows.length, withAmount.length, withAmount.length ? sumAmount(rows) / withAmount.length : 0]]
  );

  summary.caption("By month");
  summary.table(
    [
      { header: "Month", width: 18 },
      { header: "Services", width: 12 },
      { header: "Amount (₹)", width: 16, format: AMOUNT_FMT },
    ],
    summariseByMonth(rows).map((m) => [monthLabel(m.month), m.services, m.amount]),
    { totals: ["Total", rows.length, sumAmount(rows)] }
  );

  summary.caption("By contractor");
  summary.table(
    [
      { header: "Contractor", width: 18 },
      { header: "Services", width: 12 },
      { header: "Amount (₹)", width: 16, format: AMOUNT_FMT },
    ],
    summariseByContractor(rows).map((c) => [c.contractor, c.services, c.amount]),
    { totals: ["Total", rows.length, sumAmount(rows)] }
  );

  summary.caption("By issue type");
  summary.table(
    [
      { header: "Issue type", width: 18 },
      { header: "Services", width: 12 },
      { header: "Amount (₹)", width: 16, format: AMOUNT_FMT },
    ],
    summariseByIssueType(rows).map((s) => [s.issueType, s.services, s.amount]),
    { totals: ["Total", rows.length, sumAmount(rows)] }
  );
  summary.finish();

  const detail = new SheetWriter(workbook, "Spend by service", SERVICE_REPORT_TITLES.spend, period);
  detailTable(detail, rows);
  detail.finish();
}

function addIssueSheets(workbook: ExcelJS.Workbook, rows: ServiceReportRow[], period: string) {
  const issues = summariseByIssueType(rows);
  const summary = new SheetWriter(workbook, "Common issues", SERVICE_REPORT_TITLES.issues, period);
  summary.table(
    [
      { header: "Issue type", width: 30 },
      { header: "Services", width: 11 },
      { header: "% of services", width: 12, format: PERCENT_FMT },
      { header: "Clients", width: 10 },
      { header: "Clients with this issue more than once", width: 20 },
      { header: "Total amount (₹)", width: 16, format: AMOUNT_FMT },
    ],
    issues.map((s) => [s.issueType, s.services, s.share, s.clients, s.repeatClients, s.amount]),
    { totals: ["Total", rows.length, rows.length ? 1 : 0, new Set(rows.map((r) => r.clientId)).size, "", sumAmount(rows)] }
  );
  summary.finish();

  const detail = new SheetWriter(workbook, "Services by issue", SERVICE_REPORT_TITLES.issues, period);
  detailTable(detail, rows, (r) => r.issueType ?? NOT_SPECIFIED, issues.map((s) => s.issueType));
  detail.finish();
}

const SHEET_BUILDERS: Record<Exclude<ServiceReportType, "all">, (wb: ExcelJS.Workbook, rows: ServiceReportRow[], period: string) => void> = {
  monthly: addMonthlySheets,
  attended: addAttendedSheets,
  "repeat-clients": addRepeatClientSheets,
  spend: addSpendSheets,
  issues: addIssueSheets,
};

/** One report's workbook — or, for "all", every report's sheets in a single file. */
export function buildServiceReportWorkbook(type: ServiceReportType, rows: ServiceReportRow[], period: string): ExcelJS.Workbook {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "SGD Project Connect";
  const builders = type === "all" ? Object.values(SHEET_BUILDERS) : [SHEET_BUILDERS[type]];
  for (const build of builders) build(workbook, rows, period);
  return workbook;
}
