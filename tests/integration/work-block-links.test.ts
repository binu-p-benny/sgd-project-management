import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from "vitest";
import { NextRequest } from "next/server";
import type { Department } from "@prisma/client";
// Only getSession is faked — there's no request cookie in a test; the routes run for real.
vi.mock("@/lib/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth")>();
  return { ...actual, getSession: vi.fn() };
});
import { getSession } from "@/lib/auth";
import { POST as createBlock } from "@/app/api/projects/[id]/work-blocks/route";
import { PATCH as patchBlock } from "@/app/api/work-blocks/[id]/route";
import { getUnifiedMyTasks } from "@/lib/unified-tasks";
import { PRODUCTION_MATERIAL_DELIVERY_LABEL } from "@/lib/step-actions";
import { prisma, createTestProjectDayOne, ensureTestUsers, cleanupTestProjects, getStep, getProcurementItems } from "../helpers/db";

const mockedGetSession = vi.mocked(getSession);
let users: Record<Department, string>;

beforeAll(async () => {
  users = await ensureTestUsers();
});

beforeEach(() => {
  mockedGetSession.mockReset();
  mockedGetSession.mockResolvedValue({
    userId: users.owner_admin,
    email: "owner@test.local",
    name: "Test owner_admin",
    department: "owner_admin",
  });
});

afterAll(async () => {
  await cleanupTestProjects();
});

function post(projectId: string, body: unknown) {
  return createBlock(
    new NextRequest(`http://localhost/api/projects/${projectId}/work-blocks`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id: projectId }) }
  );
}

