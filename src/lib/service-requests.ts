import { createHmac } from "node:crypto";
import { SignJWT, jwtVerify } from "jose";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { notifyQuietly } from "@/lib/notifications";
import { addWorkingDays } from "@/lib/working-days";

/** "SR-0042" — what a client quotes when they call about their request. */
export function formatRequestNumber(n: number): string {
  return `SR-${String(n).padStart(4, "0")}`;
}

export const MAX_ATTACHMENTS = 5;
/** Under Vercel's 4.5 MB request limit; the form shrinks photos well below this first. */
export const MAX_ATTACHMENT_BYTES = 4 * 1024 * 1024;
/** Per sender (IP) per hour, and per phone number per day. */
export const SENDER_LIMIT_PER_HOUR = 5;
export const PHONE_LIMIT_PER_DAY = 3;

export const serviceRequestSchema = z.object({
  name: z.string().trim().min(2, "Enter your name").max(100),
  phone: z
    .string()
    .trim()
    .transform((v) => v.replace(/[\s()-]/g, ""))
    .pipe(z.string().regex(/^\+?\d{10,13}$/, "Enter a valid phone number")),
  location: z.string().trim().min(3, "Enter the site address or location").max(500),
  issueTypeId: z.string().trim().max(100).nullable().optional(),
  description: z.string().trim().min(5, "Tell us a little about the problem").max(3000),
  // A field real people never see or fill in; anything that does fill it is a bot.
  website: z.string().optional(),
});

/** A keyed hash of the sender's address: enough to count their requests, useless to anyone else. */
export function senderKeyFor(ip: string): string {
  return createHmac("sha256", process.env.JWT_SECRET ?? "").update(ip).digest("hex").slice(0, 32);
}

/** The caller's IP as Vercel reports it. */
export function clientIp(headers: Headers): string {
  return headers.get("x-forwarded-for")?.split(",")[0]?.trim() || headers.get("x-real-ip") || "unknown";
}

/** Why this sender or number can't send another request right now, or null if they can. */
export async function rateLimitError(senderKey: string, phone: string): Promise<string | null> {
  const now = Date.now();
  const [bySender, byPhone] = await Promise.all([
    prisma.serviceRequest.count({ where: { senderKey, createdAt: { gte: new Date(now - 60 * 60 * 1000) } } }),
    prisma.serviceRequest.count({ where: { phone, createdAt: { gte: new Date(now - 24 * 60 * 60 * 1000) } } }),
  ]);
  if (bySender >= SENDER_LIMIT_PER_HOUR || byPhone >= PHONE_LIMIT_PER_DAY) {
    return "We've already received several requests from you. Our team will be in touch — please call us if it's urgent.";
  }
  return null;
}

// ---- Uploading attachments after the request is created ----
// The form can't send several photos in one request (Vercel caps a request at 4.5 MB), so it
// sends each separately. This short-lived token is what lets an anonymous sender add files to
// the one request they just created, and to no other.

const UPLOAD_TOKEN_MINUTES = 30;

function secret(): Uint8Array {
  return new TextEncoder().encode(process.env.JWT_SECRET ?? "");
}

export async function signUploadToken(requestId: string): Promise<string> {
  return new SignJWT({ purpose: "service-request-upload" })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(requestId)
    .setIssuedAt()
    .setExpirationTime(`${UPLOAD_TOKEN_MINUTES}m`)
    .sign(secret());
}

/** True only for an unexpired token issued for this exact request. */
export async function verifyUploadToken(token: string, requestId: string): Promise<boolean> {
  try {
    const { payload } = await jwtVerify(token, secret());
    return payload.purpose === "service-request-upload" && payload.sub === requestId;
  } catch {
    return false;
  }
}

const SIGNATURES: { type: string; ext: string; matches: (b: Uint8Array) => boolean }[] = [
  { type: "image/jpeg", ext: "jpg", matches: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { type: "image/png", ext: "png", matches: (b) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 },
  {
    type: "image/webp",
    ext: "webp",
    matches: (b) => String.fromCharCode(...b.slice(0, 4)) === "RIFF" && String.fromCharCode(...b.slice(8, 12)) === "WEBP",
  },
  { type: "application/pdf", ext: "pdf", matches: (b) => String.fromCharCode(...b.slice(0, 5)) === "%PDF-" },
];

/** What a file really is, judged by its first bytes rather than the name or type the sender
 *  claims — so nothing but a photo or PDF can be stored or later served to staff. */
export function sniffFileType(bytes: Uint8Array): { type: string; ext: string } | null {
  const match = SIGNATURES.find((s) => s.matches(bytes));
  return match ? { type: match.type, ext: match.ext } : null;
}

export function safeFileName(name: string): string {
  const cleaned = name.replace(/[^\w.\- ]+/g, "_").trim().slice(0, 120);
  return cleaned || "file";
}

// ---- Staff side ----

/** A new Service plus its first "Action plan" work item — the same shape POST /api/services makes. */
export async function createServiceWithActionPlan(
  tx: Pick<typeof prisma, "service" | "serviceItem">,
  data: {
    title: string;
    clientId: string;
    description: string | null;
    attendedById?: string | null;
    amount?: number | null;
    issueTypeId?: string | null;
  }
) {
  const created = await tx.service.create({
    data: {
      title: data.title,
      clientId: data.clientId,
      description: data.description,
      attendedById: data.attendedById ?? null,
      amount: data.amount ?? null,
      issueTypeId: data.issueTypeId ?? null,
    },
  });
  await tx.serviceItem.create({
    data: {
      serviceId: created.id,
      taskLabel: "Action plan",
      department: "project_engineer",
      plannedDate: addWorkingDays(created.createdAt, 1),
    },
  });
  return created;
}

/** Tells the admin departments a request came in. Never fails the client's submission. */
export async function notifyNewServiceRequest(request: { number: number; name: string; location: string }) {
  await notifyQuietly({
    type: "service_request",
    message: `New service request ${formatRequestNumber(request.number)} from ${request.name} (${request.location.slice(0, 60)})`,
    departments: [],
  });
}
