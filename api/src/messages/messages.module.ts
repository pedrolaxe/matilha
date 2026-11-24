import { Module } from '@nestjs/common';
import { ChannelsModule } from '../channels/channels.module.js';
import { MessagesController } from './messages.controller.js';
import { MessagesService } from './messages.service.js';

@Module({
  imports: [ChannelsModule],
  controllers: [MessagesController],
  providers: [MessagesService],
})
export class MessagesModule {}
