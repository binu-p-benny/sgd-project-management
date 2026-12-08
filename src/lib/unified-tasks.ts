import type { BlockedReason, Department, StepStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getProjectBlockedStep, isStepOverrun, isProcurementStageOverrun, isContractorSelectionOverdue } from "@/lib/overrun";
import {
  computePhase2PlanAnchor,
  computeAllProcurementPlannedDates,
  computeSectionQCPlanned,
  computeExpectedActionPlanDate,
  getRequirementCreatedStatus,
} from "@/lib/procurement";
import { PROCUREMENT_STAGES, firstUnfilledStage, type StageSpec } from "@/lib/project-filters";
import { addWorkingDays } from "@/lib/working-days";
import { WORK_BLOCK_LINK_INCLUDE, workBlockLinkLabel } from "@/lib/work-block-links";
import {
  DERIVED_STEP_CODES,
  MANUAL_CONTRACTOR_STEP_CODES,
  MANUAL_PLANNED_DATE_STEP_CODES,
  MANUAL_PLANNED_END_ONLY_STEP_CODES,
} from "@/lib/step-actions";
import { checkDependencyGate } from "@/lib/dependency-gate";
import { RECURRENCE_LABELS } from "@/lib/labels";
import { toPurchaseDetailData, type PurchaseDetailsContext } from "@/lib/purchase-details";
import { PURCHASE_DETAILS_ORDER } from "@/lib/purchase-details-server";

export type TaskKind =
  | "phase_step"
  | "procurement_stage"
  | "glass_po_stage"
  | "action_item"
  | "service_item"
  | "contractor_selection"
  | "planned_date_edit"
  // A project's own "Additional works" row (see WorkBlock/WorkTask, AdditionalWorks.tsx) —
  // same shape as service_item, just parented by a WorkBlock/Project instead of a Service.
  | "work_task"
  // A follow-up raised from one card on the project detail page (see FollowUpTask and
  // FollowUpsButton.tsx) — the same date+note shape as work_task, parented by the card it hangs
  // off rather than by a WorkBlock.
  | "follow_up"
  // The Phase 1/3 "customer review" card (see PhaseReviewCard.tsx, HR & Admin only) — same
  // simple date+note shape as work_task/service_item, just parented by a Project directly
  // (its two fields live on the Project row itself, not a separate table).
  | "customer_review"
  // Phase 3's own last card (see WebsiteReviewCard.tsx, HR & Admin only) — did HR ask the
  // client for a website review once installation's final QC (3E) actually finished. Built
  // alongside customer_review in buildCustomerReviewTasks (same Project row, same query), but
  // kept as its own kind rather than folding into customer_review: its completion is a plain
  // Yes/No, not a "Mark complete" — see TaskTable's own website_review branch, which answers
  // through websiteReviewAsked directly rather than the isPassFail/qcPassed pair every other
  // Pass/Fail-shaped kind here uses (qcPassed feeds getEffectiveOverallStatus's "qc_failed"
  // project status elsewhere — a plain "no" here must never be mistaken for a failed QC check).
  | "website_review"
  // Built by task-reviews.ts, not this file — a completed unit of work (of any other kind
  // above) the operation manager hasn't reviewed yet. Kept in this union rather than its own
  // type so it can flow through the same UnifiedTask shape and TaskTable UI as everything else.
  | "review_completed"
  // A CommonTask (see schema.prisma) — a day-to-day/recurring admin chore with no project of
  // its own. Same date+note shape as work_task/follow_up; see buildCommonTaskTasks.
  | "common_task"
  // A not-yet-reachable PhaseStep — not_started and still blocked behind an earlier, unfinished
  // dependency (see checkDependencyGate) — built by buildFutureStepTasks, the flip side of
  // buildPhaseStepTasks' own `continue` for these same rows. Read-only: /my-tasks' own "coming
  // up" pipeline preview, not a task to act on — the gate decides when it opens, not this
  // department, so there's nothing here for TaskTable to offer a Start/Complete button for.
  | "future_step";

// Field -> human label/note-field, shared by procurement items and the glass PO tracker (which
// reuse the exact same stage names) — see the fixed stage arrays built inline in the project
// detail page, which this mirrors rather than reads from (that page's arrays carry planned-date
// wiring specific to its own render loop, not reusable here).
const STAGE_LABEL: Record<string, string> = {
  requirementCreatedAt: "Requirement created",
  requirementCrossCheckAt: "Requirement cross check with cutting list",
  quoteCreatedAt: "Quote created",
  paymentSettledAt: "Payment done",
  orderConfirmedAt: "Order confirmed",
  materialDespatchAt: "Material despatch",
  arrivedForPowderCoatingAt: "Arrived for powder coating",
  actualArrivalDate: "Actual arrival",
  qcCheckedAt: "QC checked",
};
const STAGE_NOTE_FIELD: Record<string, string> = {
  requirementCreatedAt: "requirementNote",
  requirementCrossCheckAt: "requirementCrossCheckNote",
  quoteCreatedAt: "quoteNote",
  paymentSettledAt: "paymentNote",
  orderConfirmedAt: "orderNote",
  materialDespatchAt: "materialDespatchNote",
  arrivedForPowderCoatingAt: "arrivedForPowderCoatingNote",
  actualArrivalDate: "arrivalNote",
  qcCheckedAt: "qcNote",
};

/** How a blocked project reads, same wording as /projects' own badge: a hard stop in Phase 1, a
 *  temporary one after it. */
export type ProjectBlockedLabel = "Blocked" | "Temporarily blocked";

