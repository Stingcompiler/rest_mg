/**
 * Money given back on a closed bill (batch 81).
 *
 * Its own record, beside the bill and never inside it: the lines, the total and
 * the payments stay as they were sold. What it may give back is what was taken,
 * and debt goes back as debt: a bill on credit put no money in the drawer.
 */
import type { Money } from './money';
import type { PaymentMethod } from './types';

export interface ReturnedLine {
  lineId: string;
  qty: number;
}

export interface RefundSnapshot {
  id: string;
  amountMinor: Money;
  method: PaymentMethod;
  reference: string;
  /** Whose debt it comes off, for a refund on credit. */
  customerId: string | null;
  reason: string;
  lines: (ReturnedLine & { nameAr: string })[];
  byName: string;
  shiftRef: string | null;
  /** The manager's code was asked for and given (batch 85). */
  approved?: boolean;
  takenAt: string;
}

export interface NewRefund {
  id?: string;
  amountMinor: Money;
  method: PaymentMethod;
  reference?: string;
  reason: string;
  lines: ReturnedLine[];
  byName: string;
  shiftRef?: string | null;
  approved?: boolean;
  takenAt?: string;
}
