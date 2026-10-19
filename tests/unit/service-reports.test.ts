import { describe, it, expect } from "vitest";
import ExcelJS from "exceljs";
import {
  NOT_ASSIGNED,
  NOT_SPECIFIED,
  buildServiceReportWorkbook,
  describePeriod,
  filterByMonthRange,
  findRepeatClients,
  istMonthKey,
  summariseByContractor,
  summariseByIssueType,
  summariseByMonth,
  type ServiceReportRow,
} from "@/lib/service-reports";

let seq = 0;
function row(overrides: Partial<ServiceReportRow>): ServiceReportRow {
  seq += 1;
  return {
    id: `s${seq}`,
    title: `Service ${seq}`,
    description: null,
    clientId: "c1",
    clientName: "Client One",
    clientPhone: "9000000001",
    registeredAt: new Date("2026-09-10T05:00:00.000Z"),
    completedAt: null,
    statusLabel: "In progress",
    attendedBy: null,
    amount: null,
    issueType: null,
    ...overrides,
  };
}

describe("istMonthKey / filterByMonthRange — months are IST months", () => {
  it("a service logged just after midnight IST on the 1st counts in that month, not the UTC one", () => {
    // 00:30 IST on 1 Oct is still 19:00 UTC on 30 Sep.
    expect(istMonthKey(new Date("2026-09-30T19:00:00.000Z"))).toBe("2026-10");
    expect(istMonthKey(new Date("2026-09-30T18:00:00.000Z"))).toBe("2026-09");
  });

  it("keeps rows inside an inclusive month range; either end may be open", () => {
    const sep = row({ registeredAt: new Date("2026-09-15T05:00:00.000Z") });
    const oct = row({ registeredAt: new Date("2026-10-15T05:00:00.000Z") });
    const nov = row({ registeredAt: new Date("2026-11-15T05:00:00.000Z") });
    const all = [sep, oct, nov];
    expect(filterByMonthRange(all, "2026-10", "2026-10")).toEqual([oct]);
    expect(filterByMonthRange(all, "2026-10", null)).toEqual([oct, nov]);
    expect(filterByMonthRange(all, null, "2026-10")).toEqual([sep, oct]);
    expect(filterByMonthRange(all, null, null)).toEqual(all);
  });

  it("describes the period for the report title", () => {
    expect(describePeriod(null, null)).toBe("All time");
    expect(describePeriod("2026-10", "2026-10")).toBe("Oct 2026");
    expect(describePeriod("2026-09", "2026-11")).toBe("Sep 2026 – Nov 2026");
    expect(describePeriod("2026-09", null)).toBe("From Sep 2026");
  });
});

describe("summariseByMonth", () => {
  it("counts services, completed, attended and amount per month, oldest month first", () => {
    const rows = [
      row({ registeredAt: new Date("2026-10-02T05:00:00.000Z"), amount: 500, attendedBy: "ALI" }),
      row({ registeredAt: new Date("2026-09-20T05:00:00.000Z"), amount: 1000, completedAt: new Date() }),
      row({ registeredAt: new Date("2026-10-20T05:00:00.000Z"), amount: 250.5, completedAt: new Date(), attendedBy: "ALI" }),
    ];
    expect(summariseByMonth(rows)).toEqual([
      { month: "2026-09", services: 1, completed: 1, attended: 0, amount: 1000 },
      { month: "2026-10", services: 2, completed: 1, attended: 2, amount: 750.5 },
    ]);
  });
});

describe("summariseByContractor", () => {
  it("busiest contractor first, unassigned services last", () => {
    const rows = [
      row({ attendedBy: null, amount: 100 }),
      row({ attendedBy: "RAJU", amount: 200 }),
      row({ attendedBy: "ALI", amount: 300, completedAt: new Date() }),
      row({ attendedBy: "ALI", amount: 400 }),
    ];
    expect(summariseByContractor(rows)).toEqual([
      { contractor: "ALI", services: 2, completed: 1, amount: 700 },
      { contractor: "RAJU", services: 1, completed: 0, amount: 200 },
      { contractor: NOT_ASSIGNED, services: 1, completed: 0, amount: 100 },
    ]);
  });
});

