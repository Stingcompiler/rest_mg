/**
 * A customer paying back at the till (batch 74).
 *
 * Repayments were recorded only on the manager's dashboard, so cash handed to
 * the cashier made the drawer read over. Taken here, it goes into the shift that
 * received it and onto the customer's account, in one write, with or without a
 * line. A transfer is queued the same way and never counted in the drawer.
 */
import type { CustomerRecord, CustomerRepository, SettlementRecord, ShiftRepository } from '@/db';
import { shiftToRecord } from '@/db/mappers';
import { DomainError, newId, type Shift } from '@/domain';
import { cleanReference, isUsableReference } from './paymentReference';

export interface TillSettlement {
  customer: CustomerRecord;
  amountMinor: bigint;
  method: SettlementRecord['method'];
  reference: string;
}

export async function recordSettlement(
  shift: Shift,
  input: TillSettlement,
  deps: { shifts: Pick<ShiftRepository, 'save'>; customers: Pick<CustomerRepository, 'adjustBalance'> },
): Promise<void> {
  const { customer, amountMinor, method } = input;
  const reference = method === 'cash' ? '' : cleanReference(input.reference);
  if (amountMinor <= 0n) throw new DomainError('payment_invalid', 'A repayment must be a positive amount.');
  if (amountMinor > BigInt(customer.balanceMinor ?? '0')) {
    throw new DomainError('exceeds_balance', 'That is more than this customer owes.');
  }
  if (method !== 'cash' && !isUsableReference(reference)) {
    throw new DomainError('payment_reference_required', `A ${method} repayment must carry a reference.`);
  }

  const id = newId();
  const at = new Date().toISOString();
  if (method === 'cash') shift.moveCash({ id, kind: 'settlement', amountMinor, note: customer.name, takenAt: at });
  await deps.shifts.save(shiftToRecord(shift), {
    id,
    customerId: customer.id,
    customerName: customer.name,
    amountMinor: amountMinor.toString(),
    method,
    reference,
    receivedByName: shift.cashierName,
    shiftRef: shift.id,
    takenAt: at,
    createdAt: at,
    updatedAt: at,
  });
  await deps.customers.adjustBalance(customer.id, -amountMinor);
}
