-- Canal da conversa de origem: o caso de canal privado ou DM só aparece para quem está nele.
ALTER TABLE "EvalCase" ADD COLUMN "channelId" UUID;

UPDATE "EvalCase" c SET "channelId" = r."channelId"
FROM "AgentRun" r WHERE r.id = c."sourceRunId";

DELETE FROM "EvalCase" WHERE "channelId" IS NULL;

ALTER TABLE "EvalCase" ALTER COLUMN "channelId" SET NOT NULL;

-- AddForeignKey
ALTER TABLE "EvalCase" ADD CONSTRAINT "EvalCase_channelId_fkey" FOREIGN KEY ("channelId") REFERENCES "Channel"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE INDEX "EvalCase_channelId_idx" ON "EvalCase"("channelId");
