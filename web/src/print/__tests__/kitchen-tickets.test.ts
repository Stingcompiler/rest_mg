/** Kitchen tickets on paper from a browser (batch 72). */
import { describe, expect, it } from 'vitest';

import { ticketsToHtml } from '../html';
import { autoPrints, readKitchenPaper } from '../kitchenPaper';

const ticket = (text: string) => ({ width: 48, dir: 'rtl' as const, blocks: [{ kind: 'text' as const, text }, { kind: 'cut' as const }] });

describe('several tickets in one print', () => {
  it('puts each on its own slip', () => {
    const html = ticketsToHtml([ticket('أ'), ticket('ب')]);
    expect(html.match(/class="slip"/g)).toHaveLength(2);
  });
  it('escapes what the cashier typed', () => {
    expect(ticketsToHtml([ticket('<b>')])).toContain('&lt;b&gt;');
  });
});

describe('when the till prints by itself', () => {
  it('asks first unless told otherwise', () => {
    expect(readKitchenPaper(undefined)).toBe('ask');
    expect(readKitchenPaper('nonsense')).toBe('ask');
    expect(readKitchenPaper('always')).toBe('always');
  });
  it('prints on every send, or only when the kitchen screen was not reached', () => {
    expect(autoPrints('ask', 'send')).toBe(false);
    expect(autoPrints('ask', 'unreached')).toBe(false);
    expect(autoPrints('unreached', 'send')).toBe(false);
    expect(autoPrints('unreached', 'unreached')).toBe(true);
    expect(autoPrints('always', 'send')).toBe(true);
    // A ticket whose print failed to start is still caught by the next run.
    expect(autoPrints('always', 'unreached')).toBe(true);
  });
});
