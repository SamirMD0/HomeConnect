import { describe, expect, it } from 'vitest';
import {
  MatchIndex,
  brandKey,
  classifyMatch,
  codeKey,
  extractFeatures,
  isDistinguishingCode,
  nameSimilarity,
  normalizeArabic,
  stripCodeFromName,
} from './product-import.matcher';

describe('normalization', () => {
  it('strips Arabic diacritics and tatweel and unifies alef, ta marbuta and ya', () => {
    expect(normalizeArabic('أَسْوَد')).toBe('اسود');
    expect(normalizeArabic('إبريق')).toBe('ابريق');
    expect(normalizeArabic('آلة')).toBe('اله');
    expect(normalizeArabic('طنجـــرة')).toBe('طنجره');
    expect(normalizeArabic('مكوى')).toBe('مكوي');
  });

  it('compares codes loosely but never drops a trailing letter', () => {
    expect(codeKey('rf-607')).toBe(codeKey('RF 607'));
    expect(codeKey('MQ10001')).not.toBe(codeKey('MQ10001M'));
  });

  it('only treats code-like models as distinguishing', () => {
    expect(isDistinguishingCode('KM30B')).toBe(true);
    expect(isDistinguishingCode('Shaver')).toBe(false);
    expect(isDistinguishingCode('-')).toBe(false);
  });

  it('keeps brands that share a prefix apart', () => {
    expect(brandKey('Mac')).not.toBe(brandKey('Mac Styler'));
    expect(brandKey('Hisense')).not.toBe(brandKey('Hisense TV'));
    expect(brandKey(' kozano ')).toBe(brandKey('Kozano'));
  });

  it('removes the code suffix the organized file adds to names', () => {
    expect(stripCodeFromName('Kozano Stand Mixer 8L 2000W - SM803B', 'SM803B')).toBe('Kozano Stand Mixer 8L 2000W');
    expect(stripCodeFromName('Brandt BST551ESW Refrigerator 885X570X588', 'BST551ESW')).toBe('Brandt BST551ESW Refrigerator 885X570X588');
  });

  it('reads numbers with units, dimensions and colours', () => {
    const features = extractFeatures('Midea Split AC 12000 BTU Inverter 1.5HP White 885X570X588 28cm 1.8L 2000W');
    expect(Object.fromEntries([...features.measures].map(([unit, values]) => [unit, [...values]]))).toMatchObject({
      BTU: ['12000'], HP: ['1.5'], DIM: ['885x570x588'], CM: ['28'], L: ['1.8'], W: ['2000'],
    });
    expect([...features.colours]).toEqual(['white']);
  });

  it('does not read a model code as a measure', () => {
    expect(extractFeatures('KOZANO KM30W').measures.size).toBe(0);
    expect(extractFeatures('MQ10001M').measures.size).toBe(0);
  });
});

describe('classifyMatch: the owner file tricky pairs', () => {
  it('12000 vs 18000 BTU are different products', () => {
    const result = classifyMatch({ name: 'Midea Split Air Conditioner 12000 BTU Inverter', brand: 'Midea' }, { name: 'Midea Split Air Conditioner 18000 BTU Inverter', brand: 'Midea' });
    expect(result.bucket).toBe('DIFFERENT');
    expect(result.reasons).toEqual(['12000 BTU vs 18000 BTU']);
  });

  it('28cm vs 40cm are different products', () => {
    const result = classifyMatch({ name: 'Korkmaz Frying Pan 28cm' }, { name: 'Korkmaz Frying Pan 40cm' });
    expect(result).toMatchObject({ bucket: 'DIFFERENT', reasons: ['28 cm vs 40 cm'] });
  });

  it('treats 280mm and 28cm as the same size', () => {
    expect(classifyMatch({ name: 'Korkmaz Frying Pan 280mm' }, { name: 'Korkmaz Frying Pan 28cm' }).bucket).toBe('POSSIBLE');
  });

  it('Black vs White are different products', () => {
    const result = classifyMatch({ name: 'Kozano Blender Black Color' }, { name: 'Kozano Blender White Color' });
    expect(result).toMatchObject({ bucket: 'DIFFERENT', reasons: ['Colour black vs white'] });
  });

  it('MQ10001 vs MQ10001M are different products', () => {
    const result = classifyMatch(
      { code: 'MQ10001', name: 'Braun MultiQuick Hand Blender - MQ10001', brand: 'Braun' },
      { code: 'MQ10001M', name: 'Braun MultiQuick Hand Blender - MQ10001M', brand: 'Braun' },
    );
    expect(result).toMatchObject({ bucket: 'DIFFERENT', reasons: ['Model MQ10001 vs MQ10001M'] });
  });

  it('identical names with different skus stay different (KM30B vs KM30W)', () => {
    const result = classifyMatch(
      { code: 'KM30B', name: 'Kozano Capsule Coffee Machine 0.6L 1350W - KM30B', brand: 'Kozano' },
      { code: 'KM30W', name: 'Kozano Capsule Coffee Machine 0.6L 1350W - KM30W', brand: 'Kozano' },
    );
    expect(result.bucket).toBe('DIFFERENT');
    expect(result.similarity).toBe(1);
  });

  it('matches Arabic names across spelling variants', () => {
    const result = classifyMatch({ name: 'طنجرة ضغط ستانلس ستيل' }, { name: 'طَنجــره ضغط ستانلس ستيل' });
    expect(result.bucket).toBe('POSSIBLE');
    expect(result.similarity).toBe(1);
  });

  it('tells Arabic sizes apart: 5.7 litres vs 7 litres', () => {
    const result = classifyMatch({ name: 'Kumtel طنجرة ضغط ديجتال 5.7 ليتر' }, { name: 'Kumtel طنجرة ضغط ديجتال 7 لتر' });
    expect(result).toMatchObject({ bucket: 'DIFFERENT', reasons: ['5.7 L vs 7 L'] });
  });

  it('reads Arabic colours after normalization', () => {
    expect(classifyMatch({ name: 'ستاند غسالة أسود' }, { name: 'ستاند غسالة ابيض' })).toMatchObject({ bucket: 'DIFFERENT' });
  });
});

