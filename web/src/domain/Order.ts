/**
 * The order aggregate.
 *
 * It owns its lines and payments and guards every rule about how a bill may
 * change and when it may close:
 *
 *   - it cannot close while any amount is still due;
 *   - once closed or void it is history — every mutation is refused, and a
 *     correction is a *new* reversing order, never an edit;
 *   - a discount can never exceed the subtotal;
 *   - over-tender produces change, and the amount due floors at zero;
 *   - a voided line stays on the order as an audit record.
 *
 * All money is bigint minor units, end to end.
 */
import { assert, DomainError } from './errors';
import type { NewRefund, RefundSnapshot, ReturnedLine } from './refund';
import { newId } from './ids';
import { maxMoney, sumMoney, ZERO, type Money } from './money';
import { OrderLine, type NewLineInput, type OrderLineSnapshot } from './OrderLine';
import { Payment, type NewPaymentInput, type PaymentSnapshot } from './Payment';
import {
  TERMINAL_STATUSES,
  WORKING_STATUSES,
  type OrderStatus,
  type OrderType,
  type PaymentMethod,
} from './types';

/** The server stores up to 240 characters of a line's note (modifiers_text). */
const MAX_NOTE_LENGTH = 240;

export interface OrderSnapshot {
  id: string;
  number: string;
  type: OrderType;
  status: OrderStatus;
  tableId: string | null;
  /** The table by name, for an order eaten in (batch 82). */
  tableName?: string;
  customerId: string | null;
  discountMinor: Money;
  /** Charged for the delivery, on top of the food. Absent before batch 76. */
  deliveryFeeMinor?: Money;
  openedAt: string;
  sentAt: string | null;
  closedAt: string | null;
  cashierId: string | null;
  cashierName: string;
  shiftRef: string | null;
  voidReason: string;
  correctsId: string | null;
  /** When a kitchen ticket of this order was printed at the till (batch 72). */
  kitchenPrintedAt?: string | null;
  lines: OrderLineSnapshot[];
  payments: PaymentSnapshot[];
  /** Money given back after it closed (batch 81). The rest of the bill never changes. */
  refunds?: RefundSnapshot[];
}

/** One line of a kitchen ticket: how many more (positive) or fewer (negative). */
export interface KitchenChange {
  lineId: string;
  nameAr: string;
  modifiersText: string;
  delta: number;
}

export interface KitchenSend {
  /** The kitchen already had this order, so the ticket lists only the changes. */
  amendment: boolean;
  changes: KitchenChange[];
}

export interface NewOrderInput {
  id?: string;
  number: string;
  type?: OrderType;
  tableId?: string | null;
  customerId?: string | null;
  cashierId?: string | null;
  cashierName?: string;
  shiftRef?: string | null;
  openedAt?: string;
}

export class Order {
  private constructor(
    private state: Omit<OrderSnapshot, 'lines' | 'payments'>,
    private lines: OrderLine[],
    private payments: Payment[],
  ) {}

  static create(input: NewOrderInput): Order {
    return new Order(
      {
        id: input.id ?? newId(),
        number: input.number,
        type: input.type ?? 'dine_in',
        status: 'open',
        tableId: input.tableId ?? null,
        customerId: input.customerId ?? null,
        discountMinor: ZERO,
        openedAt: input.openedAt ?? new Date().toISOString(),
        sentAt: null,
        closedAt: null,
        cashierId: input.cashierId ?? null,
        cashierName: input.cashierName ?? '',
        shiftRef: input.shiftRef ?? null,
        voidReason: '',
        correctsId: null,
      },
      [],
      [],
    );
  }

  static fromSnapshot(snapshot: OrderSnapshot): Order {
    const { lines, payments, ...rest } = snapshot;
    // Lines saved before the kitchen quantity was tracked: an order that had
    // been sent was sent whole, so the kitchen has every live line as it is.
    const sentBefore = rest.sentAt !== null;
    const withKitchen = lines.map((line) =>
      line.kitchenQty === undefined
        ? { ...line, kitchenQty: sentBefore && !line.isVoid ? line.qty : 0 }
        : line,
    );
    return new Order(
      { ...rest },
      withKitchen.map(OrderLine.fromSnapshot),
      payments.map(Payment.fromSnapshot),
    );
  }

