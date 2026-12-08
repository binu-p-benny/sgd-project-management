"use client";

import { useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { useSyncedDraft } from "@/hooks/useSyncedDraft";
import { Spinner } from "@/components/ui/Spinner";
import { isDueToday } from "@/lib/overrun";
import { DELAY_CATEGORY_LABELS, DEPARTMENT_LABELS, ASSIGNABLE_DEPARTMENTS } from "@/lib/labels";
import { PurchaseDetailsModal, PurchaseDetailsRow } from "@/components/procurement/PurchaseDetails";
import type { PurchaseDetailChanges, PurchaseDetailsContext } from "@/lib/purchase-details";
import type { Department } from "@prisma/client";

// Matches the chart-series-1/2/3 mapping used for these item types elsewhere on the dashboard.
const ITEM_TYPE_WRAP: Record<string, string> = {
  section:
    "bg-indigo-50 text-indigo-700 ring-1 ring-inset ring-indigo-200 dark:bg-indigo-500/10 dark:text-indigo-400 dark:ring-indigo-500/25",
  hardware:
    "bg-teal-50 text-teal-700 ring-1 ring-inset ring-teal-200 dark:bg-teal-500/10 dark:text-teal-400 dark:ring-teal-500/25",
  gasket:
    "bg-amber-50 text-amber-800 ring-1 ring-inset ring-amber-200 dark:bg-amber-500/10 dark:text-amber-400 dark:ring-amber-500/25",
};

function ItemTypeIcon({ itemType, className }: { itemType: string; className?: string }) {
  const common = { viewBox: "0 0 24 24", fill: "none", strokeWidth: 1.8, className };
  if (itemType === "hardware") {
    return (
      <svg {...common}>
        <path
          d="M14.5 6.5a3.5 3.5 0 0 0-4.6 4.6L4 17v3h3l5.9-5.9a3.5 3.5 0 0 0 4.6-4.6l-2.3 2.3-2-2 2.3-2.3Z"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }
  if (itemType === "gasket") {
    return (
      <svg {...common}>
        <circle cx="12" cy="12" r="8" />
        <circle cx="12" cy="12" r="3.5" />
      </svg>
    );
  }
  return (
    <svg {...common}>
      <path d="M4 6a1 1 0 0 1 1-1h4l2 2h8a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6Z" strokeLinejoin="round" />
    </svg>
  );
}

function CheckIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" strokeWidth={2.5} className={className}>
      <path d="M5 12.5 10 17l9-10" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function ClockIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" strokeWidth={2} className={className}>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5V12l3 2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function XIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" strokeWidth={2.5} className={className}>
      <path d="M6.4 6.4 17.6 17.6M17.6 6.4 6.4 17.6" strokeLinecap="round" />
    </svg>
  );
}

interface StageData {
  id: string;
  label: string;
  dateField: string;
  noteField: string;
  plannedDate: string | null;
  /** PATCH body key for this stage's manual Planned-date override, or null when the Planned
   *  column stays system-computed and un-editable (Action plan, custom rows). */
  plannedDateField: string | null;
  actualDate: string | null;
  note: string | null;
  overrun: boolean;
  /** Which department owns this row — shown as a tag, same label set the step cards use. */
  department: Department;
  /** Purchase owns every other row in this lifecycle and needs visibility on Payment too —
   *  mirrors PhaseStep's owningDepartment + secondaryDepartment (see 1A). Only set on Payment. */
  secondaryDepartment?: Department | null;
  /** Design Engineer (2A's owner) can edit this row even without full Purchase access. */
  requirementGated: boolean;
  /** Accounts can edit this row even without full Purchase access. */
  paymentGated: boolean;
  /** True for the fixed "qc" row, or any custom row opted into Pass/Fail at creation (see
   *  AddActionItemRow) — gets the Pass/Fail button pair instead of a single Mark complete.
   *  Omitted (falsy) on every other fixed stage, which never sets it at all. */
  isPassFail?: boolean;
  /** Meaningful whenever isPassFail is true: null = no result yet, true = passed, false = failed.
   *  Stays null forever on a plain (non-pass/fail) row. */
  qcPassed: boolean | null;
  /** Set once the operation manager has reviewed this stage's completion (see task-reviews.ts) —
   *  always false while actualDate is still null. */
  reviewed: boolean;
  /** Order confirmed only — what was bought against this order. Completing the stage goes through
   *  the purchase details form first. Omitted on every other row. */
  purchase?: PurchaseDetailsContext;
}

