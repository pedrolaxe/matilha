import { Module } from '@nestjs/common';
import { ProController } from './pro.controller.js';
import { ProService } from './pro.service.js';

@Module({ controllers: [ProController], providers: [ProService] })
export class ProModule {}
