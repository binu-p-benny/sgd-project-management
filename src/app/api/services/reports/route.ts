import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSession, isAdminEditor } from "@/lib/auth";
import { getServiceStatus } from "@/lib/service";
import { SERVICE_STATUS_LABELS } from "@/lib/labels";
import {
  SERVICE_REPORT_TITLES,
  SERVICE_REPORT_TYPES,
  buildServiceReportWorkbook,
  describePeriod,
  filterByMonthRange,
  type ServiceReportRow,
  type ServiceReportType,
} from "@/lib/service-reports";

const MONTH_PARAM = /^\d{4}-(0[1-9]|1[0-2])$/;

/**
 * The /services page's Excel downloads — `?type=` picks the report (see SERVICE_REPORT_TYPES,
 * "all" puts every report in one file) and optional `from`/`to` (YYYY-MM, inclusive) limit it to
 * services registered in that month range. Admin-only, same gate as the /services pages
 * themselves (see services/layout.tsx). Soft-deleted services are already excluded by the prisma
 * extension.
 */
export async function GET(request: NextRequest) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!isAdminEditor(session)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const params = request.nextUrl.searchParams;
  const type = params.get("type") as ServiceReportType | null;
  if (!type || !SERVICE_REPORT_TYPES.includes(type)) {
    return NextResponse.json({ error: `type must be one of: ${SERVICE_REPORT_TYPES.join(", ")}` }, { status: 400 });
  }
  const from = params.get("from") || null;
  const to = params.get("to") || null;
  if ((from && !MONTH_PARAM.test(from)) || (to && !MONTH_PARAM.test(to))) {
    return NextResponse.json({ error: "from/to must be months in YYYY-MM form" }, { status: 400 });
  }
  if (from && to && from > to) {
    return NextResponse.json({ error: "The From month is after the To month" }, { status: 400 });
  }

  const services = await prisma.service.findMany({
    include: {
      client: { select: { id: true, name: true, phone: true } },
      attendedBy: { select: { name: true } },
      issueType: { select: { name: true } },
      items: { select: { plannedDate: true, actualDate: true } },
    },
    orderBy: { createdAt: "asc" },
  });

  const rows: ServiceReportRow[] = services.map((s) => ({
    id: s.id,
    title: s.title,
    description: s.description,
    clientId: s.client.id,
    clientName: s.client.name,
    clientPhone: s.client.phone,
    registeredAt: s.createdAt,
    completedAt: s.completedAt,
    statusLabel: SERVICE_STATUS_LABELS[getServiceStatus(s.items, s.completedAt, s.reviewCompletedAt)],
    attendedBy: s.attendedBy?.name ?? null,
    amount: s.amount === null ? null : s.amount.toNumber(),
    issueType: s.issueType?.name ?? null,
  }));

  const period = describePeriod(from, to);
  const workbook = buildServiceReportWorkbook(type, filterByMonthRange(rows, from, to), period);
  const buffer = await workbook.xlsx.writeBuffer();
  // ASCII-only in the plain filename (the en dash in a range label isn't safe in every browser's
  // header parsing); filename* carries the exact name for those that support it.
  const fileName = `${SERVICE_REPORT_TITLES[type]} - ${period}.xlsx`;
  const asciiName = fileName.replace(/[^\x20-\x7E]/g, "-");

  return new NextResponse(buffer, {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
    },
  });
}