interface ActionItemData {
  id: string;
  taskLabel: string;
  /** Chosen by whoever added the row — see the department select in AddActionItemRow. */
  department: Department;
  /** Chosen by whoever added the row — see the Pass/Fail checkbox in AddActionItemRow. */
  isPassFail: boolean;
  qcPassed: boolean | null;
  plannedDate: string;
  actualDate: string | null;
  note: string | null;
  overrun: boolean;
  reviewed: boolean;
}

interface ProcurementItemData {
  id: string;
  itemType: string;
  stages: StageData[];
  /** Set once this item has been restarted after a QC failure — its own planned-date anchor
   *  instead of the project's default. */
  planAnchorOverride: string | null;
  /** Set when a step upstream of 2A (e.g. 1B) completed late with a delay_category — explains
   *  why this item's planned dates trace back to that anchor. Null for a restarted item, since
   *  its own planAnchorOverride makes it independent of the project's shared chain. */
  upstreamDelay: { stepCode: string; category: string } | null;
  /** Whether the "+ Add row" CTA should show at all — mirrors the /action-items route's own
   *  server-side check (failed QC + a recorded action plan), so the button never appears only
   *  to fail on click. */
  canAddActionItem: boolean;
  actionItems: ActionItemData[];
}

function toDateInputValue(iso: string | null): string {
  if (!iso) return "";
  return iso.slice(0, 10);
}

function formatDate(iso: string | null): string {
  if (!iso) return "—";
  return new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric" }).format(
    new Date(iso)
  );
}

// Some browsers only open the native calendar when the small icon is clicked, not the rest of
// the field — showPicker() makes the whole input open it on any click.
function openPicker(e: React.MouseEvent<HTMLInputElement>) {
  const input = e.currentTarget;
  if (typeof input.showPicker === "function") {
    try {
      input.showPicker();
    } catch {
      // no-op: unsupported in this browser, or not triggered by a direct user gesture
    }
  }
}

