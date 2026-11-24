import { Global, Module } from '@nestjs/common';
import { SecretBox } from '../common/secret-box.js';
import { LlmClient, OpenRouterClient } from './llm-client.js';
import { LlmConfigService } from './llm-config.service.js';

@Global()
@Module({
  providers: [SecretBox, LlmConfigService, { provide: LlmClient, useClass: OpenRouterClient }],
  exports: [SecretBox, LlmConfigService, LlmClient],
})
export class LlmModule {}
