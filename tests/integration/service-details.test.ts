import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from "vitest";
import { NextRequest } from "next/server";
import ExcelJS from "exceljs";
import type { Department } from "@prisma/client";
// Only getSession is faked — there's no request cookie in a test; the routes run for real.
vi.mock("@/lib/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth")>();
  return { ...actual, getSession: vi.fn() };
});
import { getSession } from "@/lib/auth";
import { POST as createService } from "@/app/api/services/route";
import { PATCH as patchService } from "@/app/api/services/[id]/route";
import { POST as createIssueType, GET as listIssueTypes } from "@/app/api/service-issue-types/route";
import { GET as downloadReport } from "@/app/api/services/reports/route";
import { prisma, TEST_PREFIX, ensureTestUsers } from "../helpers/db";

const mockedGetSession = vi.mocked(getSession);
let users: Record<Department, string>;
let clientId: string;
let contractorId: string;
const serviceIds: string[] = [];
const issueTypeIds: string[] = [];

function signInAs(department: Department) {
  mockedGetSession.mockResolvedValue({
    userId: users[department],
    email: `${department}@test.local`,
    name: `Test ${department}`,
    department,
  });
}

function jsonRequest(url: string, method: string, body?: unknown) {
  return new NextRequest(`http://localhost${url}`, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

beforeAll(async () => {
  users = await ensureTestUsers();
  clientId = (await prisma.client.create({ data: { name: `${TEST_PREFIX}service-details client`, phone: "9000000000", address: "N/A" } })).id;
  contractorId = (await prisma.contractor.create({ data: { name: `${TEST_PREFIX}ALI`, phone: "9000000001", address: "N/A" } })).id;
});

beforeEach(() => {
  mockedGetSession.mockReset();
});

afterAll(async () => {
  await prisma.service.deleteMany({ where: { id: { in: serviceIds } } });
  await prisma.serviceIssueType.deleteMany({ where: { id: { in: issueTypeIds } } });
  await prisma.contractor.delete({ where: { id: contractorId } }).catch(() => {});
  await prisma.client.delete({ where: { id: clientId } }).catch(() => {});
});

describe("service create/edit — who attended, amount, issue type", () => {
  it("stores all three on create, and they stay optional", async () => {
    signInAs("owner_admin");
    const res = await createService(
      jsonRequest("/api/services", "POST", {
        title: `${TEST_PREFIX}Lock complaint`,
        clientId,
        attendedById: contractorId,
        amount: 1250.5,
        issueTypeId: "issue_type_lock", // seeded by the migration
      })
    );
    expect(res.status).toBe(201);
    const { id } = await res.json();
    serviceIds.push(id);

    const stored = await prisma.service.findUniqueOrThrow({ where: { id } });
    expect(stored.attendedById).toBe(contractorId);
    expect(stored.amount?.toNumber()).toBe(1250.5);
    expect(stored.issueTypeId).toBe("issue_type_lock");

    const bare = await createService(jsonRequest("/api/services", "POST", { title: `${TEST_PREFIX}Bare`, clientId }));
    expect(bare.status).toBe(201);
    const bareRow = await prisma.service.findUniqueOrThrow({ where: { id: (await bare.json()).id } });
    serviceIds.push(bareRow.id);
    expect([bareRow.attendedById, bareRow.amount, bareRow.issueTypeId]).toEqual([null, null, null]);
  });

  it("rejects a contractor or issue type that doesn't exist with a readable 400", async () => {
    signInAs("owner_admin");
    const badContractor = await createService(
      jsonRequest("/api/services", "POST", { title: `${TEST_PREFIX}x`, clientId, attendedById: "nope" })
    );
    expect(badContractor.status).toBe(400);
    expect((await badContractor.json()).error).toBe("Contractor not found");

    const badIssue = await createService(jsonRequest("/api/services", "POST", { title: `${TEST_PREFIX}x`, clientId, issueTypeId: "nope" }));
    expect(badIssue.status).toBe(400);
    expect((await badIssue.json()).error).toBe("Issue type not found");

    const negative = await createService(jsonRequest("/api/services", "POST", { title: `${TEST_PREFIX}x`, clientId, amount: -5 }));
    expect(negative.status).toBe(400);
  });

  it("PATCH fills them in later and clears them with null, leaving omitted ones alone", async () => {
    signInAs("owner_admin");
    const created = await prisma.service.create({ data: { title: `${TEST_PREFIX}Fill later`, clientId } });
    serviceIds.push(created.id);

    let res = await patchService(
      jsonRequest(`/api/services/${created.id}`, "PATCH", { attendedById: contractorId, amount: 800, issueTypeId: "issue_type_gasket" }),
      { params: Promise.resolve({ id: created.id }) }
    );
    expect(res.status).toBe(200);
    let stored = await prisma.service.findUniqueOrThrow({ where: { id: created.id } });
    expect([stored.attendedById, stored.amount?.toNumber(), stored.issueTypeId]).toEqual([contractorId, 800, "issue_type_gasket"]);

    res = await patchService(jsonRequest(`/api/services/${created.id}`, "PATCH", { amount: null }), {
      params: Promise.resolve({ id: created.id }),
    });
    expect(res.status).toBe(200);
    stored = await prisma.service.findUniqueOrThrow({ where: { id: created.id } });
    expect(stored.amount).toBeNull();
    expect(stored.attendedById).toBe(contractorId); // omitted -> untouched
  });
});

describe("issue types — the dropdown's own '+ Add new' option", () => {
  it("lists the seeded starter options", async () => {
    signInAs("owner_admin");
    const names = ((await (await listIssueTypes()).json()) as { name: string }[]).map((t) => t.name);
    expect(names).toEqual(expect.arrayContaining(["Lock", "Gasket", "Water leakage", "Other"]));
  });

  it("creates a new option (tidying spaces), and matches an existing one case-insensitively instead of duplicating", async () => {
    signInAs("owner_admin");
    const name = `${TEST_PREFIX}Handle   loose `;
    const first = await createIssueType(jsonRequest("/api/service-issue-types", "POST", { name }));
    expect(first.status).toBe(201);
    const created = await first.json();
    issueTypeIds.push(created.id);
    expect(created.name).toBe(`${TEST_PREFIX}Handle loose`);

    const again = await createIssueType(jsonRequest("/api/service-issue-types", "POST", { name: `${TEST_PREFIX}HANDLE LOOSE` }));
    expect(again.status).toBe(200);
    expect((await again.json()).id).toBe(created.id);

    const blank = await createIssueType(jsonRequest("/api/service-issue-types", "POST", { name: "   " }));
    expect(blank.status).toBe(400);
  });
});

describe("GET /api/services/reports", () => {
  it("returns an xlsx with every report's sheets for an admin, including this test's services", async () => {
    signInAs("owner_admin");
    const res = await downloadReport(new NextRequest("http://localhost/api/services/reports?type=all"));
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toContain("spreadsheetml");
    expect(res.headers.get("Content-Disposition")).toContain("All service reports - All time.xlsx");

    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(await res.arrayBuffer());
    expect(workbook.worksheets).toHaveLength(10);

    const attended = workbook.getWorksheet("Attended services")!;
    const titles: unknown[] = [];
    attended.eachRow((r) => titles.push(r.getCell(5).value));
    expect(titles).toContain(`${TEST_PREFIX}Lock complaint`);
  });

  it("is admin-only, and validates its parameters", async () => {
    signInAs("purchase");
    expect((await downloadReport(new NextRequest("http://localhost/api/services/reports?type=monthly"))).status).toBe(403);

    signInAs("owner_admin");
    expect((await downloadReport(new NextRequest("http://localhost/api/services/reports?type=bogus"))).status).toBe(400);
    expect((await downloadReport(new NextRequest("http://localhost/api/services/reports?type=monthly&from=2026-13"))).status).toBe(400);
    expect(
      (await downloadReport(new NextRequest("http://localhost/api/services/reports?type=monthly&from=2026-11&to=2026-10"))).status
    ).toBe(400);
  });
});
