"use client";

import { useState } from "react";
import { createPortal } from "react-dom";
import { Spinner } from "@/components/ui/Spinner";
import {
  buildPurchaseDetailChanges,
  formatPurchaseAmount,
  formatPurchaseDate,
  hasPurchaseDetailChanges,
  isBlankPurchaseDraft,
  purchaseDetailsTotal,
  toPurchaseDetailDraft,
  type PurchaseDetailChanges,
  type PurchaseDetailData,
  type PurchaseDetailDraft,
  type PurchaseDetailsContext,
} from "@/lib/purchase-details";

const fieldCls =
  "h-9 w-full min-w-0 rounded-lg border border-edge bg-bg px-2.5 text-sm text-fg outline-none focus:border-accent focus:ring-2 focus:ring-accent/30 disabled:opacity-50";

/**
 * The purchase details form for one "Order confirmed" stage — opened either on the way to marking
 * that stage complete ("complete", where adding anything is optional) or later, to add to or
 * correct what was recorded ("manage"). Owns only its own draft rows; the caller does the saving
 * and reports failure back through `error`.
 *
 * Mount it only while open, so each opening starts from what's currently saved. Clicking outside
 * doesn't close it, unlike BlockedWorkModal: there can be several typed-in rows to lose here.
 */
export function PurchaseDetailsModal({
  purchase,
  mode,
  defaultDate,
  submitting,
  error,
  onCancel,
  onConfirm,
}: {
  purchase: PurchaseDetailsContext;
  mode: "complete" | "manage";
  /** yyyy-mm-dd a new item's date of purchase starts out as. */
  defaultDate: string;
  submitting: boolean;
  error: string | null;
  onCancel: () => void;
  /** Null when there's nothing to save — in "complete" mode the stage still gets completed. */
  onConfirm: (changes: PurchaseDetailChanges | null) => void;
}) {
  const newRow = (key: number): PurchaseDetailDraft => ({
    key,
    id: null,
    brand: "",
    proformaInvoice: "",
    purchaseDate: defaultDate,
    amount: "",
  });

  const [rows, setRows] = useState<PurchaseDetailDraft[]>(() =>
    purchase.items.length > 0 ? purchase.items.map(toPurchaseDetailDraft) : [newRow(0)]
  );
  const [localError, setLocalError] = useState<string | null>(null);

  function update(key: number, patch: Partial<PurchaseDetailDraft>) {
    setRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  }

  function confirm() {
    const result = buildPurchaseDetailChanges(purchase.items, rows);
    if (!result.ok) {
      setLocalError(result.error);
      return;
    }
    setLocalError(null);
    onConfirm(hasPurchaseDetailChanges(result.changes) ? result.changes : null);
  }

  const filledRows = rows.filter((r) => !isBlankPurchaseDraft(r));
  const total = purchaseDetailsTotal(filledRows.map((r) => ({ amount: Number(r.amount) || 0 })));
  const confirmLabel =
    mode === "manage" ? "Save" : filledRows.length > 0 ? "Save & mark complete" : "Mark complete without details";

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`${purchase.label} purchase details`}
        className="flex max-h-[85vh] w-full max-w-3xl flex-col gap-4 overflow-hidden rounded-xl border border-edge bg-surface p-5 text-left shadow-[var(--shadow-sm)]"
      >
        <div className="flex flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-base font-semibold text-fg">Purchase details</h3>
            <span className="rounded-full bg-overlay px-2 py-0.5 text-[11px] font-medium text-fg-muted ring-1 ring-inset ring-edge">
              {purchase.label} · Order confirmed
            </span>
          </div>
          <p className="text-xs text-fg-muted">
            {mode === "complete"
              ? "Add what was purchased for this order. Optional — you can add or change it later on the Purchase Details page."
              : "Add, correct or remove what was purchased for this order."}
          </p>
        </div>

        <div className="flex flex-col gap-3 overflow-y-auto">
          {rows.map((row, i) => (
            <fieldset
              key={row.key}
              disabled={submitting}
              className="grid grid-cols-1 gap-3 rounded-lg border border-edge p-3 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_9.5rem_9rem]"
            >
              <div className="flex items-center justify-between sm:col-span-2 lg:col-span-4">
                <span className="text-xs font-semibold text-fg-muted">Item {i + 1}</span>
                <button
                  type="button"
                  onClick={() => setRows((prev) => prev.filter((r) => r.key !== row.key))}
                  aria-label={`Remove item ${i + 1}`}
                  className="text-xs font-medium text-fg-muted hover:text-red-600 disabled:opacity-40 dark:hover:text-red-400"
                >
                  Remove
                </button>
              </div>
              <label className="flex min-w-0 flex-col gap-1 text-xs text-fg-muted">
                Brand
                <input
                  type="text"
                  className={fieldCls}
                  value={row.brand}
                  maxLength={200}
                  onChange={(e) => update(row.key, { brand: e.target.value })}
                />
              </label>
              <label className="flex min-w-0 flex-col gap-1 text-xs text-fg-muted">
                PI (proforma invoice)
                <input
                  type="text"
                  className={fieldCls}
                  value={row.proformaInvoice}
                  maxLength={200}
                  onChange={(e) => update(row.key, { proformaInvoice: e.target.value })}
                />
              </label>
              <label className="flex min-w-0 flex-col gap-1 text-xs text-fg-muted">
                Date of purchase
                <input
                  type="date"
                  className={fieldCls}
                  value={row.purchaseDate}
                  onChange={(e) => update(row.key, { purchaseDate: e.target.value })}
                />
              </label>
              <label className="flex min-w-0 flex-col gap-1 text-xs text-fg-muted">
                Amount (₹)
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  inputMode="decimal"
                  className={fieldCls}
                  value={row.amount}
                  onChange={(e) => update(row.key, { amount: e.target.value })}
                />
              </label>
            </fieldset>
          ))}

          <div className="flex items-center justify-between gap-3">
            <button
              type="button"
              disabled={submitting}
              onClick={() => setRows((prev) => [...prev, newRow(Math.max(-1, ...prev.map((r) => r.key)) + 1)])}
              className="text-xs font-medium text-accent hover:underline disabled:opacity-40"
            >
              + Add a new item
            </button>
            {filledRows.length > 1 && (
              <span className="text-xs text-fg-muted">
                Total <span className="font-mono font-medium tabular-nums text-fg">{formatPurchaseAmount(total)}</span>
              </span>
            )}
          </div>
        </div>

        {(localError || error) && (
          <div
            role="alert"
            className="rounded-lg bg-red-500/10 px-3 py-2 text-xs text-red-600 ring-1 ring-inset ring-red-500/25 dark:text-red-400"
          >
            {localError ?? error}
          </div>
        )}

        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            disabled={submitting}
            className="flex h-9 items-center rounded-lg border border-edge px-3 text-xs font-medium text-fg-muted hover:text-fg disabled:opacity-40"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={confirm}
            disabled={submitting}
            className="flex h-9 items-center rounded-lg bg-accent px-4 text-xs font-medium text-white hover:bg-accent-2 disabled:opacity-40"
          >
            {submitting ? <Spinner className="h-3.5 w-3.5" /> : confirmLabel}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}