  // --- identity and state ---------------------------------------------------

  get id(): string {
    return this.state.id;
  }

  get status(): OrderStatus {
    return this.state.status;
  }

  get correctsId(): string | null {
    return this.state.correctsId;
  }

  get type(): OrderType {
    return this.state.type;
  }

  canBeModified(): boolean {
    return !TERMINAL_STATUSES.includes(this.state.status);
  }

  private assertMutable(): void {
    assert(
      this.canBeModified(),
      'order_immutable',
      `Order ${this.state.number} is ${this.state.status} and cannot change. A correction is a new order.`,
    );
  }

  private findLine(lineId: string): OrderLine {
    const line = this.lines.find((candidate) => candidate.id === lineId);
    assert(line, 'line_not_found', `No line ${lineId} on order ${this.state.number}.`);
    return line;
  }

  // --- building the bill ----------------------------------------------------

  addLine(input: NewLineInput): OrderLine {
    this.assertMutable();
    const line = OrderLine.create(input);
    this.lines.push(line);
    return line;
  }

  changeQty(lineId: string, qty: number): void {
    this.assertMutable();
    this.findLine(lineId).changeQty(qty);
  }

  /**
   * Remove a line outright, only while the kitchen has never seen it. A line
   * the kitchen was sent is voided (kept as an audit record), never deleted.
   * A line added after the send has not reached the kitchen and can still go.
   */
  removeLine(lineId: string): void {
    this.assertMutable();
    const line = this.findLine(lineId);
    assert(
      line.kitchenQty === 0,
      'line_sent_must_void',
      'The kitchen has this line; void the line with a reason instead of removing it.',
    );
    this.lines = this.lines.filter((candidate) => candidate.id !== lineId);
  }

  /** Is this line on a ticket the kitchen already has? */
  lineSentToKitchen(lineId: string): boolean {
    return this.findLine(lineId).kitchenQty > 0;
  }

  voidLine(lineId: string, reason: string): void {
    this.assertMutable();
    this.findLine(lineId).void(reason);
  }

  /**
   * A cook's note on one line ("بدون شطة"). Editable until the kitchen has the
   * ticket: after that the printed ticket and the bill would disagree.
   */
  noteLine(lineId: string, note: string): void {
    this.assertMutable();
    assert(
      !this.lineSentToKitchen(lineId),
      'line_note_after_send',
      'The kitchen already has this line; a new note would not reach it.',
    );
    const text = note.trim();
    assert(text.length <= MAX_NOTE_LENGTH, 'line_note_too_long', `A note is at most ${MAX_NOTE_LENGTH} characters.`);
    this.findLine(lineId).setModifiers(text);
  }

  /** Dine-in, takeaway or delivery — changeable until the bill is closed. */
  setType(type: OrderType): void {
    this.assertMutable();
    this.state.type = type;
    if (type !== 'delivery') this.state.deliveryFeeMinor = ZERO;
    if (type !== 'dine_in') this.state.tableName = '';
  }

  /** Empty for none. A bill can move to another table while it is open. */
  get tableName(): string {
    return this.state.tableName ?? '';
  }

  setTable(name: string): void {
    this.assertMutable();
    assert(name === '' || this.state.type === 'dine_in', 'table_dine_in_only', 'Only an order eaten in has a table.');
    this.state.tableName = name;
  }

  /**
   * Bind this order to the shift whose drawer its money lands in.
   *
   * The shift is stamped when the order is *created*, which is a moment too
   * early: a till still loading has no shift yet, so the first order of the day
   * could be written with none at all — and an order with no shift can never be
   * counted into any drawer. Its cash simply disappears from the close.
   *
   * Closing is when the money actually arrives, so that is when the binding has
   * to be right.
   */
  attachToShift(shiftId: string): void {
    this.assertMutable();
    this.state.shiftRef = shiftId;
  }

