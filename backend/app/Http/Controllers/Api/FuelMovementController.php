<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Concerns\InteractsWithSites;
use App\Http\Controllers\Controller;
use App\Models\FuelMovement;
use App\Models\FuelMovementOverride;
use App\Models\FuelTank;
use App\Models\FuelVehicle;
use App\Services\AuditLogger;
use App\Services\FuelSerieChain;
use App\Services\FuelConsumptionService;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

/**
 * Hand corrections from Consommation > Global: add a SORTIE the Excel file
 * missed, fix a typo'd code/counter/quantity, or remove a bogus line.
 *
 * Every correction survives the next re-import of the citerne's Excel file:
 * an added row is `origin = manual` (never deleted by an import), and an
 * edit/deletion of an imported row is recorded as a FuelMovementOverride
 * that FuelImportService re-applies. Compteur début / Parcours /
 * Consommation are never typed — the whole chain is recalculated after
 * each change, exactly like after an import.
 */
class FuelMovementController extends Controller
{
    use InteractsWithSites;

    public function __construct(protected FuelConsumptionService $consumption) {}

    public function store(Request $request)
    {
        $data = $this->validated($request);
        $tank = FuelTank::findOrFail($request->input('fuel_tank_id'));
        $this->ensureTankAccess($request, $tank);

        $movement = FuelMovement::create($data + [
            'fuel_tank_id' => $tank->id,
            // A shared citerne: the line counts for the vehicle's site.
            'site_id' => $tank->lineSite($data['vehicle_code'] ?? null),
            'type' => 'exit',
            'origin' => 'manual',
        ]);
        $this->consumption->recalculate();
        AuditLogger::log('fuel.movement_created', "Sortie ajoutée à la main : {$movement->vehicle_code}, {$movement->quantity} L le {$movement->date->format('d/m/Y')} ({$tank->name})", $movement->site_id, $movement);

        return response()->json($movement, 201);
    }

    public function update(Request $request, FuelMovement $fuelMovement)
    {
        $this->ensureEditable($request, $fuelMovement);
        $data = $this->withLinkedFields($fuelMovement, $this->validated($request));
        $old = $fuelMovement->only(array_keys($data));
        $oldEnd = $fuelMovement->serie_end === null ? null : (float) $fuelMovement->serie_end;

        $chain = DB::transaction(function () use ($request, $fuelMovement, $data, $oldEnd) {
            if ($fuelMovement->origin !== 'import') {
                // A hand-added row can also move to another citerne of the same site.
                $tank = FuelTank::findOrFail($request->input('fuel_tank_id', $fuelMovement->fuel_tank_id));
                $this->ensureTankAccess($request, $tank);
                $site = $tank->lineSite($data['vehicle_code'] ?? $fuelMovement->vehicle_code);
                $fuelMovement->update($data + ['fuel_tank_id' => $tank->id, 'site_id' => $site]);

                // The bons served after it follow its new série fin (FuelSerieChain).
                return FuelSerieChain::propagate($fuelMovement->fresh(), $oldEnd);
            }

            $this->remember($request, $fuelMovement, 'update', $data);
            $fuelMovement->update($data + ['edited' => true]);

            return FuelSerieChain::propagate($fuelMovement->fresh(), $oldEnd);
        });

        $this->consumption->recalculate();
        AuditLogger::log('fuel.movement_updated', "Sortie {$fuelMovement->vehicle_code} du {$fuelMovement->date->format('d/m/Y')} modifiée depuis le Global", $fuelMovement->site_id, $fuelMovement, $old, $data);

        return response()->json($fuelMovement->fresh()->toArray() + ['chain' => $chain]);
    }

    public function destroy(Request $request, FuelMovement $fuelMovement)
    {
        $this->ensureEditable($request, $fuelMovement);

        DB::transaction(function () use ($request, $fuelMovement) {
            if ($fuelMovement->origin === 'import') {
                $this->remember($request, $fuelMovement, 'delete');
            }
            $fuelMovement->delete();
        });

        $this->consumption->recalculate();
        AuditLogger::log('fuel.movement_deleted', "Sortie {$fuelMovement->vehicle_code} ({$fuelMovement->quantity} L) du {$fuelMovement->date->format('d/m/Y')} supprimée depuis le Global", $fuelMovement->site_id, $fuelMovement);

        return response()->noContent();
    }

    protected function ensureEditable(Request $request, FuelMovement $movement): void
    {
        $movement->tank ? $this->ensureTankAccess($request, $movement->tank) : $this->ensureSiteAccess($request, $movement->site_id);
        abort_if($movement->type !== 'exit', 422, 'Seules les sorties du Global peuvent être modifiées ici.');
    }

    protected function remember(Request $request, FuelMovement $movement, string $action, ?array $data = null): void
    {
        FuelMovementOverride::updateOrCreate(
            ['fuel_tank_id' => $movement->fuel_tank_id, 'fingerprint' => $movement->fingerprint],
            ['action' => $action, 'data' => $data, 'user_id' => $request->user()?->id],
        );
    }

    protected function validated(Request $request): array
    {
        $request->merge(['vehicle_code' => FuelVehicle::normalizeCode($request->input('vehicle_code'))]);

        $data = $request->validate([
            'fuel_tank_id' => [$request->isMethod('post') ? 'required' : 'sometimes', 'integer', 'exists:fuel_tanks,id'],
            'date' => ['required', 'date'],
            'time' => ['nullable', 'date_format:H:i'],
            'vehicle_code' => ['required', 'string', 'max:60'],
            'odometer' => ['nullable', 'numeric', 'min:0'],
            'quantity' => ['required', 'numeric', 'gt:0', 'max:100000'],
            'remark' => ['nullable', 'string', 'max:255'],
            'bon_number' => ['sometimes', 'nullable', 'string', 'max:30'],
        ], [
            'quantity.gt' => 'La quantité doit être supérieure à 0.',
        ]);
        unset($data['fuel_tank_id']);
        $data['time'] = isset($data['time']) ? $data['time'].':00' : null;
        if (array_key_exists('bon_number', $data)) {
            $data['bon_number'] = trim((string) $data['bon_number']) ?: null;
        }

        return $data;
    }

    /**
     * A correction made in the Global must read the same in Détail citernes and
     * Bons carburant (user's rule, 2026-12-02) — they show this same row, but
     * also its série / immatriculation, which depend on what was corrected:
     * - litres changed → série fin = série départ + litres (the pump rule the
     *   bon form applies too), so the citerne sheet stays coherent;
     * - code changed → the Excel's own plate text (plate_label) belonged to the
     *   old vehicle: dropped, so the new vehicle's matricule shows.
     * For an imported row these go into its override as well (kept on re-import).
     */
    protected function withLinkedFields(FuelMovement $movement, array $data): array
    {
        if ($movement->serie_start !== null && abs((float) $data['quantity'] - (float) $movement->quantity) > 0.0001) {
            $data['serie_end'] = round((float) $movement->serie_start + (float) $data['quantity'], 2);
        }
        if ($movement->plate_label !== null && $data['vehicle_code'] !== $movement->vehicle_code) {
            $data['plate_label'] = null;
        }

        return $data;
    }
}
