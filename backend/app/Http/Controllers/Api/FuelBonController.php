<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Concerns\InteractsWithSites;
use App\Http\Controllers\Controller;
use App\Models\FuelAssignment;
use App\Models\FuelBonAttachment;
use App\Models\FuelMovement;
use App\Models\FuelTank;
use App\Models\FuelVehicle;
use App\Models\Site;
use App\Services\AuditLogger;
use App\Services\FuelSerieChain;
use App\Services\FuelConsumptionService;
use Illuminate\Http\Request;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;

/**
 * "Bons carburant" session: the pompiste picks a citerne of its site and
 * types each paper BON (n° bon, date / heure, société, séries départ / fin,
 * véhicule, compteur, litres, conducteur) with photos as proof.
 *
 * A bon IS a SORTIE line of that citerne (`fuel_movements`, origin = 'bon'),
 * exactly the line the citerne's Excel sheet would hold, so the Global, the
 * daily Rapport and the consumption chain use it with nothing else to do.
 * A re-import of the citerne's Excel never deletes a bon, and skips the
 * Excel line carrying the same n° de bon (FuelImportService).
 */
class FuelBonController extends Controller
{
    use InteractsWithSites;

    public function __construct(protected FuelConsumptionService $consumption) {}

    /** The citernes of the user's sites, with the pump index the next bon starts from. */
    public function tanks(Request $request)
    {
        $sites = $this->scopeToSite(Site::query()->select('id'), $request, 'id');
        $tanks = FuelTank::with(['site:id,name', 'sharedSites:id,name'])->forSites($sites)->orderBy('name')->get();
        $today = now()->toDateString();

        $stats = DB::table('fuel_movements')
            ->whereIn('fuel_tank_id', $tanks->pluck('id'))
            ->where('type', 'exit')
            ->groupBy('fuel_tank_id')
            ->get([
                'fuel_tank_id',
                DB::raw("SUM(origin = 'bon') as bons"),
                DB::raw("SUM(date = '{$today}') as today_count"),
                DB::raw("SUM(CASE WHEN date = '{$today}' THEN quantity ELSE 0 END) as today_litres"),
                DB::raw('MAX(date) as last_date'),
            ])->keyBy('fuel_tank_id');

        return response()->json($tanks->map(fn (FuelTank $tank) => [
            'id' => $tank->id,
            'name' => $tank->name,
            'site' => $tank->siteInfo(),
            'shared_sites' => $tank->sharedSites->map(fn ($s) => ['id' => $s->id, 'name' => $s->name])->values(),
            'last_serie' => $this->lastSerie($tank->id),
            ...$this->nextBon($tank->id),
            'bons' => (int) ($stats[$tank->id]->bons ?? 0),
            'today_count' => (int) ($stats[$tank->id]->today_count ?? 0),
            'today_litres' => round((float) ($stats[$tank->id]->today_litres ?? 0), 2),
            'last_date' => $stats[$tank->id]->last_date ?? null,
        ]));
    }

    /** The citerne's sorties, newest first, laid out like its Excel sheet. */
    public function index(Request $request)
    {
        $tank = $this->tank($request, $request->query('fuel_tank_id'));
        $query = FuelMovement::query()
            ->from('fuel_movements as m')
            ->leftJoin('fuel_vehicles as v', 'v.code', '=', 'm.vehicle_code')
            ->leftJoin('users as u', 'u.id', '=', 'm.created_by')
            ->where('m.fuel_tank_id', $tank->id)
            ->where('m.type', 'exit')
            ->when($request->query('date_from'), fn ($q, $d) => $q->where('m.date', '>=', $d))
            ->when($request->query('date_to'), fn ($q, $d) => $q->where('m.date', '<=', $d))
            ->when($request->boolean('bons_only'), fn ($q) => $q->where('m.origin', 'bon'))
            ->when($request->query('search'), function ($q, $search) {
                $like = '%'.trim($search).'%';
                $q->where(fn ($w) => $w->where('m.bon_number', 'like', $like)
                    ->orWhere('m.vehicle_code', 'like', $like)
                    ->orWhere('v.fleet_code', 'like', $like)
                    ->orWhere('v.matricule', 'like', $like)
                    ->orWhere('m.driver_name', 'like', $like));
            });

        $totals = (clone $query)->selectRaw('COUNT(*) as count, COALESCE(SUM(m.quantity), 0) as litres')->first();

        $page = $query
            ->select('m.*', 'v.matricule', 'v.fleet_code', 'v.type as vehicle_type', 'u.name as creator_name')
            ->selectRaw('(SELECT COUNT(*) FROM fuel_bon_attachments a WHERE a.fuel_movement_id = m.id) as attachments_count')
            ->orderByDesc('m.date')->orderByDesc('m.time')->orderByDesc('m.id')
            ->paginate(min((int) $request->query('per_page', 50), 200));

        return response()->json([
            ...$page->toArray(),
            'totals' => ['count' => (int) $totals->count, 'litres' => round((float) $totals->litres, 2)],
            'last_serie' => $this->lastSerie($tank->id),
        ]);
    }

