import type { QueryClient } from '@tanstack/react-query';
import { api } from '../api/client';

/**
 * Consommation (Global / Rapport), Bons carburant, Entrées carburant and
 * Détail citernes all show the SAME citerne lines (`fuel_movements`). After
 * any change on one screen, every other one must show it at once, never its
 * old saved copy (user's rule, 2026-12-02).
 */
const FUEL_KEYS = ['fuel', 'bons', 'entrees', 'citerne-detail', 'citerne-detail-phone', 'citerne-detail-tanks', 'citernes'];

export function invalidateFuelScreens(queryClient: QueryClient) {
  for (const key of FUEL_KEYS) {
    queryClient.invalidateQueries({ queryKey: [key] });
  }
}

/**
 * Bons carburant: the citernes and each citerne's vehicle list, defined ONCE
 * so the start-up warm-up (DashboardLayout) and BonsPage share the very same
 * cache entries. Field logs 2026-12-04: every app start downloaded each
 * citerne's ~94 KB vehicle list TWICE (warm-up + page prefetch), ~15
 * requests at once on the pompiste's phone, again after each relaunch.
 */
export const bonTanksQuery = <T,>(siteParams: Record<string, unknown>) => ({
  queryKey: ['bons', 'tanks', siteParams] as const,
  queryFn: () => api.get<T>('/bons/tanks', { params: siteParams }).then((r) => r.data),
});

export const bonVehiclesQuery = <T,>(tankId: number | null | undefined) => ({
  queryKey: ['bons', 'vehicles', tankId] as const,
  queryFn: () => api.get<T>('/bons/vehicles', { params: { fuel_tank_id: tankId } }).then((r) => r.data),
  staleTime: 5 * 60_000,
});
