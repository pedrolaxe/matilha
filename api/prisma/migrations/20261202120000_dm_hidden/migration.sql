ALTER TABLE "ChannelMember" ADD COLUMN "hiddenAt" TIMESTAMP(3);

-- "Excluir" uma DM tirava a pessoa da conversa; agora só esconde. Devolve quem saiu, com a conversa escondida.
INSERT INTO "ChannelMember" ("id", "channelId", "memberType", "userId", "hiddenAt")
SELECT gen_random_uuid(), c.id, 'USER', u.id, now()
FROM "Channel" c
CROSS JOIN LATERAL unnest(string_to_array(c."dmKey", ',')) AS k(uid)
JOIN "User" u ON u.id::text = k.uid
WHERE c.kind = 'DM' AND c."dmKey" IS NOT NULL
ON CONFLICT ("channelId", "userId") DO NOTHING;

-- Quem já foi removido da empresa sai dos canais (não recupera os privados se voltar).
DELETE FROM "ChannelMember" cm
USING "Channel" c, "Membership" m
WHERE c.id = cm."channelId" AND c.kind IN ('PUBLIC', 'PRIVATE')
  AND m."tenantId" = c."tenantId" AND m."userId" = cm."userId" AND m.status = 'DISABLED';
