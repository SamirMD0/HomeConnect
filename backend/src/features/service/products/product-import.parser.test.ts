import { describe, expect, it } from 'vitest';
import { MAX_PRODUCT_IMPORT_ROWS, parseCsvRecords, parseProductInventoryCsv } from './product-import.parser';
import { commitProductImportSchema } from './product-import.validator';

const row = ',"Stock Inventory Summary By Family","WH : ALL,Till Date:26/09/2026",,"--",,,,"Family","Qty","Cost","Family:","ELECTRONICS","Code","Description","Qty","Cost USD","Total","43S5K","TCL 43"" FHD SMART GOOGLE TV QLED",3.00,0.00,0.00,"ELECTRONICS",12.00,0.00,"TOTAL",24.00,0.00,"Page -1 of 1"';
const hiddenCostHeadersRow = ',"Stock Inventory Summary By Family","WH : ALL,Till Date:08/10/2026",,"--",,,,"Family","Qty","Cost","Family:","BEAUTY","Code","Description","Qty",,," SE-C9","BABYVERSE  HAIR DRYRE 1900W",1.00,0.00,0.00,"BEAUTY",177.00,0.00,"TOTAL","3,871.00",0.00,"Page -1 of 1"';

describe('product inventory CSV parser', () => {
  it('parses quoted commas and doubled quotes', () => {
    expect(parseCsvRecords('a,"b,c","say ""hi"""')).toEqual([['a', 'b,c', 'say "hi"']]);
  });

  it('extracts the embedded report values and treats zero cost as unknown', () => {
    expect(parseProductInventoryCsv(row)).toEqual([expect.objectContaining({
      rowNumber: 1,
      family: 'ELECTRONICS',
      externalCode: '43S5K',
      description: 'TCL 43" FHD SMART GOOGLE TV QLED',
      quantity: 3,
      costUsd: null,
      issues: [],
    })]);
  });

  it('keeps invalid rows for explicit review instead of silently skipping them', () => {
    const invalid = row.replace(',3.00,0.00,0.00,', ',3.50,0.00,0.00,');
    expect(parseProductInventoryCsv(invalid)[0].issues).toContain('Quantity must be a whole number between 0 and 100,000');
  });

  it('reads inventory exports with blank cost headers without using the footer total', () => {
    expect(parseProductInventoryCsv(hiddenCostHeadersRow)).toEqual([{
      rowNumber: 1, family: 'BEAUTY', externalCode: 'SE-C9',
      description: 'BABYVERSE  HAIR DRYRE 1900W', quantity: 1, costUsd: null, issues: [],
    }]);
  });

  it('reads mixed labelled and blank cost headers with BOM and CRLF', () => {
    const rows = parseProductInventoryCsv(`\uFEFF${row}\r\n${hiddenCostHeadersRow}`);
    expect(rows.map(({ rowNumber, externalCode, quantity }) => ({ rowNumber, externalCode, quantity }))).toEqual([
      { rowNumber: 1, externalCode: '43S5K', quantity: 3 },
      { rowNumber: 2, externalCode: 'SE-C9', quantity: 1 },
    ]);
  });

  describe('stock report with five price columns', () => {
    const priced = (values: string) => `,,"Stock Inventory","--","WH : ALL,Till Date:27/12/2026",,,"Family:","BEAUTY","Code","Description","Qty","Purchase USD","LastCost USD","AverageCost USD","Selling USD","BestPrice USD"," SE-C9","BABYVERSE  HAIR DRYER 1900W",${values},"TOTAL","BEAUTY",227.00,"2,553.18","2,556.58",0.00,"4,289.00",144.00,"TOTAL","4,291.00","234,663.24","233,379.38","9,017.50","266,725.51","22,802.00","Page -1 of 1"`;

    it('reads the product, its quantity and its cost', () => {
      expect(parseProductInventoryCsv(priced('1.00,9.00,9.00,0.00,15.00,0.00'))).toEqual([{
        rowNumber: 1, family: 'BEAUTY', externalCode: 'SE-C9', description: 'BABYVERSE  HAIR DRYER 1900W', quantity: 1, costUsd: '9.00', issues: [],
      }]);
    });

    it('takes the last cost, then purchase, then average, and never a selling price', () => {
      const cost = (values: string) => parseProductInventoryCsv(priced(values))[0].costUsd;
      expect(cost('1.00,8.00,"1,009.50",7.00,15.00,14.00')).toBe('1009.50');
      expect(cost('1.00,8.00,0.00,7.00,15.00,14.00')).toBe('8.00');
      expect(cost('1.00,0.00,0.00,7.00,15.00,14.00')).toBe('7.00');
      expect(cost('1.00,0.00,0.00,0.00,15.00,14.00')).toBeNull();
    });

    it('keeps the quantity rules, and refuses a cost that is not a number', () => {
      expect(parseProductInventoryCsv(priced('-2.00,9.00,9.00,0.00,15.00,0.00'))[0]).toMatchObject({ quantity: 0, missingQuantity: 2, issues: [] });
      expect(parseProductInventoryCsv(priced('1.00,9.00,x,0.00,15.00,0.00'))[0].issues).toEqual(['Cost USD must be a non-negative number']);
    });
  });

  it('retains invalid quantities when cost headers are blank', () => {
    const invalid = hiddenCostHeadersRow.replace(',1.00,0.00,0.00,', ',1.50,0.00,0.00,');
    expect(parseProductInventoryCsv(invalid)[0].issues).toContain('Quantity must be a whole number between 0 and 100,000');
  });

  it('allows all 922 products in a full inventory export and their commit decisions', () => {
    const rows = parseProductInventoryCsv(Array(922).fill(hiddenCostHeadersRow).join('\n'));
    expect(rows).toHaveLength(922);
    expect(rows[921].rowNumber).toBe(922);
    expect(commitProductImportSchema.safeParse({
      decisions: rows.map(({ rowNumber }) => ({ rowNumber, action: 'EXCLUDE' })),
    }).success).toBe(true);
  });

  it('enforces the same row limit for parsing and commit decisions', () => {
    const shortRow = 'Family:,TOOLS,Code,Description,Qty,,,A,Hammer,1,0,0';
    expect(parseProductInventoryCsv(Array(MAX_PRODUCT_IMPORT_ROWS).fill(shortRow).join('\n'))).toHaveLength(MAX_PRODUCT_IMPORT_ROWS);
    expect(() => parseProductInventoryCsv(Array(MAX_PRODUCT_IMPORT_ROWS + 1).fill(shortRow).join('\n'))).toThrow(/cannot exceed/);
    expect(commitProductImportSchema.safeParse({
      decisions: Array.from({ length: MAX_PRODUCT_IMPORT_ROWS + 1 }, (_, index) => ({ rowNumber: index + 1, action: 'EXCLUDE' })),
    }).success).toBe(false);
  });
});

