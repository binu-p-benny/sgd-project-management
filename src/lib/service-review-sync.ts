import { prisma } from "@/lib/prisma";
import { getServiceReviewPlannedDate } from "@/lib/service";

/**
 * A service's customer review lives in two places on its page — the Customer review card
 * (Service.reviewCompletedAt / reviewNote) and the "Customer review" work-item row
 * (ServiceItem.isCustomerReview), which is what puts the review in Project Engineer's /my-tasks.
 * They are one review: everything here keeps the two in step, whichever side is edited.
 */

export const CUSTOMER_REVIEW_TASK_LABEL = "Customer review";

/**
 * The service's Customer review row, created (or adopted) if it doesn't have one yet — called when
 * a service is marked completed, and before syncing a card save onto a row that isn't there. An
 * unlinked row someone already added by hand ("CUSTOMER REVIEW") is adopted rather than
 * duplicated. Either way its planned date is set to the card's own (2 working days after
 * completion), so the row and the card never disagree on when the review is due.
 */
export async function ensureCustomerReviewItem(service: { id: string; completedAt: Date }) {
  const plannedDate = getServiceReviewPlannedDate(service.completedAt);

  const linked = await prisma.serviceItem.findFirst({ where: { serviceId: service.id, isCustomerReview: true } });
  if (linked) {
    return linked.plannedDate.getTime() === plannedDate.getTime()
      ? linked
      : prisma.serviceItem.update({ where: { id: linked.id }, data: { plannedDate } });
  }

  const handAdded = await prisma.serviceItem.findFirst({
    where: { serviceId: service.id, taskLabel: { equals: CUSTOMER_REVIEW_TASK_LABEL, mode: "insensitive" } },
    orderBy: { createdAt: "asc" },
  });
  if (handAdded) {
    return prisma.serviceItem.update({ where: { id: handAdded.id }, data: { isCustomerReview: true, plannedDate } });
  }

  return prisma.serviceItem.create({
    data: {
      serviceId: service.id,
      taskLabel: CUSTOMER_REVIEW_TASK_LABEL,
      // Same department every hand-added review row used, and the one that follows up with clients.
      department: "project_engineer",
      plannedDate,
      isCustomerReview: true,
    },
  });
}

/** Card → row: the review's date and note were just saved on the service; mirror them onto its
 *  Customer review row (creating it first if the service is completed but has none). Clearing
 *  the date clears the row back to not done, pass/fail outcome included. */
export async function syncCustomerReviewItemFromService(service: {
  id: string;
  completedAt: Date | null;
  reviewCompletedAt: Date | null;
  reviewNote: string | null;
}) {
  const item = service.completedAt
    ? await ensureCustomerReviewItem({ id: service.id, completedAt: service.completedAt })
    : await prisma.serviceItem.findFirst({ where: { serviceId: service.id, isCustomerReview: true } });
  if (!item) return;

  await prisma.serviceItem.update({
    where: { id: item.id },
    data: {
      actualDate: service.reviewCompletedAt,
      note: service.reviewNote,
      ...(service.reviewCompletedAt === null ? { qcPassed: null } : {}),
    },
  });
}

/** Row → card: the Customer review row was just completed, edited or reverted (from the service
 *  page or /my-tasks); mirror its date and/or note onto the service's card. Only for a completed
 *  service — a review of one that's been reopened isn't a review yet. */
export async function syncServiceFromCustomerReviewItem(
  serviceId: string,
  changes: { actualDate?: Date | null; note?: string | null }
) {
  const service = await prisma.service.findUnique({ where: { id: serviceId }, select: { completedAt: true } });
  if (!service?.completedAt) return;

  await prisma.service.update({
    where: { id: serviceId },
    data: {
      ...(changes.actualDate !== undefined ? { reviewCompletedAt: changes.actualDate } : {}),
      ...(changes.note !== undefined ? { reviewNote: changes.note } : {}),
    },
  });
}
