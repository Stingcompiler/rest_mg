'use client';

/**
 * Payment. Method cards + quick cash + keypad on the start side; the running
 * bill on the end side. Split payments accumulate toward the total; the close is
 * disabled until the balance is covered, exactly as the design draws it.
 *
 * Cash is one tap. Credit asks who owes it. Bank and wallet ask for the
 * transaction reference on the customer's confirmation — the till used to make
 * one up from the clock, so a recorded transfer could never be matched to a real
 * one (review finding F08). Recording stays manual: nothing here checks with a
 * bank, and the dialog says so.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AlertCircle, ArrowRight, Banknote, CheckCircle2, Landmark, Printer, Smartphone, Clock3, Trash2 } from 'lucide-react';

import {
  AmountRow,
  Badge,
  TextField,
  Button,
  CalloutPanel,
  IconButton,
  Keypad,
  Numeric,
  PaymentMethodCard,
  ProgressBar,
  QuickCashButton,
  StatusChip,
  Toggle,
} from '@/components';
import { useModalDialog } from '@/lib/useModalDialog';
import { AppHeader } from '@/components/layout/layout';
import { Divider } from '@/components/primitives/indicators';
import { customerRepository, orderRepository, type CustomerRecord, type ReferenceUse } from '@/db';
import { formatDate, formatTime, useI18n } from '@/i18n';
import { buildPrintContext, printPaymentToPaper, printReceiptToPaper } from '@/print';
import { DomainError, WALK_IN_CUSTOMER_ID, creditRoom, withinCredit, type PaymentMethod } from '@/domain';
import { setFlash } from '@/lib/flash';
import { usePos } from './PosProvider';
import { MAX_REFERENCE_LENGTH, cleanReference, isUsableReference } from './paymentReference';
import { quickCashOptions } from './quickCash';
import { ShareDialog } from './ShareDialog';
import { payShare, type Share } from './share';
import { useShortcuts, type ShortcutMap } from './useShortcuts';

const METHOD_LABEL_KEY = {
  cash: 'pos.payment.cash',
  bank: 'pos.payment.bank',
  wallet: 'pos.payment.wallet',
  credit: 'pos.payment.credit',
} as const;

export function PaymentScreen() {
  const pos = usePos();
  const i18n = useI18n();
  const router = useRouter();
  // Enter takes this screen's one main action, Escape goes back (batch 64).
  // What Enter does depends on state defined below the early returns, so the
  // screen hands it over in a ref; the hook must be called before them.
  const mainAction = useRef<ShortcutMap['Enter']>(undefined);
  useShortcuts({ Enter: () => mainAction.current?.(), Escape: () => router.push('/pos') });
  const [entered, setEntered] = useState('');
  // What just happened, shown to the cashier. A payment that is refused by a
  // domain rule used to fail silently into the console; a payment that worked
  // gave no acknowledgement either.
  const [feedback, setFeedback] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  // Choosing who owes a credit sale. The names come from IndexedDB, filled by
  // the same pull that brings the menu, so this works with the line down.
  const [pickingCustomer, setPickingCustomer] = useState(false);
  const [customers, setCustomers] = useState<CustomerRecord[]>([]);
  // A transfer or wallet payment waiting for its reference.
  const [referenceFor, setReferenceFor] = useState<'bank' | 'wallet' | null>(null);
  // One person's part of the bill, being paid now (batch 83).
  const [share, setShare] = useState<Share | null>(null);
  const [sharing, setSharing] = useState(false);
  const [people, setPeople] = useState(2);
  const [closing, setClosing] = useState(false);
  // The bill is closed and change is owed: the screen says so, large, until
  // the cashier has handed it over. Closing used to jump straight to a new
  // order, with the change in small grey text on the screen just left.
  const [changeOwed, setChangeOwed] = useState<{ number: string; change: bigint } | null>(null);

  useEffect(() => {
    void customerRepository.list().then(setCustomers).catch(() => setCustomers([]));
  }, []);

  // «تقسيم» on the order screen lands here with the question already open.
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get('split')) setSharing(true);
  }, []);

  const order = pos.activeOrder;

  // Arriving from the deliveries screen to collect a website order: open that
  // bill. Read once the till has loaded its open bills from storage.
  const { ready, cart, resumeOrder } = pos;
  useEffect(() => {
    if (!ready || typeof window === 'undefined') return;
    const wanted = new URLSearchParams(window.location.search).get('order');
    if (wanted && cart.active()?.id !== wanted && cart.list().some((bill) => bill.id === wanted)) {
      resumeOrder(wanted);
    }
  }, [ready, cart, resumeOrder]);

  // The face of each key follows the numerals setting; the value behind it is
  // always the western digit the maths uses. The keypad used to hardcode
  // Arabic-Indic glyphs, so switching to western numerals left it unchanged.
  const keys = useMemo(
    () =>
      ['7', '8', '9', '4', '5', '6', '1', '2', '3', '0', '000', 'back'].map((value) => ({
        label:
          value === 'back' ? '⌫' : value === '000' ? `${i18n.int(0)}${i18n.int(0)}${i18n.int(0)}` : i18n.int(Number(value)),
        value,
        ariaLabel: value === 'back' ? i18n.t('pos.payment.deleteDigit') : undefined,
      })),
    [i18n],
  );

  // No key does anything on the change-due screen or with no bill.
  mainAction.current = undefined;
  if (changeOwed) {
    return (
      <ChangeDueScreen
        number={changeOwed.number}
        change={changeOwed.change}
        onDone={() => router.push('/pos')}
      />
    );
  }

  if (!order) {
    return (
      <div className="flex h-dvh items-center justify-center bg-bg text-text">
        <span className="text-ar-lg text-text-muted">{i18n.t('pos.orders.empty')}</span>
      </div>
    );
  }

  const enteredMinor = BigInt(entered || '0');
  const due = order.amountDue();
  const total = order.total();
  const paid = order.amountPaid();
  const paidPercent = total > 0n ? Number((paid * 100n) / total) : 100;
  const payments = order.toSnapshot().payments;
  // What is being paid now: one person's share, or all that is left.
  const owed = share && share.amountMinor < due ? share.amountMinor : due;
  // What a method tap charges right now: the typed amount, capped at what is
  // owed, or the whole of it when nothing has been typed.
  const chargeAmount = enteredMinor > 0n ? (enteredMinor > owed ? owed : enteredMinor) : owed;
  // One person's change goes back as they pay, while others still owe.
  const givenNow = (amount: bigint, tendered: bigint) => share !== null && tendered > amount && due > amount;
  const payNotice = (method: PaymentMethod, amount: bigint, change: bigint) => {
    const left = order.amountDue();
    if (left <= 0n) return i18n.t('pos.payment.settled');
    if (change > 0n) return i18n.t('pos.share.giveChange', { change: i18n.money(change), left: i18n.money(left) });
    return i18n.t('pos.payment.added', { method: i18n.t(METHOD_LABEL_KEY[method]), amount: i18n.money(amount) });
  };
  // Count a payment against the share; the dishes go with the one that completes it.
  const settleShare = (amount: bigint) => {
    const { covers, left } = payShare(share, amount);
    return {
      covers,
      done: () => {
        setShare(left);
        if (share && !left) setPeople((count) => Math.max(count - 1, 1));
      },
    };
  };

  const press = (value: string) => {
    if (value === 'back') setEntered((current) => current.slice(0, -1));
    else setEntered((current) => (current + value).replace(/^0+(?=\d)/, ''));
  };

  // A note handed over, taken in one tap as cash (batch 31). The quick-cash
  // buttons used to set an amount and wait for a second tap on «نقدًا», which
  // sits above them on the screen; the order of the taps was the reverse of
  // the order on the screen.
  const payCash = (tendered: bigint) => {
    if (due <= 0n) {
      setFeedback({ tone: 'ok', text: i18n.t('pos.payment.settledAlready') });
      return;
    }
    const amount = tendered > owed ? owed : tendered;
    const { covers, done } = settleShare(amount);
    try {
      pos.addPayment({ method: 'cash', amountMinor: amount, tenderedMinor: tendered, covers, changeGiven: givenNow(amount, tendered) });
      done();
      setEntered('');
      setFeedback({ tone: 'ok', text: payNotice('cash', amount, tendered - amount) });
    } catch (error) {
      setFeedback({ tone: 'error', text: describe(error) });
    }
  };

  // A domain rule violation carries a stable code; the catalogue turns it into a
  // sentence in the cashier's language. Anything else is reported generically
  // rather than swallowed.
  const describe = (error: unknown): string => {
    const code = error instanceof DomainError ? `error.${error.code}` : 'error.unknown';
    return i18n.t(code as Parameters<typeof i18n.t>[0]);
  };

  // Credit is money owed, so it has to be owed *by someone*. Tapping it opens
  // the picker rather than booking the debt to nobody in particular; the actual
  // payment is recorded once a name is chosen.
  const pay = (method: PaymentMethod) => {
    if (method === 'credit' && due > 0n) {
      setPickingCustomer(true);
      return;
    }
    if ((method === 'bank' || method === 'wallet') && due > 0n) {
      setReferenceFor(method);
      return;
    }
    payWith(method);
  };

  const payWith = (method: PaymentMethod, customerId: string = WALK_IN_CUSTOMER_ID, reference = '', unconfirmed = false) => {
    if (due <= 0n) {
      // Nothing left to take. Saying "invalid amount" here was technically true
      // and completely unhelpful — the bill is simply already paid.
      setFeedback({ tone: 'ok', text: i18n.t('pos.payment.settledAlready') });
      return;
    }
    const amount = chargeAmount;
    if (amount <= 0n) {
      setFeedback({ tone: 'error', text: i18n.t('error.payment_invalid') });
      return;
    }
    const { covers, done } = settleShare(amount);
    try {
      if (method === 'cash') {
        const tendered = enteredMinor > 0n ? enteredMinor : owed;
        pos.addPayment({ method, amountMinor: amount, tenderedMinor: tendered, covers, changeGiven: givenNow(amount, tendered) });
      } else if (method === 'credit') {
        // Handled by the picker; see `payCredit`.
        pos.addPayment({ method, amountMinor: amount, customerId, covers });
      } else {
        pos.addPayment({ method, amountMinor: amount, reference: cleanReference(reference), unconfirmed, covers });
      }
      done();
      setEntered('');
      // Read the balance *after* the payment landed, so the message tells the
      // cashier what to do next rather than what was true a moment ago.
      setFeedback({ tone: 'ok', text: payNotice(method, amount, method === 'cash' && enteredMinor > amount ? enteredMinor - amount : 0n) });
    } catch (error) {
      setFeedback({ tone: 'error', text: describe(error) });
    }
  };

  // Paper in the customer's hand, now — without waiting for the bill to close
  // and without leaving the screen. Closing already queues a thermal receipt;
  // this is the copy a browser can actually produce, on demand.
  const printNow = (paymentId?: string) => {
    const context = buildPrintContext(i18n.locale, i18n.numerals);
    const title = `${i18n.t('print.order')} ${order.toSnapshot().number}`;
    // One person's part, or the whole bill.
    const opened = paymentId ? printPaymentToPaper(order, paymentId, context, title) : printReceiptToPaper(order, context, title);
    setFeedback({
      tone: opened ? 'ok' : 'error',
      text: i18n.t(opened ? 'pos.payment.printed' : 'pos.payment.printBlocked'),
    });
  };

  // Whose payment this was, by what they ate.
  const coveredNames = (covers: Share['covers'] = []) =>
    covers
      .map(({ lineId, qty }) => `${order.toSnapshot().lines.find((line) => line.id === lineId)?.nameAr ?? ''} ×${i18n.int(qty)}`)
      .join(i18n.locale === 'ar' ? '، ' : ', ');

  const removePayment = (paymentId: string) => {
    try {
      pos.removePayment(paymentId);
      // The share was worked out with that payment on the bill.
      setShare(null);
      setFeedback({ tone: 'ok', text: i18n.t('pos.payment.removed') });
    } catch (error) {
      setFeedback({ tone: 'error', text: describe(error) });
    }
  };

  const closeBill = async () => {
    if (closing) return;
    setClosing(true);
    const number = order.toSnapshot().number;
    const change = order.changeToHand();
    try {
      await pos.closeActiveOrder();
      if (change > 0n) {
        setChangeOwed({ number, change });
      } else {
        setFlash(i18n.t('pos.payment.closedToast', { number }));
        router.push('/pos');
      }
    } catch (error) {
      setFeedback({ tone: 'error', text: describe(error) });
    } finally {
      setClosing(false);
    }
  };

  // What is still owed is taken as cash; once nothing is owed, the bill closes.
  mainAction.current = () => {
    if (due > 0n) pay('cash');
    else if (!closing) void closeBill();
  };

  return (
    <div className="flex h-dvh flex-col bg-bg text-text" dir={i18n.dir}>
      <AppHeader
        leading={
          <IconButton label={i18n.t('common.cancel')} onClick={() => router.push('/pos')}>
            <ArrowRight size={22} />
          </IconButton>
        }
        title={`${i18n.t('pos.payment.title')} · ${order.toSnapshot().number}`}
        trailing={
          <>
            {/* The real connection, as on every other till screen. This said
                "offline, saved locally" whatever the line was doing. */}
            <StatusChip
              label={i18n.t(pos.online ? 'pos.status.online' : 'pos.status.savedLocally')}
              tone={pos.online ? 'success' : 'warning'}
              dot
            />
            <Numeric className="hidden text-num-base sm:inline">{formatTime(new Date())}</Numeric>
          </>
        }
      />

      {/* On a phone the bill comes first, then the keypad, in one scroll that opens at the top.
          A reversed column opened at its end, with the bill and «إغلاق الفاتورة» above the screen (batch 52). */}
      <div className="flex min-h-0 flex-1 flex-col gap-16 overflow-y-auto p-16 lg:flex-row lg:overflow-visible">
        <div className="flex min-w-0 flex-1 flex-col gap-14">
          {feedback ? (
            <div
              role="status"
              aria-live="polite"
              className={
                feedback.tone === 'ok'
                  ? 'flex items-center gap-8 rounded-lg border border-success bg-success-tint px-14 py-10 text-ar-base text-success'
                  : 'flex items-center gap-8 rounded-lg border border-danger bg-danger-tint px-14 py-10 text-ar-base text-danger'
              }
            >
              {feedback.tone === 'ok' ? <CheckCircle2 size={18} /> : <AlertCircle size={18} />}
              {feedback.text}
            </div>
          ) : null}
          {/* What the next tap will actually charge.
              Without this the keypad swallowed every press in silence, and a
              method tapped with nothing typed took the whole balance with no
              warning — which is also why splitting a bill felt impossible. */}
          <div className="flex items-center justify-between gap-12 rounded-lg border border-line bg-surface px-16 py-12">
            <div className="flex min-w-0 flex-col">
              <span className="text-ar-sm text-text-muted">{i18n.t(share ? 'pos.share.now' : 'pos.payment.amountToCharge')}</span>
              <span className="truncate text-ar-xs text-text-muted">
                {due <= 0n
                  ? i18n.t('pos.payment.settledAlready')
                  : enteredMinor >= owed
                    ? i18n.t('pos.payment.changePreview', { change: i18n.money(enteredMinor - owed) })
                    : enteredMinor > 0n
                      ? i18n.t('pos.payment.partial')
                      : share
                        ? coveredNames(share.covers)
                        : i18n.t('pos.payment.splitHint')}
              </span>
            </div>
            <div className="flex flex-none items-center gap-10">
              <Numeric className={enteredMinor > 0n ? 'text-num-3xl font-semibold text-accent' : 'text-num-3xl font-semibold text-text-muted'}>
                {i18n.money(chargeAmount)}
              </Numeric>
              {enteredMinor > 0n || share ? (
                <Button
                  variant="secondary"
                  onClick={() => {
                    setEntered('');
                    setShare(null);
                  }}
                >
                  {i18n.t('pos.payment.clear')}
                </Button>
              ) : due > 0n ? (
                <Button variant="secondary" onClick={() => setSharing(true)}>
                  {i18n.t('pos.actions.split')}
                </Button>
              ) : null}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-10">
            <PaymentMethodCard label={i18n.t('pos.payment.cash')} tone="accent" icon={<Banknote size={24} />} disabled={due <= 0n} onClick={() => pay('cash')} />
            <PaymentMethodCard label={i18n.t('pos.payment.bank')} icon={<Landmark size={24} />} disabled={due <= 0n} onClick={() => pay('bank')} />
            <PaymentMethodCard label={i18n.t('pos.payment.wallet')} icon={<Smartphone size={24} />} disabled={due <= 0n} onClick={() => pay('wallet')} />
            <PaymentMethodCard label={i18n.t('pos.payment.credit')} hint={i18n.t('pos.payment.creditNote')} tone="credit" icon={<Clock3 size={24} />} disabled={due <= 0n} onClick={() => pay('credit')} />
          </div>
          <div className="flex flex-col gap-6">
            <span className="text-ar-sm text-text-muted">{i18n.t('pos.payment.quickCash')}</span>
            <div className="flex flex-wrap gap-10">
              {/* The notes a customer hands over for this bill: the next round
                  amounts above it. These were fixed at 5,000 to 20,000, all
                  below a typical bill, so a tap made a partial payment. Each
                  takes the cash in one tap (batch 31). */}
              {quickCashOptions(owed).map((amount) => (
                <QuickCashButton
                  key={amount.toString()}
                  label={i18n.money(amount)}
                  onClick={() => payCash(amount)}
                />
              ))}
              <QuickCashButton label={i18n.t('pos.payment.exactCash')} onClick={() => payCash(owed)} />
            </div>
          </div>
          <Keypad keys={keys} onPress={press} />
        </div>

        <aside className="order-first flex w-full flex-none flex-col gap-12 rounded-xl border border-line bg-surface p-18 lg:order-none lg:w-payment-panel">
          <div className="flex items-baseline justify-between">
            <span className="text-ar-base text-text-muted">{i18n.t('pos.cart.total')}</span>
            <Numeric className="text-num-2xl font-semibold">{i18n.money(total)}</Numeric>
          </div>
          <ProgressBar percent={paidPercent} />
          <div className="flex justify-between text-ar-sm text-text-muted">
            <span>{i18n.t('pos.payment.paidPercent', { percent: i18n.int(paidPercent) })}</span>
            <Numeric>{`${i18n.money(paid)} / ${i18n.money(total)}`}</Numeric>
          </div>
          <Divider />
          <span className="text-ar-base text-text-muted">{i18n.t('pos.payment.recorded')}</span>
          <div className="flex min-h-0 flex-1 flex-col gap-8 overflow-y-auto">
            {payments.map((payment) => (
              <div key={payment.id} className="flex items-center gap-6">
                <div className="min-w-0 flex-1">
                  <AmountRow
                    label={i18n.t(METHOD_LABEL_KEY[payment.method])}
                    note={payment.reference || coveredNames(payment.covers) || undefined}
                    amount={i18n.money(payment.amountMinor)}
                    tone={payment.method === 'credit' ? 'credit' : 'neutral'}
                  />
                  {payment.unconfirmed ? <Badge label={i18n.t('pos.payment.unconfirmed')} tone="warning" /> : null}
                </div>
                {/* A payment of the whole bill has the bill's own receipt. */}
                {payment.amountMinor < total ? (
                  <IconButton
                    variant="quiet"
                    label={i18n.t('pos.share.print', {
                      method: i18n.t(METHOD_LABEL_KEY[payment.method]),
                      amount: i18n.money(payment.amountMinor),
                    })}
                    onClick={() => printNow(payment.id)}
                  >
                    <Printer size={18} />
                  </IconButton>
                ) : null}
                {/* The wrong method or amount comes off here. The only way out
                    used to be cancelling the whole bill. */}
                <IconButton
                  variant="quiet"
                  className="text-danger"
                  label={i18n.t('pos.payment.remove', {
                    method: i18n.t(METHOD_LABEL_KEY[payment.method]),
                    amount: i18n.money(payment.amountMinor),
                  })}
                  onClick={() => removePayment(payment.id)}
                >
                  <Trash2 size={18} />
                </IconButton>
              </div>
            ))}
          </div>
          <CalloutPanel title={i18n.t('pos.payment.balance')} tone="neutral">
            {/* Whichever matters now is the big number: what is still owed, or,
                once paid, the change to hand back. Only that one: the panel
                was titled «المتبقي» over a row of the same name, and showed
                «الباقي للعميل ٠» while money was still owed (batch 31). */}
            {due > 0n || order.changeToHand() === 0n ? (
              <div className="flex items-baseline justify-between">
                <span className="text-ar-lg font-semibold">{i18n.t('pos.payment.remaining')}</span>
                <Numeric className={due > 0n ? 'text-num-5xl font-semibold text-warning' : 'text-num-5xl font-semibold text-success'}>
                  {i18n.money(due)}
                </Numeric>
              </div>
            ) : (
              <div className="flex items-baseline justify-between">
                <span className="text-ar-lg font-semibold">{i18n.t('pos.payment.change')}</span>
                <Numeric className="text-num-5xl font-semibold text-success">{i18n.money(order.changeToHand())}</Numeric>
              </div>
            )}
          </CalloutPanel>
          <div className="grid grid-cols-[1fr_1.4fr] gap-10">
            <Button variant="secondary" size="xl" onClick={() => printNow()}>
              <span className="flex items-center justify-center gap-6">
                <Printer size={18} />
                {i18n.t('pos.payment.printReceipt')}
              </span>
            </Button>
            <Button variant="primary" size="xl" disabled={due > 0n || closing} onClick={() => void closeBill()}>
              {i18n.t('pos.payment.closeBill')}
            </Button>
          </div>
        </aside>
      </div>

      {sharing && due > 0n ? (
        <ShareDialog
          order={order}
          people={people}
          onPeople={setPeople}
          onPick={(picked) => {
            setEntered('');
            setShare(picked);
            setSharing(false);
          }}
          onClose={() => setSharing(false)}
        />
      ) : null}

      {referenceFor ? (
        <ReferenceDialog
          method={referenceFor}
          amount={i18n.money(chargeAmount)}
          onConfirm={(reference, unconfirmed) => {
            const method = referenceFor;
            setReferenceFor(null);
            payWith(method, WALK_IN_CUSTOMER_ID, reference, unconfirmed);
          }}
          onCancel={() => setReferenceFor(null)}
        />
      ) : null}

      {pickingCustomer ? (
        <CustomerPicker
          customers={customers}
          amountMinor={chargeAmount}
          // Credit already put on this bill counts too: their balance moves only at close.
          onBill={(id) =>
            payments.reduce((sum, p) => (p.method === 'credit' && p.customerId === id ? sum + p.amountMinor : sum), 0n)
          }
          onPick={(customerId) => {
            setPickingCustomer(false);
            payWith('credit', customerId);
          }}
          onCancel={() => setPickingCustomer(false)}
        />
      ) : null}
    </div>
  );
}

