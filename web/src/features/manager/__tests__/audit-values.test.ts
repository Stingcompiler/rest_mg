/**
 * The activity log in words, not codes.
 *
 * A cancelled delivery read "حالة التوصيل: pending → cancelled", and the
 * reason it was cancelled for was not shown at all (batch 12).
 */
import { describe, expect, it } from 'vitest';

import { auditChanges, auditValueKey, isAuditMoney } from '../auditValues';

describe('auditValueKey', () => {
  it('names delivery and kitchen statuses', () => {
    expect(auditValueKey('delivery_status', 'pending')).toBe('deliveries.status.pending');
    expect(auditValueKey('delivery_status', 'out_for_delivery')).toBe('deliveries.status.outForDelivery');
    expect(auditValueKey('kitchen_status', 'ready')).toBe('kitchen.ready');
  });

  it('names the pickup statuses too', () => {
    // Batch 16 added them, and the log printed "ready_for_pickup → collected"
    // (found while verifying batch 18).
    expect(auditValueKey('delivery_status', 'ready_for_pickup')).toBe('deliveries.status.readyForPickup');
    expect(auditValueKey('delivery_status', 'collected')).toBe('deliveries.status.collected');
  });

  it('names roles', () => {
    expect(auditValueKey('role', 'cashier')).toBe('role.cashier');
  });

  it('leaves values it does not know as they are', () => {
    expect(auditValueKey('delivery_status', 'teleported')).toBeNull();
    expect(auditValueKey('display_name', 'سمية')).toBeNull();
  });
});

describe('auditChanges', () => {
  it('takes a before and an after, and no other list', () => {
    // A reviewed transfer read "ft-9280108 → undefined" (batch 75).
    expect(auditChanges({ price_minor: ['100', '200'], references: ['ft-1', 'ft-2'], changed: ['logo', 'hero_image'], reason: 'x' })).toEqual([
      ['price_minor', ['100', '200']],
    ]);
    expect(auditChanges({ references: ['ft-1'] })).toEqual([]);
  });

  it('knows which values are money', () => {
    expect(isAuditMoney('cost_minor', '2800')).toBe(true);
    expect(isAuditMoney('cost_minor', '')).toBe(false);
    expect(isAuditMoney('name_ar', '2800')).toBe(false);
  });
});