function StageRow({
  endpoint,
  stage,
  editable,
  previousStageDone,
  onSaved,
}: {
  /** Full PATCH URL for this row — /api/procurement-items/:id for a fixed stage,
   *  /api/procurement-action-items/:id for a custom one. */
  endpoint: string;
  stage: StageData;
  editable: boolean;
  /** False when the fixed stage immediately above this one in the table isn't done yet — blocks
   *  completing this one out of order. Always true for the first stage and for every custom
   *  action-item row (see ItemTable), which aren't part of the sequential chain. */
  previousStageDone: boolean;
  onSaved: () => void;
}) {
  const isDone = stage.actualDate !== null;
  // useSyncedDraft resyncs these when a sibling row's save triggers router.refresh() and this
  // row's own server data changes underneath it — a plain useState would only ever seed from
  // the very first render.
  const [dateDraft, setDateDraft] = useSyncedDraft(stage.actualDate, toDateInputValue);
  const [noteDraft, setNoteDraft] = useSyncedDraft(stage.note, (v) => v ?? "");
  const [saving, setSaving] = useState<"date" | "note" | "purchase" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [plannedDraft, setPlannedDraft] = useSyncedDraft(stage.plannedDate, toDateInputValue);
  const [savingPlanned, setSavingPlanned] = useState(false);
  const [plannedError, setPlannedError] = useState<string | null>(null);
  const [purchaseModal, setPurchaseModal] = useState<"complete" | "manage" | null>(null);

  // Editing an already-done row's date to a *different*, non-empty value is a correction, not
  // a live edit — it un-does the "Done" badge and brings back the completion button(s), same
  // as a not-yet-done row, and always needs a reason regardless of lateness (a correction to a
  // settled record should always be explained). Clearing the field back to empty is treated
  // separately, as an immediate revert — see handleDateInputChange.
  const isCorrection = isDone && dateDraft !== "" && dateDraft !== toDateInputValue(stage.actualDate);
  const showsCompletionAction = !isDone || isCorrection;

  // What actually gets saved if "Mark complete" is clicked right now — the chosen date, or
  // today if none was picked (see handleMarkComplete). Comparing against that, rather than
  // just today's date, is what lets a deliberately-backdated late entry still require a
  // reason even though the field wasn't left empty.
  const effectiveActualDate = dateDraft || toDateInputValue(new Date().toISOString());
  const plannedDateValue = toDateInputValue(stage.plannedDate);
  const isLate = plannedDateValue !== "" && effectiveActualDate > plannedDateValue;
  // Row-level highlight, deliberately based on the saved actual date rather than isLate's
  // live draft — so the whole row doesn't flash rose mid-edit before anything's submitted.
  // Same rose used for a step's own late completion on its TaskCard.
  const isSavedLate = stage.actualDate !== null && stage.plannedDate !== null && stage.actualDate > stage.plannedDate;
  const isActionPlan = stage.id === "actionPlan";
  // The action plan's note is mandatory unconditionally, unlike every other stage where it's
  // only required when correcting a settled row or completing late — folding it into
  // needsReason here means the button-disabled and placeholder logic below need no changes.
  const needsReason = (isCorrection || isLate || isActionPlan) && !noteDraft.trim();
  // The fixed qc stage, or a custom row opted into the same Pass/Fail treatment at creation.
  const isQC = stage.id === "qc" || !!stage.isPassFail;
  // A QC failure always needs a note explaining it, whether or not the date itself is late —
  // a stricter, unconditional version of needsReason that applies only to the Fail action.
  const failNeedsNote = isQC && !noteDraft.trim();
  // Only gates a fresh completion, not a correction to an already-done row — fixing a settled
  // date shouldn't be blocked by some unrelated earlier stage's own state.
  const blockedByPreviousStage = !isDone && !previousStageDone;
  // stage.overrun is already calendar-day-aware (see overrun.ts) — false for a stage due today,
  // so this only ever fires for the one day it's neither overdue nor "not due yet".
  const isDueTodayStage = !isDone && !stage.overrun && isDueToday(stage.plannedDate);

  async function patch(body: Record<string, unknown>, field: "date" | "note" | "purchase"): Promise<boolean> {
    setSaving(field);
    setError(null);
    try {
      const res = await fetch(endpoint, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(typeof data.error === "string" ? data.error : "Update failed");
        setSaving(null);
        return false;
      }
      onSaved();
      setSaving(null);
      return true;
    } catch {
      setError("Could not reach the server");
      setSaving(null);
      return false;
    }
  }

  // Saves immediately on change rather than waiting for a separate confirm step — there's no
  // spare column here for one, and a native date input's onChange only fires on a deliberate
  // pick, not per keystroke. Clearing it back to empty removes the override the same way
  // clearing an Actual date reverts it: immediately, no confirmation needed. Every stage after
  // this one re-anchors from the new value (see computeProcurementPlannedDates) the moment the
  // page refreshes, since their own Planned columns are recomputed server-side from it.
  async function handlePlannedChange(value: string) {
    setPlannedDraft(value);
    if (!stage.plannedDateField) return;
    setSavingPlanned(true);
    setPlannedError(null);
    try {
      const res = await fetch(endpoint, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ [stage.plannedDateField]: value ? new Date(value).toISOString() : null }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setPlannedError(typeof data.error === "string" ? data.error : "Could not update the planned date");
        setSavingPlanned(false);
        return;
      }
      onSaved();
      setSavingPlanned(false);
    } catch {
      setPlannedError("Could not reach the server");
      setSavingPlanned(false);
    }
  }

  // Bundles the note into every completion/correction submit rather than relying on a prior
  // blur having already saved it — needed now that a note can be mandatory (a correction, or
  // a QC fail) right at the moment this button is clicked.
  function handleMarkComplete() {
    // A fresh order confirmation stops off at the purchase details form, which finishes the job —
    // see handlePurchaseConfirm. A correction to the date of one that's already confirmed doesn't.
    if (stage.purchase && !isDone) {
      openPurchaseModal("complete");
      return;
    }
    const value = dateDraft || toDateInputValue(new Date().toISOString());
    setDateDraft(value);
    patch({ [stage.dateField]: new Date(value).toISOString(), [stage.noteField]: noteDraft.trim() || null }, "date");
  }

  function openPurchaseModal(mode: "complete" | "manage") {
    setError(null);
    setPurchaseModal(mode);
  }

  // One request for both halves in "complete" mode, so the order can't end up confirmed with its
  // purchase details lost, or the other way round.
  async function handlePurchaseConfirm(changes: PurchaseDetailChanges | null) {
    if (purchaseModal === "manage" && !changes) {
      setPurchaseModal(null);
      return;
    }
    const saved = await patch(
      {
        ...(purchaseModal === "complete"
          ? {
              [stage.dateField]: new Date(effectiveActualDate).toISOString(),
              [stage.noteField]: noteDraft.trim() || null,
            }
          : {}),
        ...(changes ? { purchaseDetails: changes } : {}),
      },
      "purchase"
    );
    if (saved) setPurchaseModal(null);
  }

  function handlePurchaseCancel() {
    setError(null);
    setPurchaseModal(null);
  }

  // QC's two outcomes stamp the date and record pass/fail in the same request — there's no
  // separate "Mark complete" step for this row.
  function handleQCOutcome(passed: boolean) {
    const value = dateDraft || toDateInputValue(new Date().toISOString());
    setDateDraft(value);
    patch(
      {
        [stage.dateField]: new Date(value).toISOString(),
        qcPassed: passed,
        [stage.noteField]: noteDraft.trim() || null,
      },
      "date"
    );
  }

  function handleDateInputChange(value: string) {
    setDateDraft(value);
    // Clearing an already-done row's date is treated as an immediate revert — no confirm step,
    // no reason needed, same as "undo" anywhere else in this app. Changing it to a *different*
    // date instead is a correction: it just updates the draft here: isCorrection then brings
    // back the completion button(s), which is what actually submits it (see handleMarkComplete/
    // handleQCOutcome), with a reason required first.
    if (isDone && !value) {
      patch({ [stage.dateField]: null }, "date");
    }
  }

  function handleNoteBlur() {
    if (noteDraft !== (stage.note ?? "")) {
      patch({ [stage.noteField]: noteDraft || null }, "note");
    }
  }

  const row = (
    <tr className={`border-t border-edge ${isSavedLate ? "bg-rose-500/10 dark:bg-rose-500/[0.08]" : ""}`}>
      <td className="whitespace-nowrap px-3 py-2.5">
        <div className="flex items-center gap-2">
          <span
            className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full ${
              isDone && !isCorrection
                ? stage.qcPassed === false
                  ? "bg-red-50 text-red-600 dark:bg-red-500/10 dark:text-red-400"
                  : "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-400"
                : isCorrection || stage.overrun
                  ? "bg-amber-50 text-amber-700 dark:bg-amber-500/10 dark:text-amber-400"
                  : isDueTodayStage
                    ? "bg-sky-50 text-sky-700 dark:bg-sky-500/10 dark:text-sky-400"
                    : "bg-overlay text-fg-subtle"
            }`}
          >
            {isDone && !isCorrection ? (
              stage.qcPassed === false ? (
                <XIcon className="h-3.5 w-3.5 stroke-current" />
              ) : (
                <CheckIcon className="h-3.5 w-3.5 stroke-current" />
              )
            ) : (
              <ClockIcon className="h-3.5 w-3.5 stroke-current" />
            )}
          </span>
          <span className="text-sm font-medium text-fg">{stage.label}</span>
          <span className="shrink-0 rounded-full bg-overlay px-1.5 py-0.5 text-[10px] font-medium text-fg-muted ring-1 ring-inset ring-edge">
            {DEPARTMENT_LABELS[stage.department]}
            {stage.secondaryDepartment ? ` + ${DEPARTMENT_LABELS[stage.secondaryDepartment]}` : ""}
          </span>
          {stage.reviewed && (
            <span className="shrink-0 rounded-full bg-violet-500/10 px-1.5 py-0.5 text-[10px] font-medium text-violet-700 ring-1 ring-inset ring-violet-500/25 dark:text-violet-400">
              Reviewed
            </span>
          )}
        </div>
      </td>

      <td className="whitespace-nowrap px-3 py-2.5">
        <div className="flex items-center gap-1.5">
          <input
            type="date"
            value={plannedDraft}
            disabled={!editable || !stage.plannedDateField || savingPlanned}
            onChange={(e) => handlePlannedChange(e.target.value)}
            onClick={openPicker}
            title={
              stage.plannedDateField
                ? editable
                  ? "Edit the planned date — every later stage shifts to match"
                  : "Planned"
                : "Planned — system-computed, not editable"
            }
            className={`h-9 w-[9.5rem] rounded-lg border px-2 text-sm outline-none disabled:opacity-80 ${
              editable && stage.plannedDateField
                ? "border-edge bg-bg text-fg focus:border-accent focus:ring-2 focus:ring-accent/30 disabled:opacity-50"
                : "border-edge bg-overlay text-fg-muted"
            }`}
          />
          {!isDone && stage.overrun && (
            <span className="shrink-0 rounded-full bg-amber-500/10 px-2 py-0.5 text-[11px] font-medium text-amber-700 ring-1 ring-inset ring-amber-500/25 dark:text-amber-400">
              Overdue
            </span>
          )}
          {isDueTodayStage && (
            <span className="shrink-0 rounded-full bg-sky-500/10 px-2 py-0.5 text-[11px] font-medium text-sky-700 ring-1 ring-inset ring-sky-500/25 dark:text-sky-400">
              Due today
            </span>
          )}
        </div>
        {plannedError && <p className="mt-1 text-[11px] text-red-600 dark:text-red-400">{plannedError}</p>}
      </td>

      <td className="whitespace-nowrap px-3 py-2.5">
        {editable ? (
          <input
            type="date"
            value={dateDraft}
            disabled={saving === "date"}
            onChange={(e) => handleDateInputChange(e.target.value)}
            onClick={openPicker}
            className="h-9 w-[9.5rem] rounded-lg border border-edge bg-bg px-2 text-sm text-fg outline-none focus:border-accent focus:ring-2 focus:ring-accent/30 disabled:opacity-50"
          />
        ) : (
          <span className="text-sm text-fg-muted">{formatDate(stage.actualDate)}</span>
        )}
      </td>

      <td className="px-3 py-2.5">
        {editable ? (
          <input
            type="text"
            placeholder={
              isCorrection
                ? "Reason required — explain this correction"
                : isQC && !isDone
                  ? "Note (required if it fails)"
                  : isActionPlan
                    ? "Note (required)"
                    : needsReason
                      ? "Reason required — this date is after planned"
                      : "Reason (if delayed) or note"
            }
            value={noteDraft}
            disabled={saving === "note"}
            onChange={(e) => setNoteDraft(e.target.value)}
            onBlur={handleNoteBlur}
            className={`h-9 w-full min-w-[10rem] rounded-lg border bg-bg px-2.5 text-sm text-fg outline-none focus:ring-2 disabled:opacity-50 ${
              needsReason
                ? "border-amber-400 focus:border-amber-500 focus:ring-amber-400/30"
                : "border-edge focus:border-accent focus:ring-accent/30"
            }`}
          />
        ) : (
          <span className="text-sm text-fg-muted">{stage.note || "—"}</span>
        )}
      </td>

      <td className="whitespace-nowrap px-3 py-2.5">
        {editable && showsCompletionAction && isQC && (
          <div className="flex flex-col gap-1">
            <div className="flex gap-1.5">
              <button
                type="button"
                onClick={() => handleQCOutcome(true)}
                disabled={saving === "date" || needsReason || blockedByPreviousStage}
                title={
                  blockedByPreviousStage
                    ? "Complete the previous stage first"
                    : needsReason
                      ? "Add a reason before submitting"
                      : undefined
                }
                className="flex h-9 items-center justify-center rounded-lg bg-emerald-600 px-3 text-xs font-medium text-white transition-colors hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-40"
              >
                {saving === "date" ? <Spinner className="h-3.5 w-3.5" /> : "Pass"}
              </button>
              <button
                type="button"
                onClick={() => handleQCOutcome(false)}
                disabled={saving === "date" || failNeedsNote || blockedByPreviousStage}
                title={
                  blockedByPreviousStage
                    ? "Complete the previous stage first"
                    : failNeedsNote
                      ? "Add a note explaining the failure first"
                      : undefined
                }
                className="flex h-9 items-center justify-center rounded-lg border border-red-300 px-3 text-xs font-medium text-red-600 transition-colors hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-40 dark:border-red-500/30 dark:text-red-400 dark:hover:bg-red-500/10"
              >
                Fail
              </button>
            </div>
            {blockedByPreviousStage ? (
              <span className="text-[11px] text-amber-600 dark:text-amber-400">Complete the previous stage first</span>
            ) : (
              (needsReason || failNeedsNote) && (
                <span className="text-[11px] text-amber-600 dark:text-amber-400">
                  {failNeedsNote && !needsReason ? "Note required to fail" : "Add a reason first"}
                </span>
              )
            )}
          </div>
        )}
        {editable && showsCompletionAction && !isQC && (
          <div className="flex flex-col gap-1">
            <button
              type="button"
              onClick={handleMarkComplete}
              disabled={saving === "date" || needsReason || blockedByPreviousStage}
              title={
                blockedByPreviousStage
                  ? "Complete the previous stage first"
                  : needsReason
                    ? "Add a reason before submitting"
                    : undefined
              }
              className="flex h-9 items-center justify-center rounded-lg bg-accent px-3 text-xs font-medium text-white transition-colors hover:bg-accent-2 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {saving === "date" ? <Spinner className="h-3.5 w-3.5" /> : "Mark complete"}
            </button>
            {blockedByPreviousStage ? (
              <span className="text-[11px] text-amber-600 dark:text-amber-400">Complete the previous stage first</span>
            ) : (
              needsReason && <span className="text-[11px] text-amber-600 dark:text-amber-400">Add a reason first</span>
            )}
          </div>
        )}
        {isDone && !isCorrection && stage.qcPassed === false && (
          <span className="flex items-center gap-1 text-xs font-medium text-red-600 dark:text-red-400">
            <XIcon className="h-3.5 w-3.5 stroke-current" /> Failed
          </span>
        )}
        {isDone && !isCorrection && stage.qcPassed !== false && (
          <span className="flex items-center gap-1 text-xs font-medium text-emerald-600 dark:text-emerald-400">
            <CheckIcon className="h-3.5 w-3.5 stroke-current" /> {isQC ? "Passed" : "Done"}
          </span>
        )}
        {!editable && !isDone && <span className="text-xs text-fg-subtle">—</span>}
      </td>

      {error && (
        <td colSpan={5} className="px-3 pb-2">
          <div className="rounded-lg bg-red-500/10 px-2.5 py-1.5 text-xs text-red-600 ring-1 ring-inset ring-red-500/25 dark:text-red-400">
            {error}
          </div>
        </td>
      )}
    </tr>
  );

  if (!stage.purchase) return row;
  return (
    <>
      {row}
      <PurchaseDetailsRow
        purchase={stage.purchase}
        canManage={editable && !blockedByPreviousStage}
        colSpan={5}
        onManage={() => openPurchaseModal("manage")}
      />
      {purchaseModal && (
        <PurchaseDetailsModal
          purchase={stage.purchase}
          mode={purchaseModal}
          defaultDate={effectiveActualDate}
          submitting={saving === "purchase"}
          error={error}
          onCancel={handlePurchaseCancel}
          onConfirm={handlePurchaseConfirm}
        />
      )}
    </>
  );
}

/** The "+ Add row" CTA after the action plan row, and the inline task/planned-date form it
 *  opens into. Only ever rendered when the item both failed QC and has its action plan marked
 *  (see ProcurementItemData.canAddActionItem) — can be clicked as many times as needed, each
 *  one creating one more open-ended follow-up row via POST /action-items. */
function AddActionItemRow({
  procurementItemId,
  onSaved,
}: {
  procurementItemId: string;
  onSaved: () => void;
}) {
  const [adding, setAdding] = useState(false);
  const [taskDraft, setTaskDraft] = useState("");
  const [departmentDraft, setDepartmentDraft] = useState("");
  const [passFailDraft, setPassFailDraft] = useState(false);
  const [plannedDraft, setPlannedDraft] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function openAdd() {
    setAdding(true);
    setTaskDraft("");
    setDepartmentDraft("");
    setPassFailDraft(false);
    setPlannedDraft("");
    setError(null);
  }

  async function handleAdd() {
    if (!taskDraft.trim() || !departmentDraft || !plannedDraft) {
      setError("Task, department and planned date are all required");
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch(`/api/procurement-items/${procurementItemId}/action-items`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          taskLabel: taskDraft.trim(),
          department: departmentDraft,
          isPassFail: passFailDraft,
          plannedDate: new Date(plannedDraft).toISOString(),
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(typeof data.error === "string" ? data.error : "Could not add this row");
        setSubmitting(false);
        return;
      }
      setAdding(false);
      setSubmitting(false);
      onSaved();
    } catch {
      setError("Could not reach the server");
      setSubmitting(false);
    }
  }

  if (!adding) {
    return (
      <tr className="border-t border-edge">
        <td colSpan={5} className="px-3 py-2.5">
          <button type="button" onClick={openAdd} className="text-xs font-medium text-accent hover:underline">
            + Add row
          </button>
        </td>
      </tr>
    );
  }

  return (
    <tr className="border-t border-edge">
      <td className="px-3 py-2.5">
        <div className="flex flex-col gap-1.5">
          <input
            type="text"
            placeholder="Task"
            value={taskDraft}
            disabled={submitting}
            onChange={(e) => setTaskDraft(e.target.value)}
            className="h-9 w-full min-w-[8rem] rounded-lg border border-edge bg-bg px-2.5 text-sm text-fg outline-none focus:border-accent focus:ring-2 focus:ring-accent/30 disabled:opacity-50"
          />
          <label className="flex items-center gap-1.5 text-xs text-fg-muted">
            <input
              type="checkbox"
              checked={passFailDraft}
              disabled={submitting}
              onChange={(e) => setPassFailDraft(e.target.checked)}
              className="size-3.5 accent-accent disabled:opacity-50"
            />
            Needs pass/fail
          </label>
        </div>
      </td>
      <td className="whitespace-nowrap px-3 py-2.5">
        <input
          type="date"
          value={plannedDraft}
          disabled={submitting}
          onChange={(e) => setPlannedDraft(e.target.value)}
          onClick={openPicker}
          className="h-9 w-[9.5rem] rounded-lg border border-edge bg-bg px-2 text-sm text-fg outline-none focus:border-accent focus:ring-2 focus:ring-accent/30 disabled:opacity-50"
        />
      </td>
      <td className="whitespace-nowrap px-3 py-2.5">
        {/* Sits in the "Actual" column — nothing meaningful goes there until this row
            actually exists, so it's the natural spot for the one other thing this form
            needs to collect. */}
        <select
          value={departmentDraft}
          disabled={submitting}
          onChange={(e) => setDepartmentDraft(e.target.value)}
          className="h-9 w-[9.5rem] rounded-lg border border-edge bg-bg px-2 text-sm text-fg outline-none focus:border-accent focus:ring-2 focus:ring-accent/30 disabled:opacity-50"
        >
          <option value="">Department…</option>
          {ASSIGNABLE_DEPARTMENTS.map((dept) => (
            <option key={dept} value={dept}>
              {DEPARTMENT_LABELS[dept]}
            </option>
          ))}
        </select>
      </td>
      <td className="px-3 py-2.5">
        {error && <span className="text-xs text-red-600 dark:text-red-400">{error}</span>}
      </td>
      <td className="whitespace-nowrap px-3 py-2.5">
        <div className="flex gap-1.5">
          <button
            type="button"
            onClick={() => setAdding(false)}
            disabled={submitting}
            className="flex h-9 items-center justify-center rounded-lg border border-edge px-3 text-xs font-medium text-fg-muted transition-colors hover:bg-overlay disabled:opacity-40"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleAdd}
            disabled={submitting}
            className="flex h-9 items-center justify-center rounded-lg bg-accent px-3 text-xs font-medium text-white transition-colors hover:bg-accent-2 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {submitting ? <Spinner className="h-3.5 w-3.5" /> : "Add"}
          </button>
        </div>
      </td>
    </tr>
  );
}

function ItemTable({
  item,
  canEdit,
  canEditRequirement,
  canEditPayment,
  followUps,
}: {
  item: ProcurementItemData;
  canEdit: boolean;
  canEditRequirement: boolean;
  canEditPayment: boolean;
  /** This item's own "Follow ups" control, passed in from the project page (see FollowUpsButton). */
  followUps?: ReactNode;
}) {
  const router = useRouter();

  // Excludes "action plan" — the header count refers to the fixed lifecycle only, and folding
  // in a conditionally-shown stage would make it wrong. The denominator itself is derived from
  // the fixed stages actually present rather than hardcoded, since Section carries 8 and
  // hardware/gasket carry 6.
  const fixedStages = item.stages.filter((s) => s.id !== "actionPlan");
  const doneCount = fixedStages.filter((s) => s.actualDate !== null).length;

  return (
    <div
      className={`flex flex-col gap-3 rounded-xl border p-4 ${
        item.upstreamDelay
          ? "border-cyan-500/50 bg-cyan-500/5 dark:border-cyan-500/40 dark:bg-cyan-500/[0.04]"
          : "border-edge bg-surface"
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <span
            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${ITEM_TYPE_WRAP[item.itemType] ?? "bg-overlay text-fg-muted"}`}
          >
            <ItemTypeIcon itemType={item.itemType} className="h-5 w-5 stroke-current" />
          </span>
          <span className="font-medium capitalize text-fg">{item.itemType}</span>
          {item.planAnchorOverride && (
            <span
              className="rounded-full bg-overlay px-2 py-0.5 text-[11px] font-medium text-fg-muted ring-1 ring-inset ring-edge"
              title="This item was restarted after a QC failure and now plans off its own date instead of the project default"
            >
              Restarted · planned from {formatDate(item.planAnchorOverride)}
            </span>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <span className="text-xs font-medium text-fg-subtle">
            {doneCount} / {fixedStages.length} done
          </span>
          {followUps}
        </div>
      </div>

      {item.upstreamDelay && (
        <div className="text-xs text-fg-subtle">
          {DELAY_CATEGORY_LABELS[item.upstreamDelay.category as keyof typeof DELAY_CATEGORY_LABELS]} on{" "}
          {item.upstreamDelay.stepCode} —{" "}
          {item.upstreamDelay.category === "in_house"
            ? "these planned dates weren't pushed out"
            : "these planned dates shifted to match"}
        </div>
      )}

      <div className="overflow-x-auto rounded-lg border border-edge">
        <table className="w-full border-collapse text-left">
          <thead>
            <tr className="bg-overlay text-[11px] font-semibold uppercase tracking-wider text-fg-subtle">
              <th className="whitespace-nowrap px-3 py-2 font-semibold">Task</th>
              <th className="whitespace-nowrap px-3 py-2 font-semibold">Planned</th>
              <th className="whitespace-nowrap px-3 py-2 font-semibold">Actual</th>
              <th className="px-3 py-2 font-semibold">Reason / note</th>
              <th className="whitespace-nowrap px-3 py-2 font-semibold">Action</th>
            </tr>
          </thead>
          <tbody>
            {item.stages.map((stage, index) => (
              <StageRow
                key={stage.id}
                endpoint={`/api/procurement-items/${item.id}`}
                stage={stage}
                editable={
                  stage.requirementGated
                    ? canEdit || canEditRequirement
                    : stage.paymentGated
                      ? canEdit || canEditPayment
                      : canEdit
                }
                previousStageDone={index === 0 || item.stages[index - 1].actualDate !== null}
                onSaved={() => router.refresh()}
              />
            ))}
            {item.actionItems.map((actionItem) => (
              <StageRow
                key={actionItem.id}
                endpoint={`/api/procurement-action-items/${actionItem.id}`}
                stage={{
                  id: actionItem.id,
                  label: actionItem.taskLabel,
                  dateField: "actualDate",
                  noteField: "note",
                  plannedDate: actionItem.plannedDate,
                  plannedDateField: null,
                  actualDate: actionItem.actualDate,
                  note: actionItem.note,
                  overrun: actionItem.overrun,
                  department: actionItem.department,
                  isPassFail: actionItem.isPassFail,
                  requirementGated: false,
                  paymentGated: false,
                  qcPassed: actionItem.qcPassed,
                  reviewed: actionItem.reviewed,
                }}
                editable={canEdit}
                // Custom follow-up rows are a flat todo list, not part of the fixed sequential
                // chain — never blocked by one another.
                previousStageDone
                onSaved={() => router.refresh()}
              />
            ))}
            {canEdit && item.canAddActionItem && (
              <AddActionItemRow procurementItemId={item.id} onSaved={() => router.refresh()} />
            )}
          </tbody>
        </table>
      </div>

    </div>
  );
}

export function ProcurementTracker({
  items,
  canEdit,
  canEditRequirement,
  canEditPayment,
  followUpsByItem,
}: {
  items: ProcurementItemData[];
  canEdit: boolean;
  /** Each item's own "Follow ups" control, keyed by item id. A rendered element rather than a
   *  render function on purpose: this is a client component, and a function prop cannot cross
   *  the boundary from the server-rendered project page. */
  followUpsByItem?: Record<string, ReactNode>;
  /** Design Engineer (2A's owner) can edit the "Requirement created" row even without full Purchase access. */
  canEditRequirement: boolean;
  /** Accounts can edit the "Payment done" row even without full Purchase access. */
  canEditPayment: boolean;
}) {
  if (items.length === 0) return null;

  return (
    <div className="flex flex-col gap-3">
      <h2 className="text-lg font-semibold text-fg">Procurement</h2>
      <div className="flex flex-col gap-4">
        {items.map((item) => (
          <ItemTable
            key={item.id}
            item={item}
            canEdit={canEdit}
            canEditRequirement={canEditRequirement}
            canEditPayment={canEditPayment}
            followUps={followUpsByItem?.[item.id]}
          />
        ))}
      </div>
    </div>
  );
}
