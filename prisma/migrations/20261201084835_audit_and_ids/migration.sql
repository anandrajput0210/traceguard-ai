-- TraceGuard AI: evidence ID sequences + append-only audit trigger.
-- Run AFTER the Prisma init migration has created the tables (see prisma/sql/README.md).

-- 1. Evidence ID sequences. Fixtures use ids below 1000; live ingestion starts at 1000.
CREATE SEQUENCE IF NOT EXISTS log_seq    START WITH 1000 INCREMENT BY 1;
CREATE SEQUENCE IF NOT EXISTS metric_seq START WITH 1000 INCREMENT BY 1;
CREATE SEQUENCE IF NOT EXISTS change_seq START WITH 1000 INCREMENT BY 1;

-- Mint LOG-n / METRIC-n / CHANGE-n when id is empty. An explicit id (fixtures) is kept.
CREATE OR REPLACE FUNCTION mint_evidence_id() RETURNS trigger AS $$
BEGIN
  IF NEW."id" IS NULL OR NEW."id" = '' THEN
    NEW."id" := CASE NEW."type"::text
      WHEN 'LOG'    THEN 'LOG-'    || nextval('log_seq')
      WHEN 'METRIC' THEN 'METRIC-' || nextval('metric_seq')
      WHEN 'CHANGE' THEN 'CHANGE-' || nextval('change_seq')
    END;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS evidence_items_mint_id ON "evidence_items";
CREATE TRIGGER evidence_items_mint_id
  BEFORE INSERT ON "evidence_items"
  FOR EACH ROW EXECUTE FUNCTION mint_evidence_id();

-- 2. Append-only audit trail: once a decision is recorded, the row cannot be changed or deleted.
CREATE OR REPLACE FUNCTION block_decided_action_changes() RETURNS trigger AS $$
BEGIN
  IF OLD."approvalStatus"::text IN ('APPROVED', 'BLOCKED') THEN
    RAISE EXCEPTION 'actions row % is immutable once %: % is not allowed',
      OLD."id", OLD."approvalStatus", TG_OP
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS actions_append_only ON "actions";
CREATE TRIGGER actions_append_only
  BEFORE UPDATE OR DELETE ON "actions"
  FOR EACH ROW EXECUTE FUNCTION block_decided_action_changes();
