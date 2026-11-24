import { Global, Module } from '@nestjs/common';
import { MessageHooks } from './message-hooks.js';

/** Global para que agentes e notificações ouçam mensagens sem importar o módulo de mensagens. */
@Global()
@Module({ providers: [MessageHooks], exports: [MessageHooks] })
export class MessageHooksModule {}
