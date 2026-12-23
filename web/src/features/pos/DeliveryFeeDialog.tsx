'use client';

/**
 * What the delivery costs: tap the area, or type an amount for one that is not
 * listed (batch 76). The areas come with the menu, so this works offline.
 */
import { useRef, useState } from 'react';

import { Button, Numeric, TextField } from '@/components';
import { useI18n } from '@/i18n';
import { digitsOnly } from '@/lib/digits';
import { useModalDialog } from '@/lib/useModalDialog';
import type { DeliveryArea } from '@/sync';

export function DeliveryFeeDialog({
  areas,
  currentMinor,
  onApply,
  onClose,
}: {
  areas: DeliveryArea[];
  currentMinor: bigint;
  onApply(amountMinor: bigint): void;
  onClose(): void;
}) {
  const i18n = useI18n();
  const panel = useRef<HTMLFormElement>(null);
  useModalDialog(panel, onClose);
  const [raw, setRaw] = useState(currentMinor > 0n ? currentMinor.toString() : '');
  const apply = (amountMinor: bigint) => {
    onApply(amountMinor);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center" dir={i18n.dir}>
      <button type="button" tabIndex={-1} aria-label={i18n.t('common.back')} onClick={onClose} className="absolute inset-0 bg-black/50" />
      <form
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={i18n.t('pos.fee.label')}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          apply(BigInt(raw || '0'));
        }}
        className="relative flex max-h-[90vh] w-full max-w-md flex-col gap-14 overflow-y-auto rounded-t-xl border border-line bg-surface p-18 sm:rounded-xl"
      >
        <h2 className="text-ar-lg font-semibold">{i18n.t('pos.fee.label')}</h2>
        {areas.length > 0 ? (
          <div className="grid grid-cols-2 gap-8">
            {areas.map((area) => (
              <button
                key={area.name}
                type="button"
                onClick={() => apply(BigInt(area.feeMinor))}
                className="flex min-h-control-xl items-center justify-between gap-8 rounded-md border border-line bg-surface-2 px-12 text-start text-ar-base"
              >
                <span className="min-w-0 break-words">{area.name}</span>
                <Numeric className="text-num-sm font-semibold">{i18n.money(BigInt(area.feeMinor))}</Numeric>
              </button>
            ))}
          </div>
        ) : null}
        <TextField
          label={i18n.t(areas.length > 0 ? 'pos.fee.elsewhere' : 'pos.fee.amount')}
          inputMode="numeric"
          dir="ltr"
          value={raw}
          onChange={(event) => setRaw(digitsOnly(event.target.value).slice(0, 12))}
        />
        <div className="grid grid-cols-2 gap-10">
          <Button variant="secondary" size="lg" onClick={() => apply(0n)} disabled={currentMinor === 0n}>
            {i18n.t('pos.fee.clear')}
          </Button>
          <Button type="submit" variant="primary" size="lg" disabled={raw === ''}>
            {i18n.t('pos.fee.apply')}
          </Button>
        </div>
      </form>
    </div>
  );
}
