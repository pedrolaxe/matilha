-- As conversas diretas entre pessoas saíram do sistema. As que existirem ficam arquivadas (nada é apagado):
-- canal arquivado já não aparece em lista, busca, threads nem notificações.
UPDATE "Channel" SET "archivedAt" = now() WHERE "kind" = 'DM' AND "archivedAt" IS NULL;
