"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ClientCombobox, type SelectedClient } from "@/components/clients/ClientCombobox";
import { Spinner } from "@/components/ui/Spinner";

export interface ServiceRequestView {
  id: string;
  reference: string;
  name: string;
  phone: string;
  location: string;
  description: string;
  issueType: string | null;
  status: "new" | "accepted" | "declined";
  declineReason: string | null;
  serviceId: string | null;
  handledBy: string | null;
  handledAt: string | null;
  createdAt: string;
  attachments: { id: string; fileName: string; contentType: string }[];
}

const fieldCls =
  "h-10 w-full rounded-lg border border-edge bg-bg px-3 text-sm text-fg outline-none focus:border-accent focus:ring-2 focus:ring-accent/30";

function formatDateTime(iso: string): string {
  return new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }).format(
    new Date(iso)
  );
}

export function ServiceRequestCard({ request: r }: { request: ServiceRequestView }) {
  const router = useRouter();
  const [mode, setMode] = useState<"accept" | "decline" | null>(null);
  const [client, setClient] = useState<SelectedClient | null>(null);
  const [title, setTitle] = useState(`${r.issueType ?? "Service request"} — ${r.reference}`);
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    if (mode === "accept" && !client) {
      setError("Pick the client, or add them as a new client");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(`/api/service-requests/${r.id}/${mode}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(mode === "accept" ? { clientId: client!.id, title } : { reason }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(typeof data.error === "string" ? data.error : "Couldn't save — try again");
        return;
      }
      if (mode === "accept" && data.serviceId) {
        router.push(`/services/${data.serviceId}`);
        return;
      }
      setMode(null);
      router.refresh();
    } catch {
      setError("Couldn't reach the server — try again");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="flex flex-col gap-3 rounded-xl border border-edge bg-surface p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-xs font-semibold text-fg-muted">{r.reference}</span>
            <span className="text-sm font-medium text-fg">{r.name}</span>
            <a href={`tel:${r.phone}`} className="text-sm text-accent hover:underline">
              {r.phone}
            </a>
            {r.issueType && (
              <span className="rounded-full bg-overlay px-2 py-0.5 text-[11px] font-medium text-fg-muted ring-1 ring-inset ring-edge">
                {r.issueType}
              </span>
            )}
          </div>
          <div className="mt-0.5 text-xs text-fg-muted">
            {r.location} · received {formatDateTime(r.createdAt)}
          </div>
        </div>
        {r.status === "new" && mode === null && (
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setMode("decline")}
              className="h-9 rounded-lg border border-edge px-3 text-xs font-medium text-fg-muted hover:text-fg"
            >
              Decline
            </button>
            <button
              type="button"
              onClick={() => setMode("accept")}
              className="h-9 rounded-lg bg-accent px-3 text-xs font-medium text-white hover:bg-accent-2"
            >
              Accept
            </button>
          </div>
        )}
      </div>

      <p className="whitespace-pre-wrap text-sm text-fg">{r.description}</p>

      {r.attachments.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {r.attachments.map((a) => {
            const href = `/api/service-requests/attachments/${a.id}`;
            return a.contentType.startsWith("image/") ? (
              <a key={a.id} href={href} target="_blank" rel="noreferrer" title={a.fileName}>
                {/* eslint-disable-next-line @next/next/no-img-element -- served by our own signed-in route, not next/image */}
                <img src={href} alt={a.fileName} className="h-20 w-20 rounded-lg border border-edge object-cover" />
              </a>
            ) : (
              <a
                key={a.id}
                href={href}
                target="_blank"
                rel="noreferrer"
                className="flex h-20 w-20 items-center justify-center rounded-lg border border-edge px-1 text-center text-[11px] text-accent hover:bg-overlay"
              >
                PDF · {a.fileName}
              </a>
            );
          })}
        </div>
      )}

      {r.status === "accepted" && (
        <div className="text-xs text-fg-muted">
          Accepted by {r.handledBy ?? "—"}
          {r.handledAt && ` on ${formatDateTime(r.handledAt)}`}
          {r.serviceId && (
            <>
              {" · "}
              <Link href={`/services/${r.serviceId}`} className="font-medium text-accent hover:underline">
                Open service
              </Link>
            </>
          )}
        </div>
      )}
      {r.status === "declined" && (
        <div className="text-xs text-fg-muted">
          Declined by {r.handledBy ?? "—"}
          {r.handledAt && ` on ${formatDateTime(r.handledAt)}`}: {r.declineReason}
        </div>
      )}

      {mode && (
        <div className="flex flex-col gap-3 rounded-lg border border-edge bg-overlay/40 p-3">
          {mode === "accept" ? (
            <>
              <div className="flex flex-col gap-1">
                <ClientCombobox value={client} onChange={setClient} />
                <span className="text-xs text-fg-subtle">
                  Search by name or phone ({r.phone}), or add them as a new client.
                </span>
              </div>
              <label className="flex flex-col gap-1.5 text-xs font-medium text-fg-muted">
                Service title
                <input value={title} onChange={(e) => setTitle(e.target.value)} className={fieldCls} />
              </label>
            </>
          ) : (
            <label className="flex flex-col gap-1.5 text-xs font-medium text-fg-muted">
              Reason for declining
              <input
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="E.g. not our installation, duplicate request"
                className={fieldCls}
              />
            </label>
          )}
          {error && <p className="text-xs text-red-600 dark:text-red-400">{error}</p>}
          <div className="flex justify-end gap-2">
            <button
              type="button"
              disabled={saving}
              onClick={() => {
                setMode(null);
                setError(null);
              }}
              className="h-9 rounded-lg border border-edge px-3 text-xs font-medium text-fg-muted hover:text-fg"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={submit}
              className="flex h-9 items-center rounded-lg bg-accent px-3 text-xs font-medium text-white hover:bg-accent-2 disabled:opacity-50"
            >
              {saving ? <Spinner className="h-3.5 w-3.5" /> : mode === "accept" ? "Create service" : "Decline request"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
