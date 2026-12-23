/** Prices people can pay in notes (batch 75). Same cases as api/tests/test_pricing.py. */
import { describe, expect, it } from 'vitest';

import { raisedPrice } from '..';

describe('a raised price', () => {
  it('rounds to the note chosen', () => {
    expect(raisedPrice(3_500n, 15)).toBe(4_025n);
    expect(raisedPrice(3_500n, 15, 100n)).toBe(4_000n);
    expect(raisedPrice(3_500n, 15, 500n)).toBe(4_000n);
    expect(raisedPrice(22_000n, 15, 1_000n)).toBe(25_000n);
  });
  it('never goes the wrong way because of the rounding', () => {
    expect(raisedPrice(2_400n, 1, 1_000n)).toBe(2_400n);
    expect(raisedPrice(900n, -5, 1_000n)).toBe(900n);
    expect(raisedPrice(400n, -50, 1_000n)).toBe(400n);
  });
});
