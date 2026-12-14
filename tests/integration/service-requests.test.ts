import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";
import type { Department } from "@prisma/client";

vi.mock("@/lib/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth")>();
  return { ...actual, getSession: vi.fn() };
});

import { getSession } from "@/lib/auth";
import { POST as submitRoute } from "@/app/api/public/service-requests/route";
import { POST as uploadRoute } from "@/app/api/public/service-requests/[id]/attachments/route";
import { GET as attachmentRoute } from "@/app/api/service-requests/attachments/[id]/route";
import { POST as acceptRoute } from "@/app/api/service-requests/[id]/accept/route";
import { POST as declineRoute } from "@/app/api/service-requests/[id]/decline/route";
import { prisma, ensureTestUsers } from "../helpers/db";

const PREFIX = "__TEST__SR";
let users: Record<Department, string>;
let uploadDir: string;
let ipCounter = 0;
const mockedGetSession = vi.mocked(getSession);

beforeAll(async () => {
  users = await ensureTestUsers();
  uploadDir = mkdtempSync(path.join(tmpdir(), "sr-uploads-"));
  process.env.UPLOAD_DIR = uploadDir;
  delete process.env.BLOB_READ_WRITE_TOKEN;
});

beforeEach(() => mockedGetSession.mockReset());

afterAll(async () => {
  await prisma.serviceRequest.deleteMany({ where: { name: { startsWith: PREFIX } } });
  await prisma.service.deleteMany({ where: { title: { startsWith: PREFIX } } });
  await prisma.client.deleteMany({ where: { name: { startsWith: PREFIX } } });
  rmSync(uploadDir, { recursive: true, force: true });
});

function actAs(department: Department) {
  mockedGetSession.mockResolvedValue({ userId: users[department], email: "x@test.local", name: "Test", department });
}

const params = (id: string) => ({ params: Promise.resolve({ id }) });
const json = (body: unknown, ip: string) =>
  new NextRequest("http://localhost/api", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-forwarded-for": ip },
    body: JSON.stringify(body),
  });

let phoneCounter = 0;
function validRequest(overrides: Record<string, unknown> = {}) {
  phoneCounter += 1;
  return {
    name: `${PREFIX} Asha`,
    phone: `98${String(Date.now()).slice(-6)}${String(phoneCounter).padStart(2, "0")}`,
    location: "12 MG Road, Kochi",
    description: "Bedroom window won't lock",
    issueTypeId: null,
    ...overrides,
  };
}

async function submit(body = validRequest(), ip = `10.0.0.${++ipCounter}`) {
  const res = await submitRoute(json(body, ip));
  return { res, data: await res.json() };
}

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
const PDF = new TextEncoder().encode("%PDF-1.4 test");

function upload(id: string, token: string, bytes: Uint8Array<ArrayBuffer>, name = "photo.jpg") {
  const form = new FormData();
  form.append("file", new File([bytes], name));
  return uploadRoute(
    new NextRequest("http://localhost/api", { method: "POST", headers: { "x-upload-token": token }, body: form }),
    params(id)
  );
}

describe("the public form", () => {
  it("saves a request, gives a reference and tells the admins", async () => {
    const { res, data } = await submit();
    expect(res.status).toBe(201);
    expect(data.reference).toMatch(/^SR-\d{4,}$/);
    const saved = await prisma.serviceRequest.findUniqueOrThrow({ where: { id: data.id } });
    expect(saved.status).toBe("new");
    expect(saved.senderKey).not.toContain("10.0.0");
    const notes = await prisma.notification.count({ where: { type: "service_request", message: { contains: data.reference } } });
    expect(notes).toBeGreaterThan(0);
  });

  it("refuses missing fields and a bad phone number", async () => {
    expect((await submit(validRequest({ name: "" }))).res.status).toBe(400);
    expect((await submit(validRequest({ phone: "12345" }))).res.status).toBe(400);
    expect((await submit(validRequest({ description: "" }))).res.status).toBe(400);
  });

  it("quietly drops a bot that fills in the hidden field", async () => {
    const before = await prisma.serviceRequest.count();
    const { res, data } = await submit(validRequest({ website: "http://spam" }));
    expect(res.status).toBe(201);
    expect(data.id).toBeNull();
    expect(await prisma.serviceRequest.count()).toBe(before);
  });

  it("limits how many requests one sender can make in an hour", async () => {
    const ip = "10.9.9.9";
    for (let i = 0; i < 5; i++) expect((await submit(validRequest(), ip)).res.status).toBe(201);
    expect((await submit(validRequest(), ip)).res.status).toBe(429);
  });

  it("limits requests per phone number per day", async () => {
    const body = validRequest();
    for (let i = 0; i < 3; i++) expect((await submit(body)).res.status).toBe(201);
    expect((await submit(body)).res.status).toBe(429);
  });
});

