-- RLS: segunda barreira do multi-tenant.
--
-- A API conecta como dona das tabelas (que não passa pelo RLS). O TenantPrisma
-- roda cada consulta numa transação com `SET LOCAL ROLE ac_tenant` e
-- `app.tenant_id`; nesse papel o Postgres só mostra e só aceita linhas da
-- empresa do request, mesmo que o filtro da aplicação falhe. Sem
-- `app.tenant_id` a consulta dá erro (falha fechada).

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ac_tenant') THEN
    CREATE ROLE ac_tenant NOLOGIN NOBYPASSRLS;
  END IF;
END
$$;

GRANT ac_tenant TO CURRENT_USER;
GRANT USAGE ON SCHEMA public TO ac_tenant;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ac_tenant;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ac_tenant;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ac_tenant;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO ac_tenant;

-- Tabelas com tenantId.
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'Membership', 'Invite', 'Agent', 'AgentRun', 'ChannelSection', 'Channel', 'Message',
    'IntegrationInstall', 'Task', 'ToolApproval', 'Notification'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I TO ac_tenant
         USING ("tenantId" = current_setting(''app.tenant_id'')::uuid)
         WITH CHECK ("tenantId" = current_setting(''app.tenant_id'')::uuid)',
      t
    );
  END LOOP;
END
$$;

-- Sem tenantId: valem pelo canal / pela mensagem (que já passam pelo RLS acima).
ALTER TABLE "ChannelMember" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "ChannelMember" TO ac_tenant
  USING (EXISTS (SELECT 1 FROM "Channel" c WHERE c.id = "ChannelMember"."channelId"))
  WITH CHECK (EXISTS (SELECT 1 FROM "Channel" c WHERE c.id = "ChannelMember"."channelId"));

ALTER TABLE "Reaction" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "Reaction" TO ac_tenant
  USING (EXISTS (SELECT 1 FROM "Message" m WHERE m.id = "Reaction"."messageId"))
  WITH CHECK (EXISTS (SELECT 1 FROM "Message" m WHERE m.id = "Reaction"."messageId"));
