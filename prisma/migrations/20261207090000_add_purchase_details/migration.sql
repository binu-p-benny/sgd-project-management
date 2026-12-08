-- CreateTable
CREATE TABLE "purchase_details" (
    "id" TEXT NOT NULL,
    "procurement_item_id" TEXT,
    "glass_purchase_order_id" TEXT,
    "brand" TEXT NOT NULL,
    "proforma_invoice" TEXT NOT NULL,
    "purchase_date" TIMESTAMPTZ(3) NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "purchase_details_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "purchase_details_procurement_item_id_idx" ON "purchase_details"("procurement_item_id");

-- CreateIndex
CREATE INDEX "purchase_details_glass_purchase_order_id_idx" ON "purchase_details"("glass_purchase_order_id");

-- AddForeignKey
ALTER TABLE "purchase_details" ADD CONSTRAINT "purchase_details_procurement_item_id_fkey" FOREIGN KEY ("procurement_item_id") REFERENCES "procurement_items"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_details" ADD CONSTRAINT "purchase_details_glass_purchase_order_id_fkey" FOREIGN KEY ("glass_purchase_order_id") REFERENCES "glass_purchase_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Each row belongs to exactly one order: a procurement item's or the glass PO's, never both or neither.
ALTER TABLE "purchase_details" ADD CONSTRAINT "purchase_details_one_parent_check" CHECK (num_nonnulls("procurement_item_id", "glass_purchase_order_id") = 1);
