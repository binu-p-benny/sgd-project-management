"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { PurchaseDetailsModal, PurchaseDetailsTable } from "@/components/procurement/PurchaseDetails";
import { formatPurchaseDate, type PurchaseDetailChanges } from "@/lib/purchase-details";
import type { PurchaseOrderRow } from "@/lib/purchase-orders";

const controlCls =
  "h-10 rounded-lg border border-edge bg-surface px-3 text-sm text-fg outline-none focus:border-accent focus:ring-2 focus:ring-accent/30";

function searchText({ project, purchase }: PurchaseOrderRow): string {
  return [project.name, project.clientName, purchase.label, ...purchase.items.flatMap((i) => [i.brand, i.proformaInvoice])]
    .join(" ")
    .toLowerCase();
}

export function PurchaseOrderList({ orders, canOpenProjects }: { orders: PurchaseOrderRow[]; canOpenProjects: boolean }) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [show, setShow] = useState<"all" | "missing" | "added">("all");
  const [editing, setEditing] = useState<PurchaseOrderRow | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const missingCount = orders.filter((o) => o.purchase.items.length === 0).length;
  const needle = query.trim().toLowerCase();
  const visible = orders.filter(
    (o) =>
      (show === "all" || (show === "missing") === (o.purchase.items.length === 0)) &&
      (!needle || searchText(o).includes(needle))
  );

  async function save(changes: PurchaseDetailChanges | null) {
    if (!editing) return;
    if (!changes) {
      setEditing(null);
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch(editing.apiPath, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ purchaseDetails: changes }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(typeof data.error === "string" ? data.error : "Couldn't save — try again");
        return;
      }
      setEditing(null);
      router.refresh();
    } catch {
      setError("Couldn't reach the server — try again");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <>
      <div className="flex flex-col gap-2 sm:flex-row">
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search project, client, brand, PI…"
          aria-label="Search orders"
          className={`${controlCls} w-full sm:max-w-sm`}
        />
        <select
          value={show}
          onChange={(e) => setShow(e.target.value as typeof show)}
          aria-label="Filter orders"
          className={controlCls}
        >
          <option value="all">All orders ({orders.length})</option>
          <option value="missing">No details yet ({missingCount})</option>
          <option value="added">Details added ({orders.length - missingCount})</option>
        </select>
      </div>

      {visible.length === 0 ? (
        <p className="rounded-lg border border-dashed border-edge-2 py-10 text-center text-sm text-fg-muted">
          {orders.length === 0 ? "No confirmed orders yet." : "No orders match."}
        </p>
      ) : (
        <div className="flex flex-col gap-3">
          {visible.map((order) => (
            <div key={order.id} className="flex flex-col gap-3 rounded-xl border border-edge bg-surface p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    {canOpenProjects ? (
                      <Link href={`/projects/${order.project.id}`} className="text-sm font-medium text-fg hover:underline">
                        {order.project.name}
                      </Link>
                    ) : (
                      <span className="text-sm font-medium text-fg">{order.project.name}</span>
                    )}
                    <span className="rounded-full bg-overlay px-2 py-0.5 text-[11px] font-medium text-fg-muted ring-1 ring-inset ring-edge">
                      {order.purchase.label}
                    </span>
                  </div>
                  <div className="text-xs text-fg-muted">
                    {order.project.clientName}
                    {order.orderConfirmedAt && ` · Order confirmed ${formatPurchaseDate(order.orderConfirmedAt)}`}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setEditing(order);
                  }}
                  className="text-xs font-medium text-accent hover:underline"
                >
                  {order.purchase.items.length === 0 ? "+ Add purchase details" : "Edit / add item"}
                </button>
              </div>
              {order.purchase.items.length > 0 && (
                <div className="overflow-x-auto">
                  <PurchaseDetailsTable items={order.purchase.items} />
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {editing && (
        <PurchaseDetailsModal
          purchase={editing.purchase}
          mode="manage"
          // The order's own date, not today: most of what's entered here is catching up on old orders.
          defaultDate={(editing.orderConfirmedAt ?? "").slice(0, 10)}
          submitting={submitting}
          error={error}
          onCancel={() => setEditing(null)}
          onConfirm={save}
        />
      )}
    </>
  );
}