/**
 * Who owes this. Search is a plain filter over what the device already holds —
 * no network, because the till takes credit whether or not there is a line.
 */
/** One customer: what they owe, and whether the limit lets them owe this too (batch 77). */
function CustomerChoice({
  customer,
  amountMinor,
  billMinor,
  onPick,
}: {
  customer: CustomerRecord;
  amountMinor: bigint;
  billMinor: bigint;
  onPick(customerId: string): void;
}) {
  const i18n = useI18n();
  const balance = BigInt(customer.balanceMinor ?? '0') + billMinor;
  const limit = customer.creditLimitMinor == null ? null : BigInt(customer.creditLimitMinor);
  const allowed = withinCredit(amountMinor, balance, limit);
  const room = creditRoom(balance, limit);
  return (
    <button
      type="button"
      disabled={!allowed}
      onClick={() => onPick(customer.id)}
      className="flex min-h-control-xl items-center justify-between gap-12 rounded-lg border border-line bg-surface-2 px-14 py-8 text-start disabled:cursor-not-allowed"
    >
      <span className="flex min-w-0 flex-col">
        <span className={allowed ? 'break-words text-ar-base font-medium' : 'break-words text-ar-base font-medium text-text-muted'}>
          {customer.name}
        </span>
        {customer.phone ? <span className="numeric self-start text-num-sm text-text-muted" dir="ltr">{customer.phone}</span> : null}
      </span>
      <span className="flex flex-none flex-col items-end text-ar-sm">
        {balance > 0n ? <span className="text-credit">{i18n.t('pos.credit.owes', { amount: i18n.money(balance) })}</span> : null}
        {room === null ? null : allowed ? (
          <span className="text-text-muted">{i18n.t('pos.credit.room', { amount: i18n.money(room) })}</span>
        ) : (
          <span className="font-medium text-danger">
            {room === 0n ? i18n.t('pos.credit.noRoom') : i18n.t('pos.credit.over', { amount: i18n.money(room) })}
          </span>
        )}
      </span>
    </button>
  );
}

