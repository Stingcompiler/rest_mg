'use client';

/**
 * Who is taking this order out (batch 76). Asked as it leaves: the cash that
 * comes back is that driver's to hand over.
 */
import { useRef, useState } from 'react';

import { Button, TextField } from '@/components';
import { useI18n } from '@/i18n';
import { useModalDialog } from '@/lib/useModalDialog';
import { useDrivers } from './hooks';

export function DriverDialog({
  number,
  pending,
  error,
  onConfirm,
  onClose,
}: {
  number: string;
  pending: boolean;
  error: string | null;
  onConfirm(name: string): void;
  onClose(): void;
}) {
  const i18n = useI18n();
  const panel = useRef<HTMLFormElement>(null);
  useModalDialog(panel, onClose);
  const names = useDrivers().data?.names ?? [];
  const [name, setName] = useState('');
  const ready = name.trim() !== '' && !pending;

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center" dir={i18n.dir}>
      <button type="button" tabIndex={-1} aria-label={i18n.t('common.back')} onClick={onClose} className="absolute inset-0 bg-black/50" />
      <form
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={i18n.t('deliveries.driver.title', { number })}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (ready) onConfirm(name.trim());
        }}
        className="relative flex w-full max-w-md flex-col gap-14 rounded-t-xl border border-line bg-surface p-18 sm:rounded-xl"
      >
        <h2 className="text-ar-lg font-semibold">{i18n.t('deliveries.driver.title', { number })}</h2>
        {names.length > 0 ? (
          <div className="flex flex-wrap gap-8">
            {names.map((known) => (
              <button
                key={known}
                type="button"
                aria-pressed={name === known}
                onClick={() => setName(known)}
                className={
                  name === known
                    ? 'min-h-control-md rounded-md border border-accent bg-accent-tint px-14 text-ar-base text-accent'
                    : 'min-h-control-md rounded-md border border-line px-14 text-ar-base text-text hover:bg-surface-2'
                }
              >
                {known}
              </button>
            ))}
          </div>
        ) : null}
        <TextField label={i18n.t('deliveries.driver.name')} maxLength={80} value={name} onChange={(event) => setName(event.target.value)} />
        {error ? <span role="alert" className="text-ar-sm text-danger">{error}</span> : null}
        <div className="grid grid-cols-[1.4fr_1fr] gap-10">
          <Button type="submit" variant="primary" disabled={!ready}>{i18n.t('deliveries.advance.out_for_delivery')}</Button>
          <Button variant="secondary" onClick={onClose} disabled={pending}>{i18n.t('common.back')}</Button>
        </div>
      </form>
    </div>
  );
}

/** The cash still in each driver's pocket: taken out, and not yet at the till. */
export function DriverCash() {
  const i18n = useI18n();
  const drivers = useDrivers().data?.drivers ?? [];
  if (drivers.length === 0) return null;
  return (
    <section className="flex flex-col gap-4 border-b border-line pb-14">
      <h2 className="text-ar-md font-medium">{i18n.t('deliveries.driver.cash')}</h2>
      <span className="text-ar-sm text-text-muted">{i18n.t('deliveries.driver.cashHint')}</span>
      <ul className="flex flex-wrap gap-x-32 gap-y-8 pt-6">
        {drivers.map((driver) => (
          <li key={driver.name} className="flex items-baseline gap-8">
            <span className="text-ar-base font-medium">{driver.name}</span>
            <span className="numeric text-num-base font-semibold">{i18n.money(BigInt(driver.cash_minor))}</span>
            <span className="text-ar-sm text-text-muted">{i18n.plural('manager.money.ordersCount', driver.order_count)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
