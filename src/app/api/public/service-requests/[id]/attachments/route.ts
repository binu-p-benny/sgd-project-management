import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { saveFile, StorageNotConfiguredError } from "@/lib/file-storage";
import {
  MAX_ATTACHMENTS,
  MAX_ATTACHMENT_BYTES,
  safeFileName,
  sniffFileType,
  verifyUploadToken,
} from "@/lib/service-requests";

/** Adds one photo or PDF to a request just submitted from the public form (see signUploadToken). */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const token = request.headers.get("x-upload-token") ?? "";
  if (!(await verifyUploadToken(token, id))) {
    return NextResponse.json({ error: "This upload link has expired" }, { status: 403 });
  }

  const form = await request.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) {
    return NextResponse.json({ error: "No file was sent" }, { status: 400 });
  }
  if (file.size === 0 || file.size > MAX_ATTACHMENT_BYTES) {
    return NextResponse.json({ error: "Each file must be under 4 MB" }, { status: 413 });
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  const kind = sniffFileType(bytes);
  if (!kind) {
    return NextResponse.json({ error: "Only photos (JPG, PNG, WebP) and PDFs can be attached" }, { status: 415 });
  }

  const count = await prisma.serviceRequestAttachment.count({ where: { serviceRequestId: id } });
  if (count >= MAX_ATTACHMENTS) {
    return NextResponse.json({ error: `Up to ${MAX_ATTACHMENTS} files can be attached` }, { status: 400 });
  }

  const storageKey = `service-requests/${id}/${randomUUID()}.${kind.ext}`;
  try {
    await saveFile(storageKey, bytes, kind.type);
  } catch (error) {
    if (error instanceof StorageNotConfiguredError) {
      return NextResponse.json({ error: "Attachments can't be received right now" }, { status: 503 });
    }
    throw error;
  }

  await prisma.serviceRequestAttachment.create({
    data: { serviceRequestId: id, fileName: safeFileName(file.name), contentType: kind.type, size: bytes.length, storageKey },
  });
  return NextResponse.json({ ok: true }, { status: 201 });
}
