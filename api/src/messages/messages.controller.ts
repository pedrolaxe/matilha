import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { TenantScoped } from '../tenancy/tenant.guard.js';
import { MessagesService } from './messages.service.js';

const MAX_CONTENT = 8000;

const listQuery = z.object({
  before: z.iso.datetime().optional(),
  /** Abre o canal já com esta mensagem carregada (veio da busca). */
  around: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

const createSchema = z.object({
  content: z.string().max(MAX_CONTENT),
  parentId: z.uuid().nullable().optional(),
});

const editSchema = z.object({ content: z.string().max(MAX_CONTENT) });
const reactionSchema = z.object({ emoji: z.string().trim().min(1).max(16) });

@TenantScoped()
@Controller()
export class MessagesController {
  constructor(private readonly messages: MessagesService) {}

  @Get('channels/:id/messages')
  list(@Param('id', ParseUUIDPipe) id: string, @Query({ schema: listQuery }) query: z.infer<typeof listQuery>) {
    if (query.around) return this.messages.around(id, query.around);
    return this.messages.list(id, query.before ? new Date(query.before) : undefined, query.limit);
  }

  @Post('channels/:id/messages')
  create(@Param('id', ParseUUIDPipe) id: string, @Body({ schema: createSchema }) body: z.infer<typeof createSchema>) {
    return this.messages.create(id, body.content, body.parentId);
  }

  @Get('messages/:id/thread')
  thread(@Param('id', ParseUUIDPipe) id: string) {
    return this.messages.thread(id);
  }

  @Patch('messages/:id')
  edit(@Param('id', ParseUUIDPipe) id: string, @Body({ schema: editSchema }) body: z.infer<typeof editSchema>) {
    return this.messages.edit(id, body.content);
  }

  @Delete('messages/:id')
  @HttpCode(204)
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.messages.remove(id);
  }

  @Post('messages/:id/reactions')
  @HttpCode(200)
  react(@Param('id', ParseUUIDPipe) id: string, @Body({ schema: reactionSchema }) body: z.infer<typeof reactionSchema>) {
    return this.messages.toggleReaction(id, body.emoji);
  }

  @Get('threads')
  threads() {
    return this.messages.threads();
  }

  @Get('activity/mentions')
  mentions() {
    return this.messages.mentions();
  }
}
