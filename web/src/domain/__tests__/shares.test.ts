/** Several people paying one bill (batch 83): each their dishes, or an even part. */
import { describe, expect, it } from 'vitest';

import { Order } from '..';

const bill = () => {
  const order = Order.create({ number: '1' });
  const kebab = order.addLine({ nameAr: 'كباب', unitPriceMinor: 25_000n, qty: 2 }).id;
  const tea = order.addLine({ nameAr: 'شاي', unitPriceMinor: 2_000n, qty: 1 }).id;
  return { order, kebab, tea };
};
const cash = (amountMinor: bigint, covers?: { lineId: string; qty: number }[]) => ({ method: 'cash' as const, amountMinor, covers });

describe('paying by dish', () => {
  it('is worth the dishes, and remembers which were paid', () => {
    const { order, kebab, tea } = bill();
    const mine = [{ lineId: kebab, qty: 1 }];
    expect(order.shareValue([])).toBe(0n);
    expect(order.shareValue(mine)).toBe(25_000n);
    order.addPayment(cash(25_000n, mine));
    expect([order.paidQty(kebab), order.paidQty(tea)]).toEqual([1, 0]);
    order.removePayment(order.toSnapshot().payments[0].id);
    expect(order.paidQty(kebab)).toBe(0);
  });
  it('shares the discount, and the last one pays what is left to the pound', () => {
    const { order, kebab, tea } = bill();
    order.applyDiscount(5_001n);
    const first = order.shareValue([{ lineId: kebab, qty: 1 }]);
    expect(first).toBe((25_000n * 46_999n) / 52_000n);
    order.addPayment(cash(first, [{ lineId: kebab, qty: 1 }]));
    const last = [{ lineId: kebab, qty: 1 }, { lineId: tea, qty: 1 }];
    expect(order.shareValue(last)).toBe(order.amountDue());
    order.addPayment(cash(order.shareValue(last), last));
    order.close();
    expect(order.status).toBe('closed');
  });
  it('is never more than what is left', () => {
    const { order, kebab } = bill();
    order.addPayment(cash(50_000n));
    expect(order.shareValue([{ lineId: kebab, qty: 1 }])).toBe(2_000n);
  });
});

describe('change', () => {
  it('is handed over to each as they pay, and not again at the end', () => {
    const { order } = bill();
    order.addPayment({ ...cash(26_000n), tenderedMinor: 30_000n, changeGiven: true });
    order.addPayment({ ...cash(26_000n), tenderedMinor: 27_000n });
    expect([order.changeDue(), order.changeToHand()]).toEqual([5_000n, 1_000n]);
  });
});

describe('paying evenly', () => {
  it('covers the bill exactly, whatever the number of people', () => {
    const { order } = bill();
    for (const people of [3, 2, 1]) order.addPayment(cash(order.evenShare(people)));
    expect(order.toSnapshot().payments.map((payment) => payment.amountMinor)).toEqual([17_334n, 17_333n, 17_333n]);
    expect(order.amountDue()).toBe(0n);
  });
});