    /**
     * Every vehicle of the fleet for the vehicle picker / QR scan — the
     * citerne's own site first: a vehicle of another site (déplacement)
     * still refuels here (E43 of Mzinda at Louta). Each one comes with its
     * conducteurs of the 1st / 2nd shift from its site's affectation.
     */
    public function vehicles(Request $request)
    {
        $tank = $this->tank($request, $request->query('fuel_tank_id'));
        $drivers = FuelAssignment::get(['site_id', 'code', 'driver_1', 'driver_2'])
            ->keyBy(fn ($a) => $a->site_id.'|'.$a->code);
        $sites = Site::pluck('name', 'id');

        $vehicles = FuelVehicle::query()
            ->orderByRaw('site_id IS NULL')
            ->orderByRaw('site_id = ? DESC', [$tank->siteForUser($request->user())])
            ->orderByRaw('sort_order IS NULL')->orderBy('sort_order')->orderBy('code')
            ->get(['id', 'code', 'fleet_code', 'matricule', 'type', 'status', 'site_id'])
            ->map(function (FuelVehicle $v) use ($drivers, $sites, $tank) {
                $a = $drivers[$v->site_id.'|'.$v->code] ?? $drivers[$tank->site_id.'|'.$v->code] ?? null;

                return [
                    ...$v->only(['id', 'code', 'fleet_code', 'matricule', 'type', 'status', 'site_id']),
                    'site_name' => $v->site_id ? ($sites[$v->site_id] ?? null) : null,
                    'driver_1' => $a?->driver_1,
                    'driver_2' => $a?->driver_2,
                ];
            });

        // A MOBILE citerne can also fill a FIXED one (user's rule, 2026-12-11):
        // EVERY fixed citerne, whatever its site (a mobile of Louta may fill
        // Ben Guerir's), its own sites' first; offered like vehicles, code =
        // FuelTank::transferCode() ("CITERNE LOUTA 1"), shown in blue.
        if ($tank->mobileNumber() !== null) {
            $own = $tank->siteIds();
            $fixed = FuelTank::where('id', '<>', $tank->id)->orderBy('name')->get()
                ->filter(fn (FuelTank $t) => $t->mobileNumber() === null)
                ->sortBy(fn (FuelTank $t) => [array_intersect($t->siteIds(), $own) ? 0 : 1, $sites[$t->site_id] ?? '', $t->name])
                ->map(fn (FuelTank $t) => [
                    'id' => -$t->id,
                    'code' => $t->transferCode(),
                    'fleet_code' => $t->name,
                    'matricule' => null,
                    'type' => 'CITERNE FIXE',
                    'status' => 'en_service',
                    'site_id' => $t->site_id,
                    'site_name' => $sites[$t->site_id] ?? null,
                    'driver_1' => null,
                    'driver_2' => null,
                    'fixed_tank_id' => $t->id,
                ]);
            $vehicles = $vehicles->concat($fixed->values());
        }

        return response()->json($vehicles->values());
    }

