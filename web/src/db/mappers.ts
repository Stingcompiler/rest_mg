/**
 * The client-side money boundary.
 *
 * Domain entities reason in `bigint`; IndexedDB records store money as strings
 * of minor units (structured-clone-safe, precision-safe, and the same shape the
 * server speaks). This is the one place the two representations meet — the
 * client mirror of the server's `MoneyField`.
 *
 * It lives in `src/db`, not `src/domain`: the domain may never import a record
 * type (that would break its purity), so the bridge belongs on this side. Record
 * → snapshot hydrates an entity; entity → record persists one. Derived fields a
 * record denormalises (subtotal, total, itemCount, line totals) are read from
 * the entity, never recomputed here, so the arithmetic has a single home.
 */
import { fromMinor, toMinor } from './money';
import type {
  CashCountRecord,
  MenuItemRecord,
  OptionRecord,
  OptionsRecord,
  RefundRecord,
  OrderLineRecord,
  OrderRecord,
  PaymentRecord,
  ShiftRecord,
} from './records';
import {
  CashCount,
  MenuItem,
  Order,
  Shift,
  type CashCountSnapshot,
  type MenuItemSnapshot,
  type MenuOption,
  type MenuOptions,
  type RefundSnapshot,
  type OrderLineSnapshot,
  type OrderSnapshot,
  type PaymentSnapshot,
  type ShiftSnapshot,
} from '@/domain';

const now = () => new Date().toISOString();

// --- menu items -------------------------------------------------------------

export function menuItemRecordToSnapshot(record: MenuItemRecord): MenuItemSnapshot {
  return {
    id: record.id,
    categoryId: record.categoryId,
    nameAr: record.nameAr,
    nameEn: record.nameEn,
    descriptionAr: record.descriptionAr,
    descriptionEn: record.descriptionEn,
    priceMinor: toMinor(record.priceMinor),
    isAvailable: record.isAvailable,
    isActive: record.isActive,
    ...(record.options ? { options: optionsFromRecord(record.options) } : {}),
  };
}

export function optionsFromRecord(record: OptionsRecord): MenuOptions {
  const read = (rows: OptionRecord[] = []) => rows.map((row) => ({ nameAr: row.name_ar, extraMinor: toMinor(row.extra_minor) }));
  return { sizes: read(record.sizes), addons: read(record.addons) };
}

export function optionsToRecord(options: MenuOptions): OptionsRecord {
  const write = (rows: MenuOption[]) => rows.map((row) => ({ name_ar: row.nameAr, extra_minor: fromMinor(row.extraMinor) }));
  return { sizes: write(options.sizes), addons: write(options.addons) };
}

export function hydrateMenuItem(record: MenuItemRecord): MenuItem {
  return MenuItem.fromSnapshot(menuItemRecordToSnapshot(record));
}

// --- order lines and payments ----------------------------------------------

function lineToRecord(line: OrderLineSnapshot): OrderLineRecord {
  // The stored line total is the raw price × qty, matching the server's
  // per-line check; whether it counts toward the subtotal (void or not) is the
  // order's concern, not the line's.
  const lineTotal = line.unitPriceMinor * BigInt(line.qty);
  return {
    id: line.id,
    itemId: line.itemId,
    nameAr: line.nameAr,
    nameEn: line.nameEn,
    unitPriceMinor: fromMinor(line.unitPriceMinor),
    qty: line.qty,
    modifiersText: line.modifiersText,
    lineTotalMinor: fromMinor(lineTotal),
    isVoid: line.isVoid,
    voidReason: line.voidReason,
    kitchenQty: line.kitchenQty,
  };
}

/**
 * A line saved before the kitchen quantity was tracked belongs to an order
 * that was sent whole, if it was sent at all.
 */
