/** One person's part of a bill, waiting to be paid (batch 83). */
import type { Money, ReturnedLine } from '@/domain';

export interface Share {
  amountMinor: Money;
  /** The dishes it pays for; none for an even part. */
  covers: ReturnedLine[];
}

/**
 * A payment against the share. The payment that completes it carries the dishes,
 * so a share paid part in cash and part by transfer counts them once.
 */
export function payShare(share: Share | null, paidMinor: Money): { covers?: ReturnedLine[]; left: Share | null } {
  if (!share) return { covers: undefined, left: null };
  if (paidMinor < share.amountMinor) return { covers: undefined, left: { ...share, amountMinor: share.amountMinor - paidMinor } };
  return { covers: share.covers.length > 0 ? share.covers : undefined, left: null };
}
