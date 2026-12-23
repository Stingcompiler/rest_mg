/** Any days the manager picks, whole days in Khartoum (batch 78). */
import { describe, expect, it } from 'vitest';

import { customRange } from '../period';

describe('customRange', () => {
  it('covers both days named, midnight to midnight in Khartoum', () => {
    expect(customRange('2026-12-01', '2026-12-03')).toEqual({ from: '2026-11-30T22:00:00.000Z', to: '2026-12-03T22:00:00.000Z' });
  });
  it('is one whole day when both are the same', () => {
    expect(customRange('2026-12-01', '2026-12-01')).toEqual({ from: '2026-11-30T22:00:00.000Z', to: '2026-12-01T22:00:00.000Z' });
  });
  it('reads the days either way round', () => {
    expect(customRange('2026-12-03', '2026-12-01')).toEqual(customRange('2026-12-01', '2026-12-03'));
  });
  it('waits for both days', () => {
    expect(customRange('', '2026-12-01')).toBeNull();
    expect(customRange('2026-12-01', '')).toBeNull();
  });
});