describe('classifyMatch: same and possible', () => {
  it('same loosely normalized code is the same product', () => {
    expect(classifyMatch({ code: 'RF-607', name: 'Dingling Trimmer', brand: 'Dingling' }, { code: 'RF607', name: 'Dingling Professional Trimmer', brand: 'Dingling' }))
      .toMatchObject({ bucket: 'SAME', reasons: ['Same brand and model'] });
  });

  it('same model with one brand missing is still the same product', () => {
    expect(classifyMatch({ code: 'V052', name: 'Hair clipper' }, { code: 'V052', name: 'VGR Hair Clipper', brand: 'VGR' }).bucket).toBe('SAME');
  });

  it('same model under prefix-sharing brands is never the same product', () => {
    const result = classifyMatch({ code: 'M100', name: 'Hair Straightener', brand: 'Mac' }, { code: 'M100', name: 'Hair Straightener', brand: 'Mac Styler' });
    expect(result).toMatchObject({ bucket: 'DIFFERENT', reasons: ['Same model, but brand Mac vs Mac Styler'] });
  });

  it('a similar name under another brand is different', () => {
    expect(classifyMatch({ name: 'LED TV 55 inch', brand: 'Hisense' }, { name: 'LED TV 55 inch', brand: 'Hisense TV' })).toMatchObject({
      bucket: 'DIFFERENT', reasons: ['Brand Hisense vs Hisense TV'],
    });
  });

  it('an attached import code is the same product whatever the name', () => {
    expect(classifyMatch({ code: '10018', name: 'طقم رجل غسالة' }, { code: '10018', name: 'Old name' }, { sameIdentifier: true }).bucket).toBe('SAME');
  });

  it('a fuzzy name with no distinguishing model is possible, never same', () => {
    const result = classifyMatch({ code: 'GM881', name: 'Geemy Hair Clipper Washable - GM881', brand: 'Geemy' }, { code: 'Clipper', name: 'Geemy Hair Clipper', brand: 'Geemy' });
    expect(result.bucket).toBe('POSSIBLE');
  });

  it('model codes inside names distinguish products without a code', () => {
    expect(classifyMatch({ name: 'Brandt BST551ESW Refrigerator' }, { name: 'Brandt BST552ESW Refrigerator' })).toMatchObject({
      bucket: 'DIFFERENT', reasons: ['Model BST551ESW vs BST552ESW'],
    });
  });

  it('reads a 4-digit number left in the name as a model number', () => {
    expect(classifyMatch({ name: 'Mirage Electrical Ironing Board 2207' }, { name: 'Mirage Electrical Ironing Board 2206' })).toMatchObject({
      bucket: 'DIFFERENT', reasons: ['Model 2207 vs 2206'],
    });
  });

  it('unrelated names do not match', () => {
    expect(classifyMatch({ name: 'Kemei Hair Clipper' }, { name: 'Moulinex Blender 300W' }).bucket).toBe('NONE');
    expect(nameSimilarity('Kemei Hair Trimmer', 'Kemei Hair Clipper')).toBeLessThan(0.75);
  });
});

describe('MatchIndex', () => {
  it('finds code and name candidates without scanning every product', () => {
    const index = new MatchIndex([
      { subject: { code: 'KM30B', name: 'Kozano Capsule Coffee Machine' }, value: 1 },
      { subject: { code: 'X1', name: 'Moulinex Blender' }, value: 2 },
      { subject: { code: 'km-30b', name: 'Something else' }, value: 3 },
    ]);
    expect(index.candidates({ code: 'KM30B', name: 'Kozano Capsule Coffee Machine 0.6L' }).map((item) => item.value).sort()).toEqual([1, 3]);
    expect(index.candidates({ name: 'Iron' })).toEqual([]);
  });
});
