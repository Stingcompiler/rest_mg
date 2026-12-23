/**
 * A dish on the website with its size and add-ons chosen (batch 80).
 *
 * A chosen dish is a dish of its own to the cart: its own id, name and price. The
 * order names the dish and the choice only; the server works out the price.
 */
import { withChoice, type Choice, type MenuOptions } from '@/domain';

export interface WireOption {
  name_ar: string;
  extra_minor: string;
}

export interface WireOptions {
  sizes?: WireOption[];
  addons?: WireOption[];
}

export interface Choosable {
  id: string;
  name_ar: string;
  price_minor: string;
  options?: WireOptions;
  /** Set on a chosen dish: the dish it was chosen from. */
  base_id?: string;
  choice?: Choice;
}

const rows = (list: WireOption[] | undefined) => (list ?? []).map((row) => ({ nameAr: row.name_ar, extraMinor: BigInt(row.extra_minor) }));
export const readOptions = (options: WireOptions | undefined): MenuOptions => ({ sizes: rows(options?.sizes), addons: rows(options?.addons) });

/** Throws a DomainError when the dish does not come that way. */
export function chosen<T extends Choosable>(dish: T, choice: Choice): T {
  const line = withChoice({ nameAr: dish.name_ar, priceMinor: BigInt(dish.price_minor) }, readOptions(dish.options), choice);
  return {
    ...dish,
    id: [dish.id, choice.size ?? '', ...[...choice.addons].sort()].join('|'),
    base_id: dish.id,
    choice,
    name_ar: line.nameAr,
    price_minor: line.priceMinor.toString(),
  };
}

export function orderLine(item: Choosable, qty: number) {
  const base = { item_id: item.base_id ?? item.id, qty };
  if (!item.choice) return base;
  return { ...base, ...(item.choice.size ? { size: item.choice.size } : {}), addons: item.choice.addons };
}