/** Saved items, read-only, with a total once there's more than one. */
export function PurchaseDetailsTable({ items }: { items: PurchaseDetailData[] }) {
  return (
    <table className="w-full border-collapse text-left text-sm">
      <thead>
        <tr className="text-[11px] text-fg-subtle">
          <th className="py-1 pr-4 font-medium">Brand</th>
          <th className="py-1 pr-4 font-medium">PI</th>
          <th className="py-1 pr-4 font-medium">Date of purchase</th>
          <th className="py-1 text-right font-medium">Amount</th>
        </tr>
      </thead>
      <tbody>
        {items.map((item) => (
          <tr key={item.id} className="border-t border-edge text-fg">
            <td className="break-words py-1.5 pr-4">{item.brand}</td>
            <td className="break-words py-1.5 pr-4">{item.proformaInvoice}</td>
            <td className="whitespace-nowrap py-1.5 pr-4">{formatPurchaseDate(item.purchaseDate)}</td>
            <td className="whitespace-nowrap py-1.5 text-right font-mono tabular-nums">
              {formatPurchaseAmount(item.amount)}
            </td>
          </tr>
        ))}
        {items.length > 1 && (
          <tr className="border-t border-edge text-fg">
            <td colSpan={3} className="py-1.5 pr-4 text-xs text-fg-muted">
              Total
            </td>
            <td className="whitespace-nowrap py-1.5 text-right font-mono font-medium tabular-nums">
              {formatPurchaseAmount(purchaseDetailsTotal(items))}
            </td>
          </tr>
        )}
      </tbody>
    </table>
  );
}

/** The extra table row under "Order confirmed": what's been recorded so far, and the way in to
 *  add to or change it. Renders nothing when there's neither. */
export function PurchaseDetailsRow({
  purchase,
  canManage,
  colSpan,
  onManage,
}: {
  purchase: PurchaseDetailsContext;
  canManage: boolean;
  colSpan: number;
  onManage: () => void;
}) {
  const { items } = purchase;
  if (items.length === 0 && !canManage) return null;

  return (
    <tr>
      <td colSpan={colSpan} className="px-3 pb-3">
        {items.length === 0 ? (
          <button type="button" onClick={onManage} className="ml-8 text-xs font-medium text-accent hover:underline">
            + Add purchase details
          </button>
        ) : (
          <div className="ml-8 flex max-w-2xl flex-col gap-2 rounded-lg border border-edge bg-overlay/40 p-3">
            <div className="flex items-center justify-between gap-3">
              <span className="text-xs font-semibold text-fg-muted">Purchase details</span>
              {canManage && (
                <button type="button" onClick={onManage} className="text-xs font-medium text-accent hover:underline">
                  Edit / add item
                </button>
              )}
            </div>
            <PurchaseDetailsTable items={items} />
          </div>
        )}
      </td>
    </tr>
  );
}
