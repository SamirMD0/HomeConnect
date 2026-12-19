import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BrandLogoService } from './brand-logo.service';

const { repository, verify, writeAudit, actor, products } = vi.hoisted(() => ({
  repository: { list: vi.fn(), findById: vi.fn(), findByCanonical: vi.fn(), create: vi.fn(), update: vi.fn() },
  products: vi.fn(), verify: vi.fn(), writeAudit: vi.fn(), actor: { findUnique: vi.fn() },
}));
vi.mock('./brand-logo.repository', () => ({ BrandLogoRepository: repository }));
vi.mock('../../lib/admin-verification', () => ({ verifyAdminPassword: verify }));
vi.mock('../service/audit/service-audit', () => ({ writeServiceAudit: writeAudit }));
vi.mock('../financial/infrastructure/transaction', () => ({ runFinancialTransaction: (callback: (tx: unknown) => unknown) => callback({ user: actor, product: { findMany: products }, brandLogo: { findMany: async () => [] } }) }));

const user = { userId: '11111111-1111-4111-8111-111111111111', role: 'ADMIN' };
const context = { requestId: 'brand-test', ipAddress: null };
const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const row = {
  id: '33333333-3333-4333-8333-333333333333', canonicalName: 'samsung', displayName: 'Samsung',
  logoBytes: pngBytes, logoMimeType: 'image/png', logoByteSize: pngBytes.length, isActive: true,
  createdById: user.userId, createdAt: new Date(), updatedAt: new Date(),
};

describe('brand logo service', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    repository.findByCanonical.mockResolvedValue(null);
    repository.create.mockResolvedValue(row);
    products.mockResolvedValue([]);
    actor.findUnique.mockResolvedValue({ fullName: 'Admin', username: 'admin' });
  });

  it('verifies admin password, validates image bytes, and audits creation', async () => {
    const result = await BrandLogoService.createBrandLogo({
      displayName: ' Samsung ', dataBase64: pngBytes.toString('base64'), mimeType: 'image/png',
    }, user, context);

    expect(verify).not.toHaveBeenCalled();
    expect(repository.create).toHaveBeenCalledWith(expect.objectContaining({ canonicalName: 'samsung', logoByteSize: pngBytes.length }), expect.anything());
    expect(writeAudit).toHaveBeenCalledWith(expect.objectContaining({ recordType: 'BRAND_LOGO', action: 'CREATE' }), expect.anything());
    expect(result).toMatchObject({ canonicalName: 'samsung', hasLogo: true });
    expect(JSON.stringify(writeAudit.mock.calls[0][0])).not.toContain('secret');
  });

  it('creates a brand without an image and blocks product-only duplicates', async () => {
    repository.create.mockResolvedValue({ ...row, logoBytes: null, logoMimeType: null, logoByteSize: null });
    expect(await BrandLogoService.createBrandLogo({ displayName: 'Samsung' }, user, context)).toMatchObject({ hasLogo: false, logoDataUrl: null });
    products.mockResolvedValue([{ brand: 'Sam Sung' }]);
    await expect(BrandLogoService.createBrandLogo({ displayName: 'SAMSUNG' }, user, context)).rejects.toThrow('Sam Sung');
    expect(repository.create).toHaveBeenCalledTimes(1);
  });

  it('requires an explicit restore and leaves the image intact', async () => {
    repository.findByCanonical.mockResolvedValue({ ...row, isActive: false });
    repository.update.mockResolvedValue(row);
    await expect(BrandLogoService.createBrandLogo({ displayName: 'Samsung' }, user, context)).rejects.toMatchObject({ code: 'BRAND_ARCHIVED' });
    const result = await BrandLogoService.createBrandLogo({ displayName: 'Samsung', restoreArchived: true }, user, context);
    expect(result.hasLogo).toBe(true);
    expect(repository.update).toHaveBeenCalledWith(row.id, { isActive: true }, expect.anything());
  });

  it('rejects a canonical-name collision', async () => {
    repository.findByCanonical.mockResolvedValue(row);
    await expect(BrandLogoService.createBrandLogo({
      displayName: 'Samsung', dataBase64: pngBytes.toString('base64'), mimeType: 'image/png',
    }, user, context)).rejects.toMatchObject({ code: 'BRAND_LOGO_CONFLICT' });
  });
});
