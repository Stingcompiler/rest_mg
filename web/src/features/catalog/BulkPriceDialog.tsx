'use client';

/**
 * Raising a category's prices: the percentage, the note to round to, and every
 * new price before anything changes (batch 75). Used by the till's menu screen
 * and the online catalogue, so both round alike.
 */
import { useRef, useState } from 'react';

import { Button, Numeric, TextField } from '@/components';
import { ROUND_STEPS, raisedPrice } from '@/domain';
import { useI18n } from '@/i18n';
import { digitsOnly } from '@/lib/digits';
import { useModalDialog } from '@/lib/useModalDialog';

const PERCENTS = [5, 10, 15, 20, 30];
const MAX_PERCENT = 500;

export interface PricedItem {
  id: string;
  name: string;
  priceMinor: bigint;
}

export function BulkPriceDialog({
  category,
  items,
  pending,
  error,
  onApply,
  onClose,
}: {
  category: string;
  items: PricedItem[];
  pending: boolean;
  error?: string | null;
  onApply(percent: number, step: bigint, changed: number): void;
  onClose(): void;
}) {
  const i18n = useI18n();
  const panel = useRef<HTMLFormElement>(null);
  useModalDialog(panel, onClose);
  const [raw, setRaw] = useState('15');
  const [step, setStep] = useState<bigint>(500n);
  const percent = Math.min(Number(raw || '0'), MAX_PERCENT);
  const rows = items.map((item) => ({ ...item, next: raisedPrice(item.priceMinor, percent, step) }));
  const changed = rows.filter((row) => row.next !== row.priceMinor).length;

  const chip = (selected: boolean) =>
    selected
      ? 'flex min-h-control-md items-center rounded-md border-strong border-accent px-12 text-ar-base font-semibold text-accent'
      : 'flex min-h-control-md items-center rounded-md border border-line bg-surface-2 px-12 text-ar-base text-text';

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center" dir={i18n.dir}>
      <button type="button" tabIndex={-1} aria-label={i18n.t('common.cancel')} onClick={onClose} className="absolute inset-0 bg-black/50" />
      <form
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={i18n.t('pricing.title', { category })}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (changed > 0 && !pending) onApply(percent, step, changed);
        }}
        className="relative flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-t-xl border border-line bg-surface sm:rounded-xl"
      >
        <div className="flex flex-none flex-col gap-12 border-b border-line p-16">
          <h2 className="text-ar-lg font-semibold">{i18n.t('pricing.title', { category })}</h2>
          <div className="flex flex-wrap items-end gap-8">
            {PERCENTS.map((value) => (
              <button key={value} type="button" dir="ltr" aria-pressed={percent === value} onClick={() => setRaw(String(value))} className={chip(percent === value)}>
                <Numeric>{`+${i18n.int(value)}%`}</Numeric>
              </button>
            ))}
            <TextField
              aria-label={i18n.t('pricing.percent')}
              size={5}
              inputMode="numeric"
              dir="ltr"
              value={raw}
              onChange={(event) => setRaw(digitsOnly(event.target.value).slice(0, 3))}
            />
            <span aria-hidden className="self-center text-ar-base text-text-muted">٪</span>
          </div>
          <div className="flex flex-wrap items-center gap-8">
            <span className="text-ar-sm text-text-muted">{i18n.t('pricing.roundTo')}</span>
            {ROUND_STEPS.map((value) => (
              <button key={value.toString()} type="button" aria-pressed={step === value} onClick={() => setStep(value)} className={chip(step === value)}>
                {value === 1n ? i18n.t('pricing.noRounding') : <Numeric>{i18n.money(value)}</Numeric>}
              </button>
            ))}
          </div>
        </div>

        <ul className="min-h-0 flex-1 overflow-y-auto px-16">
          {rows.map((row) => (
            <li key={row.id} className="flex items-baseline gap-12 border-b border-line py-row">
              <span className="min-w-0 flex-1 break-words text-ar-base">{row.name}</span>
              {row.next === row.priceMinor ? (
                <span className="whitespace-nowrap text-ar-sm text-text-muted">
                  <Numeric>{i18n.money(row.priceMinor)}</Numeric> · {i18n.t('pricing.unchanged')}
                </span>
              ) : (
                <>
                  <Numeric className="whitespace-nowrap text-num-sm text-text-muted line-through">{i18n.money(row.priceMinor)}</Numeric>
                  <Numeric className="whitespace-nowrap text-num-md font-semibold">{i18n.money(row.next)}</Numeric>
                </>
              )}
            </li>
          ))}
        </ul>

        <div className="flex flex-none flex-col gap-10 border-t border-line p-16">
          <span className="text-ar-sm text-text-muted">{i18n.t('pricing.note')}</span>
          {error ? <span role="alert" className="text-ar-sm text-danger">{error}</span> : null}
          <div className="grid grid-cols-[1.4fr_1fr] gap-10">
            <Button type="submit" variant="primary" disabled={changed === 0 || pending}>{i18n.plural('pricing.apply', changed)}</Button>
            <Button variant="secondary" onClick={onClose} disabled={pending}>{i18n.t('common.cancel')}</Button>
          </div>
        </div>
      </form>
    </div>
  );
}
