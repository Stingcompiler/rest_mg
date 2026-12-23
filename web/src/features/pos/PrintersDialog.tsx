'use client';

/**
 * The printers of this till, inside the Android app (batch 84): an address each,
 * the paper's width, and a test that says whether the printer answered.
 */
import { useRef, useState } from 'react';

import { Button, SegmentedControl, TextField } from '@/components';
import type { PrintDestination } from '@/db';
import { useI18n } from '@/i18n';
import { westernDigits } from '@/lib/digits';
import { useModalDialog } from '@/lib/useModalDialog';
import { buildPrintContext, buildTestPage, isPrinterAddress, printTest, type PrinterSetup } from '@/print';
import { KitchenPaperChoice } from './KitchenHandoffBanner';
import { usePos } from './PosProvider';

const DESTINATIONS: PrintDestination[] = ['cashier', 'kitchen'];

export function PrintersDialog({ onClose }: { onClose(): void }) {
  const pos = usePos();
  const i18n = useI18n();
  const panel = useRef<HTMLFormElement>(null);
  useModalDialog(panel, onClose);
  const [form, setForm] = useState<PrinterSetup>(pos.printers);
  const [tested, setTested] = useState<Partial<Record<PrintDestination, 'busy' | 'ok' | 'failed'>>>({});
  const wrong = (destination: PrintDestination) => form[destination] !== '' && !isPrinterAddress(form[destination]);

  const test = async (destination: PrintDestination) => {
    setTested((now) => ({ ...now, [destination]: 'busy' }));
    try {
      const ctx = buildPrintContext(i18n.locale, i18n.numerals);
      await printTest(form[destination], form.paper, buildTestPage(i18n.t(`pos.printers.${destination}`), ctx));
      setTested((now) => ({ ...now, [destination]: 'ok' }));
    } catch (error) {
      console.error('[print] test page', error);
      setTested((now) => ({ ...now, [destination]: 'failed' }));
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center" dir={i18n.dir}>
      <button type="button" tabIndex={-1} aria-label={i18n.t('common.cancel')} onClick={onClose} className="absolute inset-0 bg-black/50" />
      <form
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={i18n.t('pos.printers.title')}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (DESTINATIONS.some(wrong)) return;
          pos.setPrinters(form);
          onClose();
        }}
        className="relative flex max-h-[90vh] w-full max-w-lg flex-col gap-16 overflow-y-auto rounded-t-xl border border-line bg-surface p-18 sm:rounded-xl"
      >
        <div className="flex flex-col gap-4">
          <h2 className="text-ar-lg font-semibold">{i18n.t('pos.printers.title')}</h2>
          <p className="text-ar-sm text-text-muted">{i18n.t('pos.printers.hint')}</p>
        </div>
        {DESTINATIONS.map((destination) => (
          <div key={destination} className="flex flex-col gap-8">
            <div className="flex items-end gap-10">
              <div className="min-w-0 flex-1">
                <TextField
                  label={i18n.t(`pos.printers.${destination}`)}
                  requirement="optional"
                  inputMode="decimal"
                  dir="ltr"
                  placeholder="192.168.1.50"
                  maxLength={15}
                  value={form[destination]}
                  aria-invalid={wrong(destination)}
                  onChange={(event) => {
                    // An Arabic keyboard writes the dots of an address as commas.
                    const address = westernDigits(event.target.value).replace(/[,،٫]/g, '.').trim();
                    setForm((now) => ({ ...now, [destination]: address }));
                    setTested((now) => ({ ...now, [destination]: undefined }));
                  }}
                />
              </div>
              <Button
                variant="secondary"
                size="lg"
                disabled={!isPrinterAddress(form[destination]) || tested[destination] === 'busy'}
                onClick={() => void test(destination)}
              >
                {i18n.t(tested[destination] === 'busy' ? 'pos.printers.testing' : 'pos.printers.test')}
              </Button>
            </div>
            {/* Below the row: inside the field it would push the button out of line. */}
            {wrong(destination) ? <p role="alert" className="text-ar-sm text-danger">{i18n.t('pos.printers.wrong')}</p> : null}
            {tested[destination] === 'ok' ? <p role="status" className="text-ar-sm text-success">{i18n.t('pos.printers.answered')}</p> : null}
            {tested[destination] === 'failed' ? <p role="alert" className="text-ar-sm text-danger">{i18n.t('pos.printers.silent')}</p> : null}
          </div>
        ))}
        <div className="flex items-center justify-between gap-12">
          <span className="text-ar-base">{i18n.t('pos.printers.paper')}</span>
          <SegmentedControl<'80' | '58'>
            ariaLabel={i18n.t('pos.printers.paper')}
            value={form.paper === 58 ? '58' : '80'}
            onChange={(paper) => setForm((now) => ({ ...now, paper: paper === '58' ? 58 : 80 }))}
            options={[
              { value: '80', label: i18n.t('pos.printers.wide') },
              { value: '58', label: i18n.t('pos.printers.narrow') },
            ]}
          />
        </div>
        {/* Without a printer in the kitchen its tickets are this till's to print. */}
        {form.kitchen === '' && form.cashier !== '' ? <KitchenPaperChoice /> : null}
        <div className="grid grid-cols-2 gap-10">
          <Button variant="secondary" size="lg" onClick={onClose}>{i18n.t('common.back')}</Button>
          <Button type="submit" variant="primary" size="lg">{i18n.t('pos.printers.save')}</Button>
        </div>
      </form>
    </div>
  );
}

/** Papers waiting on a printer that does not answer: said on every till screen
 *  that sends, since the kitchen is cooking nothing it has not been told. */
export function PrinterStuckBanner() {
  const pos = usePos();
  const i18n = useI18n();
  const [open, setOpen] = useState(false);
  return (
    <>
      {pos.stuckPapers > 0 ? (
        <div
          role="alert"
          className="mx-16 mt-14 flex flex-wrap items-center justify-between gap-12 rounded-lg border border-danger bg-danger-tint px-14 py-10 text-ar-base text-text sm:mx-18"
        >
          <span className="flex flex-col gap-4">
            <span className="font-semibold">{i18n.t('pos.printers.stuck')}</span>
            <span className="text-ar-sm">{i18n.plural('pos.printers.waiting', pos.stuckPapers)}</span>
          </span>
          <span className="flex gap-8">
            <Button variant="secondary" onClick={() => setOpen(true)}>{i18n.t('pos.printers.title')}</Button>
            <Button variant="primary" onClick={pos.retryPrinting}>{i18n.t('pos.printers.retry')}</Button>
          </span>
        </div>
      ) : null}
      {open ? <PrintersDialog onClose={() => setOpen(false)} /> : null}
    </>
  );
}
