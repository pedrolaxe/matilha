-- CreateEnum
CREATE TYPE "EvalRunStatus" AS ENUM ('QUEUED', 'RUNNING', 'DONE', 'ERROR');

-- AlterTable
ALTER TABLE "AgentRun" ADD COLUMN     "trace" JSONB;

-- CreateTable
CREATE TABLE "EvalCase" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "agentId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "sourceRunId" UUID,
    "input" JSONB NOT NULL,
    "toolCalls" JSONB NOT NULL,
    "reference" TEXT NOT NULL,
    "mustInclude" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "mustNotInclude" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "createdById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EvalCase_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EvalRun" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "agentId" UUID NOT NULL,
    "status" "EvalRunStatus" NOT NULL DEFAULT 'QUEUED',
    "config" JSONB NOT NULL,
    "version" TEXT NOT NULL,
    "total" INTEGER NOT NULL DEFAULT 0,
    "done" INTEGER NOT NULL DEFAULT 0,
    "passed" INTEGER NOT NULL DEFAULT 0,
    "costUsd" DECIMAL(12,6) NOT NULL DEFAULT 0,
    "results" JSONB NOT NULL DEFAULT '[]',
    "error" TEXT,
    "createdById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "EvalRun_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "EvalCase_agentId_createdAt_idx" ON "EvalCase"("agentId", "createdAt");

-- CreateIndex
CREATE INDEX "EvalCase_tenantId_idx" ON "EvalCase"("tenantId");

-- CreateIndex
CREATE INDEX "EvalRun_agentId_createdAt_idx" ON "EvalRun"("agentId", "createdAt");

-- CreateIndex
CREATE INDEX "EvalRun_tenantId_createdAt_idx" ON "EvalRun"("tenantId", "createdAt");

-- AddForeignKey
ALTER TABLE "EvalCase" ADD CONSTRAINT "EvalCase_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EvalCase" ADD CONSTRAINT "EvalCase_agentId_fkey" FOREIGN KEY ("agentId") REFERENCES "Agent"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EvalRun" ADD CONSTRAINT "EvalRun_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EvalRun" ADD CONSTRAINT "EvalRun_agentId_fkey" FOREIGN KEY ("agentId") REFERENCES "Agent"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- RLS (mesma política das outras tabelas com tenantId).
ALTER TABLE "EvalCase" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "EvalCase" TO ac_tenant
  USING ("tenantId" = current_setting('app.tenant_id')::uuid)
  WITH CHECK ("tenantId" = current_setting('app.tenant_id')::uuid);
ALTER TABLE "EvalRun" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "EvalRun" TO ac_tenant
  USING ("tenantId" = current_setting('app.tenant_id')::uuid)
  WITH CHECK ("tenantId" = current_setting('app.tenant_id')::uuid);
