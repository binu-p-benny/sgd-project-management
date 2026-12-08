import type { ProjectBlockedLabel } from "@/lib/unified-tasks";

/** Marks a task whose *project* is blocked right now, whether or not the task itself is — so
 *  whoever owns it knows before spending time on it. Information only: nothing is disabled. */
export function ProjectBlockedBadge({ label }: { label: ProjectBlockedLabel | undefined }) {
  if (!label) return null;
  return (
    <span className="inline-flex shrink-0 items-center rounded-full bg-red-500/10 px-2 py-0.5 text-[11px] font-semibold text-red-700 ring-1 ring-inset ring-red-500/30 dark:text-red-400">
      Project {label.toLowerCase()}
    </span>
  );
}
