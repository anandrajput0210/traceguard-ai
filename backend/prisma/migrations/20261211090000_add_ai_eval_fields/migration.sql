-- AlterTable
ALTER TABLE "evaluation_runs" ADD COLUMN     "modelName" TEXT;

-- AlterTable
ALTER TABLE "investigations" ADD COLUMN     "modelName" TEXT,
ADD COLUMN     "verificationSummary" JSONB;

-- CreateIndex
CREATE INDEX "evidence_items_traceId_idx" ON "evidence_items"("traceId");

-- CreateIndex
CREATE INDEX "evidence_items_incidentId_type_timestamp_idx" ON "evidence_items"("incidentId", "type", "timestamp");
