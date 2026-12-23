/** A transfer's reference, checked on the till against the ones it has (batch 73). */
import { beforeEach, describe, expect, it } from 'vitest';

import { OrderRepository, hydrateOrder, orderToRecord } from '@/db';
import { freshDbName } from '@/db/__tests__/fixtures';
import { resetConnectionsForTests } from '@/db/open';
import { Order, referenceKey } from '@/domain';
import { recordToServerPayload } from '@/sync/serialize';

beforeEach(() => resetConnectionsForTests());

function paid(number: string, reference: string, takenAt = new Date().toISOString(), unconfirmed = false) {
  const order = Order.create({ number, openedAt: takenAt });
  order.addLine({ nameAr: 'شاورما', unitPriceMinor: 5_000n });
  order.addPayment({ method: 'bank', amountMinor: 5_000n, reference, takenAt, unconfirmed });
  return order;
}

describe('the same reference typed two ways', () => {
  it('is one reference', () => {
    expect(referenceKey(' ft-12 34 ')).toBe('FT1234');
    expect(referenceKey('١٢٣٤')).toBe('1234');
    expect(referenceKey('۱۲۳۴')).toBe('1234');
    expect(referenceKey('--')).toBe('');
  });
});

describe('a reference this till has taken before', () => {
  it('is found with the bill it was on', async () => {
    const repo = new OrderRepository(freshDbName());
    await repo.save(orderToRecord(paid('1001', 'FT 1234')));
    const found = await repo.findReference('ft1234');
    expect(found).toMatchObject({ orderNumber: '1001', amountMinor: '5000' });
  });
  it('is not found on a cancelled bill, nor when it differs', async () => {
    const repo = new OrderRepository(freshDbName());
    const order = paid('1001', 'FT1234');
    order.removePayment(order.toSnapshot().payments[0].id);
    order.void('خطأ');
    await repo.save(orderToRecord(order));
    expect(await repo.findReference('FT1234')).toBeNull();
    await repo.save(orderToRecord(paid('1002', 'FT1235')));
    expect(await repo.findReference('FT1234')).toBeNull();
  });
});

describe('a transfer the cashier has not seen arrive', () => {
  it('says so on the device and to the server', () => {
    const record = orderToRecord(hydrateOrder(orderToRecord(paid('1001', 'FT1234', undefined, true))));
    expect(record.payments[0].unconfirmed).toBe(true);
    const payload = recordToServerPayload('order', record) as { payments: { unconfirmed: boolean }[] };
    expect(payload.payments[0].unconfirmed).toBe(true);
  });
});