export interface UnifiedTask {
  id: string;
  kind: TaskKind;
  // "service" for kind === "service_item" — a Service has no phase concept at all, this is
  // just the least-bad fit for a field every other kind already needs. "general" is the same
  // idea for kind === "common_task" — it isn't about any project, so none of the other three
  // phases apply either.
  phase: "phase_1" | "phase_2" | "phase_3" | "service" | "general";
  taskLabel: string;
  subTaskLabel: string | null;
  // The project this task belongs to — or, for kind === "service_item", the Service instead
  // (id/name/client all still make sense there, a Service has its own client the same way a
  // Project does; TaskTable branches on kind to link to /services/ instead of /projects/).
  project: { id: string; name: string; client: { name: string } };
  // Set when the task's project is blocked, even if this particular task isn't — filled in for a
  // whole list at once by withProjectBlockedLabels. Absent otherwise.
  projectBlockedLabel?: ProjectBlockedLabel;
  department: Department;
  secondaryDepartment: Department | null;
  status: StepStatus;
  plannedDate: string | null;
  actualDate: string | null;
  overrun: boolean;
  qcPassed: boolean | null;
  notes: string | null;
  blockedReason: BlockedReason | null;
  blockedNote: string | null;
  gateBlockedBy: string[] | null;
  // Whether this row's completion needs a Pass/Fail pair instead of one "Mark complete" button.
  isPassFail: boolean;
  // kind === "work_task" only — its Additional works block is flagged as an escalation (see
  // WorkBlock.isEscalation); the task tables show an "Escalation" badge for it. Absent elsewhere.
  isEscalation?: boolean;
  // An "Order confirmed" procurement_stage/glass_po_stage row only — completing it offers the
  // purchase details form first (see TaskTable's completeSimple). Absent everywhere else.
  purchase?: PurchaseDetailsContext;
  // Enough for the client to PATCH the right endpoint with the right body — see /my-tasks'
  // TaskTable, which branches on `kind` to decide which of these fields it actually needs.
  refId: string;
  dateField: string | null;
  noteField: string | null;
  stepCode: string | null;
  // kind === "action_item" only — which of the 3 action-item tables (and so which API route)
  // this row's refId belongs to. Null for every other kind.
  actionItemSource: "procurement" | "glass" | "phase_step" | null;
  // 3C1's phase_step row, and its own kind === "contractor_selection" row (see
  // MANUAL_CONTRACTOR_STEP_CODES) — null/false for every other row. contractorPlannedDate is the
  // Section item's own Requirement created date: once that material requirement is known, a
  // contractor should already be lined up, so it's usually already in the past by the time 3C1
  // itself even exists (see maybeEarlyUnlockPhase3 in step-actions.ts) — contractorOverdue reads
  // true immediately in that case. While contractorId is still unset, buildPhaseStepTasks emits a
  // *separate* contractor_selection task alongside the phase_step one — its own plannedDate/
  // overrun are this contractorPlannedDate/contractorOverdue pair, so it sorts and displays as due
  // on its own schedule rather than borrowing 3C1's. TaskTable PATCHes
  // /api/phase-steps/[id]/contractor (refId, same as the phase_step row's) to set contractorId.
  contractorId: string | null;
  contractorName: string | null;
  contractorPlannedDate: string | null;
  contractorOverdue: boolean;
  // kind === "planned_date_edit" only (see buildPlannedDateEditTasks) — the step's own current
  // (possibly partial — a start with no end yet, say) manual Planned start/end, seeding the
  // draft form; null/unused on every other kind. Saved via /api/phase-steps/[id]/planned-dates,
  // not the admin-only /dates route this row's own viewer wasn't granted access to.
  manualPlannedStartDate: string | null;
  manualPlannedEndDate: string | null;
  // kind === "review_completed" only (see task-reviews.ts) — which department actually did the
  // work being reviewed, so /my-tasks can offer a "filter by department" dropdown on Operations
  // Manager's own review queue. `department` on a review row is always operations_manager (the
  // assignee), so this is the only place that department lives. Null on every other kind.
  completedByDepartment: Department | null;
}

/** Flags every task belonging to a currently blocked project (see projectBlockedLabel). A project
 *  somehow blocked with no blocked step to point at gets the harder wording, same as dashboard.ts.
 *  Service and common tasks have no project, so they never match. */
export async function withProjectBlockedLabels(tasks: UnifiedTask[]): Promise<UnifiedTask[]> {
  const ids = [...new Set(tasks.filter((t) => t.phase !== "service" && t.project.id).map((t) => t.project.id))];
  if (ids.length === 0) return tasks;

  const blocked = await prisma.project.findMany({
    where: { id: { in: ids }, overallStatus: "blocked" },
    select: { id: true, phaseSteps: { select: { stepCode: true, status: true, phase: true } } },
  });
  const labels = new Map<string, ProjectBlockedLabel>(
    blocked.map((p) => {
      const step = getProjectBlockedStep(p.phaseSteps);
      return [p.id, step && step.phase !== "phase_1" ? "Temporarily blocked" : "Blocked"];
    })
  );
  return tasks.map((t) => {
    const label = labels.get(t.project.id);
    return label ? { ...t, projectBlockedLabel: label } : t;
  });
}

/** Builds one procurement-stage or glass-PO-stage task row — same shape either way, just a
 *  different id prefix/refId source, so both call sites below share this instead of repeating
 *  the same object literal. */
function buildStageTask(args: {
  kind: "procurement_stage" | "glass_po_stage";
  phase: "phase_2" | "phase_3";
  refId: string;
  itemLabel: string; // "Hardware" / "Section" / "Glass PO"
  stage: StageSpec<Record<string, unknown>>;
  plannedDate: Date | null;
  actualDate: null; // always null — only ever built for the *next unfilled* stage
  project: { id: string; name: string; client: { name: string } };
  /** The order's already-recorded purchase details — only used when `stage` is Order confirmed. */
  purchaseDetails: Parameters<typeof toPurchaseDetailData>[0][];
}): UnifiedTask {
  const fieldName = String(args.stage.field);
  return {
    ...(fieldName === "orderConfirmedAt"
      ? { purchase: { label: args.itemLabel, items: args.purchaseDetails.map(toPurchaseDetailData) } }
      : {}),
    id: `${args.kind}:${args.refId}:${fieldName}`,
    kind: args.kind,
    phase: args.phase,
    taskLabel: STAGE_LABEL[fieldName] ?? fieldName,
    subTaskLabel: args.itemLabel,
    project: args.project,
    department: args.stage.department,
    secondaryDepartment: args.stage.secondaryDepartment ?? null,
    status: "not_started",
    plannedDate: args.plannedDate ? args.plannedDate.toISOString() : null,
    actualDate: null,
    overrun: isProcurementStageOverrun(args.plannedDate, null),
    qcPassed: null,
    notes: null,
    blockedReason: null,
    blockedNote: null,
    gateBlockedBy: null,
    isPassFail: fieldName === "qcCheckedAt",
    refId: args.refId,
    dateField: fieldName,
    noteField: STAGE_NOTE_FIELD[fieldName] ?? null,
    stepCode: null,
    actionItemSource: null,
    contractorId: null,
    contractorName: null,
    contractorPlannedDate: null,
    contractorOverdue: false,
    manualPlannedStartDate: null,
    manualPlannedEndDate: null,
    completedByDepartment: null,
  };
}

/** The Action plan row that appears once an item/glass-PO fails QC and hasn't recorded one yet —
 *  same shape as a fixed stage, just not part of the normal 6/8-stage chain (see page.tsx's own
 *  dynamic "actionPlan" entry, added to its stages array only when qcPassed === false). */
