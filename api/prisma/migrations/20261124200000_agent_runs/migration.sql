-- DropIndex
DROP INDEX "AgentRun_triggerMessageId_idx";

-- AlterTable
ALTER TABLE "AgentRun" ADD COLUMN     "chainId" UUID NOT NULL,
ADD COLUMN     "channelId" UUID NOT NULL,
ADD COLUMN     "triggeredById" UUID;

-- CreateIndex
CREATE INDEX "AgentRun_channelId_createdAt_idx" ON "AgentRun"("channelId", "createdAt");

-- CreateIndex
CREATE INDEX "AgentRun_agentId_createdAt_idx" ON "AgentRun"("agentId", "createdAt");

-- CreateIndex
CREATE INDEX "AgentRun_chainId_idx" ON "AgentRun"("chainId");

-- CreateIndex
CREATE INDEX "AgentRun_messageId_idx" ON "AgentRun"("messageId");
