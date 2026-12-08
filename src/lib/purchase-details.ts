/**
 * Purchase details: what was actually bought against an "Order confirmed" stage — brand, proforma
 * invoice, date and amount, any number of items per order. Shared by the section/hardware/gasket
 * orders and the glass PO.
 *
 * Deliberately free of Prisma and zod at runtime: the modal that edits these is a client component
 * (see PurchaseDetailsModal). The server half is purchase-details-server.ts.
 */

/** One saved item, as the client sees it. */
export interface PurchaseDetailData {
  id: string;
  brand: string;
  proformaInvoice: string;
  /** ISO, always midnight UTC of the picked day — see formatPurchaseDate. */
  purchaseDate: string;
  amount: number;
}

/** Everything an "Order confirmed" row needs to offer purchase details. */
export interface PurchaseDetailsContext {
  /** Which order this is — "Section", "Hardware", "Gasket" or "Glass PO". */
  label: string;
  items: PurchaseDetailData[];
}

/** One row of the modal's form, exactly as typed. */
export interface PurchaseDetailDraft {
  /** React key only. */
  key: number;
  /** Null until saved — tells an edit of an existing item apart from a new one. */
  id: string | null;
  brand: string;
  proformaInvoice: string;
  /** yyyy-mm-dd, straight from the date input. */
  purchaseDate: string;
  amount: string;
}

export interface PurchaseDetailInput {
  brand: string;
  proformaInvoice: string;
  purchaseDate: string;
  amount: number;
}

/**
 * The `purchaseDetails` part of a PATCH body. Sent as the specific changes made rather than the
 * full list, so saving from a page that loaded a while ago can't wipe out items someone else has
 * added since.
 */
export interface PurchaseDetailChanges {
  create: PurchaseDetailInput[];
  update: (PurchaseDetailInput & { id: string })[];
  deleteIds: string[];
}

/** Largest value the amount column (Decimal(12, 2)) can hold. */
export const MAX_PURCHASE_AMOUNT = 9_999_999_999.99;

export function toPurchaseDetailData(row: {
  id: string;
  brand: string;
  proformaInvoice: string;
  purchaseDate: Date;
  amount: unknown; // Prisma.Decimal, which can't cross to a client component as-is
}): PurchaseDetailData {
  return {
    id: row.id,
    brand: row.brand,
    proformaInvoice: row.proformaInvoice,
    purchaseDate: row.purchaseDate.toISOString(),
    amount: Number(row.amount),
  };
}

export function toPurchaseDetailDraft(item: PurchaseDetailData, key: number): PurchaseDetailDraft {
  return {
    key,
    id: item.id,
    brand: item.brand,
    proformaInvoice: item.proformaInvoice,
    purchaseDate: item.purchaseDate.slice(0, 10),
    amount: String(item.amount),
  };
}

/** A new row nobody has typed anything into — ignored on save. The date doesn't count, since it's
 *  prefilled. A saved item emptied out is *not* blank: that's a mistake to flag, not to ignore. */
export function isBlankPurchaseDraft(draft: PurchaseDetailDraft): boolean {
  return !draft.id && !draft.brand.trim() && !draft.proformaInvoice.trim() && !draft.amount.trim();
}

/** What saving `drafts` over the already-saved `existing` items amounts to, or why it can't be. */
export function buildPurchaseDetailChanges(
  existing: PurchaseDetailData[],
  drafts: PurchaseDetailDraft[]
): { ok: true; changes: PurchaseDetailChanges } | { ok: false; error: string } {
  const changes: PurchaseDetailChanges = { create: [], update: [], deleteIds: [] };
  const byId = new Map(existing.map((item) => [item.id, item]));

  for (const draft of drafts) {
    if (isBlankPurchaseDraft(draft)) continue;

    const brand = draft.brand.trim();
    const proformaInvoice = draft.proformaInvoice.trim();
    if (!brand || !proformaInvoice || !draft.purchaseDate || !draft.amount.trim()) {
      return { ok: false, error: "Fill in the brand, PI, date and amount for every item, or remove the item" };
    }
    const amount = Number(draft.amount);
    if (!Number.isFinite(amount) || amount <= 0) {
      return { ok: false, error: "Every amount must be more than 0" };
    }
    if (amount > MAX_PURCHASE_AMOUNT) {
      return { ok: false, error: "One of the amounts is too large" };
    }
    const input: PurchaseDetailInput = {
      brand,
      proformaInvoice,
      purchaseDate: new Date(draft.purchaseDate).toISOString(),
      amount: Math.round(amount * 100) / 100,
    };

    const saved = draft.id ? byId.get(draft.id) : undefined;
    if (!saved) {
      changes.create.push(input);
    } else if (
      saved.brand !== input.brand ||
      saved.proformaInvoice !== input.proformaInvoice ||
      saved.purchaseDate.slice(0, 10) !== draft.purchaseDate ||
      saved.amount !== input.amount
    ) {
      changes.update.push({ id: saved.id, ...input });
    }
  }

  const keptIds = new Set(drafts.map((d) => d.id));
  changes.deleteIds = existing.filter((item) => !keptIds.has(item.id)).map((item) => item.id);

  return { ok: true, changes };
}

export function hasPurchaseDetailChanges(changes: PurchaseDetailChanges): boolean {
  return changes.create.length > 0 || changes.update.length > 0 || changes.deleteIds.length > 0;
}

export function purchaseDetailsTotal(items: { amount: number }[]): number {
  return items.reduce((sum, item) => sum + item.amount, 0);
}

export function formatPurchaseAmount(amount: number): string {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: Number.isInteger(amount) ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(amount);
}

/** Pinned to UTC because that's what the stored value is midnight of — formatting it in the
 *  viewer's own zone would show the day before anywhere west of Greenwich. */
export function formatPurchaseDate(iso: string): string {
  return new Intl.DateTimeFormat("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(iso));
}
