/**
 * Lebanese chart source: Odoo Community 18.0 / l10n_lb_account / manifest 1.0.
 * Pinned commit: 4bbcc57986a5948c846ed284020720fcf4c66c12; retrieved 2026-12-09.
 * LGPL-3: Copyright Odoo S.A. and contributors; see https://www.odoo.com/documentation/18.0/legal/licenses.html.
 * https://github.com/odoo/odoo/blob/4bbcc57986a5948c846ed284020720fcf4c66c12/addons/l10n_lb_account/data/template/account.account-lb.csv
 * Account blob: 9b1492818b62dda40b56f42df3e8ba9746367376.
 * https://github.com/odoo/odoo/blob/4bbcc57986a5948c846ed284020720fcf4c66c12/addons/l10n_lb_account/data/template/account.group-lb.csv
 * Group blob: 6d50fae7439cb559d599f72ec0ce68841146124b.
 * https://github.com/odoo/odoo/blob/4bbcc57986a5948c846ed284020720fcf4c66c12/addons/l10n_lb_account/models/template_lb.py
 * SHOP_SUBACCOUNT is an owner-approved shop leaf under a verified source group,
 * never an official source code. Original names remain separate from shop labels.
 * Class headings follow Decision 111/1982 article 1 (English labels translated):
 * https://lebaneselegislation.com/text/168221/article/1/
 * Excluded: VAT accounts, classes 8/9, 370003 and 473001. No source tax setup.
 */
import { createHash } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import source from './chart-source.json';

export type AccountNature = 'ASSET' | 'LIABILITY' | 'EQUITY' | 'REVENUE' | 'EXPENSE';
export interface LedgerAccountSeed {
  code: string; nameEn: string; nameAr: string; accountClass: number; nature: AccountNature;
  parentCode: string | null; isPostable: boolean; isControl: boolean; isActive: boolean;
  origin: 'SOURCE' | 'SHOP_SUBACCOUNT'; sourceGroupCode: string | null; sourceNameEn: string; sourceNameAr: string;
}
export const ledgerSourceCodes: readonly string[] = source.sourceCodes;
export const postingRuleSeed: ReadonlyArray<{ systemKey: string; accountCode: string }> = [
  ['CASH_ON_HAND_USD','530010'], ['CASH_ON_HAND_LBP','530011'], ['BANK_USD','512110'], ['BANK_LBP','512111'],
  ['CHEQUES_TO_COLLECT_USD','540010'], ['CHEQUES_TO_COLLECT_LBP','540011'], ['CHEQUES_IN_CLEARING','540003'],
  ['STORE_CREDIT_LIABILITY','419110'], ['CUSTOMER_ADVANCES','419101'], ['OWNER_CAPITAL','101301'], ['OWNER_CURRENT','451521'],
  ['RETAINED_RESULTS','101401'], ['INVENTORY','370001'], ['GOODS_RECEIVED_UNBILLED','370002'], ['COGS','611701'],
  ['OTHER_EXPENSES','626991'], ['BANK_FEES','673900'], ['BAD_DEBT_EXPENSE','661200'], ['STAFF_SHORTAGE_EXPENSE','661200'],
  ['STOCK_LOSS','688000'], ['CASH_SHORTAGE','688000'], ['STOCK_GAIN','788100'], ['CASH_OVERAGE','788100'],
  ['FX_LOSS','675100'], ['FX_GAIN','775100'], ['ROUNDING_LOSS','675100'], ['ROUNDING_GAIN','775100'],
  ['SALES_REVENUE','701000'], ['SERVICE_REVENUE','713000'], ['STAFF_RECEIVABLE','428001'],
  ['SUPPLIER_PAYABLE','401101'], ['CUSTOMER_RECEIVABLE','411111'],
].map(([systemKey, accountCode]) => ({ systemKey, accountCode }));

