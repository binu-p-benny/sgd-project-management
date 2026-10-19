-- CreateTable
CREATE TABLE "service_issue_types" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "service_issue_types_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "service_issue_types_name_key" ON "service_issue_types"("name");

-- AlterTable
ALTER TABLE "services" ADD COLUMN     "amount" DECIMAL(12,2),
ADD COLUMN     "attended_by_id" TEXT,
ADD COLUMN     "issue_type_id" TEXT;

-- CreateIndex
CREATE INDEX "services_attended_by_id_idx" ON "services"("attended_by_id");

-- CreateIndex
CREATE INDEX "services_issue_type_id_idx" ON "services"("issue_type_id");

-- AddForeignKey
ALTER TABLE "services" ADD CONSTRAINT "services_attended_by_id_fkey" FOREIGN KEY ("attended_by_id") REFERENCES "contractors"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "services" ADD CONSTRAINT "services_issue_type_id_fkey" FOREIGN KEY ("issue_type_id") REFERENCES "service_issue_types"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Starter list for the Issue type dropdown — more can be added from the dropdown itself.
INSERT INTO "service_issue_types" ("id", "name") VALUES
    ('issue_type_lock', 'Lock'),
    ('issue_type_gasket', 'Gasket'),
    ('issue_type_hardware', 'Hardware damage (clip / J-hook / handle)'),
    ('issue_type_mosquito_mesh', 'Mosquito mesh'),
    ('issue_type_water_leakage', 'Water leakage'),
    ('issue_type_glass_damage', 'Glass damage'),
    ('issue_type_sliding_roller', 'Sliding / roller'),
    ('issue_type_alignment', 'Alignment'),
    ('issue_type_other', 'Other');

-- Pre-tag existing services from their title/description where a keyword clearly matches. Each
-- statement only fills a still-empty issue type, so the order below is the priority when a text
-- mentions more than one thing (e.g. "clip damage for mosquito mesh" is a mosquito-mesh issue).
UPDATE "services" SET "issue_type_id" = 'issue_type_water_leakage'
    WHERE "issue_type_id" IS NULL AND ("title" || ' ' || COALESCE("description", '')) ILIKE '%leak%';
UPDATE "services" SET "issue_type_id" = 'issue_type_mosquito_mesh'
    WHERE "issue_type_id" IS NULL AND ("title" || ' ' || COALESCE("description", '')) ~* '(mosquito|mesh)';
UPDATE "services" SET "issue_type_id" = 'issue_type_gasket'
    WHERE "issue_type_id" IS NULL AND ("title" || ' ' || COALESCE("description", '')) ILIKE '%gasket%';
UPDATE "services" SET "issue_type_id" = 'issue_type_lock'
    WHERE "issue_type_id" IS NULL AND ("title" || ' ' || COALESCE("description", '')) ILIKE '%lock%';
UPDATE "services" SET "issue_type_id" = 'issue_type_hardware'
    WHERE "issue_type_id" IS NULL AND ("title" || ' ' || COALESCE("description", '')) ~* '(hook|clip|handle|hinge)';
UPDATE "services" SET "issue_type_id" = 'issue_type_glass_damage'
    WHERE "issue_type_id" IS NULL AND ("title" || ' ' || COALESCE("description", '')) ~* '(crack|glass break|broken glass)';
UPDATE "services" SET "issue_type_id" = 'issue_type_sliding_roller'
    WHERE "issue_type_id" IS NULL AND ("title" || ' ' || COALESCE("description", '')) ~* '(roller|sliding)';
UPDATE "services" SET "issue_type_id" = 'issue_type_alignment'
    WHERE "issue_type_id" IS NULL AND ("title" || ' ' || COALESCE("description", '')) ILIKE '%align%';