    /** The vehicle's last refuel on this site (to check the compteur being typed). */
    public function lastRefuel(Request $request)
    {
        $tank = $this->tank($request, $request->query('fuel_tank_id'));
        $code = FuelVehicle::normalizeCode($request->query('vehicle_code'));
        $last = $code === null ? null : FuelMovement::whereIn('site_id', $tank->siteIds())
            ->where('type', 'exit')->where('vehicle_code', $code)
            ->when($request->query('except'), fn ($q, $id) => $q->where('id', '!=', $id))
            ->orderByDesc('date')->orderByDesc('time')->orderByDesc('id')
            ->first(['date', 'time', 'odometer', 'quantity', 'driver_name']);

        return response()->json($last);
    }

    public function store(Request $request)
    {
        $tank = $this->tank($request, $request->input('fuel_tank_id'));
        $data = $this->validated($request, $tank);
        $warning = $this->duplicateBonWarning($tank, $data['bon_number'], $data['date']);
        $data['vehicle_code'] = $this->knownVehicleCode($request, $data['vehicle_code']);
        $request->validate(
            ['attachments' => ['required', 'array', 'min:1']],
            ['attachments.required' => 'Ajoutez au moins une photo du bon comme preuve.', 'attachments.min' => 'Ajoutez au moins une photo du bon comme preuve.'],
        );

        $user = $request->user();
        $bon = DB::transaction(function () use ($request, $tank, $data, $user) {
            $this->addUnknownVehicle($request, $tank, $data['vehicle_code']);
            $bon = FuelMovement::create($data + [
                'fuel_tank_id' => $tank->id,
                // A shared citerne: the bon counts for the vehicle's site (FuelTank::lineSite).
                'site_id' => $tank->lineSite($data['vehicle_code']),
                'type' => 'exit',
                'origin' => 'bon',
                'created_by' => $user->id,
                'created_at' => now(),
            ]);
            $this->storeFiles($request, $bon);

            return $bon;
        });

        $this->consumption->recalculate();
        AuditLogger::log('bon.created', "Bon n° {$bon->bon_number} : {$bon->vehicle_code}, {$this->litres($bon)} L le {$bon->date->format('d/m/Y')} ({$tank->name})", $bon->site_id, $bon);

        return response()->json($this->present($bon) + ['warning' => $warning], 201);
    }

    /** POST (multipart, so new photos can come with the correction). */
    public function update(Request $request, FuelMovement $fuelMovement)
    {
        $this->ensureCanEdit($request, $fuelMovement);
        $tank = $fuelMovement->tank;
        $data = $this->validated($request, $tank);
        $warning = $this->duplicateBonWarning($tank, $data['bon_number'], $data['date'], $fuelMovement->id);
        // Only a CHANGED vehicle is checked: an older bon keeps its code as typed.
        if ($data['vehicle_code'] !== $fuelMovement->vehicle_code) {
            $data['vehicle_code'] = $this->knownVehicleCode($request, $data['vehicle_code']);
        }
        $old = $fuelMovement->only(array_keys($data));
        $oldEnd = $fuelMovement->serie_end === null ? null : (float) $fuelMovement->serie_end;

        $chain = DB::transaction(function () use ($request, $fuelMovement, $data, $tank, $oldEnd) {
            if ($data['vehicle_code'] !== $fuelMovement->vehicle_code) {
                $this->addUnknownVehicle($request, $tank, $data['vehicle_code']);
            }
            $fuelMovement->update($data + ['site_id' => $tank->lineSite($data['vehicle_code'])]);
            $this->storeFiles($request, $fuelMovement);

            // The bons served after it follow its new série fin (FuelSerieChain).
            return FuelSerieChain::propagate($fuelMovement->fresh(), $oldEnd);
        });

        $this->consumption->recalculate();
        AuditLogger::log('bon.updated', "Bon n° {$fuelMovement->bon_number} ({$fuelMovement->vehicle_code}) du {$fuelMovement->date->format('d/m/Y')} modifié ({$tank->name})"
            .($chain['count'] ? " — séries des {$chain['count']} bon(s) suivant(s) recalées" : ''), $fuelMovement->site_id, $fuelMovement, $old, $data);

        return response()->json($this->present($fuelMovement->fresh()) + ['warning' => $warning, 'chain' => $chain]);
    }

