import { prisma } from "@/lib/prisma";
import { toPurchaseDetailData, type PurchaseDetailsContext } from "@/lib/purchase-details";
import { PURCHASE_DETAILS_ORDER } from "@/lib/purchase-details-server";

/** One confirmed order on /purchase-details. */
export interface PurchaseOrderRow {
  id: string;
  /** Where its changes are PATCHed. */
  apiPath: string;
  project: { id: string; name: string; clientName: string };
  /** Null only when the date was cleared but its details were kept. */
  orderConfirmedAt: string | null;
  purchase: PurchaseDetailsContext;
}

const HAS_ORDER = { OR: [{ orderConfirmedAt: { not: null } }, { purchaseDetails: { some: {} } }] };
const INCLUDE = {
  project: { select: { id: true, name: true, client: { select: { name: true } } } },
  purchaseDetails: { orderBy: PURCHASE_DETAILS_ORDER },
};

/** Every order ever confirmed, across all projects (finished ones included), newest first. */
export async function getPurchaseOrders(): Promise<PurchaseOrderRow[]> {
  const [items, glassPOs] = await Promise.all([
    prisma.procurementItem.findMany({ where: HAS_ORDER, include: INCLUDE }),
    prisma.glassPurchaseOrder.findMany({ where: HAS_ORDER, include: INCLUDE }),
  ]);

  const toRow = (order: (typeof items)[number] | (typeof glassPOs)[number], apiBase: string, label: string) => ({
    id: order.id,
    apiPath: `${apiBase}/${order.id}`,
    project: { id: order.project.id, name: order.project.name, clientName: order.project.client.name },
    orderConfirmedAt: order.orderConfirmedAt?.toISOString() ?? null,
    purchase: { label, items: order.purchaseDetails.map(toPurchaseDetailData) },
  });

  return [
    ...items.map((i) => toRow(i, "/api/procurement-items", i.itemType.charAt(0).toUpperCase() + i.itemType.slice(1))),
    ...glassPOs.map((po) => toRow(po, "/api/glass-purchase-orders", "Glass PO")),
  ].sort((a, b) => (b.orderConfirmedAt ?? "").localeCompare(a.orderConfirmedAt ?? ""));
}