function patch(blockId: string, body: unknown) {
  return patchBlock(
    new NextRequest(`http://localhost/api/work-blocks/${blockId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id: blockId }) }
  );
}

describe("adding an Additional works block — Linked to + Escalation", () => {
  it("stores a link to a procurement tracker row and the escalation flag", async () => {
    const project = await createTestProjectDayOne();
    const section = (await getProcurementItems(project.id)).find((i) => i.itemType === "section")!;

    const res = await post(project.id, {
      label: "Section escalation",
      link: { kind: "procurement_item", id: section.id, stageLabel: "Arrived for powder coating" },
      isEscalation: true,
    });
    expect(res.status).toBe(201);
    const block = await prisma.workBlock.findUniqueOrThrow({ where: { id: (await res.json()).id } });
    expect(block).toMatchObject({
      linkedProcurementItemId: section.id,
      linkedStageLabel: "Arrived for powder coating",
      linkedPhaseStepId: null,
      linkedGlassPurchaseOrderId: null,
      isEscalation: true,
    });
  });

  it("links to a Phase 2 step, and stays unlinked / not escalated by default", async () => {
    const project = await createTestProjectDayOne();
    const twoD2 = await getStep(project.id, "2D2");

    const linked = await post(project.id, { label: "Remeasure", link: { kind: "phase_step", id: twoD2.id } });
    expect(linked.status).toBe(201);
    expect((await prisma.workBlock.findUniqueOrThrow({ where: { id: (await linked.json()).id } })).linkedPhaseStepId).toBe(twoD2.id);

    const plain = await post(project.id, { label: "Extra railing" });
    const plainBlock = await prisma.workBlock.findUniqueOrThrow({ where: { id: (await plain.json()).id } });
    expect(plainBlock.isEscalation).toBe(false);
    expect(plainBlock.linkedPhaseStepId).toBeNull();
  });

  it("refuses a Phase 1 step, another project's task, and a stage the tracker doesn't have", async () => {
    const project = await createTestProjectDayOne();
    const other = await createTestProjectDayOne();
    const oneA = await getStep(project.id, "1A");
    const otherTwoA = await getStep(other.id, "2A");
    const hardware = (await getProcurementItems(project.id)).find((i) => i.itemType === "hardware")!;

    const phase1 = await post(project.id, { label: "x", link: { kind: "phase_step", id: oneA.id } });
    expect(phase1.status).toBe(400);
    expect((await phase1.json()).error).toBe("Phase 1 steps can't be linked");

    expect((await post(project.id, { label: "x", link: { kind: "phase_step", id: otherTwoA.id } })).status).toBe(400);

    // Hardware has no powder-coating stage — that's Section only.
    const badStage = await post(project.id, {
      label: "x",
      link: { kind: "procurement_item", id: hardware.id, stageLabel: "Arrived for powder coating" },
    });
    expect(badStage.status).toBe(400);
    expect(await prisma.workBlock.count({ where: { projectId: project.id } })).toBe(0);
  });
});

describe("editing a block — PATCH /api/work-blocks/[id]", () => {
  it("relinks, toggles escalation and unlinks, leaving omitted fields alone", async () => {
    const project = await createTestProjectDayOne();
    const twoA = await getStep(project.id, "2A");
    const gasket = (await getProcurementItems(project.id)).find((i) => i.itemType === "gasket")!;
    const block = await prisma.workBlock.create({ data: { projectId: project.id, label: "Follow-up work", linkedPhaseStepId: twoA.id } });

    let res = await patch(block.id, { link: { kind: "procurement_item", id: gasket.id, stageLabel: "QC checked" }, isEscalation: true });
    expect(res.status).toBe(200);
    let stored = await prisma.workBlock.findUniqueOrThrow({ where: { id: block.id } });
    // Switching to a tracker row clears the old step link — at most one target at a time.
    expect(stored).toMatchObject({ linkedPhaseStepId: null, linkedProcurementItemId: gasket.id, linkedStageLabel: "QC checked", isEscalation: true });

    res = await patch(block.id, { label: "Renamed" });
    stored = await prisma.workBlock.findUniqueOrThrow({ where: { id: block.id } });
    expect(stored).toMatchObject({ label: "Renamed", linkedProcurementItemId: gasket.id, isEscalation: true });

    res = await patch(block.id, { link: null, isEscalation: false });
    stored = await prisma.workBlock.findUniqueOrThrow({ where: { id: block.id } });
    expect(stored).toMatchObject({ linkedProcurementItemId: null, linkedStageLabel: null, isEscalation: false });
  });

  it("won't rename the Production material Delivery block (its tracker finds it by label)", async () => {
    const project = await createTestProjectDayOne();
    const pmd = await prisma.workBlock.create({ data: { projectId: project.id, label: PRODUCTION_MATERIAL_DELIVERY_LABEL } });
    expect((await patch(pmd.id, { label: "Something else" })).status).toBe(400);
    expect((await patch(pmd.id, { isEscalation: true })).status).toBe(200);
  });

  it("is admin-editor only", async () => {
    const project = await createTestProjectDayOne();
    const block = await prisma.workBlock.create({ data: { projectId: project.id, label: "x" } });
    mockedGetSession.mockResolvedValue({ userId: users.purchase, email: "p@test.local", name: "Test purchase", department: "purchase" });
    expect((await patch(block.id, { isEscalation: true })).status).toBe(403);
  });
});

describe("/my-tasks — a block's rows carry its link and escalation", () => {
  it("shows the link in the row's sub-label and flags it as an escalation", async () => {
    const project = await createTestProjectDayOne();
    const section = (await getProcurementItems(project.id)).find((i) => i.itemType === "section")!;
    const block = await prisma.workBlock.create({
      data: {
        projectId: project.id,
        label: "Section escalation",
        isEscalation: true,
        linkedProcurementItemId: section.id,
        linkedStageLabel: "Arrived for powder coating",
      },
    });
    await prisma.workTask.create({
      data: { workBlockId: block.id, taskLabel: "Chase the powder coater", department: "purchase", plannedDate: new Date() },
    });

    const [row] = (await getUnifiedMyTasks("purchase")).filter((t) => t.project.id === project.id && t.kind === "work_task");
    expect(row.subTaskLabel).toBe("Section escalation · Section · Arrived for powder coating");
    expect(row.isEscalation).toBe(true);
  });
});
