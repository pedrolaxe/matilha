import { Injectable, Logger } from '@nestjs/common';
import type { ChannelKind } from '../generated/prisma/enums.js';
import type { MessageDto } from './message.mapper.js';

export interface MessageCreatedEvent {
  tenantId: string;
  /** Pessoa que escreveu (mensagens de pessoas; agentes usam o próprio runner). */
  userId: string;
  channel: { id: string; kind: ChannelKind; dmKey: string | null };
  message: MessageDto;
}

type Listener = (event: MessageCreatedEvent) => Promise<void> | void;

/**
 * Avisa quem quiser reagir a uma mensagem nova de uma pessoa (o gatilho dos
 * agentes). Fica no módulo de mensagens para que ele não dependa dos agentes.
 */
@Injectable()
export class MessageHooks {
  private readonly logger = new Logger(MessageHooks.name);
  private readonly listeners: Listener[] = [];

  onCreated(listener: Listener) {
    this.listeners.push(listener);
  }

  /** Não segura a resposta HTTP nem a derruba se um ouvinte falhar. */
  emitCreated(event: MessageCreatedEvent) {
    for (const listener of this.listeners) {
      Promise.resolve()
        .then(() => listener(event))
        .catch((e: unknown) => this.logger.error(`ouvinte de mensagem falhou: ${(e as Error).message}`, (e as Error).stack));
    }
  }
}