function CustomerPicker({
  customers,
  amountMinor,
  onBill,
  onPick,
  onCancel,
}: {
  customers: CustomerRecord[];
  amountMinor: bigint;
  onBill(customerId: string): bigint;
  onPick(customerId: string): void;
  onCancel(): void;
}) {
  const i18n = useI18n();
  const [query, setQuery] = useState('');
  // Focus in, Tab kept inside, Escape out (batch 15).
  const panel = useRef<HTMLDivElement>(null);
  useModalDialog(panel, onCancel);
  // The unnamed account can carry a limit as well, or it would be the way round everyone else's.
  const walkIn = customers.find((c) => c.id === WALK_IN_CUSTOMER_ID);
  const walkInAllowed =
    walkIn?.creditLimitMinor == null ||
    withinCredit(amountMinor, BigInt(walkIn.balanceMinor ?? '0') + onBill(walkIn.id), BigInt(walkIn.creditLimitMinor));
  const term = query.trim();
  const shown = term
    ? customers.filter((c) => c.name.includes(term) || c.phone.includes(term))
    : customers;

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center" dir={i18n.dir}>
      <button type="button" tabIndex={-1} aria-label={i18n.t('pos.payment.cancel')} onClick={onCancel} className="absolute inset-0 bg-black/50" />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={i18n.t('pos.payment.pickCustomer')}
        className="relative flex max-h-[85vh] w-full max-w-md flex-col overflow-hidden rounded-t-xl border border-line bg-surface sm:rounded-xl"
      >
        <div className="flex flex-none flex-col gap-10 border-b border-line p-16">
          <div className="flex items-baseline justify-between gap-12">
            <span className="text-ar-lg font-semibold">{i18n.t('pos.payment.pickCustomer')}</span>
            <Numeric className="text-num-lg font-semibold text-credit">{i18n.money(amountMinor)}</Numeric>
          </div>
          <TextField
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={i18n.t('pos.payment.searchCustomer')}
            aria-label={i18n.t('pos.payment.searchCustomer')}
          />
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-12">
          {customers.length === 0 ? (
            <p className="p-12 text-ar-base text-text-muted">{i18n.t('pos.payment.noCustomers')}</p>
          ) : (
            <div className="flex flex-col gap-6">
              {shown.map((customer) => (
                <CustomerChoice key={customer.id} customer={customer} amountMinor={amountMinor} billMinor={onBill(customer.id)} onPick={onPick} />
              ))}
            </div>
          )}
        </div>

        <div className="flex flex-none gap-10 border-t border-line p-14">
          {/* Still possible to take unnamed counter credit — it is sometimes the
              honest answer — but now it is a choice rather than the only path. */}
          <Button variant="secondary" disabled={!walkInAllowed} onClick={() => onPick(WALK_IN_CUSTOMER_ID)}>
            {i18n.t('pos.payment.useWalkIn')}
          </Button>
          <Button variant="secondary" onClick={onCancel}>
            {i18n.t('pos.payment.cancel')}
          </Button>
        </div>
      </div>
    </div>
  );
}

