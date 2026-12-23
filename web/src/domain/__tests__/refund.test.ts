/** Money given back on a closed bill (batch 81). The bill itself never changes. */
import { describe, expect, it } from 'vitest';

import { Order, OrderLine, Payment, Shift, type PaymentMethod } from '..';

const line = (id: string, unit: bigint, qty: number) =>
  OrderLine.fromSnapshot({ id, itemId: null, nameAr: id, nameEn: '', unitPriceMinor: unit, qty, modifiersText: '', isVoid: false, voidReason: '', kitchenQty: 0 });

function bill(paid: [PaymentMethod, bigint][] = [['cash', 9_000n]], discountMinor = 1_000n): Order {
  const order = Order.create({ number: '7' });
  order.addLine(line('kebab', 4_000n, 2).toSnapshot());
  order.addLine(line('tea', 2_000n, 1).toSnapshot());
  if (discountMinor) order.applyDiscount(discountMinor);
  for (const [method, amountMinor] of paid) {
    order.addPayment(Payment.create({ method, amountMinor, reference: method === 'bank' ? 'FT12345' : '', customerId: method === 'credit' ? 'c' : null }));
  }
  order.close();
  return order;
}
const ids = (order: Order) => Object.fromEntries(order.toSnapshot().lines.map((row) => [row.nameAr, row.id]));
const give = { method: 'cash' as const, reason: 'بارد', byName: 'سمية', lines: [] };

describe('a refund', () => {
  it('is worth what the dishes cost after the discount', () => {
    const order = bill();
    const { kebab, tea } = ids(order);
    expect(order.refundValue([{ lineId: kebab, qty: 1 }])).toBe(3_600n);
    expect(order.refundValue([{ lineId: kebab, qty: 2 }, { lineId: tea, qty: 1 }])).toBe(9_000n);
  });
  it('leaves the bill as it was, and remembers what came back', () => {
    const order = bill();
    const { kebab } = ids(order);
    order.refund({ ...give, amountMinor: 3_600n, lines: [{ lineId: kebab, qty: 1 }] });
    expect([order.total(), order.status, order.amountPaid()]).toEqual([9_000n, 'closed', 9_000n]);
    expect([order.refundedMinor(), order.returnedQty(kebab)]).toEqual([3_600n, 1]);
    expect(Order.fromSnapshot(order.toSnapshot()).refundedMinor()).toBe(3_600n);
    expect(() => order.refund({ ...give, amountMinor: 100n, lines: [{ lineId: kebab, qty: 2 }] })).toThrow(expect.objectContaining({ code: 'refund_exceeds' }));
  });
  it('gives the rest of the bill to the last dish, so nothing is lost to rounding', () => {
    const order = bill([['cash', 9_999n]], 1n);
    const { kebab, tea } = ids(order);
    const first = [{ lineId: kebab, qty: 2 }];
    order.refund({ ...give, amountMinor: order.refundValue(first), lines: first });
    const last = [{ lineId: tea, qty: 1 }];
    order.refund({ ...give, amountMinor: order.refundValue(last), lines: last });
    expect(order.refundedMinor()).toBe(9_999n);
  });
  it('gives back money only for money, and debt only for debt', () => {
    const order = bill([['cash', 5_000n], ['credit', 4_000n]]);
    expect(order.refundable()).toEqual({ paid: 5_000n, credit: 4_000n });
    expect(() => order.refund({ ...give, amountMinor: 5_001n })).toThrow(expect.objectContaining({ code: 'refund_exceeds' }));
    expect(order.refund({ ...give, method: 'credit', amountMinor: 4_000n }).customerId).toBe('c');
    expect(order.refundable()).toEqual({ paid: 5_000n, credit: 0n });
  });
  it('needs a closed bill, a reason, an amount, and a reference for a transfer', () => {
    const code = (run: () => unknown) => {
      try {
        run();
        return null;
      } catch (error) {
        return (error as { code: string }).code;
      }
    };
    expect(code(() => Order.create({ number: '8' }).refund({ ...give, amountMinor: 1n }))).toBe('order_not_closed');
    expect(code(() => bill().refund({ ...give, reason: ' ', amountMinor: 1n }))).toBe('refund_reason_required');
    expect(code(() => bill().refund({ ...give, amountMinor: 0n }))).toBe('payment_invalid');
    expect(code(() => bill().refund({ ...give, method: 'bank', amountMinor: 1n }))).toBe('payment_reference_required');
  });
});

describe('the drawer', () => {
  it('gives the money, cannot give what it lacks, and does not take it back by a tap', () => {
    const shift = Shift.open({ openingFloatMinor: 5_000n });
    const out = shift.moveCash({ kind: 'refund', amountMinor: 3_600n, note: '7' });
    expect(shift.expectedCash()).toBe(1_400n);
    expect(() => shift.moveCash({ kind: 'refund', amountMinor: 1_401n })).toThrow(expect.objectContaining({ code: 'drawer_short' }));
    expect(() => shift.voidMovement(out.id)).toThrow(expect.objectContaining({ code: 'movement_locked' }));
  });
});
