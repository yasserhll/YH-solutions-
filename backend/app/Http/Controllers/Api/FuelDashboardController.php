<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Concerns\ResolvesSingleSite;
use App\Models\FuelDelivery;
use App\Models\FuelTank;
use App\Models\Site;
use App\Services\AuditLogger;
use Carbon\CarbonImmutable;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

/**
 * Dashboard → Gasoil (user's model, 2026-12-10): for ONE site and one month,
 * each citerne's level now (the Détail citernes "Reste", hand corrections
 * included) with its curve over the last 7 days and its last delivery, the
 * day's numbers (transactions, litres, cost, vehicles), the month's
 * (stock, consumed, delivered, gauge gap) and, day by day, the litres
 * consumed and the stock left at the end of the day.
 *
 * Extends FuelTankDetailController to reuse exactly the same lines and order
 * as the Reste column (sourceRows / applyOrder / corrections), so the
 * dashboard and Détail citernes can never disagree.
 */
class FuelDashboardController extends FuelTankDetailController
{
    use ResolvesSingleSite;

    /** Same rule as the Global: a refill of another citerne is not consumption. */
    protected const TRANSFER_SQL = "(COALESCE(m.vehicle_code, '') LIKE 'CIT%' OR UPPER(TRIM(COALESCE(v.type, ''))) IN ('CITERNE', 'CITERNE DE GASOIL'))";

    /** Days of level history drawn under each citerne. */
    protected const CURVE_DAYS = 7;

    /** Below this share of its capacity a citerne is "bas" (red). */
    public const LOW_SHARE = 0.20;

    public function show(Request $request)
    {
        $siteId = $this->singleSiteId($request);
        $today = CarbonImmutable::today();
        $month = preg_match('/^\d{4}-\d{2}$/', (string) $request->query('month')) ? $request->query('month') : $today->format('Y-m');
        $first = CarbonImmutable::parse($month.'-01');
        if ($first->greaterThan($today)) {
            $first = $today->startOfMonth();
        }
        $last = $first->endOfMonth()->startOfDay();
        $to = $last->lessThan($today) ? $last : $today;
        $from = $first;
        $curveFrom = $to->subDays(self::CURVE_DAYS - 1);

        $tanks = FuelTank::forSites([$siteId])->orderBy('name')->get();
        $tankData = [];
        $dayEnds = [];
        // Each citerne's level the evening before the month: where the stock line starts.
        $carry = [];
        foreach ($tanks as $tank) {
            $t = $this->tankLevels($tank, $from, $to, $curveFrom);
            $dayEnds[$tank->id] = $t['day_ends'];
            $carry[$tank->id] = $t['month_start'];
            unset($t['day_ends'], $t['month_start']);
            $tankData[] = $t;
        }

        // Stock at the end of each day of the month = every citerne's level then.
        $daily = [];
        $consumedByDay = $this->exits($siteId, $from, $to)
            ->groupBy('m.date')->selectRaw('m.date as d, SUM(m.quantity) as litres, COUNT(*) as n')->get()->keyBy('d');
        for ($d = $from; $d->lessThanOrEqualTo($last); $d = $d->addDay()) {
            $key = $d->toDateString();
            $past = $d->lessThanOrEqualTo($to);
            if ($past) {
                foreach ($tanks as $tank) {
                    if (isset($dayEnds[$tank->id][$key])) {
                        $carry[$tank->id] = $dayEnds[$tank->id][$key];
                    }
                }
            }
            $daily[] = [
                'date' => $key,
                'consumed' => $past ? round((float) ($consumedByDay[$key]->litres ?? 0), 2) : null,
                'transactions' => $past ? (int) ($consumedByDay[$key]->n ?? 0) : null,
                'stock' => $past ? round(array_sum($carry), 2) : null,
            ];
        }

        $day = $this->dayStats($siteId, $to);
        $prevDay = $this->dayStats($siteId, $to->subDay());

        // Consumed this month vs the same days of the month before.
        $month = $this->exits($siteId, $from, $to)->selectRaw('COALESCE(SUM(m.quantity), 0) as litres, COUNT(*) as n')->first();
        $prevFrom = $from->subMonthNoOverflow();
        $prevTo = $prevFrom->addDays(min($from->diffInDays($to), $prevFrom->daysInMonth - 1));
        $prevMonth = (float) $this->exits($siteId, $prevFrom, $prevTo)->sum('m.quantity');

        $showPrices = $this->currentUser($request)->role !== 'pompiste';
        $pmp = $showPrices ? $this->pmp($siteId, $from, $to) : null;
        $deliveries = $this->deliveries($siteId, $from, $to, $showPrices);

        $capacity = array_sum(array_map(fn ($t) => (float) ($t['capacity'] ?? 0), $tankData));
        $stock = array_sum(array_map(fn ($t) => (float) $t['level'], $tankData));

        return response()->json([
            'site_id' => $siteId,
            'site_name' => Site::whereKey($siteId)->value('name'),
            'month' => $first->format('Y-m'),
            'from' => $from->toDateString(),
            'to' => $to->toDateString(),
            'is_today' => $to->equalTo($today),
            'curve_from' => $curveFrom->toDateString(),
            'low_share' => self::LOW_SHARE,
            'can_edit_capacity' => $showPrices,
            'tanks' => $tankData,
            'day' => $day + [
                'cost' => $pmp !== null ? round($day['litres'] * $pmp, 2) : null,
            ],
            'previous_day' => $prevDay + [
                'cost' => $pmp !== null ? round($prevDay['litres'] * $pmp, 2) : null,
            ],
            'stock' => [
                'litres' => round($stock, 2),
                'capacity' => $capacity > 0 ? round($capacity, 2) : null,
                'at' => collect($tankData)->pluck('last_line_at')->filter()->max(),
            ],
            'consumed' => [
                'litres' => round((float) $month->litres, 2),
                'transactions' => (int) $month->n,
                'previous' => round($prevMonth, 2),
                'previous_from' => $prevFrom->toDateString(),
                'previous_to' => $prevTo->toDateString(),
            ],
            'pmp' => $pmp,
            'deliveries' => $deliveries,
            'daily' => $daily,
        ]);
    }

