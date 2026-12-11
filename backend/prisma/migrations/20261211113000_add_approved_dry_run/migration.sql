ALTER TYPE "ApprovalStatus" ADD VALUE 'APPROVED_DRY_RUN';

CREATE OR REPLACE FUNCTION block_decided_action_changes() RETURNS trigger AS $$
BEGIN
  IF OLD."approvalStatus"::text IN ('APPROVED_DRY_RUN', 'APPROVED', 'BLOCKED') THEN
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
