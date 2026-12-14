import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getSession, isAdminEditor } from "@/lib/auth";
import { createServiceWithActionPlan, formatRequestNumber } from "@/lib/service-requests";

const acceptSchema = z.object({
  clientId: z.string().min(1),
  title: z.string().trim().min(1).max(200),
});

/** Turns a request into a normal Service for the client staff picked (or just added). */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session || !isAdminEditor(session)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const parsed = acceptSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Pick a client and give the service a title" }, { status: 400 });
  }

  const { id } = await params;
  const req = await prisma.serviceRequest.findUnique({ where: { id } });
  if (!req) return NextResponse.json({ error: "Request not found" }, { status: 404 });
  if (req.status !== "new") {
    return NextResponse.json({ error: "Someone has already handled this request" }, { status: 409 });
  }
  const client = await prisma.client.findUnique({ where: { id: parsed.data.clientId }, select: { id: true } });
  if (!client) return NextResponse.json({ error: "Client not found" }, { status: 400 });

  const description = [
    `From service request ${formatRequestNumber(req.number)}.`,
    `Contact: ${req.name}, ${req.phone}`,
    `Location: ${req.location}`,
    "",
    req.description,
  ].join("\n");

  const service = await prisma.$transaction(async (tx) => {
    // Claim it first, so two people accepting at once can't make two services.
    const { count } = await tx.serviceRequest.updateMany({
      where: { id, status: "new" },
      data: { status: "accepted", handledById: session.userId, handledAt: new Date() },
    });
    if (count === 0) return null;
    const created = await createServiceWithActionPlan(tx, {
      title: parsed.data.title,
      clientId: client.id,
      description,
      issueTypeId: req.issueTypeId,
    });
    await tx.serviceRequest.update({ where: { id }, data: { serviceId: created.id } });
    return created;
  });
  if (!service) {
    return NextResponse.json({ error: "Someone has already handled this request" }, { status: 409 });
  }
  return NextResponse.json({ serviceId: service.id }, { status: 201 });
}
