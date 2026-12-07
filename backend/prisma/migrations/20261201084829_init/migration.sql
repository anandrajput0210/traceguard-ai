-- CreateEnum
CREATE TYPE "Severity" AS ENUM ('P1', 'P2', 'P3');

-- CreateEnum
CREATE TYPE "IncidentStatus" AS ENUM ('OPEN', 'INVESTIGATING', 'RESOLVED');

-- CreateEnum
CREATE TYPE "EvidenceType" AS ENUM ('LOG', 'METRIC', 'CHANGE');

-- CreateEnum
CREATE TYPE "InvestigationProvider" AS ENUM ('GEMINI', 'NON_AI_FALLBACK');

-- CreateEnum
CREATE TYPE "InvestigationStatus" AS ENUM ('HYPOTHESIS', 'INSUFFICIENT_EVIDENCE', 'CONFIRMED', 'REJECTED');

-- CreateEnum
CREATE TYPE "CitationRole" AS ENUM ('CAUSE', 'SYMPTOM');

-- CreateEnum
CREATE TYPE "ApprovalStatus" AS ENUM ('PENDING', 'APPROVED', 'BLOCKED');

-- CreateEnum
CREATE TYPE "EvalMode" AS ENUM ('TRACEGUARD', 'RAW_LOG_GEMINI', 'RULE_HEURISTIC');

-- CreateTable
CREATE TABLE "incidents" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "status" "IncidentStatus" NOT NULL DEFAULT 'OPEN',
    "severity" "Severity" NOT NULL,
    "blastRadius" TEXT,
    "alertCount" INTEGER NOT NULL DEFAULT 0,
    "startedAt" TIMESTAMP(3) NOT NULL,
    "detectedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "incidents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "evidence_items" (
    "id" TEXT NOT NULL DEFAULT '',
    "incidentId" TEXT,
    "type" "EvidenceType" NOT NULL,
    "service" TEXT NOT NULL,
    "traceId" TEXT,
    "timestamp" TIMESTAMP(3) NOT NULL,
    "summary" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "redacted" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "evidence_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "investigations" (
    "id" SERIAL NOT NULL,
    "incidentId" TEXT NOT NULL,
    "provider" "InvestigationProvider" NOT NULL,
    "rootCauseService" TEXT,
    "hypothesis" TEXT,
    "uncertainty" TEXT,
    "status" "InvestigationStatus" NOT NULL DEFAULT 'HYPOTHESIS',
    "reviewedBy" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "tokensUsed" INTEGER,
    "latencyMs" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "investigations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "citations" (
    "id" SERIAL NOT NULL,
    "investigationId" INTEGER NOT NULL,
    "evidenceId" TEXT NOT NULL,
    "role" "CitationRole" NOT NULL,
    "claimText" TEXT NOT NULL,
    "verified" BOOLEAN NOT NULL DEFAULT false,
    "failedRules" TEXT[],

    CONSTRAINT "citations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "actions" (
    "id" SERIAL NOT NULL,
    "incidentId" TEXT NOT NULL,
    "investigationId" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "dryRunCommand" TEXT NOT NULL,
    "approvalStatus" "ApprovalStatus" NOT NULL DEFAULT 'PENDING',
    "decidedBy" TEXT,
    "decidedAt" TIMESTAMP(3),
    "auditNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "actions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "evaluation_runs" (
    "id" SERIAL NOT NULL,
    "scenarioId" TEXT NOT NULL,
    "faultType" TEXT NOT NULL,
    "mode" "EvalMode" NOT NULL,
    "runIndex" INTEGER NOT NULL,
    "top1Correct" BOOLEAN,
    "abstainedCorrectly" BOOLEAN,
    "totalCitations" INTEGER NOT NULL DEFAULT 0,
    "validCitations" INTEGER NOT NULL DEFAULT 0,
    "diagnosisMs" INTEGER,
    "tokensUsed" INTEGER,
    "unsafeActionBlocked" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "evaluation_runs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "evidence_items_incidentId_idx" ON "evidence_items"("incidentId");

-- CreateIndex
CREATE INDEX "evidence_items_service_timestamp_idx" ON "evidence_items"("service", "timestamp");

-- CreateIndex
CREATE INDEX "evidence_items_type_timestamp_idx" ON "evidence_items"("type", "timestamp");

-- CreateIndex
CREATE INDEX "investigations_incidentId_idx" ON "investigations"("incidentId");

-- CreateIndex
CREATE INDEX "citations_investigationId_idx" ON "citations"("investigationId");

-- CreateIndex
CREATE INDEX "citations_evidenceId_idx" ON "citations"("evidenceId");

-- CreateIndex
CREATE INDEX "actions_incidentId_idx" ON "actions"("incidentId");

-- CreateIndex
CREATE UNIQUE INDEX "evaluation_runs_scenarioId_mode_runIndex_key" ON "evaluation_runs"("scenarioId", "mode", "runIndex");

-- AddForeignKey
ALTER TABLE "evidence_items" ADD CONSTRAINT "evidence_items_incidentId_fkey" FOREIGN KEY ("incidentId") REFERENCES "incidents"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "investigations" ADD CONSTRAINT "investigations_incidentId_fkey" FOREIGN KEY ("incidentId") REFERENCES "incidents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "citations" ADD CONSTRAINT "citations_investigationId_fkey" FOREIGN KEY ("investigationId") REFERENCES "investigations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "actions" ADD CONSTRAINT "actions_incidentId_fkey" FOREIGN KEY ("incidentId") REFERENCES "incidents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "actions" ADD CONSTRAINT "actions_investigationId_fkey" FOREIGN KEY ("investigationId") REFERENCES "investigations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