  applyDiscount(amountMinor: Money): void {
    this.assertMutable();
    assert(amountMinor >= 0n, 'invalid_discount', 'A discount may not be negative.');
    assert(
      amountMinor <= this.subtotal(),
      'discount_exceeds_subtotal',
      'A discount cannot be larger than the bill it discounts.',
    );
    this.state.discountMinor = amountMinor;
  }

  /** What the delivery costs the customer. A delivery only, and outside the discount. */
  setDeliveryFee(amountMinor: Money): void {
    this.assertMutable();
    assert(
      amountMinor >= 0n && (amountMinor === 0n || this.state.type === 'delivery'),
      'invalid_delivery_fee',
      'Only a delivery carries a fee, and it may not be negative.',
    );
    this.state.deliveryFeeMinor = amountMinor;
  }

  deliveryFee(): Money {
    return this.state.deliveryFeeMinor ?? ZERO;
  }

  addPayment(input: NewPaymentInput): Payment {
    this.assertMutable();
    const payment = Payment.create(input);
    this.payments.push(payment);
    return payment;
  }

  /**
   * Take a payment off an open bill: the wrong method, the wrong amount. Until
   * the bill closes the record can still be corrected, and the corrected one
   * is the honest one. A closed bill is history, as everywhere else.
   */
  removePayment(paymentId: string): void {
    this.assertMutable();
    assert(
      this.payments.some((payment) => payment.id === paymentId),
      'payment_not_found',
      `No payment ${paymentId} on order ${this.state.number}.`,
    );
    this.payments = this.payments.filter((payment) => payment.id !== paymentId);
  }

  // --- money ----------------------------------------------------------------

  subtotal(): Money {
    return sumMoney(this.lines.map((line) => line.lineTotal()));
  }

  total(): Money {
    return maxMoney(this.subtotal() - this.state.discountMinor, ZERO) + this.deliveryFee();
  }

  amountPaid(): Money {
    return sumMoney(this.payments.map((payment) => payment.amountMinor));
  }

  amountDue(): Money {
    return maxMoney(this.total() - this.amountPaid(), ZERO);
  }

  /** What goes back to the customer — over-tender across all payments. */
  changeDue(): Money {
    return sumMoney(this.payments.map((payment) => payment.changeMinor));
  }

  /** What this order put in the drawer. Credit contributes nothing. */
  /**
   * What this order took, split by how it was paid.
   *
   * The drawer only ever holds the cash row; the rest is here because a shift
   * cannot be closed honestly without it. A cashier looking at a shortfall has
   * to be able to see that the money went to the bank or is owed on credit,
   * rather than being asked to explain a hole that was never a hole.
   */
  paymentTotals(): Record<PaymentMethod, Money> {
    const totals: Record<PaymentMethod, Money> = { cash: 0n, bank: 0n, wallet: 0n, credit: 0n };
    for (const payment of this.payments) {
      totals[payment.method] += payment.amountMinor;
    }
    return totals;
  }

  cashTakenMinor(): Money {
    return sumMoney(
      this.payments.filter((payment) => payment.countsTowardExpectedCash()).map((p) => p.amountMinor),
    );
  }

  itemCount(): number {
    return this.lines.filter((line) => line.isLive).reduce((sum, line) => sum + line.qty, 0);
  }

  // --- lifecycle ------------------------------------------------------------

  park(): void {
    this.assertMutable();
    this.state.status = 'parked';
  }

  resume(): void {
    assert(this.state.status === 'parked', 'order_immutable', 'Only a parked order can be resumed.');
    this.state.status = 'open';
  }

  /** What the kitchen has not been told yet, line by line. */
  kitchenChanges(): KitchenChange[] {
    return this.lines
      .filter((line) => line.kitchenDelta() !== 0)
      .map((line) => ({
        lineId: line.id,
        nameAr: line.nameAr,
        modifiersText: line.modifiersText,
        delta: line.kitchenDelta(),
      }));
  }

