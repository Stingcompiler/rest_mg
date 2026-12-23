/**
 * Giving money back at the till (batch 81).
 *
 * Checked on a copy of the bill first, then written once: the bill's record, the
 * drawer's movement and the queue row land together or not at all. Works with the
 * line down, for any bill this device closed.
 */
import type { CustomerRepository, OrderRepository, RefundRecord } from '@/db';
import { hydrateOrder } from '@/db';
import { refundToRecord, shiftToRecord } from '@/db/mappers';
import { DomainError, type PaymentMethod, type ReturnedLine, type Shift } from '@/domain';
import { cleanReference, isUsableReference } from './paymentReference';

export interface TillRefund {
  amountMinor: bigint;
  method: PaymentMethod;
  reference: string;
  reason: string;
  lines: ReturnedLine[];
  /** What was typed as the manager's code, when one was asked for. */
  code?: string;
}

export async function recordRefund(
  shift: Shift,
  orderId: string,
  input: Omit<TillRefund, 'code'> & { approved?: boolean },
  deps: { orders: Pick<OrderRepository, 'get' | 'saveRefund'>; customers: Pick<CustomerRepository, 'adjustBalance'> },
): Promise<RefundRecord> {
  const record = await deps.orders.get(orderId);
  if (!record) throw new DomainError('order_not_closed', 'This device does not hold that bill.');
  const byTransfer = input.method === 'bank' || input.method === 'wallet';
  const reference = byTransfer ? cleanReference(input.reference) : '';
  if (byTransfer && !isUsableReference(reference)) {
    throw new DomainError('payment_reference_required', 'Money sent back by transfer must carry its reference.');
  }
  const refund = hydrateOrder(record).refund({ ...input, reference, byName: shift.cashierName, shiftRef: shift.id });
  if (refund.method === 'cash') {
    shift.moveCash({ id: refund.id, kind: 'refund', amountMinor: refund.amountMinor, note: `${record.number}: ${refund.reason}`, takenAt: refund.takenAt });
  }
  const row = refundToRecord(refund, record);
  await deps.orders.saveRefund(row, shiftToRecord(shift));
  if (refund.method === 'credit' && refund.customerId) {
    await deps.customers.adjustBalance(refund.customerId, -refund.amountMinor);
  }
  return row;
}
