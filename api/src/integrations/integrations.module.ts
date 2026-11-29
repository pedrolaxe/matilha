import { Global, Module } from '@nestjs/common';
import { INTEGRATION_PLUGINS } from './integration-plugin.js';
import { IntegrationsController } from './integrations.controller.js';
import { IntegrationsService } from './integrations.service.js';
import { AzureDevOpsPlugin } from './azure-devops/azure-devops.plugin.js';
import { HarnessPlugin } from './harness/harness.plugin.js';
import { SentryPlugin } from './sentry/sentry.plugin.js';
import { JiraPlugin } from './jira/jira.plugin.js';

/** Registro de plugins. Plugin novo: crie a classe e acrescente na lista abaixo. */
@Global()
@Module({
  controllers: [IntegrationsController],
  providers: [
    JiraPlugin,
    AzureDevOpsPlugin,
    SentryPlugin,
    HarnessPlugin,
    {
      provide: INTEGRATION_PLUGINS,
      // O Harness só existe quando o servidor tem a pasta de planos (HARNESS_PLANS_DIR).
      useFactory: (jira: JiraPlugin, azure: AzureDevOpsPlugin, sentry: SentryPlugin, harness: HarnessPlugin) => [
        jira,
        azure,
        sentry,
        ...(harness.dir ? [harness] : []),
      ],
      inject: [JiraPlugin, AzureDevOpsPlugin, SentryPlugin, HarnessPlugin],
    },
    IntegrationsService,
  ],
  exports: [IntegrationsService],
})
export class IntegrationsModule {}
