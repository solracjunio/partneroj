-- The "contract" step after 0019 (docs/operacao.md, Deploy): the code that
-- fills the column is running, so the database now requires it. No second
-- backfill: production had no row without a partnership after 0019. One
-- left since then, by a rollback to older code, stops the deploy here.
ALTER TABLE "audit_log" ALTER COLUMN "partnership_id" SET NOT NULL;