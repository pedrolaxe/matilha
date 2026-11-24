import { Global, Module } from '@nestjs/common';
import { INTEGRATION_PLUGINS } from './integration-plugin.js';
import { IntegrationsController } from './integrations.controller.js';
import { IntegrationsService } from './integrations.service.js';
import { JiraPlugin } from './jira/jira.plugin.js';

/** Registro de plugins. Plugin novo: crie a classe e acrescente na lista abaixo. */
@Global()
@Module({
  controllers: [IntegrationsController],
  providers: [
    JiraPlugin,
    { provide: INTEGRATION_PLUGINS, useFactory: (jira: JiraPlugin) => [jira], inject: [JiraPlugin] },
    IntegrationsService,
  ],
  exports: [IntegrationsService],
})
export class IntegrationsModule {}
