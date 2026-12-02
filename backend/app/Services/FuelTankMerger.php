<?php

namespace App\Services;

use App\Models\FuelTank;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use RuntimeException;

/**
 * Puts back together a citerne that was created once per site (user's rule,
 * 2026-12-02: "Citerne LOUTA 2" of Louta and "Citerne LOUTA 2" of Jet are the
 * same real citerne — its data must not be split in two).
 *
 * Citernes with the same name (spaces / case ignored) become ONE: the copy
 * holding the most lines is kept, the others' sites are added to it
 * (`fuel_tank_site`) and all their lines move into it:
 *  - an imported Excel line already present in the kept citerne (same
 *    fingerprint = the same sheet line imported on both sites) is a copy and
 *    is dropped, so nothing is counted twice;
 *  - every other line (other imported lines, bons, livraisons, hand lines)
 *    moves with its photos; livraisons and hand corrections follow too.
 * Then each SORTIE of the shared citerne counts for its vehicle's site
 * (FuelTank::lineSite) and consumption is recalculated. Nothing is lost: a
 * copy is only deleted once it holds no line any more.
 */
class FuelTankMerger
{
    /** @return array<int, array<string, mixed>> one summary per merged name */
    public function mergeSameNames(): array
    {
        $groups = FuelTank::orderBy('id')->get()->groupBy(fn (FuelTank $t) => FuelTank::normalizeName($t->name))
            ->filter(fn ($g) => $g->count() > 1);
        if ($groups->isEmpty()) {
            return [];
        }

        $summaries = [];
        DB::transaction(function () use ($groups, &$summaries) {
            foreach ($groups as $name => $tanks) {
                $counts = DB::table('fuel_movements')->whereIn('fuel_tank_id', $tanks->pluck('id'))
                    ->groupBy('fuel_tank_id')->pluck(DB::raw('COUNT(*)'), 'fuel_tank_id');
                $main = $tanks->sortBy([fn ($a, $b) => ($counts[$b->id] ?? 0) <=> ($counts[$a->id] ?? 0), fn ($a, $b) => $a->id <=> $b->id])->first();
                $summary = ['name' => $name, 'kept' => $main->id, 'merged' => [], 'moved' => 0, 'duplicates_dropped' => 0];

                foreach ($tanks->where('id', '!=', $main->id) as $copy) {
                    [$moved, $dropped] = $this->mergeInto($main, $copy);
                    $summary['merged'][] = $copy->id;
                    $summary['moved'] += $moved;
                    $summary['duplicates_dropped'] += $dropped;
                }
                $this->reassignSites($main->fresh());
                $summaries[] = $summary;
            }
        });

        app(FuelConsumptionService::class)->recalculate();
        Log::info('Citernes communes : fusion des citernes du même nom', $summaries);

        return $summaries;
    }

    /** @return array{0: int, 1: int} lines moved, duplicate copies dropped */
    protected function mergeInto(FuelTank $main, FuelTank $copy): array
    {
        // 1. The copy's sites now use the kept citerne.
        $sites = array_diff([(int) $copy->site_id, ...DB::table('fuel_tank_site')->where('fuel_tank_id', $copy->id)->pluck('site_id')->map(fn ($id) => (int) $id)->all()], [(int) $main->site_id]);
        if ($sites) {
            $main->sharedSites()->syncWithoutDetaching(array_values(array_unique($sites)));
        }

        // 2. Imported lines already in the kept citerne: the same sheet imported twice.
        $known = array_flip(DB::table('fuel_movements')->where('fuel_tank_id', $main->id)->where('origin', 'import')
            ->whereNotNull('fingerprint')->pluck('fingerprint')->all());
        $duplicates = DB::table('fuel_movements')->where('fuel_tank_id', $copy->id)->where('origin', 'import')
            ->whereNotNull('fingerprint')->get(['id', 'fingerprint'])
            ->filter(fn ($r) => isset($known[$r->fingerprint]))->pluck('id');
        foreach ($duplicates->chunk(1000) as $ids) {
            DB::table('fuel_bon_attachments')->whereIn('fuel_movement_id', $ids)->exists()
                && throw new RuntimeException("Ligne importée avec photos dans {$copy->name} : fusion arrêtée.");
            DB::table('fuel_deliveries')->whereIn('fuel_movement_id', $ids)->update(['fuel_movement_id' => null]);
            DB::table('fuel_movements')->whereIn('id', $ids)->delete();
        }

        // 3. Everything else moves (photos follow the line, they hang on its id).
        $moved = DB::table('fuel_movements')->where('fuel_tank_id', $copy->id)->update(['fuel_tank_id' => $main->id]);
        DB::table('fuel_deliveries')->where('fuel_tank_id', $copy->id)->update(['fuel_tank_id' => $main->id, 'tank_label' => $main->name]);

        // 4. Hand corrections of the Global (keyed by fingerprint, unique per citerne).
        $mainOverrides = array_flip(DB::table('fuel_movement_overrides')->where('fuel_tank_id', $main->id)->pluck('fingerprint')->all());
        foreach (DB::table('fuel_movement_overrides')->where('fuel_tank_id', $copy->id)->get(['id', 'fingerprint']) as $o) {
            isset($mainOverrides[$o->fingerprint])
                ? DB::table('fuel_movement_overrides')->where('id', $o->id)->delete()
                : DB::table('fuel_movement_overrides')->where('id', $o->id)->update(['fuel_tank_id' => $main->id]);
        }

        // 5. The copy is empty now — only then is it removed (its lines would cascade).
        if (DB::table('fuel_movements')->where('fuel_tank_id', $copy->id)->exists()) {
            throw new RuntimeException("La citerne {$copy->name} (#{$copy->id}) n'a pas pu être vidée : fusion arrêtée.");
        }
        DB::table('fuel_tank_site')->where('fuel_tank_id', $copy->id)->delete();
        DB::table('fuel_tanks')->where('id', $copy->id)->delete();

        return [$moved, $duplicates->count()];
    }

    /** Each SORTIE of a shared citerne counts for its vehicle's site (FuelTank::lineSite). */
    public function reassignSites(FuelTank $tank): void
    {
        $sites = $tank->siteIds();
        if (count($sites) < 2) {
            return;
        }
        $in = implode(',', $sites);
        DB::update(
            "UPDATE fuel_movements m LEFT JOIN fuel_vehicles v ON v.code = m.vehicle_code
             SET m.site_id = CASE WHEN v.site_id IN ({$in}) THEN v.site_id ELSE ? END
             WHERE m.fuel_tank_id = ? AND m.type = 'exit'",
            [(int) $tank->site_id, $tank->id],
        );
    }
}
