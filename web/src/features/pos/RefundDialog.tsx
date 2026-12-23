'use client';

/**
 * Giving money back on a closed bill (batch 81): what came back, how much, why.
 * The amount follows the dishes and can be changed, for a late delivery or a part
 * of a price; it never passes what the customer paid.
 */
import { useRef, useState } from 'react';

import { Button, Numeric, QtyStepper, SegmentedControl, TextField } from '@/components';
import { hydrateOrder, type OrderRecord } from '@/db';
import { DomainError, type PaymentMethod } from '@/domain';
import { useI18n } from '@/i18n';
import { digitsOnly } from '@/lib/digits';
import { useModalDialog } from '@/lib/useModalDialog';
import { MAX_REFERENCE_LENGTH } from './paymentReference';
import type { TillRefund } from './refund';
import { needsCode, type RefundRule } from './refundRule';

const REASONS = ['wrong', 'quality', 'changed'] as const;

export function RefundDialog({
  record,
  rule,
  onRefund,
  onClose,
}: {
  record: OrderRecord;
  rule: RefundRule | null;
  onRefund(input: TillRefund): Promise<void>;
  onClose(): void;
}) {
  const i18n = useI18n();
  const panel = useRef<HTMLFormElement>(null);
  useModalDialog(panel, onClose);
  const [order] = useState(() => hydrateOrder(record));
  const room = order.refundable();
  const lines = order.toSnapshot().lines.filter((line) => !line.isVoid && line.qty > order.returnedQty(line.id));
  const methods: PaymentMethod[] = [...(room.paid > 0n ? (['cash', 'bank', 'wallet'] as const) : []), ...(room.credit > 0n ? (['credit'] as const) : [])];

  const [back, setBack] = useState<Record<string, number>>({});
  const [typed, setTyped] = useState<string | null>(null);
  const [method, setMethod] = useState<PaymentMethod>(methods[0] ?? 'cash');
  const [reference, setReference] = useState('');
  const [reason, setReason] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const returned = Object.entries(back).filter(([, qty]) => qty > 0).map(([lineId, qty]) => ({ lineId, qty }));
  const most = method === 'credit' ? room.credit : room.paid;
  const worth = order.refundValue(returned);
  const amount = typed ?? (worth === 0n ? '' : (worth > most ? most : worth).toString());

  const alreadyBack = (record.refunds ?? []).reduce((sum, row) => sum + BigInt(row.amountMinor), 0n);
  const asksCode = needsCode(rule, alreadyBack, BigInt(amount || '0'));

  const count = (lineId: string, qty: number) => {
    setBack((current) => ({ ...current, [lineId]: qty }));
    setTyped(null);
  };

  const submit = async () => {
    if (busy) return;
    setError(null);
    setBusy(true);
    try {
      await onRefund({ amountMinor: BigInt(amount || '0'), method, reference, reason, lines: returned, code });
      onClose();
    } catch (caught) {
      setError(
        caught instanceof DomainError && caught.code === 'refund_exceeds'
          ? i18n.t('pos.refund.most', { amount: i18n.money(most) })
          : i18n.t((caught instanceof DomainError ? `error.${caught.code}` : 'error.unknown') as Parameters<typeof i18n.t>[0]),
      );
      setCode('');
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center" dir={i18n.dir}>
      <button type="button" tabIndex={-1} aria-label={i18n.t('common.cancel')} onClick={onClose} className="absolute inset-0 bg-black/50" />
      <form
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={i18n.t('pos.refund.title')}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
        className="relative flex max-h-[90vh] w-full max-w-lg flex-col gap-14 overflow-y-auto rounded-t-xl border border-line bg-surface p-18 sm:rounded-xl"
      >
        <div className="flex items-baseline justify-between gap-12">
          <h2 className="text-ar-lg font-semibold">{i18n.t('pos.refund.title')}</h2>
          <span dir="ltr"><Numeric className="text-num-base text-text-muted">{record.number}</Numeric></span>
        </div>
        {lines.length > 0 ? (
          <ul className="flex flex-col">
            {lines.map((line) => {
              const left = line.qty - order.returnedQty(line.id);
              const qty = back[line.id] ?? 0;
              return (
                <li key={line.id} className="flex items-center gap-12 border-b border-line py-row">
                  <span className="min-w-0 flex-1 break-words text-ar-base">{line.nameAr}</span>
                  <Numeric className="text-num-sm text-text-muted">{`×${i18n.int(left)}`}</Numeric>
                  <QtyStepper
                    qty={i18n.int(qty)}
                    decrementLabel={i18n.t('pos.refund.less', { name: line.nameAr })}
                    incrementLabel={i18n.t('pos.refund.more', { name: line.nameAr })}
                    onDecrement={() => count(line.id, Math.max(qty - 1, 0))}
                    onIncrement={() => count(line.id, Math.min(qty + 1, left))}
                  />
                </li>
              );
            })}
          </ul>
        ) : null}
        <TextField
          label={i18n.t('pos.refund.amount')}
          inputMode="numeric"
          dir="ltr"
          value={amount}
          onChange={(event) => setTyped(digitsOnly(event.target.value).slice(0, 12))}
        />
        {methods.length > 1 ? (
          <SegmentedControl<PaymentMethod>
            ariaLabel={i18n.t('pos.refund.method')}
            value={method}
            onChange={setMethod}
            options={methods.map((value) => ({ value, label: i18n.t(value === 'credit' ? 'pos.refund.offDebt' : (`pos.payment.${value}` as const)) }))}
          />
        ) : null}
        {method === 'credit' ? <p className="text-ar-sm text-text-muted">{i18n.t('pos.refund.creditNote')}</p> : null}
        {method === 'bank' || method === 'wallet' ? (
          <TextField label={i18n.t('pos.payment.referenceTitle')} dir="ltr" maxLength={MAX_REFERENCE_LENGTH} value={reference} onChange={(event) => setReference(event.target.value)} />
        ) : null}
        <TextField label={i18n.t('pos.refund.reason')} maxLength={200} value={reason} onChange={(event) => setReason(event.target.value)} />
        <div className="flex flex-wrap gap-8">
          {REASONS.map((key) => (
            <Button key={key} variant="secondary" onClick={() => setReason(i18n.t(`pos.refund.why.${key}` as const))}>
              {i18n.t(`pos.refund.why.${key}` as const)}
            </Button>
          ))}
        </div>
        {asksCode ? (
          <div className="flex flex-col gap-4">
            <TextField
              label={i18n.t('pos.refund.code')}
              type="password"
              inputMode="numeric"
              autoComplete="off"
              dir="ltr"
              value={code}
              onChange={(event) => setCode(digitsOnly(event.target.value).slice(0, 12))}
            />
            <p className="text-ar-sm text-text-muted">{i18n.t('pos.refund.codeNote', { amount: i18n.money(rule!.limitMinor) })}</p>
          </div>
        ) : null}
        {error ? <p role="alert" className="text-ar-sm text-danger">{error}</p> : null}
        <div className="grid grid-cols-[1.4fr_1fr] gap-10">
          <Button type="submit" variant="danger" size="lg" disabled={busy || !amount || amount === '0' || !reason.trim() || (asksCode && !code)}>
            {i18n.t('pos.refund.confirm')}
          </Button>
          <Button variant="secondary" size="lg" onClick={onClose}>{i18n.t('common.cancel')}</Button>
        </div>
      </form>
    </div>
  );
}
