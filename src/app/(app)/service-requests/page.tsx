import Link from "next/link";
import { redirect } from "next/navigation";
import type { ServiceRequestStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getSession, isAdminEditor } from "@/lib/auth";
import { formatRequestNumber } from "@/lib/service-requests";
import { ServiceRequestCard, type ServiceRequestView } from "@/components/service-requests/ServiceRequestCard";

const TABS: { status: ServiceRequestStatus; label: string }[] = [
  { status: "new", label: "New" },
  { status: "accepted", label: "Accepted" },
  { status: "declined", label: "Declined" },
];

/** Requests clients sent from the public /request form — staff accept each into a Service, or decline it. */
export default async function ServiceRequestsPage({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const session = await getSession();
  if (!session || !isAdminEditor(session)) redirect("/my-tasks");

  const { status: param } = await searchParams;
  const status = TABS.find((t) => t.status === param)?.status ?? "new";

  const [counts, requests] = await Promise.all([
    prisma.serviceRequest.groupBy({ by: ["status"], _count: true }),
    prisma.serviceRequest.findMany({
      where: { status },
      orderBy: { createdAt: status === "new" ? "asc" : "desc" },
      take: 200,
      include: {
        issueType: { select: { name: true } },
        handledBy: { select: { name: true } },
        attachments: { orderBy: { createdAt: "asc" }, select: { id: true, fileName: true, contentType: true } },
      },
    }),
  ]);
  const countOf = (s: ServiceRequestStatus) => counts.find((c) => c.status === s)?._count ?? 0;

  const views: ServiceRequestView[] = requests.map((r) => ({
    id: r.id,
    reference: formatRequestNumber(r.number),
    name: r.name,
    phone: r.phone,
    location: r.location,
    description: r.description,
    issueType: r.issueType?.name ?? null,
    status: r.status,
    declineReason: r.declineReason,
    serviceId: r.serviceId,
    handledBy: r.handledBy?.name ?? null,
    handledAt: r.handledAt?.toISOString() ?? null,
    createdAt: r.createdAt.toISOString(),
    attachments: r.attachments,
  }));

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-xl font-semibold text-fg">Service Requests</h1>
        <p className="mt-0.5 text-sm text-fg-muted">
          Sent by clients from the public form. Accepting one creates a service for the client you pick.
        </p>
      </div>

      <div className="flex gap-1 border-b border-edge">
        {TABS.map((t) => (
          <Link
            key={t.status}
            href={`/service-requests?status=${t.status}`}
            className={`-mb-px flex items-center gap-1.5 border-b-2 px-3 py-2 text-sm font-medium ${
              t.status === status ? "border-accent text-fg" : "border-transparent text-fg-muted hover:text-fg"
            }`}
          >
            {t.label}
            <span className="rounded-full bg-overlay px-1.5 text-xs text-fg-muted">{countOf(t.status)}</span>
          </Link>
        ))}
      </div>

      {views.length === 0 ? (
        <p className="rounded-lg border border-dashed border-edge-2 py-10 text-center text-sm text-fg-muted">
          {status === "new" ? "No new requests." : "Nothing here yet."}
        </p>
      ) : (
        <div className="flex flex-col gap-3">
          {views.map((v) => (
            <ServiceRequestCard key={v.id} request={v} />
          ))}
        </div>
      )}
    </div>
  );
}
