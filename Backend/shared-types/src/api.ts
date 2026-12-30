import { ErrorCode } from './enums';

export interface ApiSuccessResponse<T, M = Record<string, unknown>> {
  success: true;
  data: T;
  meta?: M;
  requestId: string;
}

export interface ApiErrorDetail {
  code: ErrorCode | string;
  message: string;
  details?: unknown;
}

export interface ApiErrorResponse {
  success: false;
  error: ApiErrorDetail;
  requestId: string;
}

export type ApiResponse<T, M = Record<string, unknown>> =
  | ApiSuccessResponse<T, M>
  | ApiErrorResponse;

export interface PaginatedMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}
