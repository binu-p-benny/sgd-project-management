import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getSession } from "@/lib/auth";
import { addWorkingDays } from "@/lib/working-days";
import { checkServiceDetailRefs, serviceDetailFieldsSchema } from "@/lib/service-fields";

const createServiceSchema = z
  .object({
    title: z.string().min(1),
    clientId: z.string().min(1),
    description: z.string().nullable().optional(),
  })
  .merge(serviceDetailFieldsSchema);

/**
 * Creates a standalone service — no phase steps, no procurement rows. Seeded with one work item,
 * "Action plan", planned for the working day after creation and always assigned to Project Engineer — a
 * service otherwise starts completely open-ended (see ServiceTracker.tsx / POST
 * /api/services/[id]/items for every row after this one, which do each pick their own department).
 */
export async function POST(request: NextRequest) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await request.json().catch(() => null);
  const parsed = createServiceSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  const data = parsed.data;

  const client = await prisma.client.findUnique({ where: { id: data.clientId }, select: { id: true } });
  if (!client) {
    return NextResponse.json({ error: "Client not found" }, { status: 400 });
  }
  const refError = await checkServiceDetailRefs(data);
  if (refError) {
    return NextResponse.json({ error: refError }, { status: 400 });
  }

  const service = await prisma.$transaction(async (tx) => {
    const created = await tx.service.create({
      data: {
        title: data.title,
        clientId: data.clientId,
        description: data.description || null,
        attendedById: data.attendedById ?? null,
        amount: data.amount ?? null,
        issueTypeId: data.issueTypeId ?? null,
      },
    });

    await tx.serviceItem.create({
      data: {
        serviceId: created.id,
        taskLabel: "Action plan",
        department: "project_engineer",
        plannedDate: addWorkingDays(created.createdAt, 1),
      },
    });

    return created;
  });

  return NextResponse.json(service, { status: 201 });
}

export async function GET() {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const services = await prisma.service.findMany({
    include: {
      client: true,
      items: { select: { plannedDate: true, actualDate: true } },
    },
    orderBy: { createdAt: "desc" },
  });

  return NextResponse.json(services);
}
