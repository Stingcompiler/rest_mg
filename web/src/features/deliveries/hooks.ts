'use client';

import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { INLINE_ERROR } from '@/lib/mutationMeta';

import { deliveriesApi, type DeliveryStatus } from './api';

export function useDeliveries(query: { limit?: number; offset?: number } = {}) {
  return useQuery({
    queryKey: ['deliveries', query],
    queryFn: () => deliveriesApi.list(query),
    // Poll so a new customer order appears without a manual refresh.
    refetchInterval: 15_000,
    // The poll must not blank the page the cashier is reading.
    placeholderData: keepPreviousData,
  });
}

/** Under the same key as the orders, so a change to one refreshes both. */
export function useDrivers() {
  return useQuery({ queryKey: ['deliveries', 'drivers'], queryFn: deliveriesApi.drivers, refetchInterval: 30_000 });
}

export function useSetDeliveryStatus() {
  const client = useQueryClient();
  return useMutation({ meta: INLINE_ERROR,
    mutationFn: ({ id, status, reason, driver }: { id: string; status: DeliveryStatus; reason?: string; driver?: string }) =>
      deliveriesApi.setStatus(id, status, { ...(reason ? { reason } : {}), ...(driver ? { driver_name: driver } : {}) }),
    onSuccess: () => client.invalidateQueries({ queryKey: ['deliveries'] }),
  });
}
