import type { QueryClient } from '@tanstack/react-query';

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