    public function destroy(Request $request, FuelMovement $fuelMovement)
    {
        $this->ensureCanEdit($request, $fuelMovement);
        $paths = $fuelMovement->attachments()->pluck('path')->all();

        $fuelMovement->delete();
        Storage::disk('local')->delete($paths);

        $this->consumption->recalculate();
        AuditLogger::log('bon.deleted', "Bon n° {$fuelMovement->bon_number} ({$fuelMovement->vehicle_code}, {$this->litres($fuelMovement)} L) du {$fuelMovement->date->format('d/m/Y')} supprimé", $fuelMovement->site_id, $fuelMovement);

        return response()->noContent();
    }

    public function attachments(Request $request, FuelMovement $fuelMovement)
    {
        $this->ensureLineAccess($request, $fuelMovement);

        return response()->json($fuelMovement->attachments()->orderBy('id')->get());
    }

    public function attachment(Request $request, FuelMovement $fuelMovement, FuelBonAttachment $attachment)
    {
        $this->ensureLineAccess($request, $fuelMovement);
        abort_if($attachment->fuel_movement_id !== $fuelMovement->id, 404);
        abort_unless(Storage::disk('local')->exists($attachment->path), 404, 'Fichier introuvable.');

        return response()->file(Storage::disk('local')->path($attachment->path), [
            'Content-Type' => $attachment->mime,
            'Content-Disposition' => 'inline; filename="'.addslashes($attachment->original_name).'"',
        ]);
    }

    public function destroyAttachment(Request $request, FuelMovement $fuelMovement, FuelBonAttachment $attachment)
    {
        $this->ensureCanEdit($request, $fuelMovement);
        abort_if($attachment->fuel_movement_id !== $fuelMovement->id, 404);
        abort_if($fuelMovement->attachments()->count() <= 1, 422, 'Un bon garde au moins une preuve : ajoutez la nouvelle photo avant de retirer celle-ci.');

        Storage::disk('local')->delete($attachment->path);
        $attachment->delete();

        return response()->noContent();
    }

    /**
     * A code the fleet doesn't know may still be typed (user's rule,
     * 2026-11-30: a vehicle not yet in Matériel refuels too), but only WITH
     * its immatriculation, so it can be identified. Returns the pump code to
     * store: a code typed as the code parc ("D66 ARR") becomes the vehicle's
     * pump code. An immatriculation that already belongs to another vehicle
     * is refused (it is that vehicle: pick it instead).
     */
    protected function knownVehicleCode(Request $request, string $code): string
    {
        $vehicle = $this->vehicleByCode($code);
        if ($vehicle) {
            return $vehicle->code;
        }
        // A fixed citerne filled by a mobile one, however its name was typed.
        if ($fixed = FuelTank::fixedForCode($code)) {
            return $fixed->transferCode();
        }
        // Never refuse a bon over its vehicle (user's rule, 2026-12-01: a bon is
        // always saved, online or replayed offline). The form already asks the
        // plate of an unknown code; here a plate that belongs to a vehicle
        // simply means that vehicle, and a missing plate (phone's list out of
        // date) keeps the code as typed without adding it to Matériel.
        $plate = $this->typedPlate($request);
        if ($plate === null) {
            return $code;
        }
        $owner = FuelVehicle::whereRaw("REPLACE(REPLACE(UPPER(matricule), '-', ''), ' ', '') = ?", [str_replace('-', '', $plate)])->first();

        return $owner?->code ?? $code;
    }

    /** Adds the new vehicle to the citerne's site Matériel (code parc = code typed). */
    protected function addUnknownVehicle(Request $request, FuelTank $tank, string $code): void
    {
        $plate = $this->typedPlate($request);
        if ($plate === null || $this->vehicleByCode($code) || FuelTank::fixedForCode($code)) {
            return;
        }
        $plate = mb_substr($plate, 0, 120);
        $vehicle = FuelVehicle::create([
            'code' => $code,
            'fleet_code' => $code,
            'matricule' => $plate,
            // A shared citerne: the pompiste's own site among the citerne's sites.
            'site_id' => $tank->siteForUser($request->user()),
            'notes' => 'Ajouté depuis un bon carburant par '.$request->user()->name.' le '.now()->format('d/m/Y'),
        ]);
        AuditLogger::log('materiel.created', "Matériel {$code} ({$plate}) ajouté depuis un bon carburant ({$tank->name})", $vehicle->site_id, $vehicle);
    }

