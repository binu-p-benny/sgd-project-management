import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import {
  clientIp,
  formatRequestNumber,
  notifyNewServiceRequest,
  rateLimitError,
  senderKeyFor,
  serviceRequestSchema,
  signUploadToken,
} from "@/lib/service-requests";

/** The public "Raise a service request" form. Open to anyone, so it trusts nothing it's sent. */
export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => null);
  const parsed = serviceRequestSchema.safeParse(body);
  if (!parsed.success) {
    const first = parsed.error.issues[0]?.message ?? "Check the form and try again";
    return NextResponse.json({ error: first }, { status: 400 });
  }
  const { website, issueTypeId, ...fields } = parsed.data;

  // A bot filled in the hidden field: pretend it worked, store nothing.
  if (website) {
    return NextResponse.json({ reference: formatRequestNumber(0), uploadToken: null, id: null }, { status: 201 });
  }

  const senderKey = senderKeyFor(clientIp(request.headers));
  const limited = await rateLimitError(senderKey, fields.phone);
  if (limited) {
    return NextResponse.json({ error: limited }, { status: 429 });
  }

  const issueType = issueTypeId
    ? await prisma.serviceIssueType.findUnique({ where: { id: issueTypeId }, select: { id: true } })
    : null;

  const created = await prisma.serviceRequest.create({
    data: { ...fields, issueTypeId: issueType?.id ?? null, senderKey },
  });
  await notifyNewServiceRequest(created);

  return NextResponse.json(
    { id: created.id, reference: formatRequestNumber(created.number), uploadToken: await signUploadToken(created.id) },
    { status: 201 }
  );
}
