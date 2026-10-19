"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Spinner } from "@/components/ui/Spinner";
import { AddItemRow, ItemRow, type ServiceItemData } from "@/components/services/ServiceTracker";
import { EscalationBadge } from "@/components/ui/EscalationBadge";
import type { WorkBlockLinkOption } from "@/lib/work-block-links";

/** A work row has exactly a service item's shape (see WorkTask in schema.prisma), so it renders
 *  through the very same row component — this is just the name the rest of this file uses. */
export type WorkTaskData = ServiceItemData;

export interface WorkBlockData {
  id: string;
  label: string;
  /** Created from a step's "Confirm block" modal — see WorkBlock.blockedPhaseStepId. */
  blockedWork?: boolean;
  /** Flagged as an escalation — see WorkBlock.isEscalation. */
  isEscalation: boolean;
  /** What it's linked to, worded for display ("Section · Arrived for powder coating"), and the
   *  matching "Linked to" option key to preselect when editing — both null when unlinked. */
  linkLabel: string | null;
  linkKey: string | null;
  tasks: WorkTaskData[];
}

const fieldClass =
  "h-10 w-full rounded-lg border border-edge bg-bg px-3 text-sm text-fg outline-none focus:border-accent focus:ring-2 focus:ring-accent/30 disabled:opacity-50";

interface BlockDetailsDraft {
  label: string;
  linkKey: string;
  isEscalation: boolean;
}

/** Label, "Linked to" and the escalation switch — shared by adding a block and editing one. The
 *  link options are grouped by where they live on the page (Phase 2/3 steps, each tracker). */
