/**
 * The stored shapes — exactly what lives in IndexedDB.
 *
 * Two rules hold across every record here:
 *
 *   - **Money is a string of minor units.** IndexedDB values go through the
 *     structured-clone algorithm, which supports BigInt, but a string is the
 *     representation the API already speaks on the wire and the one that cannot
 *     lose precision anywhere — storage, JSON, or an older engine. Repositories
 *     parse it to `bigint` at the boundary; nothing downstream sees the string.
 *
 *   - **Timestamps are ISO-8601 UTC strings.** They sort lexicographically, so a
 *     bare string index gives correct chronological range queries, and a device
 *     whose clock is wrong still produces a monotonic-looking, comparable value.
 *
 * These are persistence rows, not domain entities. Phase 5 wraps the values a
 * repository returns in classes that carry the business rules; the row shape
 * does not change when it does.
 */

import type { PrintDocument } from '@/print/document';

/** Minor units, as a decimal string. Parse with `toMinor`, never `Number()`. */
export type MoneyString = string;

/** ISO-8601 UTC, e.g. "2026-08-07T14:32:00.000Z". */
export type IsoTimestamp = string;

export type OrderStatus = 'open' | 'parked' | 'sent' | 'closed' | 'void';
export type OrderType = 'dine_in' | 'takeaway' | 'delivery';
export type PaymentMethod = 'cash' | 'bank' | 'wallet' | 'credit';
export type ShiftStatus = 'open' | 'closed';
export type SyncableType = 'order' | 'shift' | 'price_change' | 'availability' | 'settlement' | 'refund';

export interface OrderLineRecord {
  id: string;
  itemId: string | null;
  nameAr: string;
  nameEn: string;
  /** Snapshotted at the moment of sale; a later price change never rewrites it. */
  unitPriceMinor: MoneyString;
  qty: number;
  modifiersText: string;
  lineTotalMinor: MoneyString;
  isVoid: boolean;
  voidReason: string;
  /** How many the kitchen has been sent. Absent on lines saved before batch 11. */
  kitchenQty?: number;
}

export interface PaymentRecord {
  id: string;
  method: PaymentMethod;
  amountMinor: MoneyString;
  tenderedMinor: MoneyString | null;
  changeMinor: MoneyString;
  reference: string;
  customerId: string | null;
  /** Absent on payments taken before batch 73. */
  unconfirmed?: boolean;
  /** Dishes paid for by name (batch 83). Kept on this device; the server needs only the money. */
  covers?: { lineId: string; qty: number }[];
  changeGiven?: boolean;
  takenAt: IsoTimestamp;
}

export interface OrderRecord {
  id: string;
  number: string;
  type: OrderType;
  status: OrderStatus;
  tableId: string | null;
  /** Absent before batch 82. */
  tableName?: string;
  customerId: string | null;
  subtotalMinor: MoneyString;
  discountMinor: MoneyString;
  /** Absent before batch 76. */
  deliveryFeeMinor?: MoneyString;
  totalMinor: MoneyString;
  /** Denormalised for the open-orders list — added by migration v2, backfilled. */
  itemCount: number;
  openedAt: IsoTimestamp;
  sentAt: IsoTimestamp | null;
  closedAt: IsoTimestamp | null;
  cashierId: string | null;
  cashierName: string;
  /** The shift this order claims. The FK is resolved server-side; the device
   *  only ever holds the id, because a shift closes after its orders. */
  shiftRef: string | null;
  voidReason: string;
  correctsId: string | null;
  /** When a kitchen ticket of it was printed at the till. Absent before batch 72. */
  kitchenPrintedAt?: IsoTimestamp | null;
  createdAt: IsoTimestamp;
  updatedAt: IsoTimestamp;
  /** Set once the server has acknowledged this record; null until then. */
  syncedAt: IsoTimestamp | null;
  lines: OrderLineRecord[];
  payments: PaymentRecord[];
  /** Given back after it closed (batch 81). Sent on their own, not with the bill. */
  refunds?: RefundRecord[];
}

export interface CategoryRecord {
  id: string;
  nameAr: string;
  nameEn: string;
  sort: number;
  isActive: boolean;
  updatedAt: IsoTimestamp;
  syncedAt: IsoTimestamp | null;
}

export interface OptionRecord {
  name_ar: string;
  extra_minor: MoneyString;
}

export interface OptionsRecord {
  sizes?: OptionRecord[];
  addons?: OptionRecord[];
}

export interface MenuItemRecord {
  id: string;
  categoryId: string;
  nameAr: string;
  nameEn: string;
  descriptionAr: string;
  descriptionEn: string;
  priceMinor: MoneyString;
  /** As the server sends them (batch 80); absent on rows saved before. */
  options?: OptionsRecord;
  isAvailable: boolean;
  isActive: boolean;
  sort: number;
  updatedAt: IsoTimestamp;
  syncedAt: IsoTimestamp | null;
}

export interface PriceChangeRecord {
  id: string;
  itemId: string;
  oldPriceMinor: MoneyString;
  newPriceMinor: MoneyString;
  reason: 'manual' | 'bulk_percent' | 'sync';
  percent: string | null;
  /** The dish's options after a raise that moved them. */
  options?: OptionsRecord;
  appliedAt: IsoTimestamp;
  createdAt: IsoTimestamp;
  updatedAt: IsoTimestamp;
  syncedAt: IsoTimestamp | null;
}

/**
 * A dish marked available or sold out on the till, queued for the server.
 * It lives only in the outbox: the item itself carries the current value.
 */
