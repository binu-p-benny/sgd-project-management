/** The orange pill marking an escalated Additional works block (see WorkBlock.isEscalation) — on
 *  the block itself on the project page, and on each of its rows in /my-tasks and /open-work. */
export function EscalationBadge() {
  return (
    <span className="inline-flex shrink-0 items-center rounded-full bg-orange-500/10 px-2 py-0.5 text-[11px] font-semibold text-orange-700 ring-1 ring-inset ring-orange-500/30 dark:text-orange-400">
      Escalation
    </span>
  );
}