describe('organized product CSV layout', () => {
  const header = 'family,sub_family,category,product_name,sku,quantity,brand,key_features,power_w,capacity_l,laundry_capacity_kg,screen_size_inches,panel_technology,resolution,refresh_rate_hz,color,review_status,review_notes,original_family,original_description,source_row';
  const lines = [
    'Small Appliances,Food Preparation,Blenders,Marzotti 2-in-1 Blender 350W 1.8L Black - MZBL2C,MZBL2C,2,Marzotti,1.8L; 350W; Black,350,1.8,,,,,,Black,Source only,,SMALL APPLIANCES,MARZOTTI BLENDER,927',
    'Electronics,TV & Video,QLED TVs,"TCL 55"" QLED - 55C655",55C655,3,TCL,,,,,55,QLED,4K UHD,120,,Needs review,Brand confirmed,ELECTRONICS,TCL 55,12',
    'Tools & Home Essentials,Appliance Parts,Washing Machine Hoses,نربيش غسالة - نبريش,نبريش,4,,,,,,,,,,,Needs review,Brand not specified clearly in source.,HOME,X,1',
    'Home Appliances,Refrigeration,Refrigerators,Haier Refrigerator - HRF-580NS,HRF-580NS,-1,Haier,,,,,,,,,,Source only,,HOME,Y,2',
  ];

  it('detects the layout by its header row and maps every column', () => {
    const rows = parseProductInventoryCsv(`\uFEFF${header}\r\n${lines.join('\r\n')}`);
    expect(rows).toHaveLength(4);
    expect(rows[0]).toEqual({
      rowNumber: 1, family: 'Small Appliances', externalCode: 'MZBL2C', description: 'Marzotti 2-in-1 Blender 350W 1.8L Black - MZBL2C',
      brand: 'Marzotti', quantity: 2, costUsd: null, issues: [], layout: 'ORGANIZED',
      categoryCandidates: ['Blenders', 'Food Preparation', 'Small Appliances'],
      specifications: [{ label: 'Power', value: '350 W' }, { label: 'Capacity', value: '1.8 L' }, { label: 'Color', value: 'Black' }],
      specificationNotes: '1.8L; 350W; Black', reviewStatus: 'Source only', reviewNotes: null,
    });
    expect(rows[1]).toMatchObject({
      description: 'TCL 55" QLED - 55C655', reviewStatus: 'Needs review', reviewNotes: 'Brand confirmed',
      specifications: [{ label: 'Screen size', value: '55"' }, { label: 'Panel', value: 'QLED' }, { label: 'Resolution', value: '4K UHD' }, { label: 'Refresh rate', value: '120 Hz' }],
    });
  });

  it('keeps Arabic names and codes and leaves a missing brand empty', () => {
    const [, , arabic] = parseProductInventoryCsv(`${header}\n${lines.join('\n')}`);
    expect(arabic).toMatchObject({ externalCode: 'نبريش', description: 'نربيش غسالة - نبريش', brand: null, issues: [] });
  });

  it('never needs a cost, and reads a negative quantity as a Missing shortage (M9)', () => {
    const rows = parseProductInventoryCsv(`${header}\n${lines.join('\n')}`);
    expect(rows.every((row) => row.costUsd === null)).toBe(true);
    expect(rows[3]).toMatchObject({ quantity: 0, missingQuantity: 1, issues: [] });
    expect(rows[3]).not.toHaveProperty('fileQuantity');
  });

  it('still refuses a quantity that is not a whole number', () => {
    const bad = lines[3]!.replace(',-1,', ',-1.5,');
    expect(bad).not.toBe(lines[3]);
    expect(parseProductInventoryCsv(`${header}\n${bad}`)[0]).toMatchObject({ quantity: 0, fileQuantity: '-1.5', issues: ['Quantity must be a whole number between 0 and 100,000'] });
  });

  it('still reads the old report layout when the header is absent', () => {
    expect(parseProductInventoryCsv(row)[0]).not.toHaveProperty('layout');
  });
});
