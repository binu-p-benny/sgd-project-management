import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getSession } from "@/lib/auth";

const createIssueTypeSchema = z.object({
  name: z.string().trim().min(1).max(80),
});

/** Every option for a service's "Issue type" dropdown, alphabetical — "Other" is just another
 *  row, nothing special-cases it. */
export async function GET() {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const issueTypes = await prisma.serviceIssueType.findMany({
    select: { id: true, name: true },
    orderBy: { name: "asc" },
  });
  return NextResponse.json(issueTypes);
}

/**
 * Adds a new option from the dropdown's own "+ Add new issue type" row. Compared
 * case-insensitively against what's already there — typing "lock" when "Lock" exists hands back
 * the existing row (200) instead of creating a near-duplicate that would split the common-issues
 * report in two.
 */
export async function POST(request: NextRequest) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await request.json().catch(() => null);
  const parsed = createIssueTypeSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Enter a name for the issue type" }, { status: 400 });
  }
  const name = parsed.data.name.replace(/\s+/g, " ");

  const existing = await prisma.serviceIssueType.findFirst({
    where: { name: { equals: name, mode: "insensitive" } },
    select: { id: true, name: true },
  });
  if (existing) {
    return NextResponse.json(existing);
  }

  const created = await prisma.serviceIssueType.create({ data: { name }, select: { id: true, name: true } });
  return NextResponse.json(created, { status: 201 });
}
