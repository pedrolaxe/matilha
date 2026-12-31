-- Rotina que acionou a execução: a agenda de rotinas mostra o que já rodou.
ALTER TABLE "AgentRun" ADD COLUMN "routineId" UUID;

-- Execuções antigas: a mensagem de sistema começa com o nome da rotina.
UPDATE "AgentRun" r SET "routineId" = x.id
FROM "Message" m, "AgentRoutine" x
WHERE m.id = r."triggerMessageId" AND m."authorType" = 'SYSTEM'
  AND x."agentId" = r."agentId" AND x."channelId" = r."channelId"
  AND starts_with(m.content, '⏰ Rotina **' || x.name || '**');

CREATE INDEX "AgentRun_routineId_createdAt_idx" ON "AgentRun"("routineId", "createdAt");

-- AddForeignKey
ALTER TABLE "AgentRun" ADD CONSTRAINT "AgentRun_routineId_fkey" FOREIGN KEY ("routineId") REFERENCES "AgentRoutine"("id") ON DELETE SET NULL ON UPDATE CASCADE;