describe("findRepeatClients", () => {
  it("only clients with 2+ services, with the first contractor who actually attended them", () => {
    const rows = [
      row({ clientId: "c1", clientName: "ROOPESH", registeredAt: new Date("2026-09-01T05:00:00.000Z"), attendedBy: null, amount: 100 }),
      row({ clientId: "c1", clientName: "ROOPESH", registeredAt: new Date("2026-09-05T05:00:00.000Z"), attendedBy: "ALI", amount: 200 }),
      row({ clientId: "c1", clientName: "ROOPESH", registeredAt: new Date("2026-10-01T05:00:00.000Z"), attendedBy: "RAJU" }),
      row({ clientId: "c2", clientName: "SUMOJ" }),
    ];
    const repeats = findRepeatClients(rows);
    expect(repeats).toHaveLength(1);
    expect(repeats[0].clientName).toBe("ROOPESH");
    expect(repeats[0].services).toHaveLength(3);
    // The first visit had nobody recorded, so the first contractor who attended is ALI — not blank.
    expect(repeats[0].firstAttendedBy).toBe("ALI");
    expect(repeats[0].firstServiceOn).toEqual(new Date("2026-09-01T05:00:00.000Z"));
    expect(repeats[0].latestServiceOn).toEqual(new Date("2026-10-01T05:00:00.000Z"));
    expect(repeats[0].amount).toBe(300);
  });

  it("first attended stays empty when no visit has a contractor yet", () => {
    const rows = [row({ clientId: "c9" }), row({ clientId: "c9" })];
    expect(findRepeatClients(rows)[0].firstAttendedBy).toBeNull();
  });
});

describe("summariseByIssueType", () => {
  it("most frequent issue first, Not specified last, with share and same-issue repeat clients", () => {
    const rows = [
      row({ issueType: "Lock", clientId: "a" }),
      row({ issueType: "Lock", clientId: "a" }),
      row({ issueType: "Lock", clientId: "b", amount: 900 }),
      row({ issueType: "Gasket", clientId: "c" }),
      row({ issueType: null, clientId: "d" }),
    ];
    const summary = summariseByIssueType(rows);
    expect(summary.map((s) => s.issueType)).toEqual(["Lock", "Gasket", NOT_SPECIFIED]);
    expect(summary[0]).toEqual({ issueType: "Lock", services: 3, share: 0.6, clients: 2, repeatClients: 1, amount: 900 });
  });
});

describe("buildServiceReportWorkbook", () => {
  const rows = [
    row({ clientId: "c1", attendedBy: "ALI", amount: 1500, issueType: "Lock", registeredAt: new Date("2026-09-10T05:00:00.000Z") }),
    row({ clientId: "c1", attendedBy: "RAJU", amount: 500, issueType: "Lock", registeredAt: new Date("2026-10-10T05:00:00.000Z") }),
    row({ clientId: "c2", clientName: "Client Two", issueType: null }),
  ];

  it("each report gets its own sheets, and 'all' puts every report's sheets in one file", () => {
    const names = (type: Parameters<typeof buildServiceReportWorkbook>[0]) =>
      buildServiceReportWorkbook(type, rows, "All time").worksheets.map((s) => s.name);

    expect(names("monthly")).toEqual(["Monthly summary", "Services by month"]);
    expect(names("attended")).toEqual(["Attended summary", "Attended services"]);
    expect(names("repeat-clients")).toEqual(["Repeated clients", "Repeated client services"]);
    expect(names("spend")).toEqual(["Spend summary", "Spend by service"]);
    expect(names("issues")).toEqual(["Common issues", "Services by issue"]);
    expect(names("all")).toHaveLength(10);
  });

  it("writes a readable xlsx — the repeated-clients sheet names who attended the client first", async () => {
    const workbook = buildServiceReportWorkbook("repeat-clients", rows, "All time");
    const buffer = await workbook.xlsx.writeBuffer();

    const readBack = new ExcelJS.Workbook();
    await readBack.xlsx.load(buffer);
    const sheet = readBack.getWorksheet("Repeated clients")!;
    // Row 1 title, row 2 "Generated …", row 3 header, row 4 the one repeat client.
    expect(sheet.getRow(1).getCell(1).value).toBe("Repeated services by client — All time");
    expect(sheet.getRow(3).getCell(6).value).toBe("First attended by");
    expect(sheet.getRow(4).getCell(2).value).toBe("Client One");
    expect(sheet.getRow(4).getCell(4).value).toBe(2);
    expect(sheet.getRow(4).getCell(6).value).toBe("ALI");
    expect(sheet.getRow(4).getCell(9).value).toBe(2000);
  });

  it("an empty period still produces a valid workbook with a 'no services' line", async () => {
    const workbook = buildServiceReportWorkbook("issues", [], "Jan 2027");
    const buffer = await workbook.xlsx.writeBuffer();
    expect(buffer.byteLength).toBeGreaterThan(0);
    const values = workbook.getWorksheet("Common issues")!.getColumn(1).values;
    expect(values).toContain("No services in this period.");
  });
});
