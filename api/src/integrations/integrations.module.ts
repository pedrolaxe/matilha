import { Global, Module } from '@nestjs/common';
import { INTEGRATION_PLUGINS } from './integration-plugin.js';
import { IntegrationsController } from './integrations.controller.js';
import { IntegrationsService } from './integrations.service.js';
import { HarnessPlugin } from './harness/harness.plugin.js';
import { JiraPlugin } from './jira/jira.plugin.js';

/** Registro de plugins. Plugin novo: crie a classe e acrescente na lista abaixo. */
@Global()
@Module({
  controllers: [IntegrationsController],
  providers: [
    JiraPlugin,
    HarnessPlugin,
    {
      provide: INTEGRATION_PLUGINS,
      // O Harness só existe quando o servidor tem a pasta de planos (HARNESS_PLANS_DIR).
      useFactory: (jira: JiraPlugin, harness: HarnessPlugin) => [jira, ...(harness.dir ? [harness] : [])],
      inject: [JiraPlugin, HarnessPlugin],
    },
    IntegrationsService,
  ],
  exports: [IntegrationsService],
})
export class IntegrationsModule {}
