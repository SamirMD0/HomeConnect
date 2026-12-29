import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { AUTO_NOTE, noteOr, noteSchema, optionalNote } from './automatic-notes';

describe('automatic notes', () => {
  it('keeps what was typed and writes the automatic text when nothing was', () => {
    expect(noteOr('  Broken glass ', AUTO_NOTE.stockChange)).toBe('Broken glass');
    for (const blank of [undefined, null, '', '   ']) expect(noteOr(blank, AUTO_NOTE.stockChange)).toBe(AUTO_NOTE.stockChange);
  });

  it('keeps the maximum length', () => {
    expect(() => noteSchema(AUTO_NOTE.stockChange, z.string().trim().max(5)).parse('123456')).toThrow();
    expect(() => optionalNote(z.string().trim().max(5)).parse('123456')).toThrow();
  });

  it('turns a blank optional note into nothing, so a retry fingerprints the same', () => {
    const schema = z.object({ note: optionalNote() });
    for (const body of [{}, { note: null }, { note: '  ' }]) expect(JSON.stringify(schema.parse(body))).toBe('{}');
    expect(schema.parse({ note: ' x ' })).toEqual({ note: 'x' });
  });

  it('every automatic text is short, plain and storable', () => {
    for (const text of Object.values(AUTO_NOTE)) expect(text).toMatch(/^[A-Z][A-Za-z ,]{4,59}$/);
  });
});
