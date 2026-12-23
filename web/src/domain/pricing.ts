/**
 * A price moved by a percentage, rounded to a note people have (batch 75).
 *
 * +15% made prices like 4,025, and nobody has the change. The server has the
 * same rule (api/apps/catalog/pricing.py); the tests share cases.
 */
import type { Money } from './money';

export const ROUND_STEPS = [1n, 100n, 500n, 1_000n] as const;

/**
 * The nearest multiple of `step`, half up. Rounding never turns a raise into a
 * cut, a cut into a raise, or a price into nothing: the old price stands then.
 */
export function raisedPrice(price: Money, percent: number, step: bigint = 1n): Money {
  const top = price * BigInt(10_000 + Math.round(percent * 100));
  const bottom = 10_000n * step;
  const moved = ((2n * top + bottom) / (2n * bottom)) * step;
  if (moved <= 0n || (percent > 0 && moved < price) || (percent < 0 && moved > price)) return price;
  return moved;
}
