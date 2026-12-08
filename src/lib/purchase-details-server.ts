import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { MAX_PURCHASE_AMOUNT } from "@/lib/purchase-details";

const purchaseDetailFields = z.object({
  brand: z.string().trim().min(1).max(200),
  proformaInvoice: z.string().trim().min(1).max(200),
  purchaseDate: z
    .string()
    .datetime()
    .transform((v) => new Date(v)),
  amount: z.number().positive().max(MAX_PURCHASE_AMOUNT),
});

/** The optional `purchaseDetails` key of the procurement-item and glass-PO PATCH bodies — see
 *  PurchaseDetailChanges for why it's a set of changes rather than the whole list. */
export const purchaseDetailChangesSchema = z.object({
  create: z.array(purchaseDetailFields).max(100).optional().default([]),
  update: z
    .array(purchaseDetailFields.extend({ id: z.string() }))
    .max(100)
    .optional()
    .default([]),
  deleteIds: z.array(z.string()).max(100).optional().default([]),
});

type Parent = { procurementItemId: string } | { glassPurchaseOrderId: string };

/** Display order everywhere these are read: the order they were added in. */
export const PURCHASE_DETAILS_ORDER = [{ createdAt: "asc" as const }, { id: "asc" as const }];

/** Thrown when an item being edited is no longer there — removed by someone else in the meantime,
 *  or never part of this order. Routes turn it into a 409. */
export class PurchaseDetailGoneError extends Error {
  constructor() {
    super("One of these purchase items was removed by someone else — refresh the page and try again");
  }
}

/**
 * Applies one set of changes to an order's purchase details. Run inside the same transaction as
 * the order's own update, so marking "Order confirmed" and recording what was bought either both
 * happen or neither does. Every write is scoped to `parent` as well as the row's own id, so a
 * request against one order can never reach another order's items.
 */
export async function applyPurchaseDetailChanges(
  tx: Pick<typeof prisma, "purchaseDetail">,
  parent: Parent,
  changes: z.output<typeof purchaseDetailChangesSchema>
): Promise<void> {
  for (const { id, ...data } of changes.update) {
    const { count } = await tx.purchaseDetail.updateMany({ where: { id, ...parent }, data });
    if (count === 0) throw new PurchaseDetailGoneError();
  }
  if (changes.deleteIds.length > 0) {
    await tx.purchaseDetail.deleteMany({ where: { id: { in: changes.deleteIds }, ...parent } });
  }
  // One at a time rather than createMany: each row then gets its own created_at, which is what
  // keeps the items in the order they were entered (see PURCHASE_DETAILS_ORDER).
  for (const data of changes.create) {
    await tx.purchaseDetail.create({ data: { ...data, ...parent } });
  }
}
