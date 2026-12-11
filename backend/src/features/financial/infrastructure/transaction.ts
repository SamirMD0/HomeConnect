import { Prisma } from '@prisma/client';
import { prisma } from '../../../lib/prisma';
import { captureAccountingTransaction } from '../../accounting/capture-transaction';
import {isSerializationConflict} from './serialization';

export type FinancialTransactionClient = Prisma.TransactionClient;

export interface TransactionRetryOptions {
  /** Optional for bounded batch operations; otherwise FINANCIAL_TRANSACTION_TIMEOUT_MS. */
  timeoutMs?: number;
  maxRetries?: number;
  isRetryable?: (error: unknown) => boolean;
  retryDelayMs?: (attempt: number) => number;
}

export async function retrySerializableTransaction<T>(
  operation: (attempt: number) => Promise<T>,
  options: TransactionRetryOptions = {}
): Promise<T> {
  const maxRetries = options.maxRetries ?? 4;
  const isRetryable = options.isRetryable ?? isRetryableTransactionError;
  const retryDelayMs = options.retryDelayMs ?? defaultRetryDelayMs;

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    try {
      return await operation(attempt);
    } catch (error) {
      if (attempt >= maxRetries || !isRetryable(error)) {
        throw error;
      }
      await delay(retryDelayMs(attempt));
    }
  }

  throw new Error('Unreachable transaction retry state');
}

export const FINANCIAL_TRANSACTION_TIMEOUT_MS = 30_000;

export async function runFinancialTransaction<T>(
  operation: (tx: FinancialTransactionClient) => Promise<T>,
  options: TransactionRetryOptions = {}
): Promise<T> {
  return retrySerializableTransaction(
    () =>
      prisma.$transaction(async tx => {
        const result = await operation(tx);
        await captureAccountingTransaction(tx);
        return result;
      }, {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
        // Accounting capture runs inside every money transaction (about 50 ms per
        // product line at shop scale), so a 100-line purchase no longer fits
        // Prisma's 5 s default. Callers with their own bound keep it.
        timeout: options.timeoutMs ?? FINANCIAL_TRANSACTION_TIMEOUT_MS,
      }),
    options
  );
}

export function isRetryableTransactionError(error: unknown): boolean {
  return isSerializationConflict(error);
}

function defaultRetryDelayMs(attempt: number): number {
  const exponentialDelay = Math.min(25 * (2 ** attempt), 250);
  return exponentialDelay + Math.floor(Math.random() * 25);
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, Math.max(0, milliseconds)));
}