function lineRecordToSnapshot(record: OrderLineRecord, orderSent: boolean): OrderLineSnapshot {
  return {
    id: record.id,
    itemId: record.itemId,
    nameAr: record.nameAr,
    nameEn: record.nameEn,
    unitPriceMinor: toMinor(record.unitPriceMinor),
    qty: record.qty,
    modifiersText: record.modifiersText,
    isVoid: record.isVoid,
    voidReason: record.voidReason,
    kitchenQty: record.kitchenQty ?? (orderSent && !record.isVoid ? record.qty : 0),
  };
}

function paymentToRecord(payment: PaymentSnapshot): PaymentRecord {
  return {
    id: payment.id,
    method: payment.method,
    amountMinor: fromMinor(payment.amountMinor),
    tenderedMinor: payment.tenderedMinor === null ? null : fromMinor(payment.tenderedMinor),
    changeMinor: fromMinor(payment.changeMinor),
    reference: payment.reference,
    customerId: payment.customerId,
    unconfirmed: payment.unconfirmed ?? false,
    ...(payment.covers ? { covers: payment.covers } : {}),
    ...(payment.changeGiven ? { changeGiven: true } : {}),
    takenAt: payment.takenAt,
  };
}

function paymentRecordToSnapshot(record: PaymentRecord): PaymentSnapshot {
  return {
    id: record.id,
    method: record.method,
    amountMinor: toMinor(record.amountMinor),
    tenderedMinor: record.tenderedMinor === null ? null : toMinor(record.tenderedMinor),
    changeMinor: toMinor(record.changeMinor),
    reference: record.reference,
    customerId: record.customerId,
    unconfirmed: record.unconfirmed ?? false,
    ...(record.covers ? { covers: record.covers } : {}),
    ...(record.changeGiven ? { changeGiven: true } : {}),
    takenAt: record.takenAt,
  };
}

// --- orders -----------------------------------------------------------------

export function orderToRecord(order: Order, existing?: OrderRecord): OrderRecord {
  const snapshot = order.toSnapshot();
  return {
    id: snapshot.id,
    number: snapshot.number,
    type: snapshot.type,
    status: snapshot.status,
    tableId: snapshot.tableId,
    tableName: snapshot.tableName ?? '',
    customerId: snapshot.customerId,
    subtotalMinor: fromMinor(order.subtotal()),
    discountMinor: fromMinor(snapshot.discountMinor),
    deliveryFeeMinor: fromMinor(order.deliveryFee()),
    totalMinor: fromMinor(order.total()),
    itemCount: order.itemCount(),
    openedAt: snapshot.openedAt,
    sentAt: snapshot.sentAt,
    closedAt: snapshot.closedAt,
    cashierId: snapshot.cashierId,
    cashierName: snapshot.cashierName,
    shiftRef: snapshot.shiftRef,
    voidReason: snapshot.voidReason,
    correctsId: snapshot.correctsId,
    kitchenPrintedAt: snapshot.kitchenPrintedAt ?? null,
    createdAt: existing?.createdAt ?? snapshot.openedAt,
    updatedAt: now(),
    // Any change unsyncs the record until the next successful push.
    syncedAt: null,
    lines: snapshot.lines.map(lineToRecord),
    payments: snapshot.payments.map(paymentToRecord),
    ...(snapshot.refunds?.length ? { refunds: snapshot.refunds.map((refund) => refundToRecord(refund, snapshot)) } : {}),
  };
}

export function refundToRecord(refund: RefundSnapshot, order: { id: string; number: string }): RefundRecord {
  return {
    ...refund,
    orderId: order.id,
    orderNumber: order.number,
    amountMinor: fromMinor(refund.amountMinor),
    createdAt: refund.takenAt,
    updatedAt: refund.takenAt,
  };
}

function refundRecordToSnapshot(record: RefundRecord): RefundSnapshot {
  return {
    id: record.id,
    amountMinor: toMinor(record.amountMinor),
    method: record.method,
    reference: record.reference,
    customerId: record.customerId,
    reason: record.reason,
    lines: record.lines,
    byName: record.byName,
    shiftRef: record.shiftRef,
    approved: record.approved,
    takenAt: record.takenAt,
  };
}

