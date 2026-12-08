import bcrypt from "bcryptjs";
import { SignJWT, jwtVerify } from "jose";
import { cookies } from "next/headers";
import type { Department } from "@prisma/client";

export const SESSION_COOKIE_NAME = "sgd_session";
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 days

function getJwtSecret(): Uint8Array {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    throw new Error("JWT_SECRET is not set");
  }
  return new TextEncoder().encode(secret);
}

export interface SessionPayload {
  userId: string;
  email: string;
  name: string;
  department: Department;
}

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, 12);
}

export async function verifyPassword(
  password: string,
  hash: string
): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

export async function signSession(payload: SessionPayload): Promise<string> {
  return new SignJWT({ ...payload })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(`${SESSION_TTL_SECONDS}s`)
    .sign(getJwtSecret());
}

export async function verifySessionToken(
  token: string
): Promise<SessionPayload | null> {
  try {
    const { payload } = await jwtVerify(token, getJwtSecret());
    return payload as unknown as SessionPayload;
  } catch {
    return null;
  }
}

/** Reads and verifies the session cookie. Use in Server Components and Route Handlers. */
export async function getSession(): Promise<SessionPayload | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  if (!token) return null;
  return verifySessionToken(token);
}

export const sessionCookieOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "lax" as const,
  path: "/",
  maxAge: SESSION_TTL_SECONDS,
};

/** The owner alone. Since Operations Manager got the owner's full console, the only thing this is
 *  still the right check for is /performance (see its own layout.tsx) — anything else that used to
 *  mean "owner-level" should use hasOwnerAccess below instead, or Operations Manager gets locked
 *  out of it by mistake. */
export function isOwnerAdmin(session: SessionPayload): boolean {
  return session.department === "owner_admin";
}

export function isOperationsManager(session: SessionPayload): boolean {
  return session.department === "operations_manager";
}

/**
 * Owner-level access: owner_admin, Operations Manager, or Project Engineer — every one of whom
 * is meant to be able to do everything the owner can except see /performance. The check to reach
 * for on any "owner only" action (skipping a phase, seeing every department's steps, the
 * dashboard); isOwnerAdmin is reserved for /performance itself. Still narrower than isAdminEditor,
 * which also includes HR & Admin. Project Engineer was added here (not just isAdminEditor) so
 * they get the exact same reach as Operations Manager, including /dashboard and /open-work.
 */
export function hasOwnerAccess(session: SessionPayload): boolean {
  return isOwnerAdmin(session) || isOperationsManager(session) || session.department === "project_engineer";
}

/** /dashboard is one of the "all pages except /performance" Operations Manager gets — same
 *  owner_admin-only data as always, just also readable by them. */
export function canViewDashboard(session: SessionPayload): boolean {
  return hasOwnerAccess(session);
}

/**
 * HR & Admin acts as a proxy editor for any department's steps, procurement items,
 * and payment fields — not all staff reliably update their own tasks, so HR can do
 * it on their behalf. Same bypass owner_admin already has. Operations Manager and
 * Project Engineer both get the same full page access (everything except /performance
 * — see its own layout.tsx gate) so they can see/act on every project in context, even
 * though their own day-to-day queue is /my-tasks, not proxy-editing other departments'
 * steps.
 */
export function isAdminEditor(session: SessionPayload): boolean {
  return (
    session.department === "owner_admin" ||
    session.department === "hr_admin" ||
    session.department === "operations_manager" ||
    session.department === "project_engineer"
  );
}

/** Who can open /purchase-details — the same people the order routes let record them. */
export function canManagePurchaseDetails(session: SessionPayload): boolean {
  return isAdminEditor(session) || session.department === "purchase";
}
