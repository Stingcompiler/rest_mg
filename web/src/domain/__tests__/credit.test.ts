/** How much more a customer may take on credit (batch 77). */
import { describe, expect, it } from 'vitest';

import { creditRoom, withinCredit } from '..';

describe('credit', () => {
  it('has no bound without a limit', () => {
    expect(creditRoom(90_000n, null)).toBeNull();
    expect(withinCredit(1_000_000n, 90_000n, null)).toBe(true);
  });
  it('is what the limit leaves after what they owe', () => {
    expect(creditRoom(30_000n, 50_000n)).toBe(20_000n);
    expect(withinCredit(20_000n, 30_000n, 50_000n)).toBe(true);
    expect(withinCredit(20_001n, 30_000n, 50_000n)).toBe(false);
  });
  it('is nothing once they are over, and a limit of zero means cash only', () => {
    expect(creditRoom(60_000n, 50_000n)).toBe(0n);
    expect(withinCredit(1n, 0n, 0n)).toBe(false);
  });
});
