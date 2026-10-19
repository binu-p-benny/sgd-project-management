"use client";

import { useState } from "react";

const REPORTS: { type: string; label: string; hint: string }[] = [
  { type: "monthly", label: "Monthly service report", hint: "Services, completed and amount per month" },
  { type: "attended", label: "Total service attended report", hint: "Services attended, by contractor" },
  { type: "repeat-clients", label: "Repeated services by client", hint: "Clients with 2+ services, with who attended first" },
  { type: "spend", label: "Total spend amount", hint: "Totals by month, contractor and issue type" },
  { type: "issues", label: "Common issues", hint: "How often each issue type comes up" },
];

const monthInputClass =
  "h-10 w-full rounded-lg border border-edge bg-bg px-2 text-sm text-fg outline-none focus:border-accent focus:ring-2 focus:ring-accent/30 sm:w-44";

/**
 * The downloadable Excel reports (see GET /api/services/reports). From/To limit every report to
 * services registered in that month range; both blank = all time. Each button is a plain link —
 * the route answers with an attachment, so the browser downloads it without leaving the page.
 */
export function ServiceReports() {
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const invalidRange = !!from && !!to && from > to;

  function href(type: string) {
    const params = new URLSearchParams({ type });
    if (from) params.set("from", from);
    if (to) params.set("to", to);
    return `/api/services/reports?${params.toString()}`;
  }

  const linkClass = (disabled: boolean) =>
    `flex items-start gap-2.5 rounded-lg border border-edge bg-bg px-3 py-2.5 text-left transition-colors ${
      disabled ? "pointer-events-none opacity-40" : "hover:border-teal-500/50 hover:bg-teal-500/5"
    }`;

  return (
    <section className="flex flex-col gap-3 rounded-xl border border-edge bg-surface p-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="font-medium text-fg">Reports</h2>
          <p className="text-xs text-fg-muted">Excel downloads · leave the months blank for all time</p>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <label className="flex flex-col gap-1 text-xs font-medium text-fg-muted">
            From month
            <input type="month" value={from} onChange={(e) => setFrom(e.target.value)} className={monthInputClass} />
          </label>
          <label className="flex flex-col gap-1 text-xs font-medium text-fg-muted">
            To month
            <input type="month" value={to} onChange={(e) => setTo(e.target.value)} className={monthInputClass} />
          </label>
          {(from || to) && (
            <button
              type="button"
              onClick={() => {
                setFrom("");
                setTo("");
              }}
              className="h-10 rounded-lg px-2 text-xs text-fg-muted hover:text-fg"
            >
              Clear
            </button>
          )}
        </div>
      </div>
      {invalidRange && <p className="text-xs text-red-600 dark:text-red-400">The From month is after the To month.</p>}

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {REPORTS.map((report) => (
          <a key={report.type} href={href(report.type)} download aria-disabled={invalidRange} className={linkClass(invalidRange)}>
            <svg viewBox="0 0 24 24" fill="none" strokeWidth={1.8} className="mt-0.5 h-4 w-4 shrink-0 stroke-current text-teal-600 dark:text-teal-400">
              <path d="M12 4v11m0 0-4-4m4 4 4-4M5 19h14" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <span>
              <span className="block text-sm font-medium text-fg">{report.label}</span>
              <span className="block text-xs text-fg-muted">{report.hint}</span>
            </span>
          </a>
        ))}
        <a href={href("all")} download aria-disabled={invalidRange} className={linkClass(invalidRange)}>
          <svg viewBox="0 0 24 24" fill="none" strokeWidth={1.8} className="mt-0.5 h-4 w-4 shrink-0 stroke-current text-teal-600 dark:text-teal-400">
            <path d="M4 6h16M4 12h16M4 18h10" strokeLinecap="round" />
          </svg>
          <span>
            <span className="block text-sm font-medium text-fg">All reports in one file</span>
            <span className="block text-xs text-fg-muted">Every report above as separate sheets</span>
          </span>
        </a>
      </div>
    </section>
  );
}
