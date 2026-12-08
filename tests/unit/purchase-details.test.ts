import { describe, it, expect } from "vitest";
import {
  buildPurchaseDetailChanges,
  formatPurchaseAmount,
  formatPurchaseDate,
  hasPurchaseDetailChanges,
  toPurchaseDetailDraft,
  type PurchaseDetailData,
  type PurchaseDetailDraft,
} from "@/lib/purchase-details";

const saved: PurchaseDetailData = {
  id: "saved-1",
  brand: "Jindal",
  proformaInvoice: "PI-001",
  purchaseDate: "2026-12-01T00:00:00.000Z",
  amount: 125000.5,
};

function draft(overrides: Partial<PurchaseDetailDraft> = {}): PurchaseDetailDraft {
  return {
    key: 0,
    id: null,
    brand: "Hindalco",
    proformaInvoice: "PI-002",
    purchaseDate: "2026-12-07",
    amount: "5000",
    ...overrides,
  };
}

function changesFor(existing: PurchaseDetailData[], drafts: PurchaseDetailDraft[]) {
  const result = buildPurchaseDetailChanges(existing, drafts);
  if (!result.ok) throw new Error(result.error);
  return result.changes;
}

describe("buildPurchaseDetailChanges", () => {
  it("creates every new item, trimmed and with the date as midnight UTC", () => {
    expect(changesFor([], [draft({ brand: "  Hindalco " }), draft({ key: 1, brand: "Jindal", amount: "10.456" })])).toEqual({
      create: [
        { brand: "Hindalco", proformaInvoice: "PI-002", purchaseDate: "2026-12-07T00:00:00.000Z", amount: 5000 },
        { brand: "Jindal", proformaInvoice: "PI-002", purchaseDate: "2026-12-07T00:00:00.000Z", amount: 10.46 },
      ],
      update: [],
      deleteIds: [],
    });
  });

  it("ignores a new row nobody typed into, even though its date is prefilled", () => {
    const changes = changesFor([], [draft({ brand: " ", proformaInvoice: "", amount: "" })]);
    expect(hasPurchaseDetailChanges(changes)).toBe(false);
  });

  it("sends nothing for saved items left as they were", () => {
    expect(hasPurchaseDetailChanges(changesFor([saved], [toPurchaseDetailDraft(saved, 0)]))).toBe(false);
  });

  it("updates only the saved item that changed", () => {
    const other = { ...saved, id: "saved-2" };
    const changes = changesFor(
      [saved, other],
      [{ ...toPurchaseDetailDraft(saved, 0), amount: "130000" }, toPurchaseDetailDraft(other, 1)]
    );
    expect(changes.update.map((u) => [u.id, u.amount])).toEqual([["saved-1", 130000]]);
    expect(changes.create).toEqual([]);
    expect(changes.deleteIds).toEqual([]);
  });

  it("deletes a saved item whose row was removed", () => {
    expect(changesFor([saved], [])).toEqual({ create: [], update: [], deleteIds: ["saved-1"] });
  });

  it.each([
    ["brand", { brand: "" }],
    ["PI", { proformaInvoice: " " }],
    ["date", { purchaseDate: "" }],
    ["amount", { amount: "" }],
  ])("refuses a half-filled item missing its %s", (_label, overrides) => {
    expect(buildPurchaseDetailChanges([], [draft(overrides)]).ok).toBe(false);
  });

  it("refuses a saved item emptied out, rather than quietly ignoring it", () => {
    const emptied = draft({ id: "saved-1", brand: "", proformaInvoice: "", amount: "" });
    expect(buildPurchaseDetailChanges([saved], [emptied]).ok).toBe(false);
  });

  it.each(["0", "-5", "abc", "99999999999"])("refuses an amount of %s", (amount) => {
    expect(buildPurchaseDetailChanges([], [draft({ amount })]).ok).toBe(false);
  });
});

describe("formatting", () => {
  it("shows the picked day whatever the viewer's timezone", () => {
    expect(formatPurchaseDate("2026-12-01T00:00:00.000Z")).toBe("1 Dec 2026");
  });

  it("groups rupees the Indian way, with paise only when there are some", () => {
    expect(formatPurchaseAmount(1250000)).toBe("₹12,50,000");
    expect(formatPurchaseAmount(125000.5)).toBe("₹1,25,000.50");
  });
});
