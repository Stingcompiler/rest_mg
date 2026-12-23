'use client';

/** Where the restaurant delivers and for how much, and the account for transfers (batch 76). */
import { Plus, Trash2 } from 'lucide-react';

import { Button, IconButton, TextField } from '@/components';
import { useI18n, type MessageKey } from '@/i18n';
import { digitsOnly } from '@/lib/digits';

export interface AreaRow {
  name_ar: string;
  fee_minor: string;
}

/** Why the areas cannot be saved, or null. A row left wholly empty is dropped. */
export function areasProblem(rows: readonly AreaRow[]): MessageKey | null {
  const kept = toSavedAreas(rows);
  if (kept.some((row) => !row.name_ar || !row.fee_minor)) return 'manager.areas.incomplete';
  if (new Set(kept.map((row) => row.name_ar)).size !== kept.length) return 'manager.areas.repeated';
  return null;
}

export function toSavedAreas(rows: readonly AreaRow[]): AreaRow[] {
  return rows
    .map((row) => ({ name_ar: row.name_ar.trim(), fee_minor: row.fee_minor }))
    .filter((row) => row.name_ar || row.fee_minor);
}

export function DeliverySettings({
  areas,
  onAreas,
  transfer,
  onTransfer,
}: {
  areas: AreaRow[];
  onAreas(rows: AreaRow[]): void;
  transfer: string;
  onTransfer(value: string): void;
}) {
  const i18n = useI18n();
  const problem = areasProblem(areas);
  const change = (index: number, patch: Partial<AreaRow>) =>
    onAreas(areas.map((row, at) => (at === index ? { ...row, ...patch } : row)));

  return (
    <section className="flex flex-col gap-12 rounded-lg border border-line bg-surface p-16">
      <div className="flex flex-col gap-4">
        <span className="text-ar-md font-medium">{i18n.t('manager.areas.title')}</span>
        <span className="text-ar-sm text-text-muted">{i18n.t('manager.areas.hint')}</span>
      </div>
      {areas.map((row, index) => (
        <div key={index} className="flex items-center gap-8">
          <div className="min-w-0 flex-1">
            <TextField
              aria-label={i18n.t('manager.areas.name')}
              placeholder={i18n.t('manager.areas.name')}
              maxLength={120}
              value={row.name_ar}
              onChange={(event) => change(index, { name_ar: event.target.value })}
            />
          </div>
          <TextField
            aria-label={i18n.t('manager.areas.fee')}
            placeholder={i18n.t('manager.areas.fee')}
            size={8}
            inputMode="numeric"
            dir="ltr"
            value={row.fee_minor}
            onChange={(event) => change(index, { fee_minor: digitsOnly(event.target.value).slice(0, 12) })}
          />
          <IconButton
            variant="quiet"
            label={i18n.t('manager.areas.remove', { name: row.name_ar })}
            className="text-danger"
            onClick={() => onAreas(areas.filter((_, at) => at !== index))}
          >
            <Trash2 size={18} />
          </IconButton>
        </div>
      ))}
      <div>
        <Button variant="secondary" onClick={() => onAreas([...areas, { name_ar: '', fee_minor: '' }])}>
          <span className="flex items-center gap-6">
            <Plus size={16} />
            {i18n.t('manager.areas.add')}
          </span>
        </Button>
      </div>
      {problem ? <span role="status" className="text-ar-sm text-danger">{i18n.t(problem)}</span> : null}
      <TextField
        label={i18n.t('manager.areas.transfer')}
        requirement="optional"
        maxLength={240}
        value={transfer}
        onChange={(event) => onTransfer(event.target.value)}
      />
      <span className="text-ar-sm text-text-muted">{i18n.t('manager.areas.transferHint')}</span>
    </section>
  );
}
