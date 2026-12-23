/**
 * One key for one transfer reference, however it was typed (batch 73).
 *
 * The cashier reads it off a customer's phone: spaces, dashes, letter case and
 * Arabic digits vary, the transaction does not. The server has the same rule
 * (api/apps/orders/references.py).
 */
export function referenceKey(raw: string): string {
  return raw
    .replace(/[\u0660-\u0669]/g, (digit) => String(digit.charCodeAt(0) - 0x0660))
    .replace(/[\u06f0-\u06f9]/g, (digit) => String(digit.charCodeAt(0) - 0x06f0))
    .replace(/[^\p{L}\p{N}]/gu, '')
    .toUpperCase();
}
