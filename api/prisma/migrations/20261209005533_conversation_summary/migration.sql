-- CreateTable
CREATE TABLE "ConversationSummary" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "channelId" UUID NOT NULL,
    "scope" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "untilAt" TIMESTAMP(3) NOT NULL,
    "messageCount" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ConversationSummary_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ConversationSummary_tenantId_idx" ON "ConversationSummary"("tenantId");

-- CreateIndex
CREATE UNIQUE INDEX "ConversationSummary_channelId_scope_key" ON "ConversationSummary"("channelId", "scope");

-- AddForeignKey
ALTER TABLE "ConversationSummary" ADD CONSTRAINT "ConversationSummary_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConversationSummary" ADD CONSTRAINT "ConversationSummary_channelId_fkey" FOREIGN KEY ("channelId") REFERENCES "Channel"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- RLS (mesma política das outras tabelas com tenantId).
ALTER TABLE "ConversationSummary" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "ConversationSummary" TO ac_tenant
  USING ("tenantId" = current_setting('app.tenant_id')::uuid)
  WITH CHECK ("tenantId" = current_setting('app.tenant_id')::uuid);
