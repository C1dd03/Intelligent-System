import { Module } from '@nestjs/common';

import { AuditTrailController, AuditTrailService } from './audit-trail.controller';
import { AuditService } from './audit.service';

@Module({
  controllers: [AuditTrailController],
  providers: [AuditService, AuditTrailService],
  exports: [AuditService],
})
export class AuditModule {}
