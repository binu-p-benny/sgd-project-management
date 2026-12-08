import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { getFutureWorkTasks, getUnifiedMyTasks } from "@/lib/unified-tasks";
import { getReviewQueueTasks } from "@/lib/task-reviews";
import { updateStepStatus } from "@/lib/step-actions";
import { createTestProject, ensureTestUsers, getStep, cleanupTestProjects } from "../helpers/db";
import { advanceThroughPhase1 } from "../helpers/scenarios";
import type { Department } from "@prisma/client";

let users: Record<Department, string>;

beforeAll(async () => {
  users = await ensureTestUsers();
});

afterAll(async () => {
  await cleanupTestProjects();
});

/** Distinct labels across one project's rows in a list; fails if the project has no rows there. */
function labelsFor(tasks: Awaited<ReturnType<typeof getUnifiedMyTasks>>, projectId: string) {
  const own = tasks.filter((t) => t.project.id === projectId);
  expect(own.length).toBeGreaterThan(0);
  return [...new Set(own.map((t) => t.projectBlockedLabel))];
}

describe("projectBlockedLabel", () => {
  it("reads Blocked for a Phase 1 block, and leaves other projects alone", async () => {
    const project = await createTestProject();
    const other = await createTestProject();
    const oneA = await getStep(project.id, "1A");
    await updateStepStatus(oneA.id, "blocked", users.hr_admin, { blockedReason: "client_hold" });

    const tasks = await getUnifiedMyTasks(null);
    expect(labelsFor(tasks, project.id)).toEqual(["Blocked"]);
    expect(labelsFor(tasks, other.id)).toEqual([undefined]);
    expect(labelsFor(await getFutureWorkTasks(null), project.id)).toEqual(["Blocked"]);
  });

  it("reads Temporarily blocked on every row after Phase 1, and clears once unblocked", async () => {
    const project = await createTestProject();
    await advanceThroughPhase1(project.id, users, "emergency");
    const twoD2 = await getStep(project.id, "2D2");
    await updateStepStatus(twoD2.id, "blocked", users.design_engineer, { blockedReason: "site_not_ready" });

    // The blocked step is Design Engineer's; every other row of the project says so too.
    const tasks = await getUnifiedMyTasks(null);
    expect(tasks.some((t) => t.project.id === project.id && t.status !== "blocked")).toBe(true);
    expect(labelsFor(tasks, project.id)).toEqual(["Temporarily blocked"]);
    expect(labelsFor(await getReviewQueueTasks(), project.id)).toEqual(["Temporarily blocked"]);

    await updateStepStatus(twoD2.id, "not_started", users.design_engineer);
    expect(labelsFor(await getUnifiedMyTasks(null), project.id)).toEqual([undefined]);
  });
});
