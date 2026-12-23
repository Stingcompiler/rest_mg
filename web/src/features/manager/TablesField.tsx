'use client';

/** The restaurant's tables, for the till to pick from (batch 82). */
import { useEffect, useState } from 'react';

import { TextField } from '@/components';
import { useI18n } from '@/i18n';
import { parseTables, showTables } from './tables';

export function TablesField({ tables, onChange }: { tables: string[]; onChange(tables: string[]): void }) {
  const i18n = useI18n();
  const [raw, setRaw] = useState(() => showTables(tables));
  // Discarding the form's changes puts the saved tables back in the field.
  useEffect(() => {
    setRaw((current) => (parseTables(current).join('\n') === tables.join('\n') ? current : showTables(tables)));
  }, [tables]);
  return (
    <section className="flex flex-col gap-12 rounded-lg border border-line bg-surface p-16">
      <div className="flex flex-col gap-4">
        <span className="text-ar-md font-medium">{i18n.t('manager.tables.title')}</span>
        <span className="text-ar-sm text-text-muted">{i18n.t('manager.tables.hint')}</span>
      </div>
      <TextField
        label={i18n.t('manager.tables.label')}
        requirement="optional"
        value={raw}
        onChange={(event) => {
          setRaw(event.target.value);
          onChange(parseTables(event.target.value));
        }}
      />
      {tables.length > 0 ? <span className="text-ar-sm text-text-muted">{i18n.plural('manager.tables.count', tables.length)}</span> : null}
    </section>
  );
}
