/** One person's part, paid in one go or in pieces (batch 83). */
import { describe, expect, it } from 'vitest';

import { payShare } from '../share';

const share = { amountMinor: 30_000n, covers: [{ lineId: 'a', qty: 1 }] };

describe('paying a share', () => {
  it('marks the dishes paid once the whole share is', () => {
    expect(payShare(share, 30_000n)).toEqual({ covers: share.covers, left: null });
    const part = payShare(share, 10_000n);
    expect(part).toEqual({ covers: undefined, left: { ...share, amountMinor: 20_000n } });
    expect(payShare(part.left, 20_000n)).toEqual({ covers: share.covers, left: null });
  });
  it('changes nothing for a bill paid whole', () => {
    expect(payShare(null, 5n)).toEqual({ covers: undefined, left: null });
  });
});
