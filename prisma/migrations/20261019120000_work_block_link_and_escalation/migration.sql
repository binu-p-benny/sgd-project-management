-- AlterTable
ALTER TABLE "work_blocks" ADD COLUMN     "is_escalation" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "linked_glass_purchase_order_id" TEXT,
ADD COLUMN     "linked_phase_step_id" TEXT,
ADD COLUMN     "linked_procurement_item_id" TEXT,
ADD COLUMN     "linked_stage_label" TEXT;

-- CreateIndex
CREATE INDEX "work_blocks_linked_phase_step_id_idx" ON "work_blocks"("linked_phase_step_id");

-- CreateIndex
CREATE INDEX "work_blocks_linked_procurement_item_id_idx" ON "work_blocks"("linked_procurement_item_id");

-- CreateIndex
CREATE INDEX "work_blocks_linked_glass_purchase_order_id_idx" ON "work_blocks"("linked_glass_purchase_order_id");

-- AddForeignKey
ALTER TABLE "work_blocks" ADD CONSTRAINT "work_blocks_linked_phase_step_id_fkey" FOREIGN KEY ("linked_phase_step_id") REFERENCES "phase_steps"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_blocks" ADD CONSTRAINT "work_blocks_linked_procurement_item_id_fkey" FOREIGN KEY ("linked_procurement_item_id") REFERENCES "procurement_items"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_blocks" ADD CONSTRAINT "work_blocks_linked_glass_purchase_order_id_fkey" FOREIGN KEY ("linked_glass_purchase_order_id") REFERENCES "glass_purchase_orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Blocks people already named as escalations ("SECTION ESCALATION", "COLOUR ESCALATION", …)
-- start out flagged, so the new badge matches how they were already being used. The toggle on
-- each block can undo it.
UPDATE "work_blocks" SET "is_escalation" = true WHERE "label" ILIKE '%escalat%';
