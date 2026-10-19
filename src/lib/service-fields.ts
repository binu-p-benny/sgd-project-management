import { z } from "zod";
import { prisma } from "@/lib/prisma";

/** The "who attended / amount / issue type" trio a service carries — shared by POST
 *  /api/services (create) and PATCH /api/services/[id] (edit later from the service page), since
 *  who attended is often only known after the complaint is first logged. Every field optional; an
 *  explicit null clears it on an edit. */
export const serviceDetailFieldsSchema = z.object({
  attendedById: z.string().min(1).nullable().optional(),
  amount: z.number().nonnegative().max(9_999_999_999.99).nullable().optional(),
  issueTypeId: z.string().min(1).nullable().optional(),
});

export type ServiceDetailFields = z.infer<typeof serviceDetailFieldsSchema>;

/** Confirms a picked contractor / issue type really exists — returns the error to show, or null.
 *  The FK would reject a bad id anyway, but as a 500 rather than a message anyone can act on. */
export async function checkServiceDetailRefs(fields: ServiceDetailFields): Promise<string | null> {
  if (fields.attendedById) {
    const contractor = await prisma.contractor.findUnique({ where: { id: fields.attendedById }, select: { id: true } });
    if (!contractor) return "Contractor not found";
  }
  if (fields.issueTypeId) {
    const issueType = await prisma.serviceIssueType.findUnique({ where: { id: fields.issueTypeId }, select: { id: true } });
    if (!issueType) return "Issue type not found";
  }
  return null;
}
