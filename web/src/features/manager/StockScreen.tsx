'use client';

/**
 * The few materials that cost the most, counted each day (batch 79).
 *
 * A count of meat, chicken, oil and gas takes a minute at closing, and says what
 * the kitchen used: what was there, plus what came in, less what was thrown away
 * and what is left. No recipes, so it does not say which dish used it.
 */
import { useRef, useState } from 'react';
import { AlertTriangle, ClipboardCheck, Package } from 'lucide-react';

import { Button, ConfirmDialog, EmptyState, ErrorState, LoadingList, Numeric, TextField } from '@/components';
import { formatDate, formatTime, useI18n } from '@/i18n';
import { describeError } from '@/lib/describeError';
import { digitsOnly } from '@/lib/digits';
import { useModalDialog } from '@/lib/useModalDialog';
import { ManagerShell } from './ManagerShell';
import { stockApi, type Material, type MaterialBody, type StockEntry, type StockKind } from './api';
import { useStock, useStockAction, useStockHistory } from './hooks';
import { parseQuantity, showQuantity } from './quantity';

type Open =
  | { what: 'count' }
  | { what: 'received' | 'waste' | 'history' | 'edit' | 'retire'; material: Material }
  | { what: 'add' }
  | null;

export function StockScreen() {
  const i18n = useI18n();
  const stock = useStock();
  const [open, setOpen] = useState<Open>(null);
  const retire = useStockAction(stockApi.retire);
  const materials = stock.data?.materials ?? [];
  const close = () => setOpen(null);

  return (
    <ManagerShell title={i18n.t('manager.stock.title')} description={i18n.t('manager.stock.pageDescription')}>
      {stock.isLoading ? (
        <LoadingList rows={4} rowClassName="h-control-2xl" />
      ) : !stock.data ? (
        <ErrorState
          title={i18n.t('common.loadFailed')}
          detail={i18n.t(describeError(stock.error))}
          retryLabel={i18n.t('common.retry')}
          onRetry={() => void stock.refetch()}
          icon={<AlertTriangle size={30} />}
        />
      ) : (
        <div className="flex flex-col gap-16">
          <div className="flex flex-wrap gap-10 border-b border-line pb-16">
            {materials.length > 0 ? (
              <Button variant="primary" onClick={() => setOpen({ what: 'count' })}>
                <span className="flex items-center gap-8"><ClipboardCheck size={18} />{i18n.t('manager.stock.countNow')}</span>
              </Button>
            ) : null}
            <Button variant="secondary" onClick={() => setOpen({ what: 'add' })}>{i18n.t('manager.stock.add')}</Button>
          </div>
          {materials.length === 0 ? (
            <EmptyState title={i18n.t('manager.stock.empty')} hint={i18n.t('manager.stock.emptyDetail')} icon={<Package size={30} />} />
          ) : (
            <ul className="flex flex-col">
              {materials.map((material) => <Row key={material.id} material={material} onOpen={setOpen} />)}
            </ul>
          )}
        </div>
      )}

      {open?.what === 'count' ? <CountSheet materials={materials} onClose={close} /> : null}
      {open?.what === 'received' || open?.what === 'waste' ? <MoveSheet kind={open.what} material={open.material} onClose={close} /> : null}
      {open?.what === 'add' ? <MaterialSheet onClose={close} /> : null}
      {open?.what === 'edit' ? <MaterialSheet material={open.material} onClose={close} onRetire={() => setOpen({ what: 'retire', material: open.material })} /> : null}
      {open?.what === 'history' ? <HistorySheet material={open.material} onClose={close} /> : null}
      <ConfirmDialog
        open={open?.what === 'retire'}
        title={open?.what === 'retire' ? i18n.t('manager.stock.retireTitle', { name: open.material.name }) : ''}
        body={i18n.t('manager.stock.retireBody')}
        confirmLabel={i18n.t('manager.stock.retire')}
        cancelLabel={i18n.t('common.back')}
        pending={retire.isPending}
        onCancel={close}
        onConfirm={() => open?.what === 'retire' && retire.mutate(open.material.id, { onSuccess: close })}
      />
    </ManagerShell>
  );
}

