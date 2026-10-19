-- AlterTable
ALTER TABLE "service_items" ADD COLUMN     "is_customer_review" BOOLEAN NOT NULL DEFAULT false;

-- Rows people added by hand for the review ("CUSTOMER REVIEW") become the service's linked
-- Customer review row — the earliest one per service, if a service somehow has two.
UPDATE "service_items" si
SET "is_customer_review" = true
FROM (
    SELECT DISTINCT ON ("service_id") "id"
    FROM "service_items"
    WHERE lower(trim("task_label")) = 'customer review'
    ORDER BY "service_id", "created_at"
) first_review
WHERE si."id" = first_review."id";

-- Its planned date follows the Customer review card's: 2 working days after the service was
-- marked completed, Sundays (in IST) not counted — the same rule getServiceReviewPlannedDate applies.
WITH base AS (
    SELECT si."id", s."completed_at" AS d
    FROM "service_items" si JOIN "services" s ON s."id" = si."service_id"
    WHERE si."is_customer_review" AND s."completed_at" IS NOT NULL
), day1 AS (
    SELECT "id", CASE WHEN extract(dow FROM ((d + interval '1 day') AT TIME ZONE 'Asia/Kolkata')) = 0
                      THEN d + interval '2 day' ELSE d + interval '1 day' END AS n1
    FROM base
), day2 AS (
    SELECT "id", CASE WHEN extract(dow FROM ((n1 + interval '1 day') AT TIME ZONE 'Asia/Kolkata')) = 0
                      THEN n1 + interval '2 day' ELSE n1 + interval '1 day' END AS n2
    FROM day1
)
UPDATE "service_items" si SET "planned_date" = day2.n2 FROM day2 WHERE si."id" = day2."id";

-- Bring the two sides into step: whichever already has the review recorded fills the other.
UPDATE "service_items" si
SET "actual_date" = s."review_completed_at", "note" = COALESCE(s."review_note", si."note")
FROM "services" s
WHERE si."service_id" = s."id" AND si."is_customer_review"
  AND s."review_completed_at" IS NOT NULL AND si."actual_date" IS NULL;

UPDATE "services" s
SET "review_completed_at" = si."actual_date", "review_note" = COALESCE(s."review_note", si."note")
FROM "service_items" si
WHERE si."service_id" = s."id" AND si."is_customer_review"
  AND s."completed_at" IS NOT NULL AND s."review_completed_at" IS NULL AND si."actual_date" IS NOT NULL;
