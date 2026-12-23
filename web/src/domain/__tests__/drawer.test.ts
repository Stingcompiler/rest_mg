/** Cash in and out of the drawer without a sale (batch 74). */
import { describe, expect, it } from 'vitest';

import { Order, Shift } from '..';

function shiftWithSale() {
  const shift = Shift.open({ openingFloatMinor: 10_000n });
  const order = Order.create({ number: '1' });
  order.addLine({ nameAr: 'شاي', unitPriceMinor: 5_000n });
  order.addPayment({ method: 'cash', amountMinor: 5_000n });
  order.close();
  shift.addOrder(order);
  return shift;
}

describe('expected cash', () => {
  it('follows what went out and what came in', () => {
    const shift = shiftWithSale();
    shift.moveCash({ kind: 'fuel', amountMinor: 3_000n });
    shift.moveCash({ kind: 'deposit', amountMinor: 20_000n });
    shift.moveCash({ kind: 'settlement', amountMinor: 4_000n, note: 'أحمد' });
    expect(shift.expectedCash()).toBe(36_000n);
    expect(shift.cashIn()).toBe(24_000n);
    expect(shift.cashOut()).toBe(3_000n);
  });
  it('ignores a cancelled movement, which stays on the record', () => {
    const shift = shiftWithSale();
    const fuel = shift.moveCash({ kind: 'fuel', amountMinor: 3_000n });
    shift.voidMovement(fuel.id);
    expect(shift.expectedCash()).toBe(15_000n);
    expect(shift.toSnapshot().movements).toHaveLength(1);
  });
  it('survives a reload', () => {
    const shift = shiftWithSale();
    shift.moveCash({ kind: 'gas', amountMinor: 1_000n });
    expect(Shift.fromSnapshot(shift.toSnapshot()).cashOut()).toBe(1_000n);
  });
});

describe('what is refused', () => {
  const code = (value: string) => expect.objectContaining({ code: value });
  it('more than the drawer holds, or cancelling a deposit already spent', () => {
    const shift = shiftWithSale();
    expect(() => shift.moveCash({ kind: 'gas', amountMinor: 15_001n })).toThrowError(code('drawer_short'));
    const deposit = shift.moveCash({ kind: 'deposit', amountMinor: 5_000n });
    shift.moveCash({ kind: 'gas', amountMinor: 20_000n });
    expect(() => shift.voidMovement(deposit.id)).toThrowError(code('drawer_short'));
  });
  it('nothing, an advance to nobody, and a repayment cancelled at the till', () => {
    const shift = shiftWithSale();
    expect(() => shift.moveCash({ kind: 'gas', amountMinor: 0n })).toThrowError(code('payment_invalid'));
    expect(() => shift.moveCash({ kind: 'advance', amountMinor: 1_000n })).toThrowError(code('movement_note_required'));
    // It is on the customer's account already; the manager corrects it there.
    const paid = shift.moveCash({ kind: 'settlement', amountMinor: 1_000n, note: 'أحمد' });
    expect(() => shift.voidMovement(paid.id)).toThrowError(code('movement_locked'));
  });
});
