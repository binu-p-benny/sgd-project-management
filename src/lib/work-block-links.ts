import { z } from "zod";
import type { ItemType, StepPhase } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { GLASS_PO_STAGE_LABELS, procurementStageLabels } from "@/lib/labels";

/**
 * An "Additional works" block's optional "Linked to" — the task (or tracker row) on the same
 * project this extra work is about. Same anchor shape FollowUpTask uses: a kind, the row's id, and
 * for a procurement item / the glass PO which row of its tracker (`stageLabel`, worded exactly as
 * the tracker words it). Phase 1 steps are never offered — see buildWorkBlockLinkOptions.
 */
export const workBlockLinkSchema = z.object({
  kind: z.enum(["phase_step", "procurement_item", "glass_po"]),
  id: z.string().min(1),
  stageLabel: z.string().trim().min(1).max(120).nullable().optional(),
});

export type WorkBlockLink = z.infer<typeof workBlockLinkSchema>;

/** One entry in the "Linked to" dropdown. `key` is just a stable <option value>. */
export interface WorkBlockLinkOption {
  key: string;
  group: string;
  label: string;
  link: { kind: WorkBlockLink["kind"]; id: string; stageLabel: string | null };
}

export function workBlockLinkKey(link: { kind: string; id: string; stageLabel?: string | null }): string {
  return `${link.kind}:${link.id}:${link.stageLabel ?? ""}`;
}

const ITEM_TITLE: Record<ItemType, string> = { section: "Section", hardware: "Hardware", gasket: "Gasket" };
const ITEM_ORDER: ItemType[] = ["section", "hardware", "gasket"];
const PHASE_GROUP: Partial<Record<StepPhase, string>> = { phase_2: "Phase 2 steps", phase_3: "Phase 3 steps" };

/**
 * Every task on this project an Additional works block can be linked to: its Phase 2 and Phase 3
 * steps (whichever exist yet — Phase 3 rows only appear once Phase 3 is reached), each procurement
 * item's tracker rows, and the glass PO's rows once that exists. Labels match the /projects
 * "Current step" filter ("Section · Arrived for powder coating").
 */
export function buildWorkBlockLinkOptions(project: {
  phaseSteps: { id: string; phase: StepPhase; stepCode: string; stepName: string }[];
  procurementItems: { id: string; itemType: ItemType }[];
  glassPurchaseOrder: { id: string } | null;
}): WorkBlockLinkOption[] {
  const options: WorkBlockLinkOption[] = [];

  for (const phase of ["phase_2", "phase_3"] as const) {
    const steps = project.phaseSteps.filter((s) => s.phase === phase).sort((a, b) => a.stepCode.localeCompare(b.stepCode));
    for (const step of steps) {
      const link = { kind: "phase_step" as const, id: step.id, stageLabel: null };
      options.push({ key: workBlockLinkKey(link), group: PHASE_GROUP[phase]!, label: `${step.stepCode} · ${step.stepName}`, link });
    }
  }

  for (const itemType of ITEM_ORDER) {
    const item = project.procurementItems.find((i) => i.itemType === itemType);
    if (!item) continue;
    for (const stageLabel of procurementStageLabels(itemType)) {
      const link = { kind: "procurement_item" as const, id: item.id, stageLabel };
      options.push({ key: workBlockLinkKey(link), group: `${ITEM_TITLE[itemType]} procurement`, label: `${ITEM_TITLE[itemType]} · ${stageLabel}`, link });
    }
  }

  if (project.glassPurchaseOrder) {
    for (const stageLabel of GLASS_PO_STAGE_LABELS) {
      const link = { kind: "glass_po" as const, id: project.glassPurchaseOrder.id, stageLabel };
      options.push({ key: workBlockLinkKey(link), group: "Glass PO", label: `Glass PO · ${stageLabel}`, link });
    }
  }

  return options;
}

export interface WorkBlockLinkColumns {
  linkedPhaseStepId: string | null;
  linkedProcurementItemId: string | null;
  linkedGlassPurchaseOrderId: string | null;
  linkedStageLabel: string | null;
}

export const NO_WORK_BLOCK_LINK: WorkBlockLinkColumns = {
  linkedPhaseStepId: null,
  linkedProcurementItemId: null,
  linkedGlassPurchaseOrderId: null,
  linkedStageLabel: null,
};

