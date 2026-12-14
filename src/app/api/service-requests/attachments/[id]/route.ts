import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSession, isAdminEditor } from "@/lib/auth";
import { readFile } from "@/lib/file-storage";

/** Streams one attachment to signed-in staff. The type was checked from the file's own bytes on
 *  upload (see sniffFileType), so it's safe to show inline. */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session || !isAdminEditor(session)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { id } = await params;
  const attachment = await prisma.serviceRequestAttachment.findUnique({ where: { id } });
  const stream = attachment ? await readFile(attachment.storageKey) : null;
  if (!attachment || !stream) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  return new NextResponse(stream, {
    headers: {
      "Content-Type": attachment.contentType,
      "Content-Disposition": `inline; filename="${attachment.fileName.replace(/"/g, "")}"`,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, max-age=3600",
    },
  });
}
