/** Quantities as people type them: half a kilo, in either script (batch 79). */
import { describe, expect, it } from 'vitest';

import { parseQuantity, showQuantity } from '../quantity';

describe('parseQuantity', () => {
  it('reads whole and broken amounts in both scripts', () => {
    expect(parseQuantity('12')).toBe('12');
    expect(parseQuantity('2.5')).toBe('2.5');
    expect(parseQuantity('٢٫٥')).toBe('2.5');
    expect(parseQuantity('٢,٥')).toBe('2.5');
    expect(parseQuantity('.5')).toBe('0.5');
    expect(parseQuantity(' 0 ')).toBe('0');
  });
  it('refuses what is not an amount', () => {
    for (const raw of ['', '.', '1.2.3', '-1', 'كيلو', '1.2345', '12345678']) expect(parseQuantity(raw)).toBeNull();
  });
});

describe('showQuantity', () => {
  it('follows the digits of the page', () => {
    expect(showQuantity('2.5', (n) => String(n))).toBe('2.5');
    expect(showQuantity('-12.25', (n) => new Intl.NumberFormat('ar-EG').format(n))).toBe('−١٢٫٢٥');
  });
});
