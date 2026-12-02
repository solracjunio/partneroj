ALTER TYPE "public"."activity_action" ADD VALUE 'member_promoted';--> statement-breakpoint
ALTER TYPE "public"."activity_action" ADD VALUE 'member_demoted';--> statement-breakpoint
ALTER TABLE "activities" DROP CONSTRAINT "activities_member_reference";--> statement-breakpoint
ALTER TABLE "activities" ADD CONSTRAINT "activities_member_reference" CHECK (case
        when "activities"."action"::text = 'emergency_admin_created'
          then "activities"."actor_id" is null and "activities"."target_member_id" is not null
        when "activities"."action"::text in ('member_promoted', 'member_demoted')
          then "activities"."actor_id" is not null and "activities"."target_member_id" is not null
        else "activities"."actor_id" is not null and "activities"."target_member_id" is null end);