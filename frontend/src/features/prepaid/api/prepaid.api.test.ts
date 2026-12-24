import { beforeEach, describe, expect, it, vi } from 'vitest';

const apiMock = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
}));

vi.mock('../../../services/api', () => ({ api: apiMock }));

import { prepaidApi } from './prepaid.api';

describe('prepaidApi', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    apiMock.get.mockResolvedValue({ data: { data: { items: [] } } });
    apiMock.post.mockResolvedValue({ data: { data: { id: 'p1' } } });
  });

  it('posts the deliver action', async () => {
    await prepaidApi.deliver('p1', { remainderDueDate: '2026-08-30', deliveryNotes: null });

    expect(apiMock.post).toHaveBeenCalledWith('/prepaid-purchases/p1/deliver', {
      remainderDueDate: '2026-08-30',
      deliveryNotes: null,
    });
  });

  it('posts the revert action', async () => {
    await prepaidApi.revertDelivery('p1', { reason: 'wrong unit' });

    expect(apiMock.post).toHaveBeenCalledWith('/prepaid-purchases/p1/revert-delivery', {
      reason: 'wrong unit',
    });
  });
});
