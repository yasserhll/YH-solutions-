<?php

namespace App\Services;

use App\Models\FuelMovement;

/**
 * A citerne's pump index runs as a chain: each sortie starts where the
 * previous one ended (série départ = série fin of the line before). When a
 * line's série fin is corrected, every line that FOLLOWED it on that chain is
 * corrected at once (user's rule, 2026-12-08: fixing E90's série must fix
 * E89 after it, and so on until the end — never one bon at a time):
 * série départ = the new série fin of the line before, série fin = série
 * départ + its own litres (the litres are never changed).
 *
 * "Followed it" = the next sortie of the same citerne, same day or later,
 * whose série départ was the line's OLD série fin (±0.5 L). The walk stops
 * at the first line not linked that way (a pump reset, a chain already
 * independent), and at a line imported from Excel: an imported line is
 * corrected from its Excel file or the Global, never moved silently.
 */
class FuelSerieChain
{
    /** Hard stop, a chain never gets anywhere near this many lines. */
    protected const MAX_LINES = 5000;

    /**
     * @return array{count: int, stopped_at_import: bool} the lines moved
     */
    public static function propagate(FuelMovement $line, ?float $oldEnd): array
    {
        $newEnd = $line->serie_end === null ? null : (float) $line->serie_end;
        $result = ['count' => 0, 'stopped_at_import' => false];
        if ($oldEnd === null || $newEnd === null || abs($newEnd - $oldEnd) < 0.005 || ! $line->fuel_tank_id) {
            return $result;
        }

        $visited = [$line->id => true];
        $prevOld = $oldEnd;
        $prevNew = $newEnd;
        $from = $line->date->toDateString();

        while ($result['count'] < self::MAX_LINES) {
            $next = FuelMovement::query()
                ->where('fuel_tank_id', $line->fuel_tank_id)
                ->where('type', 'exit')
                ->where('date', '>=', $from)
                ->whereNotIn('id', array_keys($visited))
                ->whereBetween('serie_start', [$prevOld - 0.5, $prevOld + 0.5])
                ->orderBy('date')->orderByRaw("COALESCE(time, '00:00:00')")->orderBy('id')
                ->first();
            if (! $next) {
                break;
            }
            if ($next->origin === 'import') {
                $result['stopped_at_import'] = true;
                break;
            }

            $visited[$next->id] = true;
            $oldNextEnd = $next->serie_end === null ? null : (float) $next->serie_end;
            $start = $prevNew;
            $end = round($start + (float) $next->quantity, 2);
            $next->update(['serie_start' => $start, 'serie_end' => $end]);
            $result['count']++;

            if ($oldNextEnd === null) {
                break;
            }
            $prevOld = $oldNextEnd;
            $prevNew = $end;
            $from = $next->date->toDateString();
        }

        return $result;
    }
}
