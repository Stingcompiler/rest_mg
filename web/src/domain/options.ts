/**
 * A dish's sizes and add-ons, each with what it adds to the price (batch 80).
 *
 * What was chosen goes into the line's name and price at the moment of sale, so
 * the kitchen, the receipt and the server read it with nothing new to learn, and
 * the cook's note on the line stays free for a note. The server has the same rule
 * (api/apps/catalog/options.py); the tests share cases.
 */
import { DomainError } from './errors';
import type { Money } from './money';
import { raisedPrice } from './pricing';

export interface MenuOption {
  nameAr: string;
  /** Over the dish's own price; the smallest size adds nothing. */
  extraMinor: Money;
}

export interface MenuOptions {
  /** One must be chosen when there are any. */
  sizes: MenuOption[];
  /** Any number of them. */
  addons: MenuOption[];
}

export interface Choice {
  size: string | null;
  addons: string[];
}

/** What the server stores of a line's name. */
const LINE_NAME_LENGTH = 160;

export function hasOptions(options: MenuOptions | undefined): options is MenuOptions {
  return options !== undefined && options.sizes.length + options.addons.length > 0;
}

/** The dish as chosen: its name on the bill, and its price. */
export function withChoice<T extends { nameAr: string; priceMinor: Money }>(
  dish: T,
  options: MenuOptions,
  choice: Choice,
): { nameAr: string; priceMinor: Money } {
  if (options.sizes.length > 0 && !choice.size) throw new DomainError('option_required', 'Choose a size.');
  const size = choice.size ? options.sizes.find((row) => row.nameAr === choice.size) : undefined;
  // In the menu's order, so the same choice is always the same line.
  const addons = options.addons.filter((row) => choice.addons.includes(row.nameAr));
  if ((choice.size && !size) || addons.length !== new Set(choice.addons).size) {
    throw new DomainError('option_unavailable', 'The dish no longer comes with this.');
  }
  const chosen = [...(size ? [size] : []), ...addons];
  if (chosen.length === 0) return { nameAr: dish.nameAr, priceMinor: dish.priceMinor };
  return {
    nameAr: `${dish.nameAr} (${chosen.map((row) => row.nameAr).join('، ')})`.slice(0, LINE_NAME_LENGTH),
    priceMinor: chosen.reduce((sum, row) => sum + row.extraMinor, dish.priceMinor),
  };
}

/** Moved by the same percentage and to the same note as the dish's price. */
export function raisedOptions(options: MenuOptions, percent: number, step: bigint): MenuOptions {
  const raise = (rows: MenuOption[]) => rows.map((row) => ({ ...row, extraMinor: raisedPrice(row.extraMinor, percent, step) }));
  return { sizes: raise(options.sizes), addons: raise(options.addons) };
}