// Isolated left to right: inside an Arabic line the date read as 23-12-2026 (batch 79).
const when = (at: string) => `\u2066${formatDate(new Date(at))} ${formatTime(new Date(at))}\u2069`;

function Row({ material, onOpen }: { material: Material; onOpen(open: Open): void }) {
  const i18n = useI18n();
  const qty = (value: string) => `${showQuantity(value, i18n.int)} ${material.unit}`;
  const short = material.used?.startsWith('-') ?? false;
  return (
    <li className="flex flex-wrap items-center gap-x-24 gap-y-10 border-b border-line py-row-lg">
      <div className="flex min-w-0 flex-1 basis-field-min flex-col gap-2">
        <span className="break-words text-ar-base font-medium">{material.name}</span>
        <span className="text-ar-sm text-text-muted">
          {material.last_count
            ? i18n.t('manager.stock.lastCount', { qty: qty(material.last_count.qty), at: when(material.last_count.at) })
            : i18n.t('manager.stock.neverCounted')}
        </span>
        {material.expected !== null && material.expected !== material.last_count?.qty ? (
          <span className="text-ar-sm text-text-muted">{i18n.t('manager.stock.sinceCount', { qty: qty(material.expected) })}</span>
        ) : null}
      </div>
      {material.used === null ? null : (
        <div className="flex flex-col">
          <span className="text-ar-xs text-text-muted">{i18n.t('manager.stock.used')}</span>
          <span className={short ? 'text-ar-base font-semibold text-danger' : 'text-ar-base font-semibold'}>{qty(material.used)}</span>
          {short ? (
            <span className="text-ar-sm text-danger">{i18n.t('manager.stock.usedBelowZero')}</span>
          ) : material.used_cost_minor ? (
            <Numeric className="self-start text-num-sm text-text-muted">{i18n.money(BigInt(material.used_cost_minor))}</Numeric>
          ) : null}
        </div>
      )}
      <div className="flex flex-wrap gap-8">
        <Button variant="secondary" onClick={() => onOpen({ what: 'received', material })}>{i18n.t('manager.stock.received')}</Button>
        <Button variant="secondary" onClick={() => onOpen({ what: 'waste', material })}>{i18n.t('manager.stock.waste')}</Button>
        <Button variant="secondary" onClick={() => onOpen({ what: 'history', material })}>{i18n.t('manager.stock.history')}</Button>
        <Button variant="secondary" onClick={() => onOpen({ what: 'edit', material })}>{i18n.t('manager.stock.edit')}</Button>
      </div>
    </li>
  );
}

function Sheet({ title, onClose, onSubmit, children }: { title: string; onClose(): void; onSubmit?(): void; children: React.ReactNode }) {
  const i18n = useI18n();
  const panel = useRef<HTMLFormElement>(null);
  useModalDialog(panel, onClose);
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center" dir={i18n.dir}>
      <button type="button" tabIndex={-1} aria-label={i18n.t('common.cancel')} onClick={onClose} className="absolute inset-0 bg-black/50" />
      <form
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit?.();
        }}
        className="relative flex max-h-[90vh] w-full max-w-md flex-col gap-14 overflow-y-auto rounded-t-xl border border-line bg-surface p-16 sm:rounded-xl"
      >
        <h2 className="text-ar-lg font-semibold">{title}</h2>
        {children}
      </form>
    </div>
  );
}

function Actions({ busy, disabled, onClose }: { busy: boolean; disabled?: boolean; onClose(): void }) {
  const i18n = useI18n();
  return (
    <div className="grid grid-cols-[1.4fr_1fr] gap-10">
      <Button type="submit" variant="primary" disabled={busy || disabled}>{i18n.t('manager.stock.save')}</Button>
      <Button variant="secondary" onClick={onClose}>{i18n.t('common.cancel')}</Button>
    </div>
  );
}

/**
 * Saves entries under ids kept for as long as the sheet is open: pressing save
 * again after a lost answer sends the same entries, which the server keeps once.
 */