function BlockDetailsFields({
  draft,
  onChange,
  linkOptions,
  disabled,
  onEnter,
  onEscape,
}: {
  draft: BlockDetailsDraft;
  onChange: (draft: BlockDetailsDraft) => void;
  linkOptions: WorkBlockLinkOption[];
  disabled: boolean;
  onEnter: () => void;
  onEscape: () => void;
}) {
  const groups = new Map<string, WorkBlockLinkOption[]>();
  for (const option of linkOptions) groups.set(option.group, [...(groups.get(option.group) ?? []), option]);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <label htmlFor="work-block-label" className="text-xs font-medium text-fg-muted">
          Work block label
        </label>
        <input
          id="work-block-label"
          type="text"
          autoFocus
          maxLength={120}
          placeholder="e.g. Extra balcony railing"
          value={draft.label}
          disabled={disabled}
          onChange={(e) => onChange({ ...draft, label: e.target.value })}
          onKeyDown={(e) => {
            if (e.key === "Enter") onEnter();
            if (e.key === "Escape") onEscape();
          }}
          className={fieldClass}
        />
      </div>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <label htmlFor="work-block-link" className="text-xs font-medium text-fg-muted">
            Linked to <span className="font-normal text-fg-subtle">(optional)</span>
          </label>
          <select
            id="work-block-link"
            value={draft.linkKey}
            disabled={disabled}
            onChange={(e) => onChange({ ...draft, linkKey: e.target.value })}
            className={fieldClass}
          >
            <option value="">Not linked to a task</option>
            {[...groups].map(([group, options]) => (
              <optgroup key={group} label={group}>
                {options.map((o) => (
                  <option key={o.key} value={o.key}>
                    {o.label}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </div>
        <label className="flex h-10 shrink-0 cursor-pointer items-center gap-2.5 rounded-lg border border-edge px-3 text-sm text-fg">
          <button
            type="button"
            role="switch"
            aria-checked={draft.isEscalation}
            aria-label="Escalation"
            disabled={disabled}
            onClick={() => onChange({ ...draft, isEscalation: !draft.isEscalation })}
            className={`relative h-5 w-9 shrink-0 rounded-full transition-colors disabled:opacity-50 ${
              draft.isEscalation ? "bg-orange-500" : "bg-edge-2"
            }`}
          >
            <span
              className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all ${draft.isEscalation ? "left-[18px]" : "left-0.5"}`}
            />
          </button>
          Escalation
        </label>
      </div>
    </div>
  );
}

/** The body for POST/PATCH — the chosen option's link, or null for "Not linked". */
function linkPayload(linkKey: string, linkOptions: WorkBlockLinkOption[]) {
  return linkOptions.find((o) => o.key === linkKey)?.link ?? null;
}

const BLOCKS_ICON = (
  <svg viewBox="0 0 24 24" fill="none" strokeWidth={2} className="h-5 w-5 stroke-current">
    <rect x="4" y="4" width="7" height="7" rx="1.5" />
    <rect x="13" y="4" width="7" height="7" rx="1.5" />
    <rect x="4" y="13" width="7" height="7" rx="1.5" />
    <path d="M16.5 13.5v6M13.5 16.5h6" strokeLinecap="round" />
  </svg>
);

/** Two-step on purpose, same as DeleteServiceButton: the first click swaps in an explicit confirm,
 *  so a block (and every row in it) can't disappear from one stray click. */
function DeleteBlockButton({ blockId, label }: { blockId: string; label: string }) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function remove() {
    setDeleting(true);
    setError(null);
    try {
      const res = await fetch(`/api/work-blocks/${blockId}`, { method: "DELETE" });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(typeof data.error === "string" ? data.error : "Delete failed");
        setDeleting(false);
        return;
      }
      router.refresh();
    } catch {
      setError("Could not reach the server");
      setDeleting(false);
    }
  }

  if (error) {
    return (
      <span className="text-xs text-red-600 dark:text-red-400" title={error}>
        {error}
      </span>
    );
  }

  if (!confirming) {
    return (
      <button
        type="button"
        aria-label={`Delete work block ${label}`}
        onClick={() => setConfirming(true)}
        className="rounded-lg border border-edge px-2.5 py-1 text-xs font-medium text-fg-muted transition-colors hover:border-red-500/40 hover:bg-red-500/10 hover:text-red-600 dark:hover:text-red-400"
      >
        Delete
      </button>
    );
  }

  return (
    <span className="flex items-center justify-end gap-1.5">
      <button
        type="button"
        onClick={() => setConfirming(false)}
        disabled={deleting}
        className="rounded-lg border border-edge px-2.5 py-1 text-xs font-medium text-fg-muted transition-colors hover:text-fg disabled:opacity-40"
      >
        Cancel
      </button>
      <button
        type="button"
        onClick={remove}
        disabled={deleting}
        className="rounded-lg bg-red-500/15 px-2.5 py-1 text-xs font-medium text-red-600 ring-1 ring-inset ring-red-500/30 transition-colors hover:bg-red-500/25 disabled:opacity-40 dark:text-red-400"
      >
        {deleting ? <Spinner className="h-3.5 w-3.5" /> : "Confirm"}
      </button>
    </span>
  );
}

/** One work block — its label as the card heading, then the same task table a service's work
 *  items use, with "+ Add row" at the bottom. */
function WorkBlockCard({
  block,
  canEdit,
  linkOptions,
}: {
  block: WorkBlockData;
  canEdit: boolean;
  linkOptions: WorkBlockLinkOption[];
}) {
  const router = useRouter();
  const doneCount = block.tasks.filter((t) => t.actualDate !== null).length;
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<BlockDetailsDraft>({ label: block.label, linkKey: block.linkKey ?? "", isEscalation: block.isEscalation });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function startEditing() {
    setDraft({ label: block.label, linkKey: block.linkKey ?? "", isEscalation: block.isEscalation });
    setError(null);
    setEditing(true);
  }

  async function saveDetails() {
    if (!draft.label.trim()) {
      setError("Enter a label for this work block");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(`/api/work-blocks/${block.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ label: draft.label.trim(), link: linkPayload(draft.linkKey, linkOptions), isEscalation: draft.isEscalation }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        const message = data.error?.fieldErrors?.label?.[0] ?? (typeof data.error === "string" ? data.error : null);
        setError(message ?? "Could not save this work block");
        setSaving(false);
        return;
      }
      setSaving(false);
      setEditing(false);
      router.refresh();
    } catch {
      setError("Could not reach the server");
      setSaving(false);
    }
  }

  return (
    <div className="flex flex-col gap-3 rounded-xl border border-edge bg-surface p-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-overlay text-fg-muted">
            {BLOCKS_ICON}
          </span>
          <div className="min-w-0">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <h3 className="truncate font-medium text-fg" title={block.label}>
                {block.label}
              </h3>
              {block.isEscalation && <EscalationBadge />}
            </div>
            {block.linkLabel && (
              <p className="truncate text-xs text-fg-muted" title={`Linked to ${block.linkLabel}`}>
                Linked to <span className="font-medium text-fg">{block.linkLabel}</span>
              </p>
            )}
          </div>
          {block.blockedWork && (
            <span className="shrink-0 rounded-full bg-red-500/10 px-2 py-0.5 text-[11px] font-medium text-red-700 ring-1 ring-inset ring-red-500/25 dark:text-red-400">
              Blocked work tasks
            </span>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-3">
          {block.tasks.length > 0 && (
            <span className="text-xs font-medium text-fg-subtle">
              {doneCount} / {block.tasks.length} done
            </span>
          )}
          {canEdit && !editing && (
            <button
              type="button"
              aria-label={`Edit work block ${block.label}`}
              onClick={startEditing}
              className="rounded-lg border border-edge px-2.5 py-1 text-xs font-medium text-fg-muted transition-colors hover:bg-overlay hover:text-fg"
            >
              Edit
            </button>
          )}
          {canEdit && <DeleteBlockButton blockId={block.id} label={block.label} />}
        </div>
      </div>

      {editing && (
        <div className="flex flex-col gap-2 rounded-lg border border-edge bg-overlay/40 p-3">
          <BlockDetailsFields
            draft={draft}
            onChange={setDraft}
            linkOptions={linkOptions}
            disabled={saving}
            onEnter={saveDetails}
            onEscape={() => setEditing(false)}
          />
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setEditing(false)}
              disabled={saving}
              className="flex h-9 items-center justify-center rounded-lg border border-edge px-4 text-xs font-medium text-fg-muted transition-colors hover:bg-overlay disabled:opacity-40"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={saveDetails}
              disabled={saving}
              className="flex h-9 items-center justify-center rounded-lg bg-accent px-4 text-xs font-medium text-white transition-colors hover:bg-accent-2 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {saving ? <Spinner className="h-3.5 w-3.5" /> : "Save"}
            </button>
            {error && <span className="text-xs text-red-600 dark:text-red-400">{error}</span>}
          </div>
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
            {block.tasks.length === 0 && !canEdit && (
              <tr>
                <td colSpan={5} className="px-3 py-6 text-center text-sm text-fg-subtle">
                  No work rows yet.
                </td>
              </tr>
            )}
            {block.tasks.map((task) => (
              <ItemRow
                key={task.id}
                item={task}
                editable={canEdit}
                patchUrl={`/api/work-tasks/${task.id}`}
                onSaved={() => router.refresh()}
                allowEditingTaskAndPlannedDate
              />
            ))}
            {canEdit && <AddItemRow addUrl={`/api/work-blocks/${block.id}/tasks`} onSaved={() => router.refresh()} />}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** The "+ Add work block" CTA and the form it opens into — label, what it's linked to, and
 *  whether it's an escalation. Sits after the last block (or on its own when there are none yet),
 *  so the next block always starts from the bottom of the list. */
function AddWorkBlock({
  projectId,
  hasBlocks,
  linkOptions,
}: {
  projectId: string;
  hasBlocks: boolean;
  linkOptions: WorkBlockLinkOption[];
}) {
  const router = useRouter();
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState<BlockDetailsDraft>({ label: "", linkKey: "", isEscalation: false });
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function openAdd() {
    setAdding(true);
    setDraft({ label: "", linkKey: "", isEscalation: false });
    setError(null);
  }

  async function handleAdd() {
    if (!draft.label.trim()) {
      setError("Enter a label for this work block");
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch(`/api/projects/${projectId}/work-blocks`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ label: draft.label.trim(), link: linkPayload(draft.linkKey, linkOptions), isEscalation: draft.isEscalation }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        const message = data.error?.fieldErrors?.label?.[0] ?? (typeof data.error === "string" ? data.error : null);
        setError(message ?? "Could not add this work block");
        setSubmitting(false);
        return;
      }
      setAdding(false);
      setSubmitting(false);
      router.refresh();
    } catch {
      setError("Could not reach the server");
      setSubmitting(false);
    }
  }

  if (!adding) {
    return (
      <button
        type="button"
        onClick={openAdd}
        className="flex items-center justify-center gap-1.5 rounded-xl border border-dashed border-edge-2 px-4 py-3 text-sm font-medium text-accent transition-colors hover:bg-overlay"
      >
        + {hasBlocks ? "Add another work block" : "Add work block"}
      </button>
    );
  }

  return (
    <div className="flex flex-col gap-3 rounded-xl border border-edge bg-surface p-4">
      <BlockDetailsFields
        draft={draft}
        onChange={setDraft}
        linkOptions={linkOptions}
        disabled={submitting}
        onEnter={handleAdd}
        onEscape={() => setAdding(false)}
      />
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => setAdding(false)}
          disabled={submitting}
          className="flex h-10 items-center justify-center rounded-lg border border-edge px-4 text-xs font-medium text-fg-muted transition-colors hover:bg-overlay disabled:opacity-40"
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={handleAdd}
          disabled={submitting}
          className="flex h-10 items-center justify-center rounded-lg bg-accent px-4 text-xs font-medium text-white transition-colors hover:bg-accent-2 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {submitting ? <Spinner className="h-3.5 w-3.5" /> : "Add"}
        </button>
        {error && <span className="text-xs text-red-600 dark:text-red-400">{error}</span>}
      </div>
    </div>
  );
}

/**
 * The "Additional works" section of the project detail page — extra work on top of the project's
 * standard flow, grouped into labelled blocks. Nothing here feeds the project's own steps,
 * status or schedule (see WorkBlock in schema.prisma); it's a place to plan and tick off extra
 * jobs one row at a time, the same way a service's work items are.
 */
export function AdditionalWorks({
  projectId,
  blocks,
  canEdit,
  linkOptions,
}: {
  projectId: string;
  blocks: WorkBlockData[];
  canEdit: boolean;
  /** Everything a block can be "Linked to" on this project — see buildWorkBlockLinkOptions. */
  linkOptions: WorkBlockLinkOption[];
}) {
  if (blocks.length === 0 && !canEdit) return null;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent ring-1 ring-inset ring-accent/20">
            {BLOCKS_ICON}
          </span>
          <h2 className="text-lg font-semibold text-fg">Additional works</h2>
        </div>
        {blocks.length > 0 && (
          <span className="text-xs font-medium text-fg-subtle">
            {blocks.length} work block{blocks.length === 1 ? "" : "s"}
          </span>
        )}
      </div>

      {blocks.length === 0 && (
        <p className="rounded-lg border border-dashed border-edge-2 py-8 text-center text-sm text-fg-muted">
          No additional work on this project yet.
        </p>
      )}

      {blocks.map((block) => (
        <WorkBlockCard key={block.id} block={block} canEdit={canEdit} linkOptions={linkOptions} />
      ))}

      {canEdit && <AddWorkBlock projectId={projectId} hasBlocks={blocks.length > 0} linkOptions={linkOptions} />}
    </div>
  );
}
