<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * "Matriculation": maps the short code keyed in at the pump (E81, D240,
 * 85751...) to its full registration / designation. Company-wide, not
 * site-scoped — the same engine can be refuelled from any site's citerne.
 */
class FuelVehicle extends Model
{
    protected $fillable = ['code', 'fleet_code', 'matricule', 'type', 'brand', 'unit', 'site_id', 'chassis_number', 'status', 'notes', 'sort_order'];

    protected $attributes = ['status' => 'en_service'];

    /** Matériel session: where the vehicle works and what state it is in. */
    public const STATUSES = ['en_service' => 'En service', 'en_panne' => 'En panne', 'deplacement' => 'En déplacement', 'hors_service' => 'Hors service'];

    public function site(): BelongsTo
    {
        return $this->belongsTo(Site::class);
    }

    /** Counter unit of each camion make: Sinotruk is hour-metered like the engins, MAN / Renault run on km. */
    public const BRAND_UNITS = ['sinotruk' => 'h', 'man' => 'km', 'renault' => 'km'];

    /**
     * The code keyed at the pump for a Matériel "code parc": the D… / E…
     * number when there is one ("D66 ARR" → D66, "Niveleuse-E76" → E76),
     * else the digits of a plate ("75356A55" → 75356, how the light vehicles
     * are keyed), else the code parc itself. Matériel shows `fleet_code`;
     * Consommation matches on `code`.
     */
    public static function pumpCodeFor(string $fleetCode, ?string $plate): string
    {
        if ($code = FuelAssignment::codeFromLabel($fleetCode)) {
            return $code;
        }
        if ($plate && preg_match('/^(\d{3,6})-?[A-Z]/', $plate, $m)) {
            return $m[1];
        }

        return (string) self::normalizeCode($fleetCode);
    }

    /**
     * Same normalization for every code, whether it comes from an import or
     * a form — "85751", 85751 and 85751.0 must all match the same vehicle.
     */
    public static function normalizeCode(mixed $value): ?string
    {
        if ($value === null) {
            return null;
        }
        if (is_float($value) || is_int($value)) {
            $value = floor((float) $value) == (float) $value ? (string) (int) $value : (string) $value;
        }
        $code = strtoupper(trim(preg_replace('/\s+/', ' ', (string) $value)));

        if (preg_match('/^\d+\.0+$/', $code)) {
            $code = (string) (int) $code;
        }

        return $code === '' ? null : $code;
    }

    /**
     * Counter unit, first match wins:
     * 1. the vehicle's own `unit` (Matriculation "Compteur"), e.g. the D77
     *    water truck runs on a km odometer;
     * 2. a camion's make (`brand`, see BRAND_UNITS): Sinotruk = heures,
     *    MAN / Renault = km — never for an engin (E…), always in hours;
     * 3. a numeric plate prefix (85751...) is a km odometer (L/100 km);
     * 4. a D camion without a marque follows its site's default make
     *    (`sites.truck_unit`: Louta = Sinotruk, the other sites = MAN);
     * 5. everything else — E engins, CADEX N04... — is an hour meter (L/h).
     */
    public static function unitFor(?string $code, ?string $override = null, ?string $siteTruckUnit = null, ?string $brand = null): string
    {
        if ($override === 'km' || $override === 'h') {
            return $override;
        }
        if ($brand !== null && isset(self::BRAND_UNITS[$brand]) && ! str_starts_with((string) $code, 'E')) {
            return self::BRAND_UNITS[$brand];
        }
        if ($code !== null && ctype_digit($code)) {
            return 'km';
        }
        if ($code !== null && str_starts_with($code, 'D') && ($siteTruckUnit === 'km' || $siteTruckUnit === 'h')) {
            return $siteTruckUnit;
        }

        return 'h';
    }

    /** SQL twin of unitFor() === 'km', for aggregates (needs fuel_vehicles joined as `v` and sites as `s`). */
    /** Types that make a vehicle a citerne de gasoil (any case). "CITERNE MOBILE" is NOT one (user's rule, 2026-12-03). */
    public const TANK_TYPES = ['CITERNE', 'CITERNE DE GASOIL'];

    /**
     * A vehicle declared as a citerne de gasoil (type "Citerne" or "CITERNE DE
     * GASOIL", any case): every litre it takes is a TRANSFER between tanks,
     * never consumption.
     */
    public static function isTankType(?string $type): bool
    {
        return $type !== null && in_array(mb_strtoupper(trim($type)), self::TANK_TYPES, true);
    }

    /** SQL twin of isTankType(), needs fuel_vehicles joined as `v`. */
    public const TANK_TYPE_SQL = "UPPER(TRIM(COALESCE(v.type, ''))) IN ('CITERNE', 'CITERNE DE GASOIL')";

    public const KM_SQL = "(COALESCE(v.unit, CASE WHEN fuel_movements.vehicle_code LIKE 'E%' THEN NULL WHEN v.brand = 'sinotruk' THEN 'h' WHEN v.brand IN ('man', 'renault') THEN 'km' END, CASE WHEN fuel_movements.vehicle_code REGEXP '^[0-9]+$' THEN 'km' WHEN fuel_movements.vehicle_code LIKE 'D%' THEN s.truck_unit ELSE 'h' END) = 'km')";
}