function buildActionPlanTask(args: {
  kind: "procurement_stage" | "glass_po_stage";
  phase: "phase_2" | "phase_3";
  refId: string;
  itemLabel: string;
  qcCheckedAt: Date;
  project: { id: string; name: string; client: { name: string } };
}): UnifiedTask {
  const plannedDate = computeExpectedActionPlanDate(args.qcCheckedAt);
  return {
    id: `${args.kind}:${args.refId}:actionPlanAt`,
    kind: args.kind,
    phase: args.phase,
    taskLabel: "Action plan",
    subTaskLabel: args.itemLabel,
    project: args.project,
    department: "purchase",
    secondaryDepartment: null,
    status: "not_started",
    plannedDate: plannedDate.toISOString(),
    actualDate: null,
    overrun: isProcurementStageOverrun(plannedDate, null),
    qcPassed: null,
    notes: null,
    blockedReason: null,
    blockedNote: null,
    gateBlockedBy: null,
    isPassFail: false,
    refId: args.refId,
    dateField: "actionPlanAt",
    noteField: "actionPlanNote",
    stepCode: null,
    actionItemSource: null,
    contractorId: null,
    contractorName: null,
    contractorPlannedDate: null,
    contractorOverdue: false,
    manualPlannedStartDate: null,
    manualPlannedEndDate: null,
    completedByDepartment: null,
  };
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

async function buildPhaseStepTasks(department: Department | null): Promise<UnifiedTask[]> {
  const steps = await prisma.phaseStep.findMany({
    where: {
      status: { not: "completed" },
      // 2A/2D1/2F are derived from procurement_items — never independently actionable, and
      // their own sub-parts already surface as procurement_stage rows below. 3A/3B are the same
      // idea for the glass PO tracker. Showing both would just duplicate the same work twice.
      stepCode: { notIn: [...DERIVED_STEP_CODES, "3A", "3B"] },
      ...(department ? { OR: [{ owningDepartment: department }, { secondaryDepartment: department }] } : {}),
    },
    include: {
      project: { select: { id: true, name: true, client: { select: { name: true } } } },
      contractor: { select: { id: true, name: true } },
    },
  });

  const tasks: UnifiedTask[] = [];
  for (const step of steps) {
    let gateBlockedBy: string[] | null = null;
    if (step.status === "not_started" || step.status === "in_progress") {
      const gate = await checkDependencyGate(step.id);
      // Names ("Site measurement & drawing"), not codes ("3C1") — this only ever feeds the
      // "Waiting on: …" hint on TaskTable, which is meant to read as prose.
      gateBlockedBy = gate.allowed ? [] : gate.blockedByLabels;
    }
    // A not_started step still waiting on an incomplete dependency isn't real work for this
    // department *yet* — it can't be started or completed until that gate clears, so it isn't
    // a task to act on today. Once it's actually reachable (gate clears, so it auto-starts —
    // see autoStartStep in step-actions.ts) or someone reports it blocked, it shows up same as
    // any other task. Same "don't show what isn't actionable yet" principle as procurement's
    // firstUnfilledStage, just enforced here instead of structurally.
    if (step.status === "not_started" && gateBlockedBy && gateBlockedBy.length > 0) {
      continue;
    }

    let contractorPlannedDate: Date | null = null;
    if (MANUAL_CONTRACTOR_STEP_CODES.has(step.stepCode)) {
      const s = await getRequirementCreatedStatus(step.projectId);
      contractorPlannedDate = s.items.find((i) => i.itemType === "section")?.requirementCreatedAt ?? null;

      // Selecting the contractor is due on a different schedule than the framework step itself
      // (see the doc comment on UnifiedTask.contractorPlannedDate) — surfaced as its own task row
      // rather than folded into 3C1's, so it sorts/reads by its own due date instead of 3C1's.
      // Only while contractorId is still unset: once it's picked, there's nothing left to do here.
      if (!step.contractorId) {
        tasks.push({
          id: `contractor_selection:${step.id}`,
          kind: "contractor_selection",
          phase: step.phase,
          taskLabel: "Select contractor",
          subTaskLabel: step.stepName,
          project: step.project,
          department: step.owningDepartment,
          secondaryDepartment: step.secondaryDepartment,
          status: "not_started",
          plannedDate: contractorPlannedDate?.toISOString() ?? null,
          actualDate: null,
          overrun: isContractorSelectionOverdue(contractorPlannedDate, step.contractorId),
          qcPassed: null,
          notes: null,
          blockedReason: null,
          blockedNote: null,
          gateBlockedBy: null,
          isPassFail: false,
          refId: step.id,
          dateField: null,
          noteField: null,
          stepCode: step.stepCode,
          actionItemSource: null,
          contractorId: step.contractorId,
          contractorName: null,
          contractorPlannedDate: contractorPlannedDate?.toISOString() ?? null,
          contractorOverdue: isContractorSelectionOverdue(contractorPlannedDate, step.contractorId),
          manualPlannedStartDate: null,
          manualPlannedEndDate: null,
          completedByDepartment: null,
        });
      }
    }

    tasks.push({
      id: `phase_step:${step.id}`,
      kind: "phase_step",
      phase: step.phase,
      // No stepCode prefix here — the UI (TaskTable) already renders task.stepCode as its own
      // badge next to this label; including it in both produced a visible "1D 1D Revised..." duplication.
      taskLabel: step.stepName,
      subTaskLabel: null,
      project: step.project,
      department: step.owningDepartment,
      secondaryDepartment: step.secondaryDepartment,
      status: step.status,
      plannedDate: step.plannedEndDate?.toISOString() ?? null,
      actualDate: step.actualEndDate?.toISOString() ?? null,
      overrun: isStepOverrun(step.plannedEndDate, step.status),
      qcPassed: step.qcPassed,
      notes: step.notes,
      blockedReason: step.blockedReason,
      blockedNote: step.blockedNote,
      gateBlockedBy,
      isPassFail: step.stepCode === "3E",
      refId: step.id,
      dateField: null,
      noteField: null,
      stepCode: step.stepCode,
      actionItemSource: null,
      contractorId: step.contractorId,
      contractorName: step.contractor?.name ?? null,
      contractorPlannedDate: contractorPlannedDate?.toISOString() ?? null,
      contractorOverdue: isContractorSelectionOverdue(contractorPlannedDate, step.contractorId),
      manualPlannedStartDate: null,
      manualPlannedEndDate: null,
      completedByDepartment: null,
    });
  }
  return tasks;
}

/**
 * The flip side of buildPhaseStepTasks' own `continue` above — every not_started step still
 * gated behind an earlier, unfinished dependency, surfaced as a read-only "coming up" preview
 * instead of being silently invisible. Nothing here is actionable (no Start/Complete, no date
 * fields) since the gate itself decides when it opens, not this department — see TaskKind's own
 * "future_step" doc comment. A separate query/loop from buildPhaseStepTasks rather than a shared
 * one, since the two want opposite halves of the same not_started-and-gated condition; `overrun`
 * is always false here on purpose — a gated step's planned date slipping into the past isn't
 * this department's fault to flag, since they can't act on it either way until it clears.
 */
async function buildFutureStepTasks(department: Department | null): Promise<UnifiedTask[]> {
  const steps = await prisma.phaseStep.findMany({
    where: {
      status: "not_started",
      // Same exclusion as buildPhaseStepTasks, for the same reason — these are never
      // independently actionable even once reachable.
      stepCode: { notIn: [...DERIVED_STEP_CODES, "3A", "3B"] },
      ...(department ? { OR: [{ owningDepartment: department }, { secondaryDepartment: department }] } : {}),
    },
    include: {
      project: { select: { id: true, name: true, client: { select: { name: true } } } },
    },
  });

  const tasks: UnifiedTask[] = [];
  for (const step of steps) {
    const gate = await checkDependencyGate(step.id);
    if (gate.allowed) continue;

    tasks.push({
      id: `future_step:${step.id}`,
      kind: "future_step",
      phase: step.phase,
      taskLabel: step.stepName,
      subTaskLabel: null,
      project: step.project,
      department: step.owningDepartment,
      secondaryDepartment: step.secondaryDepartment,
      status: step.status,
      plannedDate: step.plannedEndDate?.toISOString() ?? null,
      actualDate: null,
      overrun: false,
      qcPassed: null,
      notes: null,
      blockedReason: null,
      blockedNote: null,
      gateBlockedBy: gate.blockedByLabels,
      isPassFail: false,
      refId: step.id,
      dateField: null,
      noteField: null,
      stepCode: step.stepCode,
      actionItemSource: null,
      contractorId: null,
      contractorName: null,
      contractorPlannedDate: null,
      contractorOverdue: false,
      manualPlannedStartDate: null,
      manualPlannedEndDate: null,
      completedByDepartment: null,
    });
  }
  return tasks;
}

/**
 * Every department's own not-yet-reachable pipeline — /my-tasks' own "Coming up" section (see
 * buildFutureStepTasks). Sorted by planned date, same "earliest first, nulls last" convention as
 * getUnifiedMyTasks, though a future step without one yet should be rare in practice — planned
 * dates are usually computed for the whole roadmap up front, at project creation.
 */
export async function getFutureWorkTasks(department: Department | null): Promise<UnifiedTask[]> {
  const tasks = await withProjectBlockedLabels(await buildFutureStepTasks(department));
  return tasks.sort((a, b) => {
    if (a.plannedDate === null && b.plannedDate === null) return 0;
    if (a.plannedDate === null) return 1;
    if (b.plannedDate === null) return -1;
    return a.plannedDate.localeCompare(b.plannedDate);
  });
}

/**
 * A MANUAL_PLANNED_DATE_STEP_CODES step (3C1/3E — 3C2 is computed from the Installation planned
 * window instead, see step-actions.ts) an admin has delegated to one department (see
 * plannedDateEditDepartment) shows up here as its own task for that department — separate from
 * the step's own phase_step row above, which stays gated by owningDepartment/secondaryDepartment
 * as always; delegating *who may plan the dates* doesn't hand over the rest of the step
 * (Start/Complete etc.) too. Deliberately its own query rather than folded into
 * buildPhaseStepTasks' loop: that loop skips a not_started step still behind an unmet dependency
 * gate — real work nobody can act on yet — but planning ahead is exactly the point of delegating
 * this, so a still-gated 3E should show up here even before 3B/3C2 finish. Disappears once the
 * dates are filled in and locked, same as contractor_selection vanishing once a contractor's
 * picked — see the lock check below, mirroring TaskCard.tsx's own plannedDatesLocked.
 */
async function buildPlannedDateEditTasks(department: Department | null): Promise<UnifiedTask[]> {
  const steps = await prisma.phaseStep.findMany({
    where: {
      status: { not: "completed" },
      stepCode: { in: [...MANUAL_PLANNED_DATE_STEP_CODES] },
      plannedDateEditDepartment: department ? department : { not: null },
    },
    include: { project: { select: { id: true, name: true, client: { select: { name: true } } } } },
  });

  const tasks: UnifiedTask[] = [];
  for (const step of steps) {
    const locked = MANUAL_PLANNED_END_ONLY_STEP_CODES.has(step.stepCode)
      ? !!step.plannedEndDate
      : !!step.plannedStartDate && !!step.plannedEndDate;
    if (locked) continue;

    tasks.push({
      id: `planned_date_edit:${step.id}`,
      kind: "planned_date_edit",
      phase: step.phase,
      taskLabel: "Set planned dates",
      subTaskLabel: step.stepName,
      project: step.project,
      department: step.plannedDateEditDepartment!,
      secondaryDepartment: null,
      status: "not_started",
      plannedDate: null,
      actualDate: null,
      overrun: false,
      qcPassed: null,
      notes: null,
      blockedReason: null,
      blockedNote: null,
      gateBlockedBy: null,
      isPassFail: false,
      refId: step.id,
      dateField: null,
      noteField: null,
      stepCode: step.stepCode,
      actionItemSource: null,
      contractorId: null,
      contractorName: null,
      contractorPlannedDate: null,
      contractorOverdue: false,
      manualPlannedStartDate: step.plannedStartDate?.toISOString() ?? null,
      manualPlannedEndDate: step.plannedEndDate?.toISOString() ?? null,
      completedByDepartment: null,
    });
  }
  return tasks;
}

async function buildProcurementStageTasks(department: Department | null): Promise<UnifiedTask[]> {
  const items = await prisma.procurementItem.findMany({
    where: {
      project: { currentPhase: { not: "phase_1" } }, // day-one rows exist before anyone can act on them — see getProjectActiveDepartments
    },
    include: {
      project: { select: { id: true, name: true, client: { select: { name: true } }, phaseSteps: { where: { stepCode: "1D" }, select: { plannedEndDate: true, actualEndDate: true, delayCategory: true } } } },
      purchaseDetails: { orderBy: PURCHASE_DETAILS_ORDER },
    },
  });

  const itemsByProject = new Map<string, typeof items>();
  for (const item of items) {
    const list = itemsByProject.get(item.projectId) ?? [];
    list.push(item);
    itemsByProject.set(item.projectId, list);
  }

  const tasks: UnifiedTask[] = [];
  for (const [, projectItems] of itemsByProject) {
    const oneD = projectItems[0]?.project.phaseSteps[0];
    const phase2PlanAnchor = oneD
      ? computePhase2PlanAnchor(oneD.plannedEndDate, oneD.actualEndDate, oneD.delayCategory)
      : null;
    const sectionItem = projectItems.find((i) => i.itemType === "section");
    const sectionQCPlanned = sectionItem
      ? computeSectionQCPlanned(sectionItem, phase2PlanAnchor)
      : null;

    for (const item of projectItems) {
      const stage = firstUnfilledStage(item, PROCUREMENT_STAGES[item.itemType]);
      const project = { id: item.project.id, name: item.project.name, client: item.project.client };
      const itemLabel = capitalize(item.itemType);

      if (stage) {
        if (department && stage.department !== department && stage.secondaryDepartment !== department) continue;
        const planned = computeAllProcurementPlannedDates(item, phase2PlanAnchor, sectionQCPlanned);
        const plannedByField: Record<string, Date | null> = {
          requirementCreatedAt: planned.requirement,
          requirementCrossCheckAt: planned.requirementCrossCheck,
          quoteCreatedAt: planned.quote,
          paymentSettledAt: planned.payment,
          orderConfirmedAt: planned.order,
          materialDespatchAt: planned.materialDespatch,
          arrivedForPowderCoatingAt: planned.arrivedForPowderCoating,
          actualArrivalDate: planned.arrival,
          qcCheckedAt: planned.qc,
        };
        tasks.push(
          buildStageTask({
            kind: "procurement_stage",
            phase: "phase_2",
            refId: item.id,
            itemLabel,
            stage: stage as StageSpec<Record<string, unknown>>,
            plannedDate: plannedByField[String(stage.field)] ?? null,
            actualDate: null,
            project,
            purchaseDetails: item.purchaseDetails,
          })
        );
      } else if (item.qcPassed === false && !item.actionPlanAt && item.qcCheckedAt) {
        if (department && department !== "purchase") continue;
        tasks.push(
          buildActionPlanTask({
            kind: "procurement_stage",
            phase: "phase_2",
            refId: item.id,
            itemLabel,
            qcCheckedAt: item.qcCheckedAt,
            project,
          })
        );
      }
    }
  }
  return tasks;
}

// Glass PO's own full stage sequence, including Actual arrival + QC checked — deliberately
// separate from GLASS_PO_STAGES in project-filters.ts (which only carries the first 4, enough
// for the "currently with" filter's own needs) rather than widening that shared list and risking
// its existing behavior/tests. See page.tsx's own glassStages array, which this mirrors.
// Exported for the department-KPI lib (department-kpi.ts), which scores each of these stages'
// completion against its planned date the same way this file surfaces the next one as a task.
export const GLASS_PO_FULL_STAGES: StageSpec<Record<string, unknown>>[] = [
  { field: "requirementCreatedAt", department: "design_engineer" },
  { field: "quoteCreatedAt", department: "purchase" },
  { field: "paymentSettledAt", department: "accounts", secondaryDepartment: "purchase" },
  { field: "orderConfirmedAt", department: "purchase" },
  { field: "actualArrivalDate", department: "purchase" },
  { field: "qcCheckedAt", department: "purchase" },
];

async function buildGlassPOStageTasks(department: Department | null): Promise<UnifiedTask[]> {
  const rows = await prisma.glassPurchaseOrder.findMany({
    include: {
      project: { select: { id: true, name: true, client: { select: { name: true } } } },
      purchaseDetails: { orderBy: PURCHASE_DETAILS_ORDER },
    },
  });

  const tasks: UnifiedTask[] = [];
  for (const po of rows) {
    const stage = firstUnfilledStage(po as unknown as Record<string, unknown>, GLASS_PO_FULL_STAGES);
    const project = { id: po.project.id, name: po.project.name, client: po.project.client };

    if (stage) {
      if (department && stage.department !== department && stage.secondaryDepartment !== department) continue;
      const plannedByField: Record<string, Date | null> = {
        requirementCreatedAt: po.requirementPlannedDate,
        quoteCreatedAt: po.quotePlannedDate,
        paymentSettledAt: po.paymentPlannedDate,
        orderConfirmedAt: po.orderPlannedDate,
        actualArrivalDate: po.arrivalPlannedDate,
        qcCheckedAt: po.qcPlannedDate,
      };
      tasks.push(
        buildStageTask({
          kind: "glass_po_stage",
          phase: "phase_3",
          refId: po.id,
          itemLabel: "Glass PO",
          stage,
          plannedDate: plannedByField[String(stage.field)] ?? null,
          actualDate: null,
          project,
          purchaseDetails: po.purchaseDetails,
        })
      );
    } else if (po.qcPassed === false && !po.actionPlanAt && po.qcCheckedAt) {
      if (department && department !== "purchase") continue;
      tasks.push(
        buildActionPlanTask({
          kind: "glass_po_stage",
          phase: "phase_3",
          refId: po.id,
          itemLabel: "Glass PO",
          qcCheckedAt: po.qcCheckedAt,
          project,
        })
      );
    }
  }
  return tasks;
}

async function buildActionItemTasks(department: Department | null): Promise<UnifiedTask[]> {
  const [procurementItems, glassItems, phaseStepItems] = await Promise.all([
    prisma.procurementActionItem.findMany({
      where: { actualDate: null, ...(department ? { department } : {}) },
      include: {
        procurementItem: {
          select: { itemType: true, project: { select: { id: true, name: true, client: { select: { name: true } } } } },
        },
      },
    }),
    prisma.glassActionItem.findMany({
      where: { actualDate: null, ...(department ? { department } : {}) },
      include: {
        glassPurchaseOrder: { select: { project: { select: { id: true, name: true, client: { select: { name: true } } } } } },
      },
    }),
    prisma.phaseStepActionItem.findMany({
      where: { actualDate: null, ...(department ? { department } : {}) },
      include: {
        phaseStep: {
          select: { stepCode: true, project: { select: { id: true, name: true, client: { select: { name: true } } } } },
        },
      },
    }),
  ]);

  const tasks: UnifiedTask[] = [];

  for (const a of procurementItems) {
    tasks.push({
      id: `action_item:procurement:${a.id}`,
      kind: "action_item",
      phase: "phase_2",
      taskLabel: a.taskLabel,
      subTaskLabel: `${capitalize(a.procurementItem.itemType)} — action plan`,
      project: a.procurementItem.project,
      department: a.department,
      secondaryDepartment: null,
      status: "not_started",
      plannedDate: a.plannedDate.toISOString(),
      actualDate: null,
      overrun: isProcurementStageOverrun(a.plannedDate, null),
      qcPassed: a.qcPassed,
      notes: a.note,
      blockedReason: null,
      blockedNote: null,
      gateBlockedBy: null,
      isPassFail: a.isPassFail,
      refId: a.id,
      dateField: "actualDate",
      noteField: "note",
      stepCode: null,
      actionItemSource: "procurement",
      contractorId: null,
      contractorName: null,
      contractorPlannedDate: null,
      contractorOverdue: false,
      manualPlannedStartDate: null,
      manualPlannedEndDate: null,
      completedByDepartment: null,
    });
  }

  for (const a of glassItems) {
    tasks.push({
      id: `action_item:glass:${a.id}`,
      kind: "action_item",
      phase: "phase_3",
      taskLabel: a.taskLabel,
      subTaskLabel: "Glass PO — action plan",
      project: a.glassPurchaseOrder.project,
      department: a.department,
      secondaryDepartment: null,
      status: "not_started",
      plannedDate: a.plannedDate.toISOString(),
      actualDate: null,
      overrun: isProcurementStageOverrun(a.plannedDate, null),
      qcPassed: a.qcPassed,
      notes: a.note,
      blockedReason: null,
      blockedNote: null,
      gateBlockedBy: null,
      isPassFail: a.isPassFail,
      refId: a.id,
      dateField: "actualDate",
      noteField: "note",
      stepCode: null,
      actionItemSource: "glass",
      contractorId: null,
      contractorName: null,
      contractorPlannedDate: null,
      contractorOverdue: false,
      manualPlannedStartDate: null,
      manualPlannedEndDate: null,
      completedByDepartment: null,
    });
  }

  for (const a of phaseStepItems) {
    tasks.push({
      id: `action_item:phase_step:${a.id}`,
      kind: "action_item",
      phase: "phase_3", // only ever created under 3E in practice
      taskLabel: a.taskLabel,
      subTaskLabel: `${a.phaseStep.stepCode} — action plan`,
      project: a.phaseStep.project,
      department: a.department,
      secondaryDepartment: null,
      status: "not_started",
      plannedDate: a.plannedDate.toISOString(),
      actualDate: null,
      overrun: isProcurementStageOverrun(a.plannedDate, null),
      qcPassed: a.qcPassed,
      notes: a.note,
      blockedReason: null,
      blockedNote: null,
      gateBlockedBy: null,
      isPassFail: a.isPassFail,
      refId: a.id,
      dateField: "actualDate",
      noteField: "note",
      stepCode: null,
      actionItemSource: "phase_step",
      contractorId: null,
      contractorName: null,
      contractorPlannedDate: null,
      contractorOverdue: false,
      manualPlannedStartDate: null,
      manualPlannedEndDate: null,
      completedByDepartment: null,
    });
  }

  return tasks;
}

/**
 * A service's own flat work-item list (see ServiceItem/ServiceTracker.tsx) — structurally the
 * same "one date field + one note field, optional pass/fail" shape as the 3 action-item tables
 * above, just scoped to a Service instead of a Project. Deliberately does *not* skip items under
 * a service that's been marked completed (see getServiceStatus's "never inferred from items"
 * rule): completing a service is an explicit status flip, not a statement that every row is done,
 * and in practice rows keep being added to — or were left open on — a completed service (its
 * customer-review row, a follow-up visit). Hiding those made the Service work tab read empty
 * while a department still owed real, overdue work; same reason Additional works rows and
 * follow-ups on a completed Project still show up. A row nobody needs any more is dropped by
 * deleting it or filling in its date from the service's own page.
 */
async function buildServiceItemTasks(department: Department | null): Promise<UnifiedTask[]> {
  const items = await prisma.serviceItem.findMany({
    where: {
      actualDate: null,
      ...(department ? { department } : {}),
    },
    include: { service: { select: { id: true, title: true, client: { select: { name: true } } } } },
  });

  return items.map((item) => ({
    id: `service_item:${item.id}`,
    kind: "service_item" as const,
    phase: "service" as const,
    taskLabel: item.taskLabel,
    subTaskLabel: null,
    project: { id: item.service.id, name: item.service.title, client: item.service.client },
    department: item.department,
    secondaryDepartment: null,
    status: "not_started" as const,
    plannedDate: item.plannedDate.toISOString(),
    actualDate: null,
    overrun: isProcurementStageOverrun(item.plannedDate, null),
    qcPassed: item.qcPassed,
    notes: item.note,
    blockedReason: null,
    blockedNote: null,
    gateBlockedBy: null,
    isPassFail: item.isPassFail,
    refId: item.id,
    dateField: "actualDate",
    noteField: "note",
    stepCode: null,
    actionItemSource: null,
    contractorId: null,
    contractorName: null,
    contractorPlannedDate: null,
    contractorOverdue: false,
    manualPlannedStartDate: null,
    manualPlannedEndDate: null,
    completedByDepartment: null,
  }));
}

/**
 * A project's own "Additional works" rows (see WorkBlock/WorkTask) still open — same
 * "actualDate null" cutoff as buildServiceItemTasks, just with no completed-parent check to
 * mirror (a WorkBlock has no completed concept of its own; it just accumulates rows for as long
 * as the project needs extra work tracked outside the normal phase pipeline). `phase` reuses the
 * project's own current phase rather than a fixed value — unlike action items, which are always
 * attached to a specific phase's own follow-up work, a work task can be added at any point in a
 * project's life, so there's no single phase that's always right; the project's own currentPhase
 * is the closest honest answer (falling back to phase_3 once the project's completed, since the
 * union has no "completed" of its own — see isServiceTask's phase === "service" check elsewhere,
 * this just needs *a* phase_1/2/3 value to classify as a Projects-not-Services row).
 */
async function buildWorkTaskTasks(department: Department | null): Promise<UnifiedTask[]> {
  const tasks = await prisma.workTask.findMany({
    where: {
      actualDate: null,
      ...(department ? { department } : {}),
    },
    include: {
      workBlock: {
        select: {
          label: true,
          isEscalation: true,
          linkedStageLabel: true,
          ...WORK_BLOCK_LINK_INCLUDE,
          project: { select: { id: true, name: true, currentPhase: true, client: { select: { name: true } } } },
        },
      },
    },
  });

  return tasks.map((task) => {
    // What the block is linked to travels with its rows, same idea as a follow-up's card label —
    // "Section escalation · Section · Arrived for powder coating".
    const linkLabel = workBlockLinkLabel(task.workBlock);
    return {
      id: `work_task:${task.id}`,
      kind: "work_task" as const,
      phase: task.workBlock.project.currentPhase === "completed" ? "phase_3" : task.workBlock.project.currentPhase,
      taskLabel: task.taskLabel,
      subTaskLabel: linkLabel ? `${task.workBlock.label} · ${linkLabel}` : task.workBlock.label,
      isEscalation: task.workBlock.isEscalation,
      project: task.workBlock.project,
      department: task.department,
      secondaryDepartment: null,
      status: "not_started" as const,
      plannedDate: task.plannedDate?.toISOString() ?? null,
      actualDate: null,
      overrun: isProcurementStageOverrun(task.plannedDate, null),
      qcPassed: task.qcPassed,
      notes: task.note,
      blockedReason: null,
      blockedNote: null,
      gateBlockedBy: null,
      isPassFail: task.isPassFail,
      refId: task.id,
      dateField: "actualDate",
      noteField: "note",
      stepCode: null,
      actionItemSource: null,
      contractorId: null,
      contractorName: null,
      contractorPlannedDate: null,
      contractorOverdue: false,
      manualPlannedStartDate: null,
      manualPlannedEndDate: null,
      completedByDepartment: null,
    };
  });
}

/**
 * Open follow-ups (see FollowUpTask) as tasks. They reach the department they were assigned to
 * exactly like an Additional works row does — a follow-up nobody can see from /my-tasks is a
 * note that never gets chased. The card it hangs off becomes the row's sub-label, so it says
 * what it is about without the project page open.
 */
async function buildFollowUpTasks(department: Department | null): Promise<UnifiedTask[]> {
  const rows = await prisma.followUpTask.findMany({
    where: {
      actualDate: null,
      ...(department ? { department } : {}),
    },
    include: {
      project: { select: { id: true, name: true, currentPhase: true, client: { select: { name: true } } } },
      phaseStep: { select: { stepCode: true, stepName: true } },
      procurementItem: { select: { itemType: true } },
    },
  });

  return rows.map((row) => {
    const cardLabel = row.phaseStep
      ? `${row.phaseStep.stepCode} ${row.phaseStep.stepName}`
      : row.procurementItem
        ? `${capitalize(row.procurementItem.itemType)} procurement`
        : "Glass PO";
    // The row it is about travels with it, so the task list can say "Section procurement ·
    // Requirement created" instead of leaving the reader to open the project to find out.
    const anchorLabel = row.stageLabel ? `${cardLabel} · ${row.stageLabel}` : cardLabel;
    return {
      id: `follow_up:${row.id}`,
      kind: "follow_up" as const,
      phase: row.project.currentPhase === "completed" ? "phase_3" : row.project.currentPhase,
      taskLabel: row.taskLabel,
      subTaskLabel: `Follow-up · ${anchorLabel}`,
      project: row.project,
      department: row.department,
      secondaryDepartment: null,
      status: "not_started" as const,
      plannedDate: row.plannedDate.toISOString(),
      actualDate: null,
      overrun: isProcurementStageOverrun(row.plannedDate, null),
      qcPassed: null,
      notes: row.note,
      blockedReason: null,
      blockedNote: null,
      gateBlockedBy: null,
      isPassFail: false,
      refId: row.id,
      dateField: "actualDate",
      noteField: "note",
      stepCode: null,
      actionItemSource: null,
      contractorId: null,
      contractorName: null,
      contractorPlannedDate: null,
      contractorOverdue: false,
      manualPlannedStartDate: null,
      manualPlannedEndDate: null,
      completedByDepartment: null,
    };
  });
}

/**
 * Open CommonTask rows (see schema.prisma) as tasks — day-to-day/recurring admin chores raised
 * by an admin editor, with no project of their own. `project` is given a placeholder rather than
 * made optional, same as every other field on UnifiedTask that only some kinds need — its empty
 * id (rather than isAdmin alone) is what TaskTable checks before rendering a "view project" link,
 * since there's nowhere for one to go. The client-name slot is repurposed to carry the task's own
 * recurrence label (see RECURRENCE_LABELS) instead of sitting blank.
 *
 * noteField points at lastCompletionNote, not note — CommonTask.note is the task's own standing
 * description (set once, admin-editable), and completing it from here must never overwrite that
 * with whatever the completer happened to type. `notes` below still surfaces the standing note,
 * same as every other kind's `notes` field does, just read from a different column than what the
 * completion form writes to.
 */
async function buildCommonTaskTasks(department: Department | null): Promise<UnifiedTask[]> {
  const rows = await prisma.commonTask.findMany({
    where: {
      deletedAt: null,
      actualDate: null,
      ...(department ? { department } : {}),
    },
  });

  return rows.map((row) => ({
    id: `common_task:${row.id}`,
    kind: "common_task" as const,
    phase: "general" as const,
    taskLabel: row.taskLabel,
    subTaskLabel: null,
    project: { id: "", name: "Common task", client: { name: RECURRENCE_LABELS[row.recurrence] } },
    department: row.department,
    secondaryDepartment: null,
    status: "not_started" as const,
    plannedDate: row.plannedDate.toISOString(),
    actualDate: null,
    overrun: isProcurementStageOverrun(row.plannedDate, null),
    qcPassed: null,
    notes: row.note,
    blockedReason: null,
    blockedNote: null,
    gateBlockedBy: null,
    isPassFail: false,
    refId: row.id,
    dateField: "actualDate",
    noteField: "lastCompletionNote",
    stepCode: null,
    actionItemSource: null,
    contractorId: null,
    contractorName: null,
    contractorPlannedDate: null,
    contractorOverdue: false,
    manualPlannedStartDate: null,
    manualPlannedEndDate: null,
    completedByDepartment: null,
  }));
}

/**
 * The Phase 1/3 "customer review" cards (see PhaseReviewCard.tsx and the comment on Project in
 * schema.prisma) as open tasks — HR & Admin's only, so every other department gets none. Each
 * card's own "Planned end date" is a read-only mirror of another step's (2A for Phase 1, 3E for
 * Phase 3 — see ProjectDetailPage), reused here as-is so this sorts/shows overdue exactly the way
 * the project page's own hint already implies. Phase 1's is open to every project from day one
 * (2A's row — and so its planned date — exists from creation, same as every other day-one step);
 * Phase 3's only once the project has actually reached it for real (a 3E row exists), mirroring
 * phase3ReviewCard only rendering once editablePhase3Only/phase3Only is non-empty on that page —
 * there's nothing to review before Phase 3 is real. Disappears the same way every other "simple"
 * kind here does: once its own actual-end-date column is filled in.
 *
 * Also builds the Phase 3 "website review" task (see WebsiteReviewCard.tsx) in the same pass —
 * same Project row, same HR & Admin-only audience, so it rides along on this query rather than a
 * second round trip. Unlike the two review cards above, it needs 3E to have actually *completed*
 * (not just exist) before it can open at all: its planned date is 3E's own actual end date + 1
 * working day, so there's nothing to compute a plan from — let alone anything to ask about — until final
 * QC has genuinely happened.
 */
async function buildCustomerReviewTasks(department: Department | null): Promise<UnifiedTask[]> {
  if (department && department !== "hr_admin") return [];

  const projects = await prisma.project.findMany({
    where: {
      OR: [
        { phase1ReviewActualEndDate: null },
        { phase3ReviewActualEndDate: null, phaseSteps: { some: { stepCode: "3E" } } },
        { websiteReviewAsked: null, phaseSteps: { some: { stepCode: "3E", actualEndDate: { not: null } } } },
      ],
    },
    select: {
      id: true,
      name: true,
      client: { select: { name: true } },
      phase1ReviewActualEndDate: true,
      phase3ReviewActualEndDate: true,
      websiteReviewAsked: true,
      phaseSteps: {
        where: { stepCode: { in: ["2A", "3E"] } },
        select: { stepCode: true, plannedEndDate: true, actualEndDate: true },
      },
    },
  });

  const tasks: UnifiedTask[] = [];
  for (const project of projects) {
    const projectRef = { id: project.id, name: project.name, client: project.client };
    const twoA = project.phaseSteps.find((s) => s.stepCode === "2A");
    const threeE = project.phaseSteps.find((s) => s.stepCode === "3E");

    if (project.phase1ReviewActualEndDate === null) {
      const plannedDate = twoA?.plannedEndDate ?? null;
      tasks.push({
        id: `customer_review:${project.id}:phase1`,
        kind: "customer_review",
        phase: "phase_1",
        taskLabel: "Phase 1 customer review",
        subTaskLabel: null,
        project: projectRef,
        department: "hr_admin",
        secondaryDepartment: null,
        status: "not_started",
        plannedDate: plannedDate?.toISOString() ?? null,
        actualDate: null,
        overrun: isProcurementStageOverrun(plannedDate, null),
        qcPassed: null,
        notes: null,
        blockedReason: null,
        blockedNote: null,
        gateBlockedBy: null,
        isPassFail: false,
        refId: project.id,
        dateField: "phase1ReviewActualEndDate",
        noteField: "phase1ReviewNote",
        stepCode: null,
        actionItemSource: null,
        contractorId: null,
        contractorName: null,
        contractorPlannedDate: null,
        contractorOverdue: false,
        manualPlannedStartDate: null,
        manualPlannedEndDate: null,
        completedByDepartment: null,
      });
    }

    if (project.phase3ReviewActualEndDate === null && threeE) {
      const plannedDate = threeE.plannedEndDate ?? null;
      tasks.push({
        id: `customer_review:${project.id}:phase3`,
        kind: "customer_review",
        phase: "phase_3",
        taskLabel: "Phase 3 customer review",
        subTaskLabel: null,
        project: projectRef,
        department: "hr_admin",
        secondaryDepartment: null,
        status: "not_started",
        plannedDate: plannedDate?.toISOString() ?? null,
        actualDate: null,
        overrun: isProcurementStageOverrun(plannedDate, null),
        qcPassed: null,
        notes: null,
        blockedReason: null,
        blockedNote: null,
        gateBlockedBy: null,
        isPassFail: false,
        refId: project.id,
        dateField: "phase3ReviewActualEndDate",
        noteField: "phase3ReviewNote",
        stepCode: null,
        actionItemSource: null,
        contractorId: null,
        contractorName: null,
        contractorPlannedDate: null,
        contractorOverdue: false,
        manualPlannedStartDate: null,
        manualPlannedEndDate: null,
        completedByDepartment: null,
      });
    }

    if (project.websiteReviewAsked === null && threeE?.actualEndDate) {
      const plannedDate = addWorkingDays(threeE.actualEndDate, 1);
      tasks.push({
        id: `website_review:${project.id}`,
        kind: "website_review",
        phase: "phase_3",
        taskLabel: "Website review",
        subTaskLabel: null,
        project: projectRef,
        department: "hr_admin",
        secondaryDepartment: null,
        status: "not_started",
        plannedDate: plannedDate.toISOString(),
        actualDate: null,
        overrun: isProcurementStageOverrun(plannedDate, null),
        qcPassed: null,
        notes: null,
        blockedReason: null,
        blockedNote: null,
        gateBlockedBy: null,
        isPassFail: false,
        refId: project.id,
        dateField: "websiteReviewedAt",
        noteField: "websiteReviewNote",
        stepCode: null,
        actionItemSource: null,
        contractorId: null,
        contractorName: null,
        contractorPlannedDate: null,
        contractorOverdue: false,
        manualPlannedStartDate: null,
        manualPlannedEndDate: null,
        completedByDepartment: null,
      });
    }
  }
  return tasks;
}

/**
 * Every open task a department (or everyone, for owner_admin/HR & Admin — see /my-tasks) needs
 * to act on, across every project — not just PhaseStep rows (getMyTasks' own scope) but each
 * procurement item's and the glass PO's own *next* unfilled stage, and any custom follow-up
 * (action-item) rows still open. This is what actually matches a department's day-to-day work:
 * Purchase's real queue lives almost entirely in the granular procurement/glass-PO stages, which
 * getMyTasks never surfaced (its own 2A/2D1/2F rows are just auto-computed summaries of exactly
 * this data) — see the /my-tasks table redesign this was built for. Service work-items (a
 * separate, project-less lifecycle — see Service/ServiceItem) and a project's own Additional
 * works rows (see WorkBlock/WorkTask) are both included the same way.
 *
 * Sorted by planned date ascending, nulls last — the earliest-due (including anything already
 * overdue) always sorts first, with no separate "overdue" tier needed on top of that.
 * planned_date_edit rows jump the queue ahead of everything else regardless of date: they have
 * no due date of their own to sort by (see buildPlannedDateEditTasks), and burying a "someone
 * needs to set these dates" task under a page of already-dated work defeats its own purpose —
 * every downstream planned date on that step depends on it existing at all.
 */
export async function getUnifiedMyTasks(department: Department | null): Promise<UnifiedTask[]> {
  const [
    phaseSteps,
    plannedDateEdits,
    procurementStages,
    glassPOStages,
    actionItems,
    serviceItems,
    workTasks,
    followUps,
    commonTasks,
    customerReviews,
  ] =
    await Promise.all([
      buildPhaseStepTasks(department),
      buildPlannedDateEditTasks(department),
      buildProcurementStageTasks(department),
      buildGlassPOStageTasks(department),
      buildActionItemTasks(department),
      buildServiceItemTasks(department),
      buildWorkTaskTasks(department),
      buildFollowUpTasks(department),
      buildCommonTaskTasks(department),
      buildCustomerReviewTasks(department),
    ]);

  const all = await withProjectBlockedLabels([
    ...phaseSteps,
    ...plannedDateEdits,
    ...procurementStages,
    ...glassPOStages,
    ...actionItems,
    ...serviceItems,
    ...workTasks,
    ...followUps,
    ...commonTasks,
    ...customerReviews,
  ]);
  return all.sort((a, b) => {
    const aIsPlannedDateEdit = a.kind === "planned_date_edit";
    const bIsPlannedDateEdit = b.kind === "planned_date_edit";
    if (aIsPlannedDateEdit !== bIsPlannedDateEdit) return aIsPlannedDateEdit ? -1 : 1;
    if (a.plannedDate === null && b.plannedDate === null) return 0;
    if (a.plannedDate === null) return 1;
    if (b.plannedDate === null) return -1;
    return a.plannedDate.localeCompare(b.plannedDate);
  });
}
