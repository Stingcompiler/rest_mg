/**
 * The domain: pure entities that guard the business rules and know nothing
 * about persistence, printing, the network, or React. Everything else in the
 * app depends inward on this; this depends on nothing outward.
 */
export { DomainError, type DomainErrorCode } from './errors';
export { type Money, ZERO, sumMoney, maxMoney, absMoney } from './money';
export { newId, WALK_IN_CUSTOMER_ID } from './ids';
export {
  type OrderStatus,
  type OrderType,
  type PaymentMethod,
  type ShiftStatus,
  type Role,
  WORKING_STATUSES,
  TERMINAL_STATUSES,
} from './types';

export { OrderLine, type OrderLineSnapshot, type NewLineInput } from './OrderLine';
export { Payment, type PaymentSnapshot, type NewPaymentInput } from './Payment';
export { referenceKey } from './reference';
export { hasOptions, raisedOptions, withChoice, type Choice, type MenuOption, type MenuOptions } from './options';
export type { NewRefund, RefundSnapshot, ReturnedLine } from './refund';
export { creditRoom, withinCredit } from './credit';
export { ROUND_STEPS, raisedPrice } from './pricing';
export { MenuItem, type MenuItemSnapshot } from './MenuItem';
export { Order, type OrderSnapshot, type NewOrderInput, type KitchenChange, type KitchenSend } from './Order';
export { CartSession } from './CartSession';
export { CashCount, type CashCountSnapshot } from './CashCount';
export {
  CASH_OUT_KINDS,
  isCashIn,
  isUndoable,
  needsNote,
  signedAmount,
  type CashMovementKind,
  type CashMovementSnapshot,
  type NewCashMovement,
} from './CashMovement';
export { Shift, type ShiftSnapshot, type NewShiftInput, type ShiftBlockingReason } from './Shift';
export { User, type UserSnapshot, type Action } from './User';
