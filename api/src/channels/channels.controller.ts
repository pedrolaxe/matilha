import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { z } from 'zod';
import { ADMIN_ROLES, TenantRoles, TenantScoped } from '../tenancy/tenant.guard.js';
import { ChannelsService } from './channels.service.js';

const createSchema = z.object({
  name: z.string().trim().min(2).max(40),
  topic: z.string().trim().max(250).optional(),
  kind: z.enum(['PUBLIC', 'PRIVATE']).default('PUBLIC'),
  sectionId: z.uuid().nullable().optional(),
  memberIds: z.array(z.uuid()).max(200).optional(),
});

const updateSchema = z.object({
  name: z.string().trim().min(2).max(40).optional(),
  topic: z.string().trim().max(250).nullable().optional(),
  sectionId: z.uuid().nullable().optional(),
});

const membersSchema = z.object({ userIds: z.array(z.uuid()).min(1).max(200) });
const dmSchema = z.object({ userIds: z.array(z.uuid()).min(1).max(7) });
const notifySchema = z.object({ level: z.enum(['ALL', 'MENTIONS', 'NONE']) });
const sectionSchema = z.object({ name: z.string().trim().min(1).max(40) });
const sectionOrderSchema = z.object({ ids: z.array(z.uuid()).min(1).max(100) });

@TenantScoped()
@Controller()
export class ChannelsController {
  constructor(private readonly channels: ChannelsService) {}

  /** Sidebar: seções, canais, DMs e não lidas. */
  @Get('channels')
  sidebar() {
    return this.channels.sidebar();
  }

  @Get('channels/browse')
  browse() {
    return this.channels.browse();
  }

  @Post('channels')
  create(@Body({ schema: createSchema }) body: z.infer<typeof createSchema>) {
    return this.channels.create(body);
  }

  @Get('channels/:id')
  detail(@Param('id', ParseUUIDPipe) id: string) {
    return this.channels.detail(id);
  }

  @Patch('channels/:id')
  update(@Param('id', ParseUUIDPipe) id: string, @Body({ schema: updateSchema }) body: z.infer<typeof updateSchema>) {
    return this.channels.update(id, body);
  }

  @Post('channels/:id/archive')
  @HttpCode(204)
  archive(@Param('id', ParseUUIDPipe) id: string) {
    return this.channels.archive(id);
  }

  @Post('channels/:id/join')
  @HttpCode(200)
  join(@Param('id', ParseUUIDPipe) id: string) {
    return this.channels.join(id);
  }

  @Patch('channels/:id/notifications')
  setNotifyLevel(@Param('id', ParseUUIDPipe) id: string, @Body({ schema: notifySchema }) body: z.infer<typeof notifySchema>) {
    return this.channels.setNotifyLevel(id, body.level);
  }

  @Post('channels/:id/leave')
  @HttpCode(204)
  leave(@Param('id', ParseUUIDPipe) id: string) {
    return this.channels.leave(id);
  }

  @Post('channels/:id/members')
  @HttpCode(200)
  addMembers(@Param('id', ParseUUIDPipe) id: string, @Body({ schema: membersSchema }) body: z.infer<typeof membersSchema>) {
    return this.channels.addMembers(id, body.userIds);
  }

  @Post('channels/:id/read')
  @HttpCode(204)
  read(@Param('id', ParseUUIDPipe) id: string) {
    return this.channels.markRead(id);
  }

  @Post('dms')
  @HttpCode(200)
  openDm(@Body({ schema: dmSchema }) body: z.infer<typeof dmSchema>) {
    return this.channels.openDm(body.userIds);
  }

  /** Exclui a conversa direta da minha lista. */
  @Delete('dms/:id')
  @HttpCode(204)
  removeDm(@Param('id', ParseUUIDPipe) id: string) {
    return this.channels.removeDm(id);
  }

  @TenantRoles(...ADMIN_ROLES)
  @Post('channel-sections')
  createSection(@Body({ schema: sectionSchema }) body: z.infer<typeof sectionSchema>) {
    return this.channels.createSection(body.name);
  }

  @TenantRoles(...ADMIN_ROLES)
  @Patch('channel-sections/:id')
  renameSection(@Param('id', ParseUUIDPipe) id: string, @Body({ schema: sectionSchema }) body: z.infer<typeof sectionSchema>) {
    return this.channels.renameSection(id, body.name);
  }

  /** Nova ordem das seções (todas, de cima para baixo). */
  @TenantRoles(...ADMIN_ROLES)
  @Post('channel-sections/order')
  @HttpCode(204)
  orderSections(@Body({ schema: sectionOrderSchema }) body: z.infer<typeof sectionOrderSchema>) {
    return this.channels.orderSections(body.ids);
  }

  @TenantRoles(...ADMIN_ROLES)
  @Delete('channel-sections/:id')
  @HttpCode(204)
  deleteSection(@Param('id', ParseUUIDPipe) id: string) {
    return this.channels.deleteSection(id);
  }
}