/**
 * The reference of a transfer or wallet payment, typed from the customer's
 * confirmation. Recording is manual — the dialog says so — and something too
 * short to identify a transaction is not accepted. A reference this till has
 * already taken is shown with its bill, and taking it again is a second, separate
 * tap (batch 73): one confirmation shown twice is the commonest trick.
 */
function ReferenceDialog({
  method,
  amount,
  onConfirm,
  onCancel,
}: {
  method: 'bank' | 'wallet';
  amount: string;
  onConfirm(reference: string, unconfirmed: boolean): void;
  onCancel(): void;
}) {
  const i18n = useI18n();
  const [reference, setReference] = useState('');
  const usable = isUsableReference(reference);
  const [arrived, setArrived] = useState(true);
  // The earlier use the cashier has been shown, and for which reference.
  const [seen, setSeen] = useState<{ reference: string; use: ReferenceUse } | null>(null);
  const [checking, setChecking] = useState(false);
  const repeated = seen !== null && seen.reference === cleanReference(reference) ? seen.use : null;

  const submit = async () => {
    if (!usable || checking) return;
    if (!repeated) {
      setChecking(true);
      // A device that cannot read its own history still takes the payment.
      const use = await orderRepository.findReference(reference).catch(() => null);
      setChecking(false);
      if (use) {
        setSeen({ reference: cleanReference(reference), use });
        return;
      }
    }
    onConfirm(reference, !arrived);
  };
  // Focus in, Tab kept inside, Escape out (batch 15).
  const panel = useRef<HTMLFormElement>(null);
  useModalDialog(panel, onCancel);

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center" dir={i18n.dir}>
      <button type="button" tabIndex={-1} aria-label={i18n.t('pos.payment.cancel')} onClick={onCancel} className="absolute inset-0 bg-black/50" />
      <form
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={i18n.t('pos.payment.referenceTitle')}
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
        className="relative flex w-full max-w-md flex-col gap-12 rounded-t-xl border border-line bg-surface p-16 sm:rounded-xl"
      >
        <div className="flex items-baseline justify-between gap-12">
          <span className="text-ar-lg font-semibold">
            {i18n.t('pos.payment.referenceTitle')} · {i18n.t(METHOD_LABEL_KEY[method])}
          </span>
          <Numeric className="text-num-lg font-semibold">{amount}</Numeric>
        </div>
        <TextField
          autoFocus
          dir="ltr"
          maxLength={MAX_REFERENCE_LENGTH}
          value={reference}
          onChange={(event) => setReference(event.target.value)}
          placeholder={i18n.t('pos.payment.referencePlaceholder')}
          aria-label={i18n.t('pos.payment.referenceTitle')}
        />
        <span className="text-ar-sm text-text-muted">{i18n.t('pos.payment.referenceHint')}</span>
        <div className="flex items-center justify-between gap-12">
          <span className="text-ar-base">{i18n.t('pos.payment.arrived')}</span>
          <Toggle checked={arrived} onChange={setArrived} label={i18n.t('pos.payment.arrived')} />
        </div>
        {arrived ? null : <span className="text-ar-sm text-warning">{i18n.t('pos.payment.notArrivedNote')}</span>}
        {repeated ? (
          <div role="alert" className="flex items-start gap-8 rounded-lg border border-danger bg-danger-tint px-14 py-10 text-ar-base text-danger">
            <AlertCircle size={18} className="mt-2 flex-none" />
            <span>
              {i18n.t('pos.payment.referenceRepeated', {
                number: repeated.orderNumber,
                amount: i18n.money(BigInt(repeated.amountMinor)),
                time: `${formatDate(new Date(repeated.takenAt))} ${formatTime(new Date(repeated.takenAt))}`,
              })}
            </span>
          </div>
        ) : null}
        <div className="grid grid-cols-[1.4fr_1fr] gap-10">
          <Button type="submit" variant={repeated ? 'danger' : 'primary'} disabled={!usable || checking}>
            {i18n.t(repeated ? 'pos.payment.referenceAnyway' : 'pos.payment.referenceConfirm')}
          </Button>
          <Button type="button" variant="secondary" onClick={onCancel}>
            {i18n.t('pos.payment.cancel')}
          </Button>
        </div>
      </form>
    </div>
  );
}

/**
 * After a cash bill closes with change owed: the amount to hand back, as the
 * whole screen, until the cashier has done it.
 */
function ChangeDueScreen({ number, change, onDone }: { number: string; change: bigint; onDone(): void }) {
  const i18n = useI18n();
  return (
    <div className="flex h-dvh flex-col items-center justify-center gap-24 bg-bg p-24 text-center text-text" dir={i18n.dir}>
      <CheckCircle2 size={48} className="text-success" />
      <div className="flex flex-col gap-8">
        <span className="text-ar-lg text-text-muted">{i18n.t('pos.payment.closedTitle', { number })}</span>
        <span className="text-ar-2xl font-semibold">{i18n.t('pos.payment.giveChange')}</span>
      </div>
      <div role="status" aria-live="assertive">
        <Numeric className="text-num-6xl font-semibold text-success">{i18n.money(change)}</Numeric>
      </div>
      <Button variant="primary" size="xl" className="min-w-thumb-w" autoFocus onClick={onDone}>
        {i18n.t('pos.payment.nextOrder')}
      </Button>
    </div>
  );
}