    protected function vehicleByCode(string $code): ?FuelVehicle
    {
        return FuelVehicle::where('code', $code)->first()
            ?? FuelVehicle::whereRaw('UPPER(TRIM(fleet_code)) = ?', [$code])->orderBy('id')->first();
    }

    /** "83639-a-55 " → "83639-A-55" (spaces removed, upper case). */
    protected function typedPlate(Request $request): ?string
    {
        $plate = strtoupper(preg_replace('/\s+/u', '', (string) $request->input('vehicle_matricule')));

        return $plate === '' || $plate === 'NULL' ? null : $plate;
    }

    /** A line of a citerne is open to every site of that citerne (shared citernes). */
    protected function ensureLineAccess(Request $request, FuelMovement $line): void
    {
        $line->tank ? $this->ensureTankAccess($request, $line->tank) : $this->ensureSiteAccess($request, $line->site_id);
    }

    protected function tank(Request $request, mixed $id): FuelTank
    {
        abort_if(! $id, 422, 'Choisissez une citerne.');
        $tank = FuelTank::findOrFail($id);
        $this->ensureTankAccess($request, $tank);

        return $tank;
    }

    /** A pompiste corrects its own bons; a responsable / SuperAdmin any bon of its sites. */
    protected function ensureCanEdit(Request $request, FuelMovement $bon): void
    {
        $this->ensureLineAccess($request, $bon);
        abort_if($bon->origin !== 'bon', 422, 'Cette ligne vient du fichier Excel de la citerne : elle se corrige depuis Consommation → Global.');
        $user = $request->user();
        abort_if($user->role === 'pompiste' && $bon->created_by !== $user->id, 403, 'Vous ne pouvez modifier que les bons que vous avez saisis.');
    }

    /** The same paper bon can't be typed twice on one citerne (nor re-typed over an imported line). */
    /**
     * The n° the next bon most likely carries, written like it (leading zeros
     * kept: 0075951 → 0075952), never one already used on the citerne in the
     * last BON_WINDOW_DAYS (carnets are reused). Only a suggestion: the
     * pompiste can always type another n°.
     *
     * It FOLLOWS WHAT THE POMPISTE TYPED (user's rule, 2026-11-26): pre-filled
     * 75976, he types 79150 (a new carnet) → the next ones are 79151, 79152…
     * So the base is the n° of the bon typed LAST in the app on this citerne
     * (by entry order), when it is at least as recent as the citerne's other
     * lines; otherwise (no bon typed yet, or the Excel is newer) the highest
     * n° among the citerne's latest sorties.
     *
     * @return array{last_bon: ?string, next_bon: ?string}
     */
    protected function nextBon(int $tankId): array
    {
        $isNumber = fn ($n) => preg_match('/^\d{1,15}$/', $n) === 1;
        $latestDate = DB::table('fuel_movements')
            ->where('fuel_tank_id', $tankId)->where('type', 'exit')->whereNotNull('bon_number')
            ->max('date');
        $typed = DB::table('fuel_movements')
            ->where('fuel_tank_id', $tankId)->where('type', 'exit')->where('origin', 'bon')->whereNotNull('bon_number')
            ->orderByDesc('id')
            ->first(['bon_number', 'date']);
        $typedNumber = $typed ? trim((string) $typed->bon_number) : null;

        if ($typedNumber !== null && $isNumber($typedNumber) && $typed->date >= $latestDate) {
            $last = $typedNumber;
        } else {
            $recent = DB::table('fuel_movements')
                ->where('fuel_tank_id', $tankId)->where('type', 'exit')->whereNotNull('bon_number')
                ->orderByDesc('date')->orderByDesc('serie_end')->orderByDesc('id')
                ->limit(30)->pluck('bon_number')
                ->map(fn ($n) => trim((string) $n))
                ->filter($isNumber);
            if ($recent->isEmpty()) {
                return ['last_bon' => null, 'next_bon' => null];
            }
            $last = $recent->sortByDesc(fn ($n) => (int) $n)->first();
        }
        $width = strlen($last);
        $used = DB::table('fuel_movements')
            ->where('fuel_tank_id', $tankId)->where('type', 'exit')->whereNotNull('bon_number')
            ->where('date', '>=', now()->subDays(self::BON_WINDOW_DAYS)->toDateString())
            ->whereRaw("TRIM(LEADING '0' FROM REPLACE(bon_number, ' ', '')) BETWEEN ? AND ?", [(string) ((int) $last + 1), (string) ((int) $last + 50)])
            ->pluck('bon_number')->map(fn ($n) => (int) $n)->flip();
        $next = (int) $last + 1;
        while (isset($used[$next]) && $next < (int) $last + 50) {
            $next++;
        }

        return ['last_bon' => $last, 'next_bon' => str_pad((string) $next, $width, '0', STR_PAD_LEFT)];
    }