    /** PUT /fuel/dashboard/tanks/{fuelTank}/capacity — typed by a responsable / SuperAdmin. */
    public function updateCapacity(Request $request, FuelTank $fuelTank)
    {
        $this->ensureTankAccess($request, $fuelTank);
        abort_if($this->currentUser($request)->role === 'pompiste', 403, 'Seul un responsable peut changer la capacité.');
        $data = $request->validate(['capacity' => ['nullable', 'numeric', 'min:100', 'max:10000000']]);
        $old = $fuelTank->capacity;
        $fuelTank->update(['capacity' => $data['capacity'] ?? null]);
        AuditLogger::log('fuel.tank_capacity', "Capacité de {$fuelTank->name} : ".($data['capacity'] !== null ? number_format((float) $data['capacity'], 0, ',', ' ').' L' : 'effacée'),
            $fuelTank->site_id, $fuelTank, ['capacity' => $old], ['capacity' => $data['capacity'] ?? null]);

        return response()->json(['capacity' => $fuelTank->capacity === null ? null : (float) $fuelTank->capacity]);
    }

    /**
     * The citerne's level line after line (Détail citernes' Reste, same
     * order, same corrections) up to the end of the period.
     */
    protected function tankLevels(FuelTank $tank, CarbonImmutable $from, CarbonImmutable $to, CarbonImmutable $curveFrom): array
    {
        $rows = $this->applyOrder(DB::query()->fromSub($this->sourceRows($tank), 'm')
            ->select('m.id', 'm.type', 'm.quantity', 'm.date', 'm.time', 'm.origin', 'm.supplier'))->get();
        $corrections = array_map(fn ($c) => (float) $c->reste, $this->corrections($tank, $rows->pluck('id')->all()));

        $toKey = $to->toDateString();
        $fromKey = $from->toDateString();
        $curveKey = $curveFrom->toDateString();
        $balance = 0.0;
        $max = 0.0;
        $monthStart = 0.0;
        $curveStart = 0.0;
        $dayEnds = [];
        $points = [];
        $lastAt = null;
        $lastEntry = null;
        $prevTs = 0;
        foreach ($rows as $r) {
            $date = substr((string) $r->date, 0, 10);
            if ($date > $toKey) {
                break;
            }
            $balance += $r->type === 'entry' ? (float) $r->quantity : -(float) $r->quantity;
            if (isset($corrections[$r->id])) {
                $balance = $corrections[$r->id];
            }
            if ($date < $fromKey) {
                $monthStart = $balance;
            }
            $max = max($max, $balance);
            $dayEnds[$date] = round($balance, 2);
            $lastAt = $date.' '.($r->time ? substr((string) $r->time, 0, 5) : '');

            if ($r->type === 'entry') {
                $lastEntry = ['date' => $date, 'time' => $r->time ? substr((string) $r->time, 0, 5) : null, 'litres' => round((float) $r->quantity, 2),
                    'supplier' => $r->supplier, 'origin' => $r->origin, 'level_after' => round($balance, 2)];
            }

            if ($date < $curveKey) {
                $curveStart = $balance;

                continue;
            }
            // The curve's x axis is time; a line without an hour (or served
            // before the previous one by the pump order) sits just after it.
            $ts = strtotime($date.' '.($r->time ?: '00:00:00'));
            $ts = max($ts, $prevTs + 60);
            $prevTs = $ts;
            $points[] = ['t' => $ts * 1000, 'level' => round($balance, 2), 'entry' => $r->type === 'entry', 'litres' => round((float) $r->quantity, 2)];
        }

        $capacity = $tank->capacity !== null ? (float) $tank->capacity : null;
        $estimated = $capacity === null && $max > 0;
        if ($estimated) {
            $capacity = ceil($max / 1000) * 1000;
        }

        return [
            'id' => $tank->id,
            'name' => $tank->name,
            'level' => round($balance, 2),
            'capacity' => $capacity,
            'capacity_estimated' => $estimated,
            'capacity_typed' => $tank->capacity !== null ? (float) $tank->capacity : null,
            'last_line_at' => $lastAt ? trim($lastAt) : null,
            'last_entry' => $lastEntry,
            'curve_start' => round($curveStart, 2),
            'points' => $points,
            'month_start' => round($monthStart, 2),
            'day_ends' => $dayEnds,
        ];
    }

