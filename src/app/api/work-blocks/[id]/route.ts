import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getSession, isAdminEditor } from "@/lib/auth";
import { resolveWorkBlockLink, workBlockLinkSchema } from "@/lib/work-block-links";
import { PRODUCTION_MATERIAL_DELIVERY_LABEL } from "@/lib/step-actions";

const updateSchema = z.object({
  label: z.string().trim().min(1, "A work block label is required").max(120, "Keep the label under 120 characters").optional(),
  // null unlinks; omitted leaves the current link as it is.
  link: workBlockLinkSchema.nullable().optional(),
  isEscalation: z.boolean().optional(),
});

/**
 * Edits a block's own details after it was added — its label, what it's linked to, and whether
 * it's an escalation (see AdditionalWorks.tsx). Same admin-editor gate as adding or deleting one.
 */
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!isAdminEditor(session)) {
    return NextResponse.json(
      { error: "Forbidden — only owner_admin, HR & Admin and Operations Manager can edit a work block" },
      { status: 403 }
    );
  }

  const { id } = await params;
  const block = await prisma.workBlock.findUnique({ where: { id }, select: { id: true, projectId: true, label: true } });
  if (!block) {
    return NextResponse.json({ error: "Work block not found" }, { status: 404 });
  }

  const body = await request.json().catch(() => null);
  const parsed = updateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }
  const { label, link, isEscalation } = parsed.data;
  // The Production material Delivery block is found by its label (see
  // ensureProductionMaterialDeliveryBlock) — renaming it would orphan its dedicated tracker.
  if (label !== undefined && label !== block.label && block.label === PRODUCTION_MATERIAL_DELIVERY_LABEL) {
    return NextResponse.json({ error: "The Production material Delivery block can't be renamed" }, { status: 400 });
  }

  let linkColumns = {};
  if (link !== undefined) {
    const resolved = await resolveWorkBlockLink(block.projectId, link);
    if ("error" in resolved) {
      return NextResponse.json({ error: resolved.error }, { status: 400 });
    }
    linkColumns = resolved.columns;
  }

  const updated = await prisma.workBlock.update({
    where: { id },
    data: {
      ...(label !== undefined ? { label } : {}),
      ...(isEscalation !== undefined ? { isEscalation } : {}),
      ...linkColumns,
    },
  });
  return NextResponse.json(updated);
}

/**
 * Removes a work block from the app without removing it from the database — deleted_at is
 * stamped and every read path filters on it (see lib/prisma.ts), taking the block's rows with it.
 * Same soft-delete convention as Project and Service.
 */
export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!isAdminEditor(session)) {
    return NextResponse.json(
      { error: "Forbidden — only owner_admin, HR & Admin and Operations Manager can delete a work block" },
      { status: 403 }
    );
  }

  const { id } = await params;
  const block = await prisma.workBlock.findUnique({ where: { id }, select: { id: true } });
  if (!block) {
    return NextResponse.json({ error: "Work block not found" }, { status: 404 });
  }

  await prisma.workBlock.update({ where: { id }, data: { deletedAt: new Date() } });

  return NextResponse.json({ id, deleted: true });
}
