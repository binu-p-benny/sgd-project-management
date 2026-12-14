import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getSession, isAdminEditor } from "@/lib/auth";

const declineSchema = z.object({ reason: z.string().trim().min(1).max(1000) });

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session || !isAdminEditor(session)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const parsed = declineSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Give a reason for declining" }, { status: 400 });
  }

  const { id } = await params;
  const { count } = await prisma.serviceRequest.updateMany({
    where: { id, status: "new" },
    data: { status: "declined", declineReason: parsed.data.reason, handledById: session.userId, handledAt: new Date() },
  });
  if (count === 0) {
    const exists = await prisma.serviceRequest.findUnique({ where: { id }, select: { id: true } });
    return exists
      ? NextResponse.json({ error: "Someone has already handled this request" }, { status: 409 })
      : NextResponse.json({ error: "Request not found" }, { status: 404 });
  }
  return NextResponse.json({ ok: true });
}