  /**
   * Hand the kitchen what it does not have yet. The first send is the whole
   * order. A later one carries only the changes, and a send with nothing new
   * is refused: each tap used to print the full ticket again, and the kitchen
   * cooks what it is handed. The ticket's age runs from the first send.
   */
  send(at: string = new Date().toISOString()): KitchenSend {
    this.assertMutable();
    assert(this.lines.some((line) => line.isLive), 'empty_order', 'There is nothing to send.');
    const changes = this.kitchenChanges();
    assert(changes.length > 0, 'nothing_to_send', 'The kitchen already has everything on this order.');
    const amendment = this.state.sentAt !== null;
    for (const line of this.lines) line.markSentToKitchen();
    this.state.status = 'sent';
    this.state.sentAt = this.state.sentAt ?? at;
    return { amendment, changes };
  }

  /**
   * A ticket of this order was printed at the till. Not part of the bill, so a
   * closed order takes it too: a bill can be paid before its ticket is printed.
   */
  markKitchenPrinted(at: string = new Date().toISOString()): void {
    this.state.kitchenPrintedAt = at;
  }

  canClose(): boolean {
    return this.canBeModified() && this.amountDue() === ZERO && this.lines.some((l) => l.isLive);
  }

  close(at: string = new Date().toISOString()): void {
    this.assertMutable();
    assert(this.lines.some((line) => line.isLive), 'empty_order', 'An empty order cannot be closed.');
    assert(
      this.amountDue() === ZERO,
      'amount_due',
      'An order cannot close while an amount is still due.',
    );
    this.state.status = 'closed';
    this.state.closedAt = at;
  }

  void(reason: string, at: string = new Date().toISOString()): void {
    assert(
      this.state.status !== 'closed',
      'order_immutable',
      'A closed order is history; reverse it with a new order rather than voiding it.',
    );
    this.assertMutable();
    // Money on a voided bill is money the drawer holds and no sale explains.
    assert(
      this.payments.length === 0,
      'order_has_payments',
      'Take the payments off this bill before cancelling it.',
    );
    this.state.status = 'void';
    this.state.voidReason = reason;
    this.state.closedAt = at;
  }

  /** The change still to hand over: not what earlier people were given as they paid. */
  changeToHand(): Money {
    return sumMoney(this.payments.filter((payment) => !payment.changeGiven).map((payment) => payment.changeMinor));
  }

  // --- several people paying one bill (batch 83) -------------------------------

  /** How many of a line have been paid for by name. */
  paidQty(lineId: string): number {
    return this.payments.flatMap((payment) => payment.covers).reduce((sum, line) => (line.lineId === lineId ? sum + line.qty : sum), 0);
  }

  /** What someone owes for their dishes: their share of the discount off, and never more than is left. */
  shareValue(lines: ReturnedLine[]): Money {
    if (lines.length === 0) return ZERO;
    const coming = (lineId: string) => lines.reduce((sum, line) => (line.lineId === lineId ? sum + line.qty : sum), 0);
    const live = this.lines.filter((line) => line.isLive);
    const due = this.amountDue();
    // Whoever takes the last dishes pays what is left: the rounding and any delivery fee.
    if (live.every((line) => this.paidQty(line.id) + coming(line.id) >= line.qty)) return due;
    const value = this.priceOf(live, coming);
    return value < due ? value : due;
  }

  /** What one pays when those still to pay divide the rest; rounded up, so the last pays less. */
  evenShare(people: number): Money {
    const count = BigInt(people);
    return (this.amountDue() + count - 1n) / count;
  }

  /** Dishes at what the customer pays for them, the bill's discount spread over all. */
  private priceOf(live: OrderLine[], count: (lineId: string) => number): Money {
    if (this.subtotal() === ZERO) return ZERO;
    const value = sumMoney(live.map((line) => line.unitPriceMinor * BigInt(count(line.id))));
    return (value * (this.total() - this.deliveryFee())) / this.subtotal();
  }

  // --- giving money back (batch 81) -------------------------------------------

  private get refunds(): RefundSnapshot[] {
    return this.state.refunds ?? [];
  }

  refundedMinor(): Money {
    return sumMoney(this.refunds.map((refund) => refund.amountMinor));
  }