    /**
     * The carnets are reused: the same n° comes back months later on the same
     * citerne (85751A55: bons 1905-1911 in March and again in October). So a
     * n° only counts as a duplicate within BON_WINDOW_DAYS of the bon's date.
     */
    public const BON_WINDOW_DAYS = 60;

    /**
     * A n° already used on this citerne (±BON_WINDOW_DAYS) NEVER blocks the bon
     * any more (user's rule, 2026-12-01: online or offline, a bon is always
     * saved — a refusal arriving at the offline replay lost it). It is only
     * reported back as a warning, shown to the pompiste.
     */
    protected function duplicateBonWarning(FuelTank $tank, ?string $number, string $date, ?int $exceptId = null): ?string
    {
        if ($number === null || $number === '') {
            return null;
        }
        $normalized = FuelMovement::normalizeBon($number);
        $day = \Illuminate\Support\Carbon::parse($date);
        $existing = FuelMovement::where('fuel_tank_id', $tank->id)
            ->where('type', 'exit')
            ->whereNotNull('bon_number')
            ->whereBetween('date', [$day->copy()->subDays(self::BON_WINDOW_DAYS)->toDateString(), $day->copy()->addDays(self::BON_WINDOW_DAYS)->toDateString()])
            ->when($exceptId, fn ($q) => $q->where('id', '!=', $exceptId))
            ->whereRaw("TRIM(LEADING '0' FROM REPLACE(UPPER(bon_number), ' ', '')) = ?", [$normalized])
            ->first(['date', 'vehicle_code', 'origin']);

        return $existing === null ? null : "Bon enregistré. Attention : le n° {$number} existe aussi sur {$tank->name} ("
            .($existing->vehicle_code ?? '-').' le '.$existing->date->format('d/m/Y')
            .($existing->origin === 'import' ? ', fichier Excel' : '').') : vérifiez le numéro.';
    }