export function orderRecordToSnapshot(record: OrderRecord): OrderSnapshot {
  return {
    id: record.id,
    number: record.number,
    type: record.type,
    status: record.status,
    tableId: record.tableId,
    tableName: record.tableName ?? '',
    customerId: record.customerId,
    discountMinor: toMinor(record.discountMinor),
    deliveryFeeMinor: toMinor(record.deliveryFeeMinor ?? '0'),
    openedAt: record.openedAt,
    sentAt: record.sentAt,
    closedAt: record.closedAt,
    cashierId: record.cashierId,
    cashierName: record.cashierName,
    shiftRef: record.shiftRef,
    voidReason: record.voidReason,
    correctsId: record.correctsId,
    kitchenPrintedAt: record.kitchenPrintedAt ?? null,
    lines: record.lines.map((line) => lineRecordToSnapshot(line, record.sentAt !== null)),
    payments: record.payments.map(paymentRecordToSnapshot),
    ...(record.refunds ? { refunds: record.refunds.map(refundRecordToSnapshot) } : {}),
  };
}

export function hydrateOrder(record: OrderRecord): Order {
  return Order.fromSnapshot(orderRecordToSnapshot(record));
}

// --- cash counts and shifts -------------------------------------------------

function cashCountToRecord(count: CashCountSnapshot): CashCountRecord {
  return {
    id: count.id,
    denominationMinor: count.denominationMinor === null ? null : fromMinor(count.denominationMinor),
    label: count.label,
    count: count.count,
    lineTotalMinor: fromMinor(count.lineTotalMinor),
  };
}

function cashCountRecordToSnapshot(record: CashCountRecord): CashCountSnapshot {
  return {
    id: record.id,
    denominationMinor: record.denominationMinor === null ? null : toMinor(record.denominationMinor),
    label: record.label,
    count: record.count,
    lineTotalMinor: toMinor(record.lineTotalMinor),
  };
}

export function shiftToRecord(shift: Shift, existing?: ShiftRecord): ShiftRecord {
  const snapshot = shift.toSnapshot();
  return {
    id: snapshot.id,
    name: snapshot.name,
    status: snapshot.status,
    cashierId: snapshot.cashierId,
    cashierName: snapshot.cashierName,
    openedAt: snapshot.openedAt,
    closedAt: snapshot.closedAt,
    openingFloatMinor: fromMinor(snapshot.openingFloatMinor),
    openingFloatConfirmedAt: snapshot.openingFloatConfirmedAt,
    expectedCashMinor: fromMinor(shift.expectedCash()),
    countedCashMinor: fromMinor(shift.countedCash()),
    varianceMinor: fromMinor(shift.variance()),
    varianceReason: snapshot.varianceReason,
    createdAt: existing?.createdAt ?? snapshot.openedAt,
    updatedAt: now(),
    syncedAt: null,
    counts: snapshot.counts.map(cashCountToRecord),
    movements: (snapshot.movements ?? []).map((row) => ({ ...row, amountMinor: fromMinor(row.amountMinor) })),
  };
}

export function shiftRecordToSnapshot(record: ShiftRecord): ShiftSnapshot {
  return {
    id: record.id,
    name: record.name,
    status: record.status,
    cashierId: record.cashierId,
    cashierName: record.cashierName,
    openedAt: record.openedAt,
    closedAt: record.closedAt,
    openingFloatMinor: toMinor(record.openingFloatMinor),
    // A shift from before batch 11 is already under way; do not ask now.
    openingFloatConfirmedAt:
      record.openingFloatConfirmedAt === undefined ? record.openedAt : record.openingFloatConfirmedAt,
    varianceReason: record.varianceReason,
    counts: record.counts.map(cashCountRecordToSnapshot),
    movements: (record.movements ?? []).map((row) => ({ ...row, amountMinor: toMinor(row.amountMinor) })),
  };
}

export { CashCount };
