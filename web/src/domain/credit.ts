/**
 * How much more a customer may take on credit (batch 77).
 *
 * The manager sets the limit; null means none, and zero means cash only. What
 * they owe is the server's figure plus this till's own sales since, so two tills
 * with the line down can together pass it: the list then shows who is over.
 */
import type { Money } from './money';

/** What is left under the limit, never below nothing; null without a limit. */
export function creditRoom(balanceMinor: Money, limitMinor: Money | null): Money | null {
  if (limitMinor === null) return null;
  return limitMinor > balanceMinor ? limitMinor - balanceMinor : 0n;
}

export function withinCredit(amountMinor: Money, balanceMinor: Money, limitMinor: Money | null): boolean {
  const room = creditRoom(balanceMinor, limitMinor);
  return room === null || amountMinor <= room;
}
