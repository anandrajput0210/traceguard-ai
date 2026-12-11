ALTER TABLE "investigations"
ADD COLUMN "auditTrail" JSONB NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE "actions"
ADD COLUMN "auditTrail" JSONB NOT NULL DEFAULT '[]'::jsonb;
