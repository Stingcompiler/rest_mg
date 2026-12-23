'use client';

/**
 * Which size, and with what (batch 80). The till and the website ask the same way.
 *
 * With sizes only, tapping one is the whole answer: a cashier in a rush should not
 * tap twice. No size is chosen beforehand, so nobody sells a small by accident.
 * Takes its words and digits from the caller: the website is always Arabic.
 */
import { useRef, useState } from 'react';

import { Button, Numeric } from '@/components';
import { withChoice, type Choice, type MenuOption, type MenuOptions } from '@/domain';
import { useModalDialog } from '@/lib/useModalDialog';

export function OptionsDialog({
  name,
  priceMinor,
  options,
  money,
  text,
  onChoose,
  onClose,
}: {
  name: string;
  priceMinor: bigint;
  options: MenuOptions;
  money(minor: bigint): string;
  text: { size: string; addons: string; add: string; close: string };
  onChoose(choice: Choice): void;
  onClose(): void;
}) {
  const panel = useRef<HTMLDivElement>(null);
  useModalDialog(panel, onClose);
  const [size, setSize] = useState<string | null>(null);
  const [addons, setAddons] = useState<string[]>([]);
  const ready = options.sizes.length === 0 || size !== null;
  const total = ready ? withChoice({ nameAr: name, priceMinor }, options, { size, addons }).priceMinor : null;

  const row = (option: MenuOption, kind: 'radio' | 'checkbox', selected: boolean, amount: string, onClick: () => void) => (
    <button
      key={option.nameAr}
      type="button"
      role={kind}
      aria-checked={selected}
      onClick={onClick}
      className={
        selected
          ? 'flex min-h-control-xl items-center justify-between gap-8 rounded-md border border-accent bg-accent px-14 text-start text-ar-base font-semibold text-text-on-accent'
          : 'flex min-h-control-xl items-center justify-between gap-8 rounded-md border border-line bg-surface-2 px-14 text-start text-ar-base text-text'
      }
    >
      <span className="min-w-0 break-words">{option.nameAr}</span>
      <Numeric className="text-num-base font-semibold">{amount}</Numeric>
    </button>
  );

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center">
      <button type="button" tabIndex={-1} aria-label={text.close} onClick={onClose} className="absolute inset-0 bg-black/50" />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={name}
        className="relative flex max-h-[90vh] w-full max-w-md flex-col gap-14 overflow-y-auto rounded-t-xl border border-line bg-surface p-18 text-text sm:rounded-xl"
      >
        <h2 className="text-ar-lg font-semibold">{name}</h2>
        {options.sizes.length > 0 ? (
          <div role="radiogroup" aria-label={text.size} className="flex flex-col gap-8">
            <span className="text-ar-sm text-text-muted">{text.size}</span>
            {options.sizes.map((option) =>
              row(option, 'radio', size === option.nameAr, money(priceMinor + option.extraMinor), () =>
                options.addons.length === 0 ? onChoose({ size: option.nameAr, addons: [] }) : setSize(option.nameAr),
              ),
            )}
          </div>
        ) : null}
        {options.addons.length > 0 ? (
          <div role="group" aria-label={text.addons} className="flex flex-col gap-8">
            <span className="text-ar-sm text-text-muted">{text.addons}</span>
            {options.addons.map((option) => {
              const on = addons.includes(option.nameAr);
              return row(option, 'checkbox', on, `+${money(option.extraMinor)}`, () =>
                setAddons(on ? addons.filter((entry) => entry !== option.nameAr) : [...addons, option.nameAr]),
              );
            })}
          </div>
        ) : null}
        <div className="grid grid-cols-[1.4fr_1fr] gap-10">
          {options.addons.length > 0 ? (
            <Button variant="primary" size="lg" disabled={!ready} onClick={() => onChoose({ size, addons })}>
              <span className="flex items-center justify-center gap-8">
                {text.add}
                {total === null ? null : <Numeric>{money(total)}</Numeric>}
              </span>
            </Button>
          ) : null}
          <Button variant="secondary" size="lg" onClick={onClose}>{text.close}</Button>
        </div>
      </div>
    </div>
  );
}
