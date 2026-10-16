/**
 * Readable aliases over the generated OpenAPI types (types/api.d.ts, produced
 * by `npm run types:generate` from contracts/openapi/backend.openapi.json).
 * No API shape is hand-copied here.
 */
import type { components } from './api';

type Schemas = components['schemas'];

export type ComplaintRecord = Schemas['ComplaintRecordDto'];
export type SubmitResult = Schemas['SubmitResultDto'];
export type Complaint = Schemas['ComplaintDto'];
export type PredictionRecord = Schemas['PredictionRecordDto'];
export type ReviewRecord = Schemas['ReviewRecordDto'];
export type PredictionError = Schemas['PredictionErrorDto'];
export type SubmitComplaint = Schemas['SubmitComplaintDto'];
export type ReviewRequest = Schemas['ReviewRequestDto'];
export type CategoryEntry = Schemas['CategoryEntryDto'];
export type Department = Schemas['DepartmentDto'];
export type LoginRequest = Schemas['LoginDto'];
export type LoginResult = Schemas['LoginResultDto'];
export type Actor = Schemas['ActorDto'];
export type ChangePassword = Schemas['ChangePasswordDto'];
export type UserView = Schemas['UserViewDto'];
export type CreateUser = Schemas['CreateUserDto'];
export type UpdateUser = Schemas['UpdateUserDto'];
export type ResetPassword = Schemas['ResetPasswordDto'];
export type DashboardSummary = Schemas['DashboardSummaryDto'];
export type CategoryCounts = Schemas['CategoryCountsDto'];
export type Health = Schemas['HealthDto'];
export type Readiness = Schemas['ReadinessDto'];
export type CreateExport = Schemas['CreateExportDto'];
export type ExportManifest = Schemas['ExportManifestDto'];
export type DatasetVersion = Schemas['DatasetVersionDto'];
export type SampleResult = Schemas['SampleResultDto'];
export type ComplaintLocation = Schemas['ComplaintLocationDto'];
export type PlaceResult = Schemas['PlaceResultDto'];
export type ReverseResult = Schemas['ReverseResultDto'];
export type AuditEntry = Schemas['AuditEntryDto'];

/** What a reviewer can send; blind_label is stored as confirmed or corrected with suggestion_shown = false. */
export type Decision = 'confirmed' | 'corrected' | 'referred' | 'blind_label';
export type LabelQuality = 'single_review' | 'double_review' | 'adjudicated';
/** referred = the latest decision sent it to the fallback department for manual handling. */
export type ComplaintStatus = 'pending' | 'reviewed' | 'referred' | 'all';
