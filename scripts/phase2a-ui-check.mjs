// Isolated UI checks: a local Vite server and made-up API fixtures only.
// Start Vite with VITE_API_URL=http://127.0.0.1:3025/api/v1 on port 3025.
import { chromium, expect } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';

const base = 'http://127.0.0.1:3025';
const output = path.resolve('docs/reviews/phase2a/screenshots');
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, timezoneId: 'Asia/Beirut' });
const page = await context.newPage();
const errors = [];
page.on('pageerror', error => errors.push(error.message));
const a = '10000000-1111-4111-8111-111111111111', b = '20000000-1111-4111-8111-111111111111', id = '30000000-1111-4111-8111-111111111111';
const branches = [{ id: a, code: 'BR-A', name: 'Branch A / فرع الأشرفية', isActive: true }, { id: b, code: 'BR-B', name: 'Branch B / فرع الحمرا', isActive: true }];
const balance = { quantity: 1, total: 16, unassigned: 2, inTransit: 3, branches: branches.map((branch, index) => ({ branchId: branch.id, name: branch.name, isActive: true, quantity: index ? 13 : 1, openedAt: '2026-12-01T08:00:00Z' })) };
const product = { id, sku: 'DEMO-FAN-01', name: 'Cedar desk fan / مروحة الأرز', model: 'Demo 2026', isActive: true, trackStock: true, stockQuantity: 1, lowStockThreshold: 2, stockStatus: 'LOW_STOCK', stock: balance, price: '30.00', priceCurrency: 'USD', brand: 'Cedar' };
let role = 'ADMIN', state = 'ready', releaseLoading;
const movement = { id: 'move-1', productId: id, branchId: a, branch: { id: a, name: branches[0].name }, movementType: 'MANUAL_ADD', quantityBefore: 0, quantityAfter: 1, quantityChange: 1, reason: 'Shelf delivery / تسليم للرف', note: null, createdAt: '2026-12-03T08:00:00Z', createdBy: { fullName: 'Demo operator', username: 'demo' } };
let document = { id: '40000000-1111-4111-8111-111111111111', number: 'ST-20261203-DEMO0001', status: 'DRAFT', fromBranchId: a, toBranchId: b, fromBranch: branches[0], toBranch: branches[1], notes: 'Two fans for the Hamra shelf / مروحتان لرف الحمرا', shortReason: null, cancelReason: null, createdAt: '2026-12-03T09:00:00Z', createdBy: { fullName: 'Demo operator' }, sentAt: null, receivedAt: null, cancelledAt: null, items: [{ id: 'line-1', productId: id, product, quantity: 2, receivedQuantity: null, shortQuantity: null }] };
let placementKey;
await page.route('**/api/v1/**', async route => {
  const request = route.request(), url = new URL(request.url()), pathname = url.pathname.replace('/api/v1', ''), selected = request.headers()['x-branch-scope'];
  const respond = (data, status = 200, meta) => route.fulfill({ status, json: { success: status < 400, data, ...(status >= 400 ? { error: { message: 'Fixture access denied' } } : {}), ...(meta ? { meta } : {}) } });
  const paged = data => respond(data, 200, { pagination: { page: 1, pageSize: 25, totalItems: data.length, totalPages: 1 } });
  if (pathname === '/auth/refresh') return respond({ accessToken: 'fixture-session' });
  if (pathname === '/auth/me') return respond({ id: 'demo', username: 'demo', fullName: 'Demo operator', role });
  if (pathname === '/branches/accessible') return respond(branches);
  if (pathname === '/system/local-status') return respond({ backend: 'UP', database: 'CONNECTED', lanScanner: { mode: 'DISABLED' }, appVersion: 'fixture', serverTime: '2026-12-03T10:00:00Z' });
  if (pathname === '/inventory/unassigned') {
    if (state === 'loading') await new Promise(resolve => { releaseLoading = resolve; });
    if (state === 'error') return respond(null, 403);
    return respond(state === 'empty' ? [] : [{ ...product, stock: balance }]);
  }
  if (pathname === '/inventory/unassigned/place') { const input = request.postDataJSON(); expect(selected).toBe(a); expect(input.quantity).toBe(1); expect(input.reason).toBe('Found on shelf / موجود على الرف'); placementKey = input.idempotencyKey; expect(placementKey).toBeTruthy(); balance.branches[0].quantity += 1; balance.quantity += 1; balance.unassigned -= 1; product.stockQuantity += 1; return respond({ changed: true }); }
  if (pathname === '/inventory/transfers/branches') return respond({ sources: branches, destinations: branches });
  if (pathname === '/inventory/transfers' && request.method() === 'GET') return paged([document]);
  if (pathname === '/inventory/transfers' && request.method() === 'POST') {
    const input = request.postDataJSON(); expect(selected).toBe(a); expect(input.fromBranchId).toBe(a); expect(input.toBranchId).toBe(b); expect(input.items).toEqual([{ productId: id, quantity: 2 }]);
    return respond(document, 201);
  }
  if (pathname.endsWith('/send')) { expect(selected).toBe(a); balance.branches[0].quantity -= 2; balance.quantity -= 2; balance.total -= 2; balance.inTransit += 2; product.stockQuantity -= 2; document = { ...document, status: 'SENT', sentAt: '2026-12-03T09:15:00Z', sentBy: { fullName: 'Demo operator' } }; return respond(document); }
  if (pathname.endsWith('/receive')) { const input = request.postDataJSON(); expect(selected).toBe(b); expect(input.items).toEqual([{ lineId: 'line-1', receivedQuantity: 1, shortQuantity: 1 }]); expect(input.shortReason).toBeTruthy(); balance.branches[1].quantity += 1; balance.total += 1; balance.inTransit -= 2; document = { ...document, status: 'RECEIVED', receivedAt: '2026-12-03T10:00:00Z', receivedBy: { fullName: 'Demo operator' }, shortReason: input.shortReason, items: document.items.map(line => ({ ...line, receivedQuantity: 1, shortQuantity: 1 })) }; return respond(document); }
  if (pathname.startsWith('/inventory/transfers/')) return respond(document);
  if (pathname === '/inventory/summary') return respond({ trackedProducts: 1, lowStockProducts: 1, outOfStockProducts: 0, movementsToday: 1, totalUnits: 16, unassignedUnits: 2, recentMovements: [movement] });
  if (pathname === '/inventory/movements') return paged([movement]);
  if (pathname === '/inventory/onboarding/pending') return paged([]);
  if (pathname === '/inventory/low-stock' || pathname === '/products') return paged([{ ...product, stockQuantity: selected === 'all' ? balance.total : balance.branches.find(row => row.branchId === selected)?.quantity ?? balance.quantity }]);
  if (pathname === `/products/${id}/inventory`) return respond({ product, stock: balance, onboardingStatus: 'ONBOARDED', recentMovements: [movement] });
  if (pathname === `/products/${id}`) return respond(product);
  if (pathname === '/scanner/events/recent') return respond({ events: [], latestEventId: 0 });
  if (pathname === '/categories') return respond([]);
  return respond({});
});
await page.addInitScript(({ a }) => { if (!localStorage.getItem('homeconnect.branchScope.demo')) localStorage.setItem('homeconnect.branchScope.demo', a); localStorage.setItem('homeconnect.sidebar.collapsed', '1'); }, { a });
async function visit(route) { await page.goto(`${base}/#${route}`); await page.reload(); await expect(page.locator('main')).toBeVisible({ timeout: 60000 }); }
async function shot(name) { await page.screenshot({ path: path.join(output, `${name}.png`), fullPage: true }); }
async function noOverflow() { expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true); }
async function choose(name) { await page.getByRole('button', { name: 'Select branch', exact: true }).click(); await page.getByRole('option').filter({ hasText: name }).click(); }
try {
  await visit('/inventory');
  await page.getByRole('button').filter({ hasText: product.name }).click();
  await expect(page.getByRole('region', { name: 'Stock by branch / المخزون حسب الفرع' })).toBeVisible();
  await shot('product-breakdown-desktop');
  await page.setViewportSize({ width: 900, height: 950 }); await noOverflow(); await shot('product-breakdown-small');
  await page.evaluate(() => { document.documentElement.dir = 'rtl'; document.documentElement.lang = 'ar'; }); await noOverflow(); await shot('product-breakdown-arabic-rtl'); await page.evaluate(() => { document.documentElement.dir = 'ltr'; document.documentElement.lang = 'en'; });
  await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click();
  await page.setViewportSize({ width: 1440, height: 1000 });
  await visit('/inventory/place-stock');
  await page.getByLabel('Product / المنتج').selectOption(id);
  await page.getByLabel('Quantity / الكمية').fill('1');
  await page.getByLabel('Reason / السبب').fill('Found on shelf / موجود على الرف');
  await shot('place-stock-desktop');
  await page.setViewportSize({ width: 900, height: 950 }); await noOverflow(); await shot('place-stock-small');
  await page.evaluate(() => { document.documentElement.dir = 'rtl'; document.documentElement.lang = 'ar'; }); await noOverflow(); await shot('place-stock-arabic-rtl'); await page.evaluate(() => { document.documentElement.dir = 'ltr'; document.documentElement.lang = 'en'; });
  await page.getByRole('button', { name: 'Confirm placement / تأكيد التوزيع', exact: true }).click();
  await expect(page.getByText('Stock recorded. Balances are updated.', { exact: false })).toBeVisible();
  expect(placementKey).toBeTruthy();
  await visit('/inventory/transfers/new');
  await page.getByLabel('To branch / إلى الفرع').selectOption(b);
  await page.getByRole('button').filter({ hasText: product.name }).first().click();
  await page.getByLabel('Units to send / الكمية المرسلة').fill('2');
  await page.getByRole('button', { name: 'Save draft / حفظ المسودة', exact: true }).click();
  await expect(page.getByRole('heading', { name: document.number, exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Send goods / إرسال البضاعة', exact: true }).click();
  await page.getByRole('button', { name: 'Confirm goods have left / تأكيد خروج البضاعة', exact: true }).click();
  await expect(page.getByText('These goods are in transit', { exact: false })).toBeVisible();
  await choose(branches[1].name);
  await page.getByRole('spinbutton').fill('1');
  await page.getByLabel('Reason for shortage / سبب النقص').fill('One fan missing on arrival / مروحة ناقصة عند الوصول');
  await page.setViewportSize({ width: 1440, height: 1000 }); await shot('transfer-desktop');
  await page.setViewportSize({ width: 900, height: 950 }); await noOverflow(); await shot('transfer-small');
  await page.evaluate(() => { document.documentElement.dir = 'rtl'; document.documentElement.lang = 'ar'; });
  await noOverflow(); await shot('transfer-arabic-rtl');
  await page.getByRole('button', { name: 'Confirm receipt / تأكيد الاستلام', exact: true }).click();
  await expect(page.getByText('Received transfers stay as recorded.', { exact: false })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Confirm receipt / تأكيد الاستلام', exact: true })).toHaveCount(0);
  await page.evaluate(() => { document.documentElement.dir = 'ltr'; document.documentElement.lang = 'en'; });
  await choose('All branches'); await visit('/inventory/transfers');
  await expect(page.getByRole('button', { name: 'New transfer / تحويل جديد', exact: true })).toBeDisabled();
  await visit('/inventory/place-stock'); await page.getByLabel('Product / المنتج').selectOption(id);
  await expect(page.getByRole('button', { name: 'Confirm placement / تأكيد التوزيع', exact: true })).toBeDisabled();
  await choose(branches[0].name);
  state = 'loading'; await visit('/inventory/place-stock'); await expect(page.getByText('Loading unassigned stock', { exact: false })).toBeVisible(); state = 'ready'; releaseLoading?.(); await expect(page.getByLabel('Product / المنتج')).toBeVisible();
  state = 'empty'; await visit('/inventory/place-stock'); await expect(page.getByText('No unassigned stock remains.', { exact: false })).toBeVisible();
  state = 'error'; await visit('/inventory/place-stock'); await expect(page.getByRole('alert').filter({ hasText: 'No access or record unavailable' })).toBeVisible({ timeout: 20000 });
  state = 'ready'; role = 'ACCOUNTANT'; await visit('/inventory/place-stock'); await expect(page.getByRole('alert').filter({ hasText: 'Only administrators can place' })).toBeVisible();
  expect(errors).toEqual([]);
  console.log('PASS: desktop and 900px layouts, RTL, placement, draft/send/short receipt, All read-only, empty/error/no-access. Screenshots use made-up fixtures only.');
} catch (error) { console.error('Fixture browser errors:', errors); console.error((await page.locator('body').innerText()).slice(-3500)); throw error; } finally { await browser.close(); }