    protected function validated(Request $request, FuelTank $tank): array
    {
        $request->merge([
            'vehicle_code' => FuelVehicle::normalizeCode($request->input('vehicle_code')),
            'bon_number' => trim((string) $request->input('bon_number')) ?: null,
        ]);
        $nullable = fn ($v) => $v === '' || $v === 'null' ? null : $v;
        foreach (['time', 'company', 'odometer', 'serie_start', 'serie_end', 'driver_name', 'driver_cin', 'pompiste_name', 'remark'] as $key) {
            if ($request->has($key)) {
                $request->merge([$key => $nullable($request->input($key))]);
            }
        }

        $data = $request->validate([
            // Never blocks a bon (user's rule, 2026-12-01): may be left empty.
            'bon_number' => ['nullable', 'string', 'max:60'],
            'date' => ['required', 'date', 'before_or_equal:'.now()->addDay()->toDateString()],
            'time' => ['nullable', 'date_format:H:i'],
            'company' => ['nullable', 'string', 'max:120'],
            'vehicle_code' => ['required', 'string', 'max:60'],
            'odometer' => ['nullable', 'numeric', 'min:0'],
            'serie_start' => ['nullable', 'numeric', 'min:0'],
            'serie_end' => ['nullable', 'numeric', 'min:0'],
            'quantity' => ['required', 'numeric', 'gt:0', 'max:100000'],
            'driver_name' => ['nullable', 'string', 'max:120'],
            'driver_cin' => ['nullable', 'string', 'max:30'],
            'pompiste_name' => ['nullable', 'string', 'max:120'],
            'remark' => ['nullable', 'string', 'max:255'],
            'attachments' => ['sometimes', 'array', 'max:10'],
            'attachments.*' => ['file', 'mimes:jpg,jpeg,png,webp,heic,heif,pdf', 'max:10240'],
        ], [
            'bon_number.required' => 'Le n° du bon est obligatoire.',
            'vehicle_code.required' => 'Choisissez ou scannez le véhicule.',
            'quantity.required' => 'Les litres sont obligatoires.',
            'quantity.gt' => 'Les litres doivent être supérieurs à 0.',
            'date.before_or_equal' => 'La date du bon ne peut pas être dans le futur.',
            'attachments.*.mimes' => 'Les preuves doivent être des photos (JPG, PNG, WEBP, HEIC) ou des PDF.',
            'attachments.*.max' => 'Chaque preuve doit faire moins de 10 Mo.',
            'attachments.*.uploaded' => 'Une preuve n\'a pas pu être envoyée (fichier trop lourd pour le serveur).',
        ]);
        unset($data['attachments']);

        if (isset($data['serie_start'], $data['serie_end'])) {
            abort_if($data['serie_end'] < $data['serie_start'], 422, 'La série fin doit être supérieure ou égale à la série de départ.');
            $pumped = round($data['serie_end'] - $data['serie_start'], 2);
            abort_if(abs($pumped - $data['quantity']) > 0.5, 422, "Les litres ({$this->number($data['quantity'])} L) ne correspondent pas aux séries : fin − départ = {$this->number($pumped)} L.");
        }

        $data['time'] = isset($data['time']) ? $data['time'].':00' : null;
        $data['pompiste_name'] ??= $request->user()->name;
        $data['remark'] ??= null;
        $data['company'] = isset($data['company']) ? mb_strtoupper(trim($data['company'])) : null;

        return $data;
    }

    protected function storeFiles(Request $request, FuelMovement $bon): void
    {
        $files = $request->file('attachments', []);
        foreach (is_array($files) ? $files : [$files] as $file) {
            if (! $file instanceof UploadedFile) {
                continue;
            }
            $path = $file->store('bons/'.$bon->site_id.'/'.$bon->date->format('Y-m'), 'local');
            abort_if($path === false, 500, 'La preuve n\'a pas pu être enregistrée sur le serveur.');
            $bon->attachments()->create([
                'path' => $path,
                'original_name' => mb_substr($file->getClientOriginalName() ?: 'preuve', 0, 250),
                'mime' => $file->getMimeType() ?: 'application/octet-stream',
                'size' => $file->getSize(),
                'uploaded_by' => $request->user()->id,
            ]);
        }
    }

    protected function present(FuelMovement $bon): array
    {
        $bon->loadCount('attachments');

        return $bon->toArray();
    }

    protected function lastSerie(int $tankId): ?float
    {
        $latest = DB::table('fuel_movements')
            ->where('fuel_tank_id', $tankId)
            ->whereNotNull('serie_end')
            // By date then pump index: a re-import gives the Excel lines higher ids than the bons typed before it.
            ->orderByDesc('date')->orderByDesc('serie_end')
            ->first(['serie_end', 'date']);
        // What the pompiste typed last wins when it is the most recent day (user's
        // rule, 2026-11-26): he corrected the série départ → the next bon follows
        // HIS série fin, even if an older line of that day had a higher one.
        $typed = DB::table('fuel_movements')
            ->where('fuel_tank_id', $tankId)->where('origin', 'bon')
            ->whereNotNull('serie_end')
            ->orderByDesc('id')
            ->first(['serie_end', 'date']);
        if ($typed && (! $latest || $typed->date >= $latest->date)) {
            return (float) $typed->serie_end;
        }

        return $latest ? (float) $latest->serie_end : null;
    }

    protected function litres(FuelMovement $bon): string
    {
        return $this->number($bon->quantity);
    }

    protected function number(float $value): string
    {
        return rtrim(rtrim(number_format($value, 2, ',', ' '), '0'), ',');
    }
}
