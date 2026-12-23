/** The drawer on the device: stored with the shift, a repayment queued with it (batch 74). */
import { beforeEach, describe, expect, it } from 'vitest';

import '@/db/__tests__/setup';
import { CustomerRepository, ShiftRepository, openDatabase } from '@/db';
import { freshDbName } from '@/db/__tests__/fixtures';
import { shiftRecordToSnapshot, shiftToRecord } from '@/db/mappers';
import { resetConnectionsForTests } from '@/db/open';
import { allEntries } from '@/db/outbox';
import { Shift } from '@/domain';
import { recordToServerPayload } from '@/sync/serialize';
import { recordSettlement } from '../settlement';

beforeEach(() => resetConnectionsForTests());

const ahmed = { id: '6f1d8f5e-6c1c-4a55-9d2e-0a3b1c2d3e4f', name: 'أحمد', phone: '', isActive: true, updatedAt: '', balanceMinor: '9000' };

async function setUp() {
  const name = freshDbName();
  const customers = new CustomerRepository(name);
  await customers.applyPull([ahmed]);
  return { name, customers, shifts: new ShiftRepository(name), shift: Shift.open({ openingFloatMinor: 0n, cashierName: 'سمية' }) };
}

describe('a customer repaying at the till', () => {
  it('goes into the drawer and into the queue together', async () => {
    const { name, customers, shifts, shift } = await setUp();
    await recordSettlement(shift, { customer: ahmed, amountMinor: 4_000n, method: 'cash', reference: '' }, { shifts, customers });

    expect(shift.expectedCash()).toBe(4_000n);
    const [entry] = await allEntries(await openDatabase(name));
    expect(entry.type).toBe('settlement');
    expect(recordToServerPayload('settlement', entry.payload)).toMatchObject({
      customer_id: ahmed.id, amount_minor: '4000', method: 'cash', shift_ref: shift.id, received_by_name: 'سمية',
    });
    expect((await customers.list())[0].balanceMinor).toBe('5000');
    const stored = Shift.fromSnapshot(shiftRecordToSnapshot((await shifts.get(shift.id))!));
    expect(stored.expectedCash()).toBe(4_000n);
  });
  it('by transfer is queued but never counted in the drawer', async () => {
    const { name, customers, shifts, shift } = await setUp();
    await recordSettlement(shift, { customer: ahmed, amountMinor: 4_000n, method: 'bank', reference: 'FT1234' }, { shifts, customers });
    expect(shift.expectedCash()).toBe(0n);
    expect(await allEntries(await openDatabase(name))).toHaveLength(1);
  });
  it('is refused above what they owe, and writes nothing', async () => {
    const { name, customers, shifts, shift } = await setUp();
    await expect(
      recordSettlement(shift, { customer: ahmed, amountMinor: 9_001n, method: 'cash', reference: '' }, { shifts, customers }),
    ).rejects.toMatchObject({ code: 'exceeds_balance' });
    expect(await allEntries(await openDatabase(name))).toHaveLength(0);
  });
});

describe('the closed shift', () => {
  it('takes its movements to the server', () => {
    const shift = Shift.open({ openingFloatMinor: 5_000n });
    shift.moveCash({ kind: 'fuel', amountMinor: 1_000n, note: 'مولد' });
    const payload = recordToServerPayload('shift', shiftToRecord(shift)) as { movements: unknown[]; expected_cash_minor: string };
    expect(payload.expected_cash_minor).toBe('4000');
    expect(payload.movements).toEqual([expect.objectContaining({ kind: 'fuel', amount_minor: '1000', note: 'مولد', is_void: false })]);
  });
});