/**
 * Checks a submitted link against the project rather than trusting it — the target must belong to
 * this project, a phase step must not be Phase 1, and a tracker row label must be one that tracker
 * actually has — and turns it into the block's columns. Returns the error to show instead when it
 * doesn't hold up.
 */
export async function resolveWorkBlockLink(
  projectId: string,
  link: WorkBlockLink | null
): Promise<{ columns: WorkBlockLinkColumns } | { error: string }> {
  if (!link) return { columns: NO_WORK_BLOCK_LINK };
  const stageLabel = link.stageLabel ?? null;

  if (link.kind === "phase_step") {
    const step = await prisma.phaseStep.findFirst({ where: { id: link.id, projectId }, select: { phase: true } });
    if (!step) return { error: "That step doesn't belong to this project" };
    if (step.phase === "phase_1") return { error: "Phase 1 steps can't be linked" };
    return { columns: { ...NO_WORK_BLOCK_LINK, linkedPhaseStepId: link.id } };
  }

  if (link.kind === "procurement_item") {
    const item = await prisma.procurementItem.findFirst({ where: { id: link.id, projectId }, select: { itemType: true } });
    if (!item) return { error: "That procurement item doesn't belong to this project" };
    if (stageLabel && !procurementStageLabels(item.itemType).includes(stageLabel)) {
      return { error: `"${stageLabel}" isn't a ${ITEM_TITLE[item.itemType]} procurement stage` };
    }
    return { columns: { ...NO_WORK_BLOCK_LINK, linkedProcurementItemId: link.id, linkedStageLabel: stageLabel } };
  }

  const glassPO = await prisma.glassPurchaseOrder.findFirst({ where: { id: link.id, projectId }, select: { id: true } });
  if (!glassPO) return { error: "That glass PO doesn't belong to this project" };
  if (stageLabel && !GLASS_PO_STAGE_LABELS.includes(stageLabel)) {
    return { error: `"${stageLabel}" isn't a glass PO stage` };
  }
  return { columns: { ...NO_WORK_BLOCK_LINK, linkedGlassPurchaseOrderId: link.id, linkedStageLabel: stageLabel } };
}

/** The select shape every reader of a block's link includes, so workBlockLinkLabel can word it. */
export const WORK_BLOCK_LINK_INCLUDE = {
  linkedPhaseStep: { select: { stepCode: true, stepName: true } },
  linkedProcurementItem: { select: { itemType: true } },
  linkedGlassPurchaseOrder: { select: { id: true } },
} as const;

/** How a block's link reads — "2D2 · Final tight measurement at site", "Section · Arrived for
 *  powder coating", "Glass PO · QC checked" — or null when it isn't linked. */
export function workBlockLinkLabel(block: {
  linkedStageLabel: string | null;
  linkedPhaseStep: { stepCode: string; stepName: string } | null;
  linkedProcurementItem: { itemType: ItemType } | null;
  linkedGlassPurchaseOrder: { id: string } | null;
}): string | null {
  if (block.linkedPhaseStep) return `${block.linkedPhaseStep.stepCode} · ${block.linkedPhaseStep.stepName}`;
  if (block.linkedProcurementItem) {
    const title = ITEM_TITLE[block.linkedProcurementItem.itemType];
    return block.linkedStageLabel ? `${title} · ${block.linkedStageLabel}` : `${title} procurement`;
  }
  if (block.linkedGlassPurchaseOrder) return block.linkedStageLabel ? `Glass PO · ${block.linkedStageLabel}` : "Glass PO";
  return null;
}

/** The dropdown key for a block's current link, to preselect it when editing — null if unlinked. */
export function workBlockCurrentLinkKey(block: WorkBlockLinkColumns): string | null {
  if (block.linkedPhaseStepId) return workBlockLinkKey({ kind: "phase_step", id: block.linkedPhaseStepId });
  if (block.linkedProcurementItemId) {
    return workBlockLinkKey({ kind: "procurement_item", id: block.linkedProcurementItemId, stageLabel: block.linkedStageLabel });
  }
  if (block.linkedGlassPurchaseOrderId) {
    return workBlockLinkKey({ kind: "glass_po", id: block.linkedGlassPurchaseOrderId, stageLabel: block.linkedStageLabel });
  }
  return null;
}