describe("attachments", () => {
  it("accepts photos and PDFs, and only staff can open them", async () => {
    const { data } = await submit();
    expect((await upload(data.id, data.uploadToken, JPEG)).status).toBe(201);
    expect((await upload(data.id, data.uploadToken, PDF, "quote.pdf")).status).toBe(201);
    const files = await prisma.serviceRequestAttachment.findMany({ where: { serviceRequestId: data.id }, orderBy: { createdAt: "asc" } });
    expect(files.map((f) => f.contentType)).toEqual(["image/jpeg", "application/pdf"]);

    actAs("accounts");
    expect((await attachmentRoute(new NextRequest("http://localhost"), params(files[0].id))).status).toBe(403);
    actAs("hr_admin");
    const res = await attachmentRoute(new NextRequest("http://localhost"), params(files[0].id));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/jpeg");
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(JPEG);
  });

  it("refuses anything that isn't really a photo or PDF, whatever it's called", async () => {
    const { data } = await submit();
    const html = new TextEncoder().encode("<script>alert(1)</script>");
    expect((await upload(data.id, data.uploadToken, html, "photo.jpg")).status).toBe(415);
  });

  it("refuses a token made for a different request, and more than 5 files", async () => {
    const first = await submit();
    const second = await submit();
    expect((await upload(second.data.id, first.data.uploadToken, JPEG)).status).toBe(403);
    for (let i = 0; i < 5; i++) expect((await upload(first.data.id, first.data.uploadToken, JPEG)).status).toBe(201);
    expect((await upload(first.data.id, first.data.uploadToken, JPEG)).status).toBe(400);
  });
});

describe("handling a request", () => {
  it("accepting creates a service with an action plan, once", async () => {
    const { data } = await submit();
    const client = await prisma.client.create({ data: { name: `${PREFIX} Client`, phone: "9800000000", address: "Kochi" } });
    actAs("hr_admin");
    const res = await acceptRoute(json({ clientId: client.id, title: `${PREFIX} Lock` }, "x"), params(data.id));
    expect(res.status).toBe(201);
    const { serviceId } = await res.json();

    const service = await prisma.service.findUniqueOrThrow({ where: { id: serviceId }, include: { items: true } });
    expect(service.clientId).toBe(client.id);
    expect(service.description).toContain(data.reference);
    expect(service.items.map((i) => i.taskLabel)).toEqual(["Action plan"]);
    const saved = await prisma.serviceRequest.findUniqueOrThrow({ where: { id: data.id } });
    expect([saved.status, saved.serviceId, saved.handledById]).toEqual(["accepted", serviceId, users.hr_admin]);

    expect((await acceptRoute(json({ clientId: client.id, title: `${PREFIX} again` }, "x"), params(data.id))).status).toBe(409);
    expect((await declineRoute(json({ reason: "late" }, "x"), params(data.id))).status).toBe(409);
  });

  it("declining needs a reason and records it", async () => {
    const { data } = await submit();
    actAs("operations_manager");
    expect((await declineRoute(json({ reason: " " }, "x"), params(data.id))).status).toBe(400);
    expect((await declineRoute(json({ reason: "Not our installation" }, "x"), params(data.id))).status).toBe(200);
    const saved = await prisma.serviceRequest.findUniqueOrThrow({ where: { id: data.id } });
    expect([saved.status, saved.declineReason]).toEqual(["declined", "Not our installation"]);
  });

  it("is refused to departments outside the admin ones", async () => {
    const { data } = await submit();
    actAs("purchase");
    expect((await declineRoute(json({ reason: "x" }, "x"), params(data.id))).status).toBe(403);
    expect((await acceptRoute(json({ clientId: "x", title: "x" }, "x"), params(data.id))).status).toBe(403);
  });
});
