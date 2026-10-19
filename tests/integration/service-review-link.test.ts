import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from "vitest";
import { NextRequest } from "next/server";
import type { Department } from "@prisma/client";
// Only getSession is faked — there's no request cookie in a test; the routes run for real.
vi.mock("@/lib/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth")>();
  return { ...actual, getSession: vi.fn() };
});
import { getSession } from "@/lib/auth";
import { PATCH as patchService } from "@/app/api/services/[id]/route";
import { PATCH as patchServiceItem } from "@/app/api/service-items/[id]/route";
import { getServiceReviewPlannedDate } from "@/lib/service";
import { getUnifiedMyTasks } from "@/lib/unified-tasks";
import { prisma, TEST_PREFIX, ensureTestUsers } from "../helpers/db";

const mockedGetSession = vi.mocked(getSession);
let users: Record<Department, string>;
let clientId: string;
const serviceIds: string[] = [];

beforeAll(async () => {
  users = await ensureTestUsers();
  clientId = (await prisma.client.create({ data: { name: `${TEST_PREFIX}review-link client`, phone: "9000000000", address: "N/A" } })).id;
});

beforeEach(() => {
  mockedGetSession.mockReset();
  mockedGetSession.mockResolvedValue({ userId: users.owner_admin, email: "o@test.local", name: "Test owner", department: "owner_admin" });
});

afterAll(async () => {
  await prisma.service.deleteMany({ where: { id: { in: serviceIds } } });
  await prisma.client.delete({ where: { id: clientId } }).catch(() => {});
});

async function newService(title: string) {
  const service = await prisma.service.create({ data: { title: `${TEST_PREFIX}${title}`, clientId } });
  serviceIds.push(service.id);
  return service;
}

function jsonRequest(url: string, body: unknown) {
  return new NextRequest(`http://localhost${url}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

const updateService = (id: string, body: unknown) => patchService(jsonRequest(`/api/services/${id}`, body), { params: Promise.resolve({ id }) });
const updateItem = (id: string, body: unknown) => patchServiceItem(jsonRequest(`/api/service-items/${id}`, body), { params: Promise.resolve({ id }) });
const reviewRows = (serviceId: string) => prisma.serviceItem.findMany({ where: { serviceId, isCustomerReview: true } });

describe("marking a service completed — its Customer review row", () => {
  it("creates one for Project Engineer, due on the card's own planned date", async () => {
    const service = await newService("creates row");
    expect((await updateService(service.id, { completed: true })).status).toBe(200);

    const completed = await prisma.service.findUniqueOrThrow({ where: { id: service.id } });
    const rows = await reviewRows(service.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ taskLabel: "Customer review", department: "project_engineer", actualDate: null });
    expect(rows[0].plannedDate).toEqual(getServiceReviewPlannedDate(completed.completedAt!));
  });

  it("adopts a hand-added CUSTOMER REVIEW row instead of adding a second one", async () => {
    const service = await newService("adopts row");
    const handAdded = await prisma.serviceItem.create({
      data: { serviceId: service.id, taskLabel: "CUSTOMER REVIEW", department: "project_engineer", plannedDate: new Date("2026-01-01") },
    });
    await updateService(service.id, { completed: true });

    const rows = await prisma.serviceItem.findMany({ where: { serviceId: service.id } });
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe(handAdded.id);
    expect(rows[0].isCustomerReview).toBe(true);
    expect(rows[0].plannedDate).not.toEqual(new Date("2026-01-01")); // now follows the card's planned date
  });

  it("a row already ticked off before completing fills the card instead of being wiped", async () => {
    const service = await newService("ticked early");
    const done = new Date("2026-10-10T00:00:00.000Z");
    await prisma.serviceItem.create({
      data: { serviceId: service.id, taskLabel: "Customer review", department: "project_engineer", plannedDate: done, actualDate: done, note: "Happy client" },
    });
    await updateService(service.id, { completed: true });

    const after = await prisma.service.findUniqueOrThrow({ where: { id: service.id } });
    expect(after.reviewCompletedAt).toEqual(done);
    expect(after.reviewNote).toBe("Happy client");
    expect((await reviewRows(service.id))[0].actualDate).toEqual(done);
  });
});

describe("keeping the card and the row in step", () => {
  it("saving the card completes the row with the same date and note — and clearing it reverts the row", async () => {
    const service = await newService("card to row");
    await updateService(service.id, { completed: true });
    const reviewedAt = new Date("2026-10-19T00:00:00.000Z");

    await updateService(service.id, { reviewCompletedAt: reviewedAt.toISOString(), reviewNote: "Very satisfied" });
    let [row] = await reviewRows(service.id);
    expect(row.actualDate).toEqual(reviewedAt);
    expect(row.note).toBe("Very satisfied");

    await updateService(service.id, { reviewCompletedAt: null, reviewNote: null });
    [row] = await reviewRows(service.id);
    expect(row.actualDate).toBeNull();
    expect(row.note).toBeNull();
  });

  it("completing the row (service page or /my-tasks) fills the card", async () => {
    const service = await newService("row to card");
    await updateService(service.id, { completed: true });
    const [row] = await reviewRows(service.id);
    const reviewedAt = new Date("2026-10-20T00:00:00.000Z");

    expect((await updateItem(row.id, { actualDate: reviewedAt.toISOString(), note: "Gave 5 stars" })).status).toBe(200);
    const after = await prisma.service.findUniqueOrThrow({ where: { id: service.id } });
    expect(after.reviewCompletedAt).toEqual(reviewedAt);
    expect(after.reviewNote).toBe("Gave 5 stars");

    // Reverting the row clears the card again.
    await updateItem(row.id, { actualDate: null });
    expect((await prisma.service.findUniqueOrThrow({ where: { id: service.id } })).reviewCompletedAt).toBeNull();
  });

  it("an ordinary row never touches the card", async () => {
    const service = await newService("ordinary row");
    await updateService(service.id, { completed: true });
    const other = await prisma.serviceItem.create({
      data: { serviceId: service.id, taskLabel: "Site visit", department: "project_engineer", plannedDate: new Date() },
    });
    await updateItem(other.id, { actualDate: new Date().toISOString(), note: "done" });
    expect((await prisma.service.findUniqueOrThrow({ where: { id: service.id } })).reviewCompletedAt).toBeNull();
  });

  it("reopening the service clears both the card and the row", async () => {
    const service = await newService("reopen");
    await updateService(service.id, { completed: true });
    await updateService(service.id, { reviewCompletedAt: new Date().toISOString(), reviewNote: "ok" });

    await updateService(service.id, { completed: false });
    const after = await prisma.service.findUniqueOrThrow({ where: { id: service.id } });
    expect([after.reviewCompletedAt, after.reviewNote]).toEqual([null, null]);
    const [row] = await reviewRows(service.id);
    expect([row.actualDate, row.note]).toEqual([null, null]);
  });
});

describe("/my-tasks", () => {
  it("the open Customer review row is Project Engineer's task", async () => {
    const service = await newService("my tasks");
    await updateService(service.id, { completed: true });
    const mine = (await getUnifiedMyTasks("project_engineer")).filter((t) => t.project.id === service.id);
    expect(mine.map((t) => t.taskLabel)).toEqual(["Customer review"]);
  });
});
