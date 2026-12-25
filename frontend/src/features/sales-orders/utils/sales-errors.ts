import axios from 'axios';

/**
 * What to say when a save on a sales screen fails. With no answer, or a server
 * that broke midway, the save may have happened: never say it did not.
 */
export function saveError(error: unknown, check: { en: string; ar: string }, fallback: string): string {
  const response = (error as { response?: { status?: number; data?: { error?: { message?: string } } } } | null)?.response;
  if (axios.isAxiosError(error) && (!response || (response.status ?? 0) >= 500)) {
    return `No answer from the server, so this may have been saved. ${check.en} before trying again. / لم يصل رد من الخادم، وقد يكون الحفظ قد تم. ${check.ar} قبل إعادة المحاولة.`;
  }
  return response?.data?.error?.message ?? (error instanceof Error ? error.message : fallback);
}

export const CHECK_ORDER = { en: 'Check the order', ar: 'تحقق من الطلب' };
export const CHECK_ORDER_LIST = { en: 'Check the order list', ar: 'تحقق من قائمة الطلبات' };
export const CHECK_RETURNS = { en: 'Check the returns list', ar: 'تحقق من قائمة المرتجعات' };
export const CHECK_RETURN = { en: 'Check the return', ar: 'تحقق من المرتجع' };
