'use client';

/**
 * "The kitchen has not got these" (batch 72).
 *
 * The kitchen screen reads the server, so an order sent with the line down sits
 * on the till alone while the button says "in the kitchen". The cashier is told
 * which orders, and prints their tickets to carry over.
 */
import { useRef, useState } from 'react';
import { Printer } from 'lucide-react';

import { Button, Numeric, SegmentedControl, Toast } from '@/components';
import { useI18n } from '@/i18n';
import { useModalDialog } from '@/lib/useModalDialog';
import { KITCHEN_PAPER, type KitchenPaper } from '@/print';
import { usePos } from './PosProvider';

export function KitchenHandoffBanner() {
  const pos = usePos();
  const i18n = useI18n();
  const [printed, setPrinted] = useState(false);
  const waiting = pos.kitchenUnreached;
  const numbers = [...new Set(waiting.map((row) => row.number))];

  return (
    <>
      {waiting.length > 0 ? (
        <div
          role="alert"
          className="mx-16 mt-14 flex flex-wrap items-center justify-between gap-12 rounded-lg border border-warning bg-warning-tint px-14 py-10 text-ar-base text-text sm:mx-18"
        >
          <span className="flex flex-col gap-4">
            <span className="font-semibold">{i18n.plural('pos.kitchen.unreached', numbers.length)}</span>
            <Numeric className="text-num-base">{numbers.join(' · ')}</Numeric>
          </span>
          <Button variant="primary" onClick={() => setPrinted(pos.printUnreached())}>
            <Printer size={18} />
            {i18n.t('pos.kitchen.printTickets')}
          </Button>
        </div>
      ) : null}
      {printed ? (
        <Toast
          message={i18n.t('pos.kitchen.printedToast')}
          actionLabel={i18n.t('pos.kitchen.printAgain')}
          onAction={pos.reprintTickets}
          onDismiss={() => setPrinted(false)}
          durationMs={12_000}
        />
      ) : null}
    </>
  );
}

/** When this till prints the kitchen's tickets by itself. */
export function KitchenPaperChoice({ titled = true }: { titled?: boolean }) {
  const pos = usePos();
  const i18n = useI18n();
  return (
    <div className="flex flex-col gap-10">
      {titled ? <span className="text-ar-base font-medium">{i18n.t('pos.kitchenPaper.title')}</span> : null}
      <SegmentedControl<KitchenPaper>
        ariaLabel={i18n.t('pos.kitchenPaper.title')}
        value={pos.kitchenPaper}
        onChange={pos.setKitchenPaper}
        options={KITCHEN_PAPER.map((value) => ({ value, label: i18n.t(`pos.kitchenPaper.${value}` as const) }))}
      />
      <p className="text-ar-base text-text">{i18n.t(`pos.kitchenPaper.${pos.kitchenPaper}Hint` as const)}</p>
    </div>
  );
}

/** How this till puts kitchen tickets on paper, opened from the printer chip. */
export function KitchenPaperDialog({ onClose }: { onClose(): void }) {
  const pos = usePos();
  const i18n = useI18n();
  const panel = useRef<HTMLDivElement>(null);
  useModalDialog(panel, onClose);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-24" dir={i18n.dir}>
      <button type="button" tabIndex={-1} aria-label={i18n.t('common.back')} onClick={onClose} className="absolute inset-0 bg-black/50" />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={i18n.t('pos.kitchenPaper.title')}
        className="relative flex w-full max-w-md flex-col gap-16 rounded-lg border border-line bg-surface p-24 shadow-overlay"
      >
        <h2 className="text-ar-lg font-semibold text-text">{i18n.t('pos.kitchenPaper.title')}</h2>
        <p className="text-ar-base text-text-muted">{i18n.t('pos.printer.simulatedHint')}</p>
        <KitchenPaperChoice titled={false} />
        <Button variant="secondary" size="lg" onClick={onClose}>
          {i18n.t('common.back')}
        </Button>
      </div>
    </div>
  );
}
