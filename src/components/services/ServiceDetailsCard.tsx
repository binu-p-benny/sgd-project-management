"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useSyncedDraft } from "@/hooks/useSyncedDraft";
import { Spinner } from "@/components/ui/Spinner";
import { ContractorSelect, IssueTypeSelect, parseAmountInput } from "@/components/services/ServiceDetailInputs";

const fieldClass =
  "h-10 w-full rounded-lg border border-edge bg-bg px-2 text-sm text-fg outline-none focus:border-accent focus:ring-2 focus:ring-accent/30 disabled:opacity-50";

function formatAmount(amount: number | null): string {
  if (amount === null) return "—";
  return new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 }).format(amount);
}

/**
 * Issue type / who attended / service amount — the same three fields the New service form asks
 * for, editable here afterwards since who attends (and what it cost) is usually only known once
 * the work's been done. Admin-only, same gate as every other service-level edit (PATCH
 * /api/services/[id]); read-only text for anyone else.
 */
export function ServiceDetailsCard({
  serviceId,
  issueTypeId,
  issueTypeName,
  attendedById,
  attendedByName,
  amount,
  canEdit,
}: {
  serviceId: string;
  issueTypeId: string | null;
  issueTypeName: string | null;
  attendedById: string | null;
  attendedByName: string | null;
  amount: number | null;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [issueDraft, setIssueDraft] = useSyncedDraft(issueTypeId, (v) => v ?? "");
  const [attendedDraft, setAttendedDraft] = useSyncedDraft(attendedById, (v) => v ?? "");
  const [amountDraft, setAmountDraft] = useSyncedDraft(amount, (v) => (v === null ? "" : String(v)));
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  async function save() {
    const parsedAmount = parseAmountInput(amountDraft);
    if (parsedAmount === undefined) {
      setError("Service amount must be a number (0 or more)");
      return;
    }
    setSubmitting(true);
    setError(null);
    setSaved(false);
    try {
      const res = await fetch(`/api/services/${serviceId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          issueTypeId: issueDraft || null,
          attendedById: attendedDraft || null,
          amount: parsedAmount,
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(typeof data.error === "string" ? data.error : "Could not save the service details");
        setSubmitting(false);
        return;
      }
      setSaved(true);
      router.refresh();
      setSubmitting(false);
      setTimeout(() => setSaved(false), 3000);
    } catch {
      setError("Could not reach the server");
      setSubmitting(false);
    }
  }

  return (
    <div className="flex flex-col gap-3 rounded-xl border border-edge bg-surface p-4">
      <div>
        <h3 className="font-medium text-fg">Service details</h3>
        <p className="text-xs text-fg-muted">Feeds the downloadable reports on the Services page</p>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="flex flex-col gap-1">
          <label htmlFor="detail-issue-type" className="text-xs font-medium text-fg-muted">
            Issue type
          </label>
          {canEdit ? (
            <IssueTypeSelect
              id="detail-issue-type"
              value={issueDraft}
              onChange={setIssueDraft}
              disabled={submitting}
              className={fieldClass}
            />
          ) : (
            <span className="flex h-10 items-center text-sm text-fg">{issueTypeName ?? "—"}</span>
          )}
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor="detail-attended-by" className="text-xs font-medium text-fg-muted">
            Who attended (labour)
          </label>
          {canEdit ? (
            <ContractorSelect
              id="detail-attended-by"
              value={attendedDraft}
              onChange={setAttendedDraft}
              disabled={submitting}
              className={fieldClass}
            />
          ) : (
            <span className="flex h-10 items-center text-sm text-fg">{attendedByName ?? "—"}</span>
          )}
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor="detail-amount" className="text-xs font-medium text-fg-muted">
            Service amount (INR)
          </label>
          {canEdit ? (
            <input
              id="detail-amount"
              type="number"
              inputMode="decimal"
              min="0"
              step="0.01"
              value={amountDraft}
              disabled={submitting}
              onChange={(e) => setAmountDraft(e.target.value)}
              placeholder="e.g. 1500"
              className={fieldClass}
            />
          ) : (
            <span className="flex h-10 items-center text-sm text-fg">{formatAmount(amount)}</span>
          )}
        </div>
      </div>

      {canEdit && (
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={save}
            disabled={submitting}
            className="flex h-9 items-center justify-center rounded-lg bg-accent px-4 text-xs font-medium text-white transition-colors hover:bg-accent-2 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {submitting ? <Spinner className="h-3.5 w-3.5" /> : "Save"}
          </button>
          {saved && <span className="text-xs text-emerald-600 dark:text-emerald-400">Saved</span>}
          {error && <span className="text-xs text-red-600 dark:text-red-400">{error}</span>}
        </div>
      )}
    </div>
  );
}