    /** The site's SORTIEs to vehicles (transfers between citernes excluded), like the Global. */
    protected function exits(int $siteId, CarbonImmutable $from, CarbonImmutable $to)
    {
        return DB::table('fuel_movements as m')
            ->leftJoin('fuel_vehicles as v', 'v.code', '=', 'm.vehicle_code')
            ->where('m.site_id', $siteId)->where('m.type', 'exit')
            ->whereBetween('m.date', [$from->toDateString(), $to->toDateString()])
            ->whereRaw('NOT '.self::TRANSFER_SQL);
    }

    /** One day's transactions, litres, vehicles and busiest hour. */
    protected function dayStats(int $siteId, CarbonImmutable $day): array
    {
        $totals = $this->exits($siteId, $day, $day)
            ->selectRaw('COUNT(*) as n, COALESCE(SUM(m.quantity), 0) as litres, COUNT(DISTINCT m.vehicle_code) as vehicles')->first();
        $peak = $this->exits($siteId, $day, $day)->whereNotNull('m.time')
            ->groupByRaw('HOUR(m.time)')->selectRaw('HOUR(m.time) as h, SUM(m.quantity) as litres')
            ->orderByDesc('litres')->first();

        return [
            'date' => $day->toDateString(),
            'transactions' => (int) $totals->n,
            'litres' => round((float) $totals->litres, 2),
            'vehicles' => (int) $totals->vehicles,
            'peak_hour' => $peak ? (int) $peak->h : null,
        ];
    }

    /**
     * Prix moyen pondéré (HT) of the site's priced deliveries in the period,
     * else of its last 90 days — null when nothing was priced.
     */
    protected function pmp(int $siteId, CarbonImmutable $from, CarbonImmutable $to): ?float
    {
        foreach ([[$from, $to], [$to->subDays(90), $to]] as [$a, $b]) {
            $r = FuelDelivery::where('site_id', $siteId)->whereBetween('date', [$a->toDateString(), $b->toDateString()])
                ->where(fn ($q) => $q->whereNotNull('amount')->orWhereNotNull('unit_price'))
                ->selectRaw('SUM(COALESCE(amount, quantity * unit_price)) as montant, SUM(quantity) as litres')->first();
            if ($r && (float) $r->litres > 0) {
                return round((float) $r->montant / (float) $r->litres, 4);
            }
        }

        return null;
    }

    /** The month's deliveries: count, litres, amount HT, and the gauge gap where both gauges were read. */
    protected function deliveries(int $siteId, CarbonImmutable $from, CarbonImmutable $to, bool $showPrices): array
    {
        $r = FuelDelivery::where('site_id', $siteId)->whereBetween('date', [$from->toDateString(), $to->toDateString()])
            ->selectRaw('COUNT(*) as n, COALESCE(SUM(quantity), 0) as litres,
                SUM(COALESCE(amount, quantity * unit_price)) as montant,
                SUM(CASE WHEN gauge_before_l IS NOT NULL AND gauge_after_l IS NOT NULL THEN gauge_after_l - gauge_before_l - quantity END) as ecart,
                SUM(gauge_before_l IS NOT NULL AND gauge_after_l IS NOT NULL) as measured,
                SUM(CASE WHEN gauge_before_l IS NOT NULL AND gauge_after_l IS NOT NULL THEN quantity END) as measured_litres')->first();

        return [
            'count' => (int) $r->n,
            'litres' => round((float) $r->litres, 2),
            'amount' => $showPrices && $r->montant !== null ? round((float) $r->montant, 2) : null,
            'gap' => (int) $r->measured > 0 ? round((float) $r->ecart, 2) : null,
            'measured' => (int) $r->measured,
            'measured_litres' => round((float) ($r->measured_litres ?? 0), 2),
        ];
    }
}
