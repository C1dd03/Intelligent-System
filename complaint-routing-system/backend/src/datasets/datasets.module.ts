import { Module } from '@nestjs/common';

import { AuditModule } from '../audit/audit.module';
import { ComplaintsModule } from '../complaints/complaints.module';
import configuration from '../config/configuration';
import { BlindAssignmentsController } from './blind-assignments.controller';
import { BlindAssignmentsService } from './blind-assignments.service';
import { DatasetsController } from './datasets.controller';
import { DatasetsService } from './datasets.service';
import { EXPORTS_DIR_PATH, ExportService } from './export.service';
import { LabelledRecordsRepository } from './labelled-records.repository';

@Module({
  imports: [AuditModule, ComplaintsModule],
  controllers: [DatasetsController, BlindAssignmentsController],
  providers: [
    { provide: EXPORTS_DIR_PATH, useFactory: (): string => configuration().exportsDir },
    LabelledRecordsRepository, ExportService, DatasetsService, BlindAssignmentsService,
  ],
})
export class DatasetsModule {}
