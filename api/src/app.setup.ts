import { type INestApplication, StandardSchemaValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from './config/env.js';
import { SocketAdapter } from './realtime/socket.adapter.js';

/** Configuração comum a main.ts e aos testes e2e. */
export function configureApp(app: INestApplication) {
  const config = app.get<ConfigService<Env, true>>(ConfigService);
  app.setGlobalPrefix('api');
  // Sem isso, atrás de proxy todo mundo teria o IP do proxy (e o mesmo contador de rate limit).
  const trustProxy = config.get('TRUST_PROXY', { infer: true });
  if (trustProxy) {
    (app.getHttpAdapter().getInstance() as { set(key: string, value: unknown): void }).set(
      'trust proxy',
      /^\d+$/.test(trustProxy) ? Number(trustProxy) : trustProxy,
    );
  }
  app.useGlobalPipes(new StandardSchemaValidationPipe());
  app.enableCors({ origin: config.get('WEB_ORIGIN', { infer: true }), credentials: true });
  app.enableShutdownHooks();

  app.useWebSocketAdapter(new SocketAdapter(app, config.get('WEB_ORIGIN', { infer: true }), config.get('REDIS_URL', { infer: true })));
  return config;
}
