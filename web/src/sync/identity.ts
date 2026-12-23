/**
 * The restaurant's identity, as the till keeps it: the name, phone and address
 * a receipt prints. It arrives with the menu (the pull's `profile`) and is
 * stored on the device, so a receipt names the restaurant with the line down.
 */
export const RESTAURANT_IDENTITY_KEY = 'restaurantIdentity';
/** As the server sent it; read by features/pos/refundRule.ts. */
export const REFUND_RULE_KEY = 'refundRule';

export interface RestaurantIdentity {
  nameAr: string;
  nameEn: string;
  phone: string;
  addressAr: string;
  /** Where the restaurant delivers and for how much (batch 76). */
  deliveryAreas?: DeliveryArea[];
  /** The tables an order eaten in can be for (batch 82). */
  tables?: string[];
}

export interface DeliveryArea {
  name: string;
  feeMinor: string;
}

function areasOf(value: unknown): DeliveryArea[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const areas = value.flatMap((row: { name_ar?: unknown; fee_minor?: unknown }) =>
    typeof row?.name_ar === 'string' && /^\d+$/.test(String(row.fee_minor))
      ? [{ name: row.name_ar, feeMinor: String(row.fee_minor) }]
      : [],
  );
  return areas.length > 0 ? areas : undefined;
}

function tablesOf(value: unknown): string[] | undefined {
  const tables = Array.isArray(value) ? value.filter((name): name is string => typeof name === 'string' && name !== '') : [];
  return tables.length > 0 ? tables : undefined;
}

export function identityFromProfile(profile: unknown): RestaurantIdentity | null {
  if (!profile || typeof profile !== 'object') return null;
  const row = profile as Record<string, unknown>;
  const text = (key: string) => (typeof row[key] === 'string' ? (row[key] as string) : '');
  if (!text('name_ar')) return null;
  return {
    nameAr: text('name_ar'),
    nameEn: text('name_en'),
    phone: text('phone'),
    addressAr: text('address_ar'),
    deliveryAreas: areasOf(row.delivery_areas),
    tables: tablesOf(row.tables),
  };
}
