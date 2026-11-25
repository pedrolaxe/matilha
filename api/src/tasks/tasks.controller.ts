import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { TaskStatus } from '../generated/prisma/enums.js';
import { TenantScoped } from '../tenancy/tenant.guard.js';
import { TasksService } from './tasks.service.js';

const listQuery = z.object({
  filter: z.enum(['mine', 'mine-sprint', 'sprint', 'all']).default('all'),
  q: z.string().trim().max(100).optional(),
});
const lookupQuery = z.object({ keys: z.string().max(200) });

const taskSchema = z.object({
  title: z.string().trim().min(1).max(200),
  description: z.string().trim().max(5000).nullish(),
  status: z.enum(TaskStatus).optional(),
  assigneeId: z.string().uuid().nullish(),
  dueAt: z.string().date().nullish(),
});

@TenantScoped()
@Controller('tasks')
export class TasksController {
  constructor(private readonly tasks: TasksService) {}

  @Get()
  list(@Query({ schema: listQuery }) query: z.infer<typeof listQuery>) {
    return this.tasks.list(query.filter, query.q);
  }

  /** Prévia de itens citados no chat: ?keys=NOW-1,NOW-2 */
  @Get('lookup')
  lookup(@Query({ schema: lookupQuery }) query: z.infer<typeof lookupQuery>) {
    return this.tasks.lookup(query.keys.split(','));
  }

  /** Chave do provider (NOW-123) ou id da tarefa nativa. */
  @Get(':key')
  detail(@Param('key') key: string) {
    return this.tasks.detail(key);
  }

  @Post()
  create(@Body({ schema: taskSchema }) body: z.infer<typeof taskSchema>) {
    return this.tasks.create(body);
  }

  @Patch(':id')
  update(@Param('id', ParseUUIDPipe) id: string, @Body({ schema: taskSchema.partial() }) body: Partial<z.infer<typeof taskSchema>>) {
    return this.tasks.update(id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.tasks.remove(id);
  }
}
