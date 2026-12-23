/** One person's part, paid in one go or in pieces (batch 83). */
import { describe, expect, it } from 'vitest';

import { hydrateOrder, orderToRecord } from '@/db';
import { Order } from '@/domain';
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

describe('a bill part paid', () => {
  it('is still known after the till is closed and opened again', () => {
    const order = Order.create({ number: '1' });
    const line = order.addLine({ nameAr: 'كباب', unitPriceMinor: 5n, qty: 2 }).id;
    order.addPayment({ method: 'cash', amountMinor: 5n, tenderedMinor: 6n, covers: [{ lineId: line, qty: 1 }], changeGiven: true });
    const again = hydrateOrder(orderToRecord(order));
    expect([again.paidQty(line), again.changeToHand()]).toEqual([1, 0n]);
  });
});