  returnedQty(lineId: string): number {
    return this.refunds.flatMap((refund) => refund.lines).reduce((sum, line) => (line.lineId === lineId ? sum + line.qty : sum), 0);
  }

  /** What is left to give back: of the money taken, and of the debt. */
  refundable(): { paid: Money; credit: Money } {
    const left = (credit: boolean) =>
      sumMoney(this.payments.filter((row) => (row.method === 'credit') === credit).map((row) => row.amountMinor)) -
      sumMoney(this.refunds.filter((row) => (row.method === 'credit') === credit).map((row) => row.amountMinor));
    return { paid: left(false), credit: left(true) };
  }

  /** What dishes cost the customer, their share of the discount taken off. */
  refundValue(lines: ReturnedLine[]): Money {
    if (lines.length === 0) return ZERO;
    const food = this.total() - this.deliveryFee();
    const coming = (lineId: string) => lines.reduce((sum, line) => (line.lineId === lineId ? sum + line.qty : sum), 0);
    const live = this.lines.filter((line) => line.isLive);
    // The last of the food takes what is left, so rounding loses nothing.
    if (live.every((line) => this.returnedQty(line.id) + coming(line.id) >= line.qty)) return maxMoney(food - this.refundedMinor(), ZERO);
    return this.priceOf(live, coming);
  }

  refund(input: NewRefund): RefundSnapshot {
    assert(this.state.status === 'closed', 'order_not_closed', 'Only a closed bill is refunded.');
    assert(input.amountMinor > 0n, 'payment_invalid', 'A refund must be for a positive amount.');
    const reason = input.reason.trim();
    assert(reason !== '', 'refund_reason_required', 'A refund must say why.');
    const credit = input.method === 'credit';
    const reference = (input.reference ?? '').trim();
    assert(credit || input.method === 'cash' || reference !== '', 'payment_reference_required', 'Money sent by transfer must carry a reference.');
    const room = this.refundable();
    assert(input.amountMinor <= (credit ? room.credit : room.paid), 'refund_exceeds', 'That is more than is left of what was paid.');
    const lines = input.lines.map((row) => {
      const line = this.findLine(row.lineId);
      assert(row.qty > 0 && this.returnedQty(line.id) + row.qty <= line.qty, 'refund_exceeds', 'More came back than was sold.');
      return { lineId: line.id, nameAr: line.nameAr, qty: row.qty };
    });
    const refund: RefundSnapshot = {
      id: input.id ?? newId(),
      amountMinor: input.amountMinor,
      method: input.method,
      reference,
      customerId: credit ? (this.payments.find((row) => row.method === 'credit')?.toSnapshot().customerId ?? null) : null,
      reason,
      lines,
      byName: input.byName,
      shiftRef: input.shiftRef ?? null,
      ...(input.approved ? { approved: true } : {}),
      takenAt: input.takenAt ?? new Date().toISOString(),
    };
    this.state.refunds = [...this.refunds, refund];
    return refund;
  }

  /**
   * A reversing correction of a closed order: a brand-new order that points back
   * at the original. The original is never touched — this is how the system
   * corrects history without editing it.
   */
  static reverse(original: Order, input: { id?: string; number: string }): Order {
    assert(
      original.status === 'closed',
      'order_immutable',
      'Only a closed order is corrected by reversal.',
    );
    const reversal = new Order(
      {
        ...original.state,
        id: input.id ?? newId(),
        number: input.number,
        status: 'open',
        sentAt: null,
        kitchenPrintedAt: null,
        closedAt: null,
        voidReason: '',
        refunds: undefined,
        correctsId: original.id,
      },
      original.lines.map((line) => OrderLine.fromSnapshot(line.toSnapshot())),
      [],
    );
    return reversal;
  }

  toSnapshot(): OrderSnapshot {
    return {
      ...this.state,
      lines: this.lines.map((line) => line.toSnapshot()),
      payments: this.payments.map((payment) => payment.toSnapshot()),
    };
  }
}

export { DomainError, WORKING_STATUSES };
