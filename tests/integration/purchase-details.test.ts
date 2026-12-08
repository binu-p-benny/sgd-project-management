import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from "vitest";
import { NextRequest } from "next/server";
import type { Department } from "@prisma/client";

// Only getSession is faked (there's no request cookie to read in a test) — the real department
// checks the routes make next to it are part of what's under test.
vi.mock("@/lib/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth")>();
  return { ...actual, getSession: vi.fn() };
});

import { getSession } from "@/lib/auth";
import { PATCH as patchItemRoute } from "@/app/api/procurement-items/[id]/route";
import { PATCH as patchGlassRoute } from "@/app/api/glass-purchase-orders/[id]/route";
import { clearProcurementFromStage, resetProcurementItem, PROCUREMENT_LIFECYCLE } from "@/lib/procurement";
import { revertStep } from "@/lib/step-actions";
import { getPurchaseOrders } from "@/lib/purchase-orders";
import { getUnifiedMyTasks } from "@/lib/unified-tasks";
import { prisma, createTestProject, ensureTestUsers, cleanupTestProjects, getStep } from "../helpers/db";
import { advanceThroughPhase1, advanceThroughPhase2, completeGlassPO, patchProcurementItem } from "../helpers/scenarios";

let users: Record<Department, string>;
const mockedGetSession = vi.mocked(getSession);

beforeAll(async () => {
  users = await ensureTestUsers();
});

beforeEach(() => {
  mockedGetSession.mockReset();
});

afterAll(async () => {
  await cleanupTestProjects();
});

function actAs(department: Department) {
  mockedGetSession.mockResolvedValue({
    userId: users[department],
    email: `${department}@test.local`,
    name: `Test ${department}`,
    department,
  });
}

