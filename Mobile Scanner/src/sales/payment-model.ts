/** Take-payment display helpers. The PC allocates and records; nothing is computed here. */
import type { PaymentForm } from './contracts';

type Targets = {
  debts?: { id: string; description: string; remainingBalance: string; calculatedStatus: string }[];
  installmentPlans?: { id: string; description: string; remainingBalance: string; calculatedStatus: string }[];
};

/** Open debts and plans the payment can go to (same filter as before the redesign). */
export function openObligations(data: Targets | undefined) {
  return [
    ...(data?.debts ?? [])
      .filter((debt) => !['PAID', 'CANCELLED'].includes(debt.calculatedStatus))
      .map((debt) => ({ ...debt, targetType: 'DEBT' as const })),
    ...(data?.installmentPlans ?? [])
      .filter((plan) => !['COMPLETED', 'CANCELLED'].includes(plan.calculatedStatus))
      .map((plan) => ({ ...plan, targetType: 'INSTALLMENT_PLAN' as const })),
  ];
}

/**
 * How the PC applies the payment. The API has no allocation preview, so the
 * phone states the PC's rule instead of working out amounts itself.
 */
export function allocationRule(targetType: PaymentForm['targetType']) {
  return targetType === 'DEBT' ? 'Goes to this debt.' : 'PC pays the oldest installments first.';
}

export const methodLabels = [
  ['CASH', 'Cash'],
  ['CARD', 'Card'],
  ['BANK_TRANSFER', 'Bank'],
  ['OTHER', 'Other'],
] as const satisfies readonly (readonly [PaymentForm['paymentMethod'], string])[];

/**
 * Cheques are not a payment method on the phone: the PC needs the cheque's
 * bank, number and dates, which only "Take a cheque" collects. The link keeps
 * the customer, and the debt or plan already chosen here.
 */
export function takeChequeRoute(customerId: string, form: Pick<PaymentForm, 'targetType' | 'targetId'>) {
  return {
    pathname: '/(tabs)/sell/customer/[id]/cheque' as const,
    params: { id: customerId, ...(form.targetId ? { targetType: form.targetType, targetId: form.targetId } : {}) },
  };
}

/**
 * Only an admin chooses a payment's date: the PC accepts staff payments dated
 * today only, and the shop PC dates a staff payment on the day it arrives.
 */
export const canChoosePaymentDate = (role: string | undefined) => role === 'ADMIN';
/** The form as sent: a staff payment is always today's, even from an older draft. */
export function datedPaymentForm(form: PaymentForm, role: string | undefined, today: string): PaymentForm {
  return canChoosePaymentDate(role) ? form : { ...form, paymentDate: today };
}

const METHOD_NAMES: Record<string, string> = { CASH: 'Cash', CARD: 'Card', BANK_TRANSFER: 'Bank transfer', CHECK: 'Check', OTHER: 'Other' };
/** Receipt method in words ("BANK_TRANSFER" → "Bank transfer"). */
export function methodName(method: string) {
  if (METHOD_NAMES[method]) return METHOD_NAMES[method];
  const text = method.replace(/_/g, ' ').toLowerCase();
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * Receipt number line: the PC's payment reference when there is one,
 * otherwise a short form of the payment id ("Ref 2F9E0D1A").
 */
export function receiptRef(receipt: { id: string; reference: string | null }) {
  const reference = receipt.reference?.trim();
  if (reference) return `Ref ${reference}`;
  return `Ref ${receipt.id.replace(/-/g, '').slice(-8).toUpperCase()}`;
}