export interface AvailabilityChangeRecord {
  id: string;
  itemId: string;
  isAvailable: boolean;
  changedAt: IsoTimestamp;
  createdAt: IsoTimestamp;
  updatedAt: IsoTimestamp;
}

export interface CashCountRecord {
  id: string;
  denominationMinor: MoneyString | null;
  label: string;
  count: number;
  lineTotalMinor: MoneyString;
}

export interface ShiftRecord {
  id: string;
  name: string;
  status: ShiftStatus;
  cashierId: string | null;
  cashierName: string;
  openedAt: IsoTimestamp;
  closedAt: IsoTimestamp | null;
  openingFloatMinor: MoneyString;
  /** When the float was entered. Absent on shifts saved before batch 11. */
  openingFloatConfirmedAt?: IsoTimestamp | null;
  expectedCashMinor: MoneyString;
  countedCashMinor: MoneyString;
  varianceMinor: MoneyString;
  varianceReason: string;
  createdAt: IsoTimestamp;
  updatedAt: IsoTimestamp;
  syncedAt: IsoTimestamp | null;
  counts: CashCountRecord[];
  /** Absent on shifts saved before batch 74. */
  movements?: CashMovementRecord[];
}

export interface CashMovementRecord {
  id: string;
  kind: 'fuel' | 'gas' | 'purchases' | 'advance' | 'expense' | 'deposit' | 'settlement' | 'refund';
  amountMinor: MoneyString;
  note: string;
  takenAt: IsoTimestamp;
  isVoid: boolean;
}

/** A customer's repayment taken at the till. Lives in the outbox until the server has it. */
export interface SettlementRecord {
  id: string;
  customerId: string;
  customerName: string;
  amountMinor: MoneyString;
  method: 'cash' | 'bank' | 'wallet';
  reference: string;
  receivedByName: string;
  shiftRef: string | null;
  takenAt: IsoTimestamp;
  createdAt: IsoTimestamp;
  updatedAt: IsoTimestamp;
}

export interface RefundRecord {
  id: string;
  orderId: string;
  orderNumber: string;
  amountMinor: MoneyString;
  method: PaymentMethod;
  reference: string;
  customerId: string | null;
  reason: string;
  lines: { lineId: string; nameAr: string; qty: number }[];
  byName: string;
  shiftRef: string | null;
  approved?: boolean;
  takenAt: IsoTimestamp;
  createdAt: IsoTimestamp;
  updatedAt: IsoTimestamp;
}

export interface UserRecord {
  id: string;
  nameAr: string;
  nameEn: string;
  role: 'cashier' | 'manager';
  /** PBKDF2 hash of the PIN. The raw PIN never touches storage or the network. */
  pinHash: string;
  pinSalt: string;
  isActive: boolean;
}

/** A single key/value entry in the `settings` or `syncState` stores. */
export interface KeyValueRecord<T = unknown> {
  key: string;
  value: T;
}

/**
 * One pending upload. The whole record travels up in a sync batch; the server
 * is idempotent by the record's own uuid, so a retry after a dropped connection
 * writes nothing twice.
 */
/** The two physical printers a restaurant runs. */
export type PrintDestination = 'cashier' | 'kitchen';
export type PrintKind = 'kitchen' | 'receipt';

/**
 * One queued print job. The rendered ESC/POS bytes are frozen at enqueue time,
 * so a receipt reflects the order exactly as it was when it printed, and a retry
 * after the printer comes back sends the same bytes. Persisted before the first
 * send attempt; removed once the printer acknowledges.
 */
export interface PrintJobRecord {
  id: string;
  orderId: string;
  destination: PrintDestination;
  kind: PrintKind;
  bytes: Uint8Array;
  createdAt: number;
  attempts: number;
  nextAttemptAt: number;
  lastError: string | null;
}

/**
 * A ticket sent from the till that the kitchen may not have (batch 72).
 *
 * Written with the order, removed when the server acknowledges that order (the
 * kitchen screen reads the server) or when somebody prints it. What is left
 * after a sync run is what the kitchen has not been told.
 */
export interface KitchenHandoffRecord {
  id: string;
  orderId: string;
  number: string;
  /** The ticket carries only changes to an order sent before. */
  amendment: boolean;
  /** The ticket as it was when sent, ready to print. */
  ticket: PrintDocument;
  createdAt: number;
}

export type NewKitchenHandoff = Pick<KitchenHandoffRecord, 'number' | 'amendment' | 'ticket'>;

export interface OutboxRecord {
  /** `${type}:${recordId}` — deterministic, so re-saving an order never queues
   *  it twice. Overwriting the row is how "already pending" is expressed. */
  id: string;
  type: SyncableType;
  recordId: string;
  payload: OrderRecord | ShiftRecord | PriceChangeRecord | AvailabilityChangeRecord | SettlementRecord | RefundRecord;
  /** Fresh on every enqueue, so an answer from the server can be matched to
   *  the snapshot it was for. Rows queued before it existed have none, and
   *  still match themselves. */
  version?: string;
  attempts: number;
  /** Epoch ms. The engine drains rows whose time has come, oldest first. */
  nextAttemptAt: number;
  createdAt: number;
  lastError: string | null;
}


/** A customer a credit sale can be booked against, pulled from the server. */
export interface CustomerRecord {
  id: string;
  name: string;
  phone: string;
  isActive: boolean;
  updatedAt: string;
  /** The most they may owe; null or absent for no limit (batch 77). */
  creditLimitMinor?: MoneyString | null;
  /** What they owe, as of the last sync and this till's own sales since. */
  balanceMinor?: MoneyString;
}