function request(body: unknown) {
  return new NextRequest("http://localhost/api", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}
const patchItem = (id: string, body: unknown) => patchItemRoute(request(body), { params: Promise.resolve({ id }) });
const patchGlass = (id: string, body: unknown) => patchGlassRoute(request(body), { params: Promise.resolve({ id }) });

const ORDER_DATE = "2026-12-07T00:00:00.000Z";
const purchase = (overrides: Record<string, unknown> = {}) => ({
  brand: "Jindal",
  proformaInvoice: "PI-001",
  purchaseDate: "2026-12-05T00:00:00.000Z",
  amount: 125000.5,
  ...overrides,
});

async function phase2Project() {
  const project = await createTestProject();
  await advanceThroughPhase1(project.id, users, "emergency");
  const items = await prisma.procurementItem.findMany({ where: { projectId: project.id } });
  const byType = Object.fromEntries(items.map((i) => [i.itemType, i]));
  return { project, section: byType.section, hardware: byType.hardware, gasket: byType.gasket };
}

async function phase3Project() {
  const project = await createTestProject();
  await advanceThroughPhase1(project.id, users, "emergency");
  await advanceThroughPhase2(project.id, users);
  const glassPO = await prisma.glassPurchaseOrder.findUniqueOrThrow({ where: { projectId: project.id } });
  return { project, glassPO };
}

const itemPurchases = (procurementItemId: string) =>
  prisma.purchaseDetail.findMany({ where: { procurementItemId }, orderBy: { createdAt: "asc" } });
const glassPurchases = (glassPurchaseOrderId: string) =>
  prisma.purchaseDetail.findMany({ where: { glassPurchaseOrderId }, orderBy: { createdAt: "asc" } });

describe("purchase details on a procurement item's Order confirmed", () => {
  it.each(["section", "hardware", "gasket"] as const)(
    "%s: marks the order confirmed and records several items in one go",
    async (itemType) => {
      const item = (await phase2Project())[itemType];
      actAs("purchase");

      const res = await patchItem(item.id, {
        orderConfirmedAt: ORDER_DATE,
        orderNote: null,
        purchaseDetails: { create: [purchase(), purchase({ brand: "Hindalco", proformaInvoice: "PI-002", amount: 900 })] },
      });
      expect(res.status).toBe(200);

      const saved = await prisma.procurementItem.findUniqueOrThrow({ where: { id: item.id } });
      expect(saved.orderConfirmedAt?.toISOString()).toBe(ORDER_DATE);
      const rows = await itemPurchases(item.id);
      expect(rows.map((r) => [r.brand, r.proformaInvoice, r.purchaseDate.toISOString(), Number(r.amount)])).toEqual([
        ["Jindal", "PI-001", "2026-12-05T00:00:00.000Z", 125000.5],
        ["Hindalco", "PI-002", "2026-12-05T00:00:00.000Z", 900],
      ]);
    }
  );

  it("is optional — the order can be confirmed without any", async () => {
    const { hardware } = await phase2Project();
    actAs("purchase");
    expect((await patchItem(hardware.id, { orderConfirmedAt: ORDER_DATE })).status).toBe(200);
    expect(await itemPurchases(hardware.id)).toEqual([]);
  });

  it("adds, edits and removes items afterwards without touching the order date", async () => {
    const { hardware } = await phase2Project();
    actAs("purchase");
    await patchItem(hardware.id, {
      orderConfirmedAt: ORDER_DATE,
      purchaseDetails: { create: [purchase(), purchase({ brand: "To remove" })] },
    });
    const [first, second] = await itemPurchases(hardware.id);

    const res = await patchItem(hardware.id, {
      purchaseDetails: {
        create: [purchase({ brand: "Added later" })],
        update: [{ id: first.id, ...purchase({ amount: 1 }) }],
        deleteIds: [second.id],
      },
    });
    expect(res.status).toBe(200);

    expect((await itemPurchases(hardware.id)).map((r) => [r.brand, Number(r.amount)])).toEqual([
      ["Jindal", 1],
      ["Added later", 125000.5],
    ]);
    const saved = await prisma.procurementItem.findUniqueOrThrow({ where: { id: hardware.id } });
    expect(saved.orderConfirmedAt?.toISOString()).toBe(ORDER_DATE);
  });

  it("keeps the items when the order date alone is cleared", async () => {
    const { hardware } = await phase2Project();
    actAs("purchase");
    await patchItem(hardware.id, { orderConfirmedAt: ORDER_DATE, purchaseDetails: { create: [purchase()] } });
    await patchItem(hardware.id, { orderConfirmedAt: null });
    expect(await itemPurchases(hardware.id)).toHaveLength(1);
  });

  it.each(["accounts", "design_engineer"] as const)("is closed to %s, which doesn't own the order row", async (dept) => {
    const { hardware } = await phase2Project();
    actAs(dept);
    expect((await patchItem(hardware.id, { purchaseDetails: { create: [purchase()] } })).status).toBe(403);
    expect(await itemPurchases(hardware.id)).toEqual([]);
  });

  it.each(["owner_admin", "hr_admin", "operations_manager", "project_engineer"] as const)(
    "is open to %s, same as the order row itself",
    async (dept) => {
      const { hardware } = await phase2Project();
      actAs(dept);
      expect((await patchItem(hardware.id, { purchaseDetails: { create: [purchase()] } })).status).toBe(200);
    }
  );

  it.each([
    ["no brand", { brand: "  " }],
    ["no PI", { proformaInvoice: "" }],
    ["a bad date", { purchaseDate: "yesterday" }],
    ["a zero amount", { amount: 0 }],
    ["an amount too big to store", { amount: 99_999_999_999 }],
  ])("rejects an item with %s, and leaves the order unconfirmed", async (_label, overrides) => {
    const { hardware } = await phase2Project();
    actAs("purchase");
    const res = await patchItem(hardware.id, {
      orderConfirmedAt: ORDER_DATE,
      purchaseDetails: { create: [purchase(overrides)] },
    });
    expect(res.status).toBe(400);
    expect((await prisma.procurementItem.findUniqueOrThrow({ where: { id: hardware.id } })).orderConfirmedAt).toBeNull();
  });

  it("can't reach another order's items, and saves nothing when it tries", async () => {
    const { hardware, gasket } = await phase2Project();
    actAs("purchase");
    await patchItem(gasket.id, { purchaseDetails: { create: [purchase({ brand: "Gasket's own" })] } });
    const [gaskets] = await itemPurchases(gasket.id);

    const res = await patchItem(hardware.id, {
      orderConfirmedAt: ORDER_DATE,
      purchaseDetails: {
        create: [purchase()],
        update: [{ id: gaskets.id, ...purchase({ brand: "Hijacked" }) }],
      },
    });
    expect(res.status).toBe(409);
    // A string, so the form can show it as it is.
    expect(typeof (await res.json()).error).toBe("string");
    expect((await prisma.procurementItem.findUniqueOrThrow({ where: { id: hardware.id } })).orderConfirmedAt).toBeNull();
    expect(await itemPurchases(hardware.id)).toEqual([]);

    await patchItem(hardware.id, { purchaseDetails: { deleteIds: [gaskets.id] } });
    expect((await itemPurchases(gasket.id)).map((r) => r.brand)).toEqual(["Gasket's own"]);
  });
});

describe("purchase details on the glass PO's Order confirmed", () => {
  it("marks the order confirmed and records several items in one go", async () => {
    const { glassPO } = await phase3Project();
    actAs("purchase");
    const res = await patchGlass(glassPO.id, {
      orderConfirmedAt: ORDER_DATE,
      purchaseDetails: { create: [purchase({ brand: "Saint-Gobain" }), purchase({ brand: "AIS" })] },
    });
    expect(res.status).toBe(200);
    const saved = await prisma.glassPurchaseOrder.findUniqueOrThrow({ where: { id: glassPO.id } });
    expect(saved.orderConfirmedAt?.toISOString()).toBe(ORDER_DATE);
    expect((await glassPurchases(glassPO.id)).map((r) => r.brand)).toEqual(["Saint-Gobain", "AIS"]);
  });

  it.each(["accounts", "design_engineer"] as const)("is closed to %s", async (dept) => {
    const { glassPO } = await phase3Project();
    actAs(dept);
    expect((await patchGlass(glassPO.id, { purchaseDetails: { create: [purchase()] } })).status).toBe(403);
  });

  it("reports an item someone else already removed", async () => {
    const { glassPO } = await phase3Project();
    actAs("purchase");
    const res = await patchGlass(glassPO.id, { purchaseDetails: { update: [{ id: "gone", ...purchase() }] } });
    expect(res.status).toBe(409);
  });
});

describe("a purchase detail always belongs to exactly one order", () => {
  it("is refused by the database with no order, or with two", async () => {
    const { glassPO, project } = await phase3Project();
    const item = await prisma.procurementItem.findFirstOrThrow({ where: { projectId: project.id } });
    const data = { brand: "x", proformaInvoice: "x", purchaseDate: new Date(), amount: 1 };
    await expect(prisma.purchaseDetail.create({ data })).rejects.toThrow();
    await expect(
      prisma.purchaseDetail.create({ data: { ...data, procurementItemId: item.id, glassPurchaseOrderId: glassPO.id } })
    ).rejects.toThrow();
  });
});

describe("the Order confirmed row on /my-tasks", () => {
  it("carries the order's purchase details for Purchase, and no other row does", async () => {
    const { project, hardware } = await phase2Project();
    const done = new Date();
    await patchProcurementItem(project.id, "hardware", users.purchase, {
      requirementCreatedAt: done,
      quoteCreatedAt: done,
      paymentSettledAt: done,
    });
    await patchProcurementItem(project.id, "gasket", users.purchase, { requirementCreatedAt: done });
    await prisma.purchaseDetail.create({
      data: { procurementItemId: hardware.id, brand: "Dorma", proformaInvoice: "PI-9", purchaseDate: new Date(ORDER_DATE), amount: 10 },
    });

    const tasks = (await getUnifiedMyTasks("purchase")).filter((t) => t.project.id === project.id);
    const withPurchase = tasks.filter((t) => t.purchase);
    expect(withPurchase.map((t) => [t.taskLabel, t.subTaskLabel])).toEqual([["Order confirmed", "Hardware"]]);
    expect(withPurchase[0].purchase).toMatchObject({
      label: "Hardware",
      items: [{ brand: "Dorma", proformaInvoice: "PI-9", purchaseDate: ORDER_DATE, amount: 10 }],
    });
    // Gasket is still at Quote created — an ordinary row.
    expect(tasks.find((t) => t.subTaskLabel === "Gasket")).toBeDefined();
  });
});

describe("what happens to purchase details when the order is undone", () => {
  async function withHardwarePurchase() {
    const { project, hardware } = await phase2Project();
    await prisma.purchaseDetail.create({
      data: { procurementItemId: hardware.id, brand: "x", proformaInvoice: "x", purchaseDate: new Date(), amount: 1 },
    });
    return { project, hardware };
  }
  const stage = (label: string) => PROCUREMENT_LIFECYCLE.findIndex((s) => s.label === label);

  it("a reset reaching the order clears them", async () => {
    const { project, hardware } = await withHardwarePurchase();
    await clearProcurementFromStage(project.id, stage("order confirmations and purchase details"));
    expect(await itemPurchases(hardware.id)).toEqual([]);
  });

  it("a reset of only later stages keeps them", async () => {
    const { project, hardware } = await withHardwarePurchase();
    await clearProcurementFromStage(project.id, stage("arrival dates"));
    expect(await itemPurchases(hardware.id)).toHaveLength(1);
  });

  it("restarting the item clears them", async () => {
    const { hardware } = await withHardwarePurchase();
    await resetProcurementItem(hardware.id, new Date());
    expect(await itemPurchases(hardware.id)).toEqual([]);
  });

  async function withGlassPurchase() {
    const { project, glassPO } = await phase3Project();
    await completeGlassPO(project.id, users.purchase);
    await prisma.purchaseDetail.create({
      data: { glassPurchaseOrderId: glassPO.id, brand: "x", proformaInvoice: "x", purchaseDate: new Date(), amount: 1 },
    });
    return { project, glassPO };
  }

  it("a confirmed revert of 3A clears the glass PO's", async () => {
    const { project, glassPO } = await withGlassPurchase();
    const threeA = await getStep(project.id, "3A");
    await revertStep(threeA.id, users.owner_admin, { reason: "Wrong order", clearDerivedProcurement: true });
    expect(await glassPurchases(glassPO.id)).toEqual([]);
  });

  it("a confirmed revert further upstream, which takes 3A with it, clears them too", async () => {
    const { project, glassPO } = await withGlassPurchase();
    const oneC = await getStep(project.id, "1C");
    await revertStep(oneC.id, users.owner_admin, { reason: "Redo", clearDerivedProcurement: true });
    expect(await glassPurchases(glassPO.id)).toEqual([]);
  });

  it("un-checking a QC box walks 3A back without losing the glass PO's", async () => {
    const { project, glassPO } = await withGlassPurchase();
    await patchProcurementItem(project.id, "gasket", users.purchase, { qcCheckedAt: null });
    expect((await getStep(project.id, "3A")).status).toBe("not_started");
    expect(await glassPurchases(glassPO.id)).toHaveLength(1);
  });
});

describe("adding details to an order confirmed long ago", () => {
  it("leaves every planned date and step alone", async () => {
    const { project, hardware } = await phase2Project();
    await patchProcurementItem(project.id, "hardware", users.purchase, { orderConfirmedAt: new Date(ORDER_DATE) });
    // Dates a recalculation would certainly replace — if one ran, this step would move.
    const stale = new Date("2020-01-01T00:00:00.000Z");
    await prisma.phaseStep.updateMany({
      where: { projectId: project.id },
      data: { plannedStartDate: stale, plannedEndDate: stale },
    });
    const snapshot = () => prisma.phaseStep.findMany({ where: { projectId: project.id }, orderBy: { id: "asc" } });
    const steps = await snapshot();
    const before = await prisma.procurementItem.findUniqueOrThrow({ where: { id: hardware.id } });

    actAs("purchase");
    expect((await patchItem(hardware.id, { purchaseDetails: { create: [purchase()] } })).status).toBe(200);

    expect(await itemPurchases(hardware.id)).toHaveLength(1);
    expect(await snapshot()).toEqual(steps);
    expect(await prisma.procurementItem.findUniqueOrThrow({ where: { id: hardware.id } })).toEqual(before);
  });

  it("leaves steps alone for the glass PO too", async () => {
    const { project, glassPO } = await phase3Project();
    const snapshot = () => prisma.phaseStep.findMany({ where: { projectId: project.id }, orderBy: { id: "asc" } });
    const steps = await snapshot();
    actAs("purchase");
    expect((await patchGlass(glassPO.id, { purchaseDetails: { create: [purchase()] } })).status).toBe(200);
    expect(await glassPurchases(glassPO.id)).toHaveLength(1);
    expect(await snapshot()).toEqual(steps);
  });

  it("is still refused to other departments", async () => {
    const { hardware } = await phase2Project();
    actAs("accounts");
    expect((await patchItem(hardware.id, { purchaseDetails: { create: [purchase()] } })).status).toBe(403);
  });
});

describe("getPurchaseOrders", () => {
  it("lists confirmed orders only, with their details", async () => {
    const { project, hardware, gasket } = await phase2Project();
    await prisma.procurementItem.update({ where: { id: gasket.id }, data: { orderConfirmedAt: null } });
    actAs("purchase");
    await patchItem(hardware.id, { orderConfirmedAt: ORDER_DATE, purchaseDetails: { create: [purchase()] } });

    const own = (await getPurchaseOrders()).filter((o) => o.project.id === project.id);
    expect(own.map((o) => o.id)).not.toContain(gasket.id);
    const row = own.find((o) => o.id === hardware.id);
    expect(row?.apiPath).toBe(`/api/procurement-items/${hardware.id}`);
    expect(row?.purchase.label).toBe("Hardware");
    expect(row?.purchase.items.map((i) => i.brand)).toEqual(["Jindal"]);
  });
});
