import { type MiddlewareConsumer, Module, type NestModule } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { BullModule } from '@nestjs/bullmq';
import { AuthenticationModule } from '@nestjs/authentication';
import { AppController } from './app.controller.js';
import { validateEnv, type Env } from './config/env.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { TenancyModule } from './tenancy/tenancy.module.js';
import { TenantMiddleware } from './tenancy/tenant.middleware.js';
import { AuthModule } from './auth/auth.module.js';
import { TeamModule } from './team/team.module.js';
import { AdminModule } from './admin/admin.module.js';
import { ChannelsModule } from './channels/channels.module.js';
import { AgentsModule } from './agents/agents.module.js';
import { RealtimeModule } from './realtime/realtime.module.js';
import { MessagesModule } from './messages/messages.module.js';
import { LlmModule } from './llm/llm.module.js';
import { IntegrationsModule } from './integrations/integrations.module.js';
import { TasksModule } from './tasks/tasks.module.js';
import { HomeModule } from './home/home.module.js';
import { SearchModule } from './search/search.module.js';
import { RateLimitModule } from './rate-limit/rate-limit.module.js';
import { MessageHooksModule } from './messages/message-hooks.module.js';
import { NotificationsModule } from './notifications/notifications.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, cache: true, validate: validateEnv }),
    // Guard global: toda rota exige login, salvo @Public().
    AuthenticationModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => ({
        accessToken: { key: config.get('JWT_SECRET', { infer: true }), ttl: '15m' },
        refreshToken: { ttl: '30d', absoluteTtl: '90d' },
      }),
    }),
    // Fila dos agentes no mesmo Redis da presença.
    BullModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => {
        const url = new URL(config.get('REDIS_URL', { infer: true }));
        return {
          prefix: config.get('REDIS_PREFIX', { infer: true }),
          connection: {
            host: url.hostname,
            port: Number(url.port || 6379),
            password: url.password || undefined,
            db: url.pathname.length > 1 ? Number(url.pathname.slice(1)) : 0,
          },
        };
      },
    }),
    PrismaModule,
    TenancyModule,
    RealtimeModule,
    MessageHooksModule,
    // Depois do AuthenticationModule: o guard do rate limit precisa de request.user.
    RateLimitModule,
    NotificationsModule,
    LlmModule,
    IntegrationsModule,
    AuthModule,
    TeamModule,
    AdminModule,
    ChannelsModule,
    AgentsModule,
    MessagesModule,
    TasksModule,
    SearchModule,
    HomeModule,
  ],
  controllers: [AppController],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(TenantMiddleware).forRoutes('*path');
  }
}
