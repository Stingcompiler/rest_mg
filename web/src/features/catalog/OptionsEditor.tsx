'use client';

/** A dish's sizes and add-ons, each with what it adds to the price (batch 80). */
import { Plus, Trash2 } from 'lucide-react';

import { Button, IconButton, TextField } from '@/components';
import type { OptionsRecord } from '@/db';
import { useI18n } from '@/i18n';
import { digitsOnly } from '@/lib/digits';

type Kind = 'sizes' | 'addons';
type Row = { name: string; extra: string };
export type OptionsDraft = Record<Kind, Row[]>;

const MOST: Record<Kind, number> = { sizes: 8, addons: 20 };

export function draftOptions(options?: OptionsRecord): OptionsDraft {
  const read = (rows: OptionsRecord['sizes'] = []) => rows.map((row) => ({ name: row.name_ar, extra: row.extra_minor }));
  return { sizes: read(options?.sizes), addons: read(options?.addons) };
}

/** What to save; null when a name is missing or repeated, or there is only one size. */
export function readDraft(draft: OptionsDraft): OptionsRecord | null {
  const write = (rows: Row[]) =>
    rows.filter((row) => row.name.trim() || row.extra).map((row) => ({ name_ar: row.name.trim(), extra_minor: row.extra || '0' }));
  const written = { sizes: write(draft.sizes), addons: write(draft.addons) };
  const named = (rows: { name_ar: string }[]) => rows.every((row) => row.name_ar) && new Set(rows.map((row) => row.name_ar)).size === rows.length;
  return named(written.sizes) && named(written.addons) && written.sizes.length !== 1 ? written : null;
}

export function OptionsEditor({ draft, onChange }: { draft: OptionsDraft; onChange(draft: OptionsDraft): void }) {
  const i18n = useI18n();
  const set = (kind: Kind, index: number, change: Partial<Row>) =>
    onChange({ ...draft, [kind]: draft[kind].map((row, at) => (at === index ? { ...row, ...change } : row)) });
  return (
    <div className="flex flex-col gap-12 border-y border-line py-12">
      {(['sizes', 'addons'] as const).map((kind) => (
        <fieldset key={kind} className="flex flex-col gap-8">
          <legend className="pb-6 text-ar-sm text-text-muted">{i18n.t(kind === 'sizes' ? 'options.sizesLegend' : 'options.addonsLegend')}</legend>
          {draft[kind].map((row, index) => (
            <div key={index} className="grid grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)_auto] items-end gap-8">
              <TextField label={i18n.t('options.name')} size={6} maxLength={40} value={row.name} onChange={(event) => set(kind, index, { name: event.target.value })} />
              <TextField
                label={i18n.t('options.extra')}
                size={6}
                inputMode="numeric"
                dir="ltr"
                value={row.extra}
                onChange={(event) => set(kind, index, { extra: digitsOnly(event.target.value).slice(0, 12) })}
              />
              <IconButton
                variant="quiet"
                label={i18n.t('options.remove', { name: row.name || i18n.int(index + 1) })}
                onClick={() => onChange({ ...draft, [kind]: draft[kind].filter((_, at) => at !== index) })}
              >
                <Trash2 size={18} />
              </IconButton>
            </div>
          ))}
          {draft[kind].length < MOST[kind] ? (
            <Button
              variant="secondary"
              className="self-start"
              onClick={() =>
                // A first size brings a second: one size is not a choice.
                onChange({ ...draft, [kind]: [...draft[kind], ...Array.from({ length: kind === 'sizes' && draft.sizes.length === 0 ? 2 : 1 }, () => ({ name: '', extra: '' }))] })
              }
            >
              <span className="flex items-center gap-6"><Plus size={16} />{i18n.t(kind === 'addons' ? 'options.addAddon' : draft.sizes.length > 0 ? 'options.addAnotherSize' : 'options.addSize')}</span>
            </Button>
          ) : null}
        </fieldset>
      ))}
    </div>
  );
}
