/** Busy tables that are another till's (batch 86). */
import { beforeEach, expect, it } from 'vitest';

import '@/db/__tests__/setup';
import { OrderRepository } from '@/db';
import { anOrder, freshDbName } from '@/db/__tests__/fixtures';
import { resetConnectionsForTests } from '@/db/open';
import { onOtherTills } from '../otherTills';

beforeEach(() => resetConnectionsForTests());

it('leaves out the bills this device holds, even one it has just closed', async () => {
  const orders = new OrderRepository(freshDbName());
  await orders.save(anOrder({ id: 'mine', status: 'closed' }));
  const row = { id: 'theirs', table: '5', number: 'K7-1009', cashier: 'سمية' };
  expect(await onOtherTills([row, { ...row, id: 'mine' }], orders)).toEqual([row]);
});
