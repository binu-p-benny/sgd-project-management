import { redirect } from "next/navigation";
import { canManagePurchaseDetails, getSession, isAdminEditor } from "@/lib/auth";
import { getPurchaseOrders } from "@/lib/purchase-orders";
import { PurchaseOrderList } from "@/components/procurement/PurchaseOrderList";

/**
 * Every confirmed order and what was bought against it. Exists for Purchase, who can't open project
 * pages: once an order is confirmed it leaves /my-tasks, and this is how they get back to it.
 */
export default async function PurchaseDetailsPage() {
  const session = await getSession();
  if (!session || !canManagePurchaseDetails(session)) {
    redirect("/my-tasks");
  }

  const orders = await getPurchaseOrders();

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-xl font-semibold text-fg">Purchase Details</h1>
        <p className="mt-0.5 text-sm text-fg-muted">
          What was bought for every confirmed order. Changes here never affect a project&apos;s dates.
        </p>
      </div>
      <PurchaseOrderList orders={orders} canOpenProjects={isAdminEditor(session)} />
    </div>
  );
}
