import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { ServiceRequestForm } from "@/components/service-requests/ServiceRequestForm";

export const metadata: Metadata = {
  title: "Raise a service request · SGD",
  description: "Tell SGD's service team about a problem with your windows or glazing.",
};

/** The public service request form — no account needed. See POST /api/public/service-requests. */
export default async function ServiceRequestPage() {
  const issueTypes = await prisma.serviceIssueType.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } });

  return (
    <div className="flex flex-1 flex-col items-center px-4 py-8 sm:px-6 sm:py-12">
      <div className="w-full max-w-xl">
        <div className="mb-6 flex items-center justify-between gap-4">
          <Link href="/login" aria-label="SGD Group of Companies">
            <Image src="/logo-cl.png" alt="SGD Group of Companies" width={115} height={45} className="dark:hidden" priority />
            <Image src="/logo-wt.png" alt="SGD Group of Companies" width={115} height={45} className="hidden dark:block" />
          </Link>
          <Link href="/login" className="text-sm text-fg-muted hover:text-fg">
            ← Back
          </Link>
        </div>
        <h1 className="text-2xl font-semibold tracking-tight text-fg">Raise a service request</h1>
        <p className="mt-1 text-sm text-fg-muted">
          Tell us what&apos;s wrong and where. Our service team will call you to arrange a visit.
        </p>
        <ServiceRequestForm issueTypes={issueTypes} />
      </div>
    </div>
  );
}