function useRecord(onClose: () => void) {
  const i18n = useI18n();
  const save = useStockAction(stockApi.record);
  const ids = useRef(new Map<string, string>());
  const [error, setError] = useState<string | null>(null);
  const send = (rows: { material: Material; kind: StockKind; qty: string; note?: string }[]) => {
    setError(null);
    const at = new Date().toISOString();
    const entries: StockEntry[] = rows.map(({ material, kind, qty, note }) => {
      const what = `${material.id}|${kind}|${qty}|${note ?? ''}`;
      if (!ids.current.has(what)) ids.current.set(what, crypto.randomUUID());
      return { id: ids.current.get(what)!, material_id: material.id, kind, qty, note, taken_at: at };
    });
    save.mutate(entries, { onSuccess: onClose, onError: (caught) => setError(i18n.t(describeError(caught))) });
  };
  return { send, error, setError, busy: save.isPending };
}

/** Everything on one sheet: walk to the store room once. A field left empty was not counted. */
function CountSheet({ materials, onClose }: { materials: Material[]; onClose(): void }) {
  const i18n = useI18n();
  const record = useRecord(onClose);
  const [typed, setTyped] = useState<Record<string, string>>({});
  const filled = materials.filter((material) => typed[material.id]?.trim());
  const submit = () => {
    const rows = filled.map((material) => ({ material, kind: 'count' as const, qty: parseQuantity(typed[material.id]) }));
    if (rows.some((row) => row.qty === null)) return record.setError(i18n.t('manager.stock.badQuantity'));
    record.send(rows as { material: Material; kind: 'count'; qty: string }[]);
  };
  return (
    <Sheet title={i18n.t('manager.stock.countNow')} onClose={onClose} onSubmit={submit}>
      <p className="text-ar-sm text-text-muted">{i18n.t('manager.stock.countHint')}</p>
      {materials.map((material, index) => (
        <TextField
          key={material.id}
          autoFocus={index === 0}
          label={`${material.name} (${material.unit})`}
          inputMode="decimal"
          dir="ltr"
          value={typed[material.id] ?? ''}
          onChange={(event) => setTyped({ ...typed, [material.id]: event.target.value })}
        />
      ))}
      {record.error ? <p role="alert" className="text-ar-sm text-danger">{record.error}</p> : null}
      <Actions busy={record.busy} disabled={filled.length === 0} onClose={onClose} />
    </Sheet>
  );
}

function MoveSheet({ kind, material, onClose }: { kind: 'received' | 'waste'; material: Material; onClose(): void }) {
  const i18n = useI18n();
  const record = useRecord(onClose);
  const [qty, setQty] = useState('');
  const [note, setNote] = useState('');
  const submit = () => {
    const amount = parseQuantity(qty);
    if (amount === null || Number(amount) === 0) return record.setError(i18n.t('manager.stock.badQuantity'));
    record.send([{ material, kind, qty: amount, note: note.trim() }]);
  };
  return (
    <Sheet title={`${i18n.t(`manager.stock.${kind}` as const)}: ${material.name}`} onClose={onClose} onSubmit={submit}>
      <TextField
        autoFocus
        label={i18n.t('manager.stock.quantity', { unit: material.unit })}
        inputMode="decimal"
        dir="ltr"
        value={qty}
        onChange={(event) => setQty(event.target.value)}
      />
      <TextField label={i18n.t('pos.drawer.note')} requirement="optional" maxLength={120} value={note} onChange={(event) => setNote(event.target.value)} />
      {record.error ? <p role="alert" className="text-ar-sm text-danger">{record.error}</p> : null}
      <Actions busy={record.busy} disabled={!qty.trim()} onClose={onClose} />
    </Sheet>
  );
}

const STARTERS = ['meat', 'chicken', 'oil', 'gas'] as const;

