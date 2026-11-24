-- AlterTable
ALTER TABLE "Channel" ADD COLUMN     "dmKey" TEXT,
ADD COLUMN     "lastMessageAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "ChannelMember" DROP COLUMN "lastReadMessageId",
ADD COLUMN     "lastReadAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "Message" ADD COLUMN     "lastReplyAt" TIMESTAMP(3),
ADD COLUMN     "replyCount" INTEGER NOT NULL DEFAULT 0;

-- CreateIndex
CREATE UNIQUE INDEX "Channel_tenantId_name_key" ON "Channel"("tenantId", "name");

-- CreateIndex
CREATE UNIQUE INDEX "Channel_tenantId_dmKey_key" ON "Channel"("tenantId", "dmKey");
