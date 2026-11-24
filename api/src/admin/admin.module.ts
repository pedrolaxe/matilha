import { Module } from '@nestjs/common';
import { AdminController } from './admin.controller.js';
import { AdminLlmController } from './admin-llm.controller.js';
import { TenantProvisioningService } from './tenant-provisioning.service.js';

@Module({
  controllers: [AdminController, AdminLlmController],
  providers: [TenantProvisioningService],
})
export class AdminModule {}
