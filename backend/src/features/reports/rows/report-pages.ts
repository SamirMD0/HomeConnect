import type { RowWindow } from './report-rows.repository';

export interface PageRequest { page: number; pageSize: number }
export interface ReportPagination extends PageRequest { totalRows: number; totalPages: number }

/** A page number past the end shows the last page rather than an empty one. */
export function pageOf(request: PageRequest, totalRows: number): { pagination: ReportPagination; window: RowWindow } {
  const totalPages = Math.max(1, Math.ceil(totalRows / request.pageSize));
  const page = Math.min(request.page, totalPages);
  return { pagination: { page, pageSize: request.pageSize, totalRows, totalPages }, window: { skip: (page - 1) * request.pageSize, take: request.pageSize } };
}
