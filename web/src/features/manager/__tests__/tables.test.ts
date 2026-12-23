/** Tables typed in one line: numbers as a range, the rest by name (batch 82). */
import { describe, expect, it } from 'vitest';

import { identityFromProfile } from '@/sync/identity';
import { parseTables, showTables } from '../tables';

describe('the tables field', () => {
  it('reads ranges, names and Arabic digits', () => {
    expect(parseTables('١-٤، العائلات, 9\nالحديقة')).toEqual(['1', '2', '3', '4', 'العائلات', '9', 'الحديقة']);
    expect(parseTables(' ,، 3, 3 ')).toEqual(['3']);
    expect(parseTables('4-1')).toEqual(['4-1']);
  });
  it('writes them back as short as they were typed', () => {
    expect(showTables(['1', '2', '3', '4', 'العائلات', '9'])).toBe('1-4، العائلات، 9');
    expect(parseTables(showTables(['1', '2', '7']))).toEqual(['1', '2', '7']);
  });
  it('stops at what the server keeps', () => {
    expect(parseTables('1-999')).toHaveLength(100);
    expect(parseTables('x'.repeat(30))[0]).toHaveLength(20);
  });
});

describe('the till', () => {
  it('keeps them with the restaurant, for when the line is down', () => {
    expect(identityFromProfile({ name_ar: 'م', tables: ['1', 5, 'ب'] })?.tables).toEqual(['1', 'ب']);
    expect(identityFromProfile({ name_ar: 'م' })?.tables).toBeUndefined();
  });
});
