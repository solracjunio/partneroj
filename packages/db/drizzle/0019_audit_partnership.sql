-- Each audit row gets its partnership, so the app can show one
-- partnership's audit. The "expand" step of two (docs/operacao.md,
-- Deploy): the column takes null, so the code before this one still
-- writes. A later migration fills the rows it left and sets NOT NULL.
-- The backfill below was written by hand into the generated file.
ALTER TABLE "audit_log" ADD COLUMN "partnership_id" uuid;
--> statement-breakpoint

-- The one change this migration makes to rows already written. The
-- insert-only trigger (0005) is off just for it, inside the transaction:
-- if anything below fails, the trigger and the rows stay as they were.
ALTER TABLE "audit_log" DISABLE TRIGGER "audit_log_insert_only";
--> statement-breakpoint

-- Through the entity, never the actor: a server command has none. No ELSE:
-- an action about something not listed stays null instead of being
-- guessed, and the later NOT NULL will not pass over it.
UPDATE "audit_log" AS a SET "partnership_id" =
  CASE split_part(a."action", '.', 1)
    WHEN 'partnership' THEN
      (SELECT p."id" FROM "partnerships" p WHERE p."id" = a."entity_id")
    WHEN 'member' THEN
      (SELECT m."partnership_id" FROM "members" m WHERE m."id" = a."entity_id")
    WHEN 'member_access' THEN
      (SELECT m."partnership_id" FROM "members" m WHERE m."id" = a."entity_id")
    -- No longer written: session.revoke, about a member, until
    -- member_access.revoke replaced it. Its rows are still there.
    WHEN 'session' THEN
      (SELECT m."partnership_id" FROM "members" m WHERE m."id" = a."entity_id")
    WHEN 'project' THEN
      (SELECT p."partnership_id" FROM "projects" p WHERE p."id" = a."entity_id")
    WHEN 'category' THEN
      (SELECT c."partnership_id" FROM "categories" c WHERE c."id" = a."entity_id")
    WHEN 'account' THEN
      (SELECT c."partnership_id" FROM "accounts" c WHERE c."id" = a."entity_id")
    WHEN 'entry' THEN
      (SELECT p."partnership_id" FROM "entries" e
        JOIN "projects" p ON p."id" = e."project_id"
        WHERE e."id" = a."entity_id")
    WHEN 'receipt' THEN
      (SELECT p."partnership_id" FROM "receipts" r
        JOIN "entries" e ON e."id" = r."entry_id"
        JOIN "projects" p ON p."id" = e."project_id"
        WHERE r."id" = a."entity_id")
    WHEN 'invite' THEN
      (SELECT m."partnership_id" FROM "invites" i
        JOIN "members" m ON m."id" = i."member_id"
        WHERE i."id" = a."entity_id")
    WHEN 'credential' THEN
      (SELECT m."partnership_id" FROM "credentials" c
        JOIN "members" m ON m."id" = c."member_id"
        WHERE c."id" = a."entity_id")
  END;
--> statement-breakpoint

ALTER TABLE "audit_log" ENABLE TRIGGER "audit_log_insert_only";
--> statement-breakpoint

ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_partnership_id_partnerships_id_fk" FOREIGN KEY ("partnership_id") REFERENCES "public"."partnerships"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "audit_log_partnership_idx" ON "audit_log" USING btree ("partnership_id","id" DESC NULLS LAST);