function MaterialSheet({ material, onClose, onRetire }: { material?: Material; onClose(): void; onRetire?(): void }) {
  const i18n = useI18n();
  const save = useStockAction((body: MaterialBody) => (material ? stockApi.update(material.id, body) : stockApi.create(body)));
  const [name, setName] = useState(material?.name ?? '');
  const [unit, setUnit] = useState(material?.unit ?? '');
  const [cost, setCost] = useState(material?.cost_minor ?? '');
  const [error, setError] = useState<string | null>(null);
  return (
    <Sheet
      title={material ? material.name : i18n.t('manager.stock.add')}
      onClose={onClose}
      onSubmit={() => {
        setError(null);
        save.mutate(
          { name: name.trim(), unit: unit.trim(), cost_minor: cost || null },
          { onSuccess: onClose, onError: (caught) => setError(i18n.t(describeError(caught))) },
        );
      }}
    >
      {material ? null : (
        <div className="flex flex-wrap gap-8">
          {STARTERS.map((key) => (
            <Button
              key={key}
              variant="secondary"
              onClick={() => {
                setName(i18n.t(`manager.stock.starter.${key}` as const));
                setUnit(i18n.t(`manager.stock.starterUnit.${key}` as const));
              }}
            >
              {i18n.t(`manager.stock.starter.${key}` as const)}
            </Button>
          ))}
        </div>
      )}
      <TextField label={i18n.t('manager.stock.name')} maxLength={80} value={name} onChange={(event) => setName(event.target.value)} />
      <TextField label={i18n.t('manager.stock.unit')} maxLength={20} value={unit} onChange={(event) => setUnit(event.target.value)} />
      <TextField
        label={i18n.t('manager.stock.unitCost')}
        requirement="optional"
        inputMode="numeric"
        dir="ltr"
        value={cost}
        onChange={(event) => setCost(digitsOnly(event.target.value).slice(0, 12))}
      />
      {error ? <p role="alert" className="text-ar-sm text-danger">{error}</p> : null}
      <Actions busy={save.isPending} disabled={!name.trim() || !unit.trim()} onClose={onClose} />
      {onRetire ? <Button variant="quietDanger" onClick={onRetire}>{i18n.t('manager.stock.retire')}</Button> : null}
    </Sheet>
  );
}

function HistorySheet({ material, onClose }: { material: Material; onClose(): void }) {
  const i18n = useI18n();
  const history = useStockHistory(material.id);
  const strike = useStockAction(stockApi.strike);
  const qty = (value: string) => `${showQuantity(value, i18n.int)} ${material.unit}`;
  const rows = history.data?.results ?? [];
  return (
    <Sheet title={i18n.t('manager.stock.historyOf', { name: material.name })} onClose={onClose}>
      {history.isLoading ? (
        <LoadingList rows={4} rowClassName="h-control-lg" />
      ) : history.isError ? (
        <p role="alert" className="text-ar-base text-danger">{i18n.t(describeError(history.error))}</p>
      ) : rows.length === 0 ? (
        <p className="text-ar-base text-text-muted">{i18n.t('manager.stock.noHistory')}</p>
      ) : (
        <ul className="flex flex-col">
          {rows.map((row) => (
            <li key={row.id} className="flex flex-wrap items-center gap-x-12 gap-y-4 border-b border-line py-row">
              <div className="flex min-w-0 flex-1 flex-col">
                <span className={row.is_void ? 'text-ar-base text-text-muted line-through' : 'text-ar-base'}>
                  {i18n.t(`manager.stock.${row.kind}` as const)}: {qty(row.qty)}
                </span>
                <span className="break-words text-ar-sm text-text-muted">{[when(row.at), row.by, row.note].filter(Boolean).join(' · ')}</span>
                {row.used === null ? null : (
                  <span className={row.used.startsWith('-') ? 'text-ar-sm text-danger' : 'text-ar-sm'}>
                    {i18n.t('manager.stock.usedQty', { qty: qty(row.used) })}
                  </span>
                )}
              </div>
              {row.is_void ? null : (
                <Button variant="quietDanger" disabled={strike.isPending} onClick={() => strike.mutate(row.id)}>{i18n.t('manager.stock.strike')}</Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {strike.isError ? <p role="alert" className="text-ar-sm text-danger">{i18n.t(describeError(strike.error))}</p> : null}
      <Button variant="secondary" onClick={onClose}>{i18n.t('common.back')}</Button>
    </Sheet>
  );
}
