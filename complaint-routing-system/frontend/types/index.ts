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

/**
 * What a reviewer or department admin can send: confirmed / corrected approve the complaint for the office; forwarded sends it to
 * another office; rejected marks it not valid (with a reason); blind_label is stored as confirmed or corrected with
 * suggestion_shown = false; referred is still accepted by the API but no longer offered.
 */
export type Decision = 'confirmed' | 'corrected' | 'forwarded' | 'rejected' | 'referred' | 'blind_label';
export type LabelQuality = 'single_review' | 'double_review' | 'adjudicated';
/** pending = waiting for an office (forwarded ones included); referred / rejected = the latest decision. */
export type ComplaintStatus = 'pending' | 'reviewed' | 'referred' | 'rejected' | 'all';
