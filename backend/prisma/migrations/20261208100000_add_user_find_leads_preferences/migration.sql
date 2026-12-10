-- Add per-user Find Leads preferences (roles + location + rotation anchor)
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "findLeadsPreferences" JSONB;