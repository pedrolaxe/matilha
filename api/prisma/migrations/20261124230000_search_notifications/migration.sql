-- CreateEnum
CREATE TYPE "NotifyLevel" AS ENUM ('ALL', 'MENTIONS', 'NONE');

-- CreateEnum
CREATE TYPE "NotificationType" AS ENUM ('MENTION', 'DIRECT', 'THREAD_REPLY', 'CHANNEL_MESSAGE', 'APPROVAL');

-- AlterTable
ALTER TABLE "ChannelMember" ADD COLUMN "notifyLevel" "NotifyLevel" NOT NULL DEFAULT 'MENTIONS';

-- Mantém o que já estava: silenciado continua silenciado; DMs avisam toda mensagem.
UPDATE "ChannelMember" SET "notifyLevel" = 'NONE' WHERE "notify" = false;
UPDATE "ChannelMember" cm SET "notifyLevel" = 'ALL'
FROM "Channel" c
WHERE c.id = cm."channelId" AND c.kind IN ('DM', 'AGENT_DM') AND cm."notify" = true;

ALTER TABLE "ChannelMember" DROP COLUMN "notify";

-- AlterTable
-- Busca: coluna gerada pelo Postgres (o Prisma só a enxerga como Unsupported).
-- Tira os tokens de menção (<@user:uuid>) para não indexar uuids.
ALTER TABLE "Message" ADD COLUMN "search" tsvector GENERATED ALWAYS AS (
  to_tsvector('portuguese', regexp_replace(content, '<@[a-z]+:[0-9a-f-]{36}>', ' ', 'g'))
) STORED;

-- CreateTable
CREATE TABLE "Notification" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "type" "NotificationType" NOT NULL,
    "messageId" UUID NOT NULL,
    "channelId" UUID NOT NULL,
    "readAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Notification_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Notification_tenantId_userId_createdAt_idx" ON "Notification"("tenantId", "userId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Notification_userId_messageId_type_key" ON "Notification"("userId", "messageId", "type");

-- CreateIndex
CREATE INDEX "Message_search_idx" ON "Message" USING GIN ("search");

-- AddForeignKey
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "Message"("id") ON DELETE CASCADE ON UPDATE CASCADE;
