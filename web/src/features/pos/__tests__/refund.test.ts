/** A refund on the device: the bill, the drawer and the queue in one write (batch 81). */
import { beforeEach, describe, expect, it } from 'vitest';

import '@/db/__tests__/setup';
import { CustomerRepository, OrderRepository, ShiftRepository, openDatabase } from '@/db';
import { anOrder, freshDbName } from '@/db/__tests__/fixtures';
import { resetConnectionsForTests } from '@/db/open';
import { allEntries } from '@/db/outbox';
import { Shift } from '@/domain';
import { recordToServerPayload } from '@/sync/serialize';
import { recordRefund } from '../refund';

beforeEach(() => resetConnectionsForTests());

const owes = '6f1d8f5e-6c1c-4a55-9d2e-0a3b1c2d3e4f';
const payment = (method: 'cash' | 'credit') => ({
  id: 'p', method, amountMinor: '25000', tenderedMinor: null, changeMinor: '0', reference: '', customerId: method === 'credit' ? owes : null, takenAt: '2026-12-23T10:00:00Z',
});
const line = { id: 'l', itemId: null, nameAr: 'كباب', nameEn: '', unitPriceMinor: '25000', qty: 1, modifiersText: '', lineTotalMinor: '25000', isVoid: false, voidReason: '' };

async function setUp(method: 'cash' | 'credit' = 'cash', floatMinor = 30_000n) {
  const name = freshDbName();
  const orders = new OrderRepository(name);
  const customers = new CustomerRepository(name);
  await customers.applyPull([{ id: owes, name: 'أحمد', phone: '', isActive: true, updatedAt: '', balanceMinor: '25000' }]);
  const order = anOrder({ status: 'closed', lines: [line], payments: [payment(method)], syncedAt: '2026-12-23T10:01:00Z' });
  await orders.save(order);
  const shift = Shift.open({ openingFloatMinor: floatMinor, cashierName: 'سمية' });
  const queue = async () => (await allEntries(await openDatabase(name))).filter((entry) => entry.type === 'refund');
  return { order, orders, customers, shift, queue, shifts: new ShiftRepository(name) };
}
const input = { amountMinor: 25_000n, method: 'cash' as const, reference: '', reason: 'بارد', lines: [{ lineId: 'l', qty: 1 }] };

describe('a refund at the till', () => {
  it('leaves the drawer, stays with the bill, and is queued', async () => {
    const { order, orders, customers, shift, shifts, queue } = await setUp();
    await recordRefund(shift, order.id, input, { orders, customers });
    expect(shift.expectedCash()).toBe(5_000n);
    const [entry] = await queue();
    expect(recordToServerPayload('refund', entry.payload)).toMatchObject({
      order_id: order.id, amount_minor: '25000', method: 'cash', reason: 'بارد', by_name: 'سمية', shift_ref: shift.id, lines: [{ line_id: 'l', name_ar: 'كباب', qty: 1 }],
    });
    const stored = (await orders.get(order.id))!;
    expect([stored.refunds?.length, stored.status, stored.totalMinor]).toEqual([1, 'closed', '25000']);
    expect((await shifts.get(shift.id))?.movements).toHaveLength(1);
    // The till saves a closed bill again when its kitchen ticket prints late.
    await orders.save(order);
    expect((await orders.get(order.id))?.refunds).toHaveLength(1);
  });
  it('on credit comes off the balance and not out of the drawer', async () => {
    const { order, orders, customers, shift } = await setUp('credit');
    await recordRefund(shift, order.id, { ...input, method: 'credit', amountMinor: 5_000n }, { orders, customers });
    expect(shift.expectedCash()).toBe(30_000n);
    expect((await customers.list())[0].balanceMinor).toBe('20000');
  });
  it('writes nothing when the drawer does not hold it, or it was given already', async () => {
    const short = await setUp('cash', 1_000n);
    await expect(recordRefund(short.shift, short.order.id, input, short)).rejects.toMatchObject({ code: 'drawer_short' });
    expect([await short.queue(), (await short.orders.get(short.order.id))?.refunds]).toEqual([[], undefined]);
    const twice = await setUp('cash', 90_000n);
    await recordRefund(twice.shift, twice.order.id, input, twice);
    await expect(recordRefund(twice.shift, twice.order.id, { ...input, lines: [] }, twice)).rejects.toMatchObject({ code: 'refund_exceeds' });
    expect(twice.shift.expectedCash()).toBe(65_000n);
  });
});
