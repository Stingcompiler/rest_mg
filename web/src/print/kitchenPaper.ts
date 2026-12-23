/**
 * When this till prints kitchen tickets by itself (batch 72). A browser prints
 * through its own dialog; Chrome started with `--kiosk-printing` prints to the
 * default printer without asking, which is what the automatic choices are for.
 */
export const KITCHEN_PAPER_KEY = 'kitchenPaper';

/** `ask`: only when the cashier presses print. `unreached`: when the order did
 *  not reach the server. `always`: every send, for a kitchen without a screen. */
export const KITCHEN_PAPER = ['ask', 'unreached', 'always'] as const;
export type KitchenPaper = (typeof KITCHEN_PAPER)[number];

export function readKitchenPaper(stored: unknown): KitchenPaper {
  return KITCHEN_PAPER.includes(stored as KitchenPaper) ? (stored as KitchenPaper) : 'ask';
}

/** On a send, or after a sync run that left the ticket behind. */
export function autoPrints(paper: KitchenPaper, moment: 'send' | 'unreached'): boolean {
  if (paper === 'always') return true;
  return paper === 'unreached' && moment === 'unreached';
}
