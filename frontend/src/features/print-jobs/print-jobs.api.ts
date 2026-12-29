import { api } from '../../services/api';

export type PrintJobStatus = 'WAITING' | 'PRINTED' | 'DISMISSED';
export interface PrintJob {
  id: string; kind: 'PRICING_CARD' | 'LABEL'; status: PrintJobStatus; copies: number; note: string | null;
  branch: { id: string; name: string }; template: { id: string; name: string } | null;
  requestedBy: { id: string; fullName: string }; createdAt: string;
  printedAt: string | null; printedBy: { fullName: string } | null; dismissedAt: string | null; dismissedBy: { fullName: string } | null; dismissReason: string | null;
  items: { productId: string; name: string; model: string | null; sku: string; barcode: string | null }[];
}

export const printJobsApi = {
  list: async (status: PrintJobStatus | 'ALL', page: number, pageSize: number): Promise<{ items: PrintJob[]; total: number }> => {
    const { data } = await api.get('/print-jobs', { params: { status, page, pageSize } });
    return { items: data.data, total: data.meta.pagination.totalItems };
  },
  get: async (id: string): Promise<PrintJob> => (await api.get(`/print-jobs/${id}`)).data.data,
  summary: async (): Promise<{ waiting: number }> => (await api.get('/print-jobs/summary')).data.data,
  markPrinted: async (id: string): Promise<PrintJob> => (await api.post(`/print-jobs/${id}/printed`, {})).data.data,
  dismiss: async (id: string, reason?: string): Promise<PrintJob> => (await api.post(`/print-jobs/${id}/dismiss`, reason ? { reason } : {})).data.data,
};

/** The page that prints a request: the normal card or label page, told which request it prints. */
export function printJobUrl(job: Pick<PrintJob, 'id' | 'kind' | 'copies' | 'template' | 'items'>): string {
  const params = new URLSearchParams({ ids: job.items.map((item) => item.productId).join(','), copies: String(job.copies), printJob: job.id });
  if (job.kind === 'PRICING_CARD' && job.template) params.set('template', job.template.id);
  return `${job.kind === 'PRICING_CARD' ? '/products/pricing-cards' : '/products/labels'}?${params.toString()}`;
}
