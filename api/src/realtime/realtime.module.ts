import { Global, Module } from '@nestjs/common';
import { RealtimeGateway } from './realtime.gateway.js';
import { RedisService } from './redis.service.js';

@Global()
@Module({
  providers: [RedisService, RealtimeGateway],
  exports: [RedisService, RealtimeGateway],
})
export class RealtimeModule {}
