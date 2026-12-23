/**
 * Cash that enters or leaves the drawer without a sale: fuel, gas, purchases, an
 * employee's advance, money put in, a customer's repayment (batch 74).
 *
 * A mistake is cancelled, never deleted: the movement stays with the shift,
 * marked, and counts for nothing. A repayment is on the customer's account as
 * well, so the till does not cancel it.
 */
import { assert } from './errors';
import { newId } from './ids';
import type { Money } from './money';

export const CASH_OUT_KINDS = ['fuel', 'gas', 'purchases', 'advance', 'expense'] as const;
export const CASH_IN_KINDS = ['deposit', 'settlement'] as const;
/** A refund leaves the drawer too, but only from its bill (batch 81): it is not one of the kinds a cashier picks. */
export type CashMovementKind = (typeof CASH_OUT_KINDS)[number] | (typeof CASH_IN_KINDS)[number] | 'refund';

/** An advance names who took it, and "expense" says what it was. */
const NOTE_REQUIRED: readonly CashMovementKind[] = ['advance', 'expense'];

export interface CashMovementSnapshot {
  id: string;
  kind: CashMovementKind;
  amountMinor: Money;
  note: string;
  takenAt: string;
  isVoid: boolean;
}

export interface NewCashMovement {
  id?: string;
  kind: CashMovementKind;
  amountMinor: Money;
  note?: string;
  takenAt?: string;
}

export function isCashIn(kind: CashMovementKind): boolean {
  return (CASH_IN_KINDS as readonly CashMovementKind[]).includes(kind);
}

/** A repayment is on the customer's account, and a refund on the bill: the drawer alone cannot cancel them. */
export function isUndoable(kind: CashMovementKind): boolean {
  return kind !== 'settlement' && kind !== 'refund';
}

export function needsNote(kind: CashMovementKind): boolean {
  return NOTE_REQUIRED.includes(kind);
}

/** What a movement does to the drawer: positive in, negative out, zero if cancelled. */
export function signedAmount(movement: CashMovementSnapshot): Money {
  if (movement.isVoid) return 0n;
  return isCashIn(movement.kind) ? movement.amountMinor : -movement.amountMinor;
}

export function newCashMovement(input: NewCashMovement): CashMovementSnapshot {
  const note = (input.note ?? '').trim();
  assert(input.amountMinor > 0n, 'payment_invalid', 'A movement must be for a positive amount.');
  assert(note !== '' || !needsNote(input.kind), 'movement_note_required', `A ${input.kind} movement must say who or what.`);
  return {
    id: input.id ?? newId(),
    kind: input.kind,
    amountMinor: input.amountMinor,
    note,
    takenAt: input.takenAt ?? new Date().toISOString(),
    isVoid: false,
  };
}