const controls = new Set(['530010','530011','512110','512111','540010','540011','540003','419110','419101','370001','370002','428001','401101','411111']);
const roots = [
  ['1','Permanent capital','حسابات الرساميل الدائمة','EQUITY'], ['2','Fixed assets','حسابات الأصول الثابتة','ASSET'],
  ['3','Inventories and work in progress','حسابات المخزون وقيد الصنع','ASSET'], ['4','Third-party accounts','حسابات الذمم','ASSET'],
  ['5','Financial accounts','الحسابات المالية','ASSET'], ['6','Expenses','حسابات الأعباء','EXPENSE'], ['7','Revenue','حسابات الإيرادات','REVENUE'],
] as const;
const shops = [
  ['530010','5300','Cash – USD','النقد – دولار','ASSET'], ['530011','5300','Cash – LBP','النقد – ليرة','ASSET'],
  ['512110','5121','Bank – USD','البنك – دولار','ASSET'], ['512111','5121','Bank – LBP','البنك – ليرة','ASSET'],
  ['540010','5400','Cheques to collect – USD','شيكات برسم التحصيل – دولار','ASSET'],
  ['540011','5400','Cheques to collect – LBP','شيكات برسم التحصيل – ليرة','ASSET'],
  ['419110','4191','Store credit from returns','رصيد مرتجعات للعملاء','LIABILITY'],
] as const;
function sourceNature(type: string): AccountNature {
  if (type.startsWith('equity')) return 'EQUITY';
  if (type.startsWith('liability')) return 'LIABILITY';
  if (type.startsWith('income')) return 'REVENUE';
  if (type.startsWith('expense')) return 'EXPENSE';
  return 'ASSET';
}
function seed(code: string, nameEn: string, nameAr: string, nature: AccountNature, postable: boolean, parentCode: string | null): LedgerAccountSeed {
  return { code, nameEn, nameAr, nature, accountClass: Number(code[0]), isPostable: postable, parentCode,
    isControl: controls.has(code), isActive: true, origin: 'SOURCE', sourceGroupCode: parentCode, sourceNameEn: nameEn, sourceNameAr: nameAr };
}
export const ledgerAccountSeed: readonly LedgerAccountSeed[] = [
  ...roots.map(([code,en,ar,nature]) => seed(code,en,ar,nature,false,null)),
  ...source.groups.map(row => seed(row.code,row.nameEn,row.nameAr,roots[Number(row.code[0])-1][3],false,row.code[0])),
  ...source.accounts.map(row => {
    const parent = source.groups.filter(group => row.code.startsWith(group.code) && group.code.length < row.code.length).sort((a,b) => b.code.length-a.code.length)[0]?.code ?? row.code[0];
    const item = seed(row.code,row.nameEn,row.nameAr,sourceNature(row.accountType),true,parent);
    if (row.code === '419101') item.nature = 'LIABILITY';
    if (row.code === '451521') Object.assign(item, { nature: 'EQUITY', nameEn: 'Owner current account', nameAr: 'الحساب الجاري للمالك' });
    if (row.code === '101301') Object.assign(item, { nameEn: 'Owner capital', nameAr: 'رأس مال المالك' });
    return item;
  }),
  ...shops.map(([code,parent,en,ar,nature]) => ({ ...seed(code,en,ar,nature,true,parent), origin: 'SHOP_SUBACCOUNT' as const, sourceNameEn: '', sourceNameAr: '' })),
].sort((a,b) => a.code.length-b.code.length || a.code.localeCompare(b.code));

// Stable identifiers allow seed SQL and runtime category defaults to agree.
export function ledgerAccountId(code: string): string {
  const value = createHash('md5').update(`homeconnect-ledger-account:${code}`).digest('hex');
  return `${value.slice(0,8)}-${value.slice(8,12)}-${value.slice(12,16)}-${value.slice(16,20)}-${value.slice(20)}`;
}

/** Create-only: seed reruns preserve admin labels, mappings, and active states. */
export async function seedAccountingChart(tx: Prisma.TransactionClient): Promise<void> {
  for (const account of ledgerAccountSeed) {
    const { parentCode, ...data } = account;
    await tx.ledgerAccount.upsert({ where: { code: account.code }, update: {}, create: { ...data, id: ledgerAccountId(account.code), parentId: parentCode ? ledgerAccountId(parentCode) : null } });
  }
  for (const rule of postingRuleSeed) await tx.postingRule.upsert({ where: { systemKey: rule.systemKey }, update: {}, create: { systemKey: rule.systemKey, accountId: ledgerAccountId(rule.accountCode) } });
}
