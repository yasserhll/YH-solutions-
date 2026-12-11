<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Concerns\InteractsWithSites;
use App\Http\Controllers\Controller;
use App\Models\FuelBonAttachment;
use App\Models\FuelDeliveryAttachment;
use App\Models\FuelMovement;
use App\Models\FuelResteCorrection;
use App\Models\FuelTank;
use App\Models\FuelVehicle;
use App\Models\Site;
use App\Services\AuditLogger;
use App\Services\ExcelExportService;
use Illuminate\Database\Query\Builder;
use Illuminate\Http\Request;
use Illuminate\Pagination\LengthAwarePaginator;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;

/**
 * "Détail citernes": each citerne shown line by line exactly like its Excel
 * sheet (the company's "citerne louta 3.xlsx" layout: Date | ENTREE Qte,
 * Fournisseur | SORTIES N° de bon … Remarque | SERIE DEPART | SERIE FIN),
 * from the same `fuel_movements` rows as the Global — imported lines, bons
 * typed by the pompistes and hand-added lines alike — and exported as a
 * replica of that sheet (ExcelExportService::streamTankSheet).
 *
 * An Excel line holding both an ENTREE and a SORTIE is stored as two rows
 * sharing its `source_row`; they are put back on one line here.
 */
class FuelTankDetailController extends Controller
{
    use InteractsWithSites;

    /** The citernes of the user's sites with their totals. */
    public function tanks(Request $request)
    {
        $sites = $this->scopeToSite(Site::query()->select('id'), $request, 'id');
        $tanks = FuelTank::with('site:id,name')->forSites($sites)
            ->orderBy('site_id')->orderBy('name')->get();

        $stats = DB::table('fuel_movements')
            ->whereIn('fuel_tank_id', $tanks->pluck('id'))
            ->groupBy('fuel_tank_id')
            ->get([
                'fuel_tank_id',
                DB::raw("SUM(CASE WHEN type = 'entry' THEN quantity ELSE 0 END) as litres_in"),
                DB::raw("SUM(CASE WHEN type = 'exit' THEN quantity ELSE 0 END) as litres_out"),
                DB::raw("SUM(type = 'exit') as exits"),
                DB::raw("SUM(type = 'entry') as entries"),
                DB::raw("SUM(origin = 'bon') as bons"),
                DB::raw('MIN(date) as date_from'),
                DB::raw('MAX(date) as date_to'),
            ])->keyBy('fuel_tank_id');

        // The pump index the next line starts from: the latest line's série fin
        // (by date, hour, série) — not the highest id, a re-import renumbers the
        // Excel lines after the bons typed in the app.
        $series = $tanks->mapWithKeys(fn (FuelTank $tank) => [$tank->id => DB::table('fuel_movements')
            ->where('fuel_tank_id', $tank->id)->whereNotNull('serie_end')
            ->orderByDesc('date')->orderByDesc('serie_end')
            ->value('serie_end')]);

        return response()->json($tanks->map(function (FuelTank $tank) use ($stats, $series) {
            $s = $stats[$tank->id] ?? null;
            $flow = DB::query()->fromSub($this->sourceRows($tank), 'm')->selectRaw("
                COALESCE(SUM(CASE WHEN m.type = 'entry' THEN m.quantity END), 0) as litres_in,
                COALESCE(SUM(CASE WHEN m.type = 'exit' THEN m.quantity END), 0) as litres_out")->first();

            return [
                'id' => $tank->id,
                'name' => $tank->name,
                // A shared citerne shows once, as "Louta + Jet".
                'site' => $tank->siteInfo(),
                // Entrées = livraisons + transferts reçus d'une autre citerne (citerne mobile).
                'litres_in' => round((float) $flow->litres_in, 2),
                'litres_out' => round((float) ($s->litres_out ?? 0), 2),
                'entries' => (int) ($s->entries ?? 0),
                'exits' => (int) ($s->exits ?? 0),
                'bons' => (int) ($s->bons ?? 0),
                'date_from' => $s->date_from ?? null,
                'date_to' => $s->date_to ?? null,
                'last_serie' => isset($series[$tank->id]) ? (float) $series[$tank->id] : null,
                // What is left in the citerne now: every entrée − every sortie.
                'reste' => FuelResteCorrection::where('fuel_tank_id', $tank->id)->exists()
                    ? ($this->balances($tank)['last'] ?? 0.0)
                    : round((float) $flow->litres_in - (float) $flow->litres_out, 2),
            ];
        }));
    }

    /** One page of the citerne's lines: the sheet's order, or newest first with `order=desc`; `page=last` opens on the last page. */
    /** A pompiste never counts / sees an invoice (it shows the price). */
    protected bool $hidesInvoices = false;

    public function index(Request $request)
    {
        $this->hidesInvoices = $request->user()->role === 'pompiste';
        $tank = $this->tank($request);
        $query = $this->linesQuery($request, $tank);

        $totals = (clone $query)->selectRaw("
            COALESCE(SUM(CASE WHEN m.type = 'entry' THEN m.quantity END), 0) as litres_in,
            COALESCE(SUM(CASE WHEN m.type = 'exit' THEN m.quantity END), 0) as litres_out,
            COALESCE(SUM(m.type = 'exit'), 0) as exits,
            COALESCE(SUM(m.type = 'entry'), 0) as entries")->first();

        $perPage = min(max((int) $request->query('per_page', 100), 10), 500);
        $count = (clone $query)->count();
        $lastPage = max(1, (int) ceil($count / $perPage));
        $page = $request->query('page') === 'last' ? $lastPage : min(max((int) $request->query('page', 1), 1), $lastPage);

        // On screen the newest lines come first (`order=desc`, page 1 = the latest);
        // the export keeps the sheet's own order. Lines are merged in the sheet's
        // order (an ENTREE before its SORTIE), then turned back.
        $newestFirst = $request->query('order') === 'desc';
        $rows = $this->ordered($query, $newestFirst)->forPage($page, $perPage)->get();
        $lines = $newestFirst ? array_reverse($this->mergeLines($rows->reverse()->values())) : $this->mergeLines($rows);
        $balances = $this->balances($tank);
        $corrections = $this->corrections($tank);
        foreach ($lines as &$line) {
            $line['reste'] = $balances['lines'][$line['id']] ?? null;
            $c = $corrections[$line['id']] ?? null;
            $line['reste_correction'] = $c ? [
                'id' => $c->id,
                'reste' => (float) $c->reste,
                'note' => $c->note,
                'by' => $c->author?->name,
                'at' => $c->updated_at?->toIso8601String(),
            ] : null;
        }
        unset($line);

        return response()->json([
            'can_correct_reste' => $this->canCorrectReste($request),
            'data' => $lines,
            'current_page' => $page,
            'last_page' => $lastPage,
            'per_page' => $perPage,
            'total' => $count,
            'totals' => [
                'litres_in' => round((float) $totals->litres_in, 2),
                'litres_out' => round((float) $totals->litres_out, 2),
                'entries' => (int) $totals->entries,
                'exits' => (int) $totals->exits,
            ],
        ]);
    }

    /** The citerne exported as its Excel sheet (same filters as the screen). */
    public function export(Request $request, ExcelExportService $excel)
    {
        @set_time_limit(300);
        @ini_set('memory_limit', '1024M');
        $tank = $this->tank($request);
        $lines = $this->mergeLines($this->ordered($this->linesQuery($request, $tank))->get());

        $suffix = $request->query('date_from') || $request->query('date_to')
            ? '-'.($request->query('date_from') ?: 'debut').'-'.($request->query('date_to') ?: 'fin')
            : '';

        return $excel->streamTankSheet('citerne-'.Str::slug($tank->name).$suffix.'.xlsx', $tank->name, $lines);
    }

    /**
     * The photos proving a line (on screen only, never in the Excel): a bon's
     * proofs, or a livraison's BL photos (+ the invoice, never for a pompiste:
     * it shows the price).
     */
    public function attachments(Request $request, FuelMovement $fuelMovement)
    {
        $fuelMovement->tank ? $this->ensureTankAccess($request, $fuelMovement->tank) : $this->ensureSiteAccess($request, $fuelMovement->site_id);

        $bon = FuelBonAttachment::where('fuel_movement_id', $fuelMovement->id)->orderBy('id')->get()
            ->map(fn ($a) => ['id' => $a->id, 'source' => 'bon', 'kind' => 'photo', 'original_name' => $a->original_name, 'mime' => $a->mime]);
        $delivery = $this->deliveryFiles($request, $fuelMovement)->orderBy('id')->get()
            ->map(fn ($a) => ['id' => $a->id, 'source' => 'livraison', 'kind' => $a->kind, 'original_name' => $a->original_name, 'mime' => $a->mime]);

        return response()->json($bon->concat($delivery)->values());
    }

    public function attachment(Request $request, FuelMovement $fuelMovement, string $source, int $id)
    {
        $fuelMovement->tank ? $this->ensureTankAccess($request, $fuelMovement->tank) : $this->ensureSiteAccess($request, $fuelMovement->site_id);
        $file = match ($source) {
            'bon' => FuelBonAttachment::where('fuel_movement_id', $fuelMovement->id)->find($id),
            'livraison' => $this->deliveryFiles($request, $fuelMovement)->find($id),
            default => null,
        };
        abort_unless($file && Storage::disk('local')->exists($file->path), 404, 'Fichier introuvable.');

        return response()->file(Storage::disk('local')->path($file->path), [
            'Content-Type' => $file->mime,
            'Content-Disposition' => 'inline; filename="'.addslashes($file->original_name).'"',
        ]);
    }

    /** The files of the delivery behind this ENTREE line. */
    protected function deliveryFiles(Request $request, FuelMovement $movement)
    {
        return FuelDeliveryAttachment::query()
            ->whereIn('fuel_delivery_id', DB::table('fuel_deliveries')->where('fuel_movement_id', $movement->id)->select('id'))
            ->when($request->user()->role === 'pompiste', fn ($q) => $q->where('kind', 'bl'));
    }

    protected function tank(Request $request): FuelTank
    {
        $id = $request->query('fuel_tank_id');
        abort_if(! $id, 422, 'Choisissez une citerne.');
        $tank = FuelTank::findOrFail($id);
        $this->ensureTankAccess($request, $tank);

        return $tank;
    }

    protected function linesQuery(Request $request, FuelTank $tank): Builder
    {
        return DB::query()->fromSub($this->sourceRows($tank), 'm')
            ->leftJoin('fuel_vehicles as v', 'v.code', '=', 'm.vehicle_code')
            ->when($request->query('date_from'), fn ($q, $d) => $q->where('m.date', '>=', $d))
            ->when($request->query('date_to'), fn ($q, $d) => $q->where('m.date', '<=', $d))
            ->when(in_array($request->query('type'), ['entry', 'exit'], true), fn ($q) => $q->where('m.type', $request->query('type')))
            ->when($request->query('search'), function ($q, $search) {
                $like = '%'.trim($search).'%';
                $q->where(fn ($w) => $w->where('m.bon_number', 'like', $like)
                    ->orWhere('m.vehicle_code', 'like', $like)
                    ->orWhere('v.matricule', 'like', $like)
                    ->orWhere('m.plate_label', 'like', $like)
                    ->orWhere('m.supplier', 'like', $like)
                    ->orWhere('m.remark', 'like', $like));
            });
    }

    /**
     * Every line of the citerne: its own rows, plus — for a mobile citerne
     * (a name holding its plate number, "85751A55") — each TRANSFER another
     * citerne made into it, shown as an ENTREE (Fournisseur = the source
     * citerne, origin `transfert`). A transfer is the Global's own rule: a
     * SORTIE coded CIT… or on a vehicle of type citerne de gasoil, whose code
     * carries this citerne's number (CIT85751, CIT MB 85751, CITERNE 84246…).
     * A transfer already written in the citerne's own Excel sheet as an ENTREE
     * (same quantity ±1 L, ±3 days) is not counted twice.
     */
    protected function sourceRows(FuelTank $tank): Builder
    {
        $cols = ['id', 'type', 'date', 'time', 'quantity', 'supplier', 'bon_number', 'vehicle_code', 'odometer',
            'serie_start', 'serie_end', 'remark', 'origin', 'source_row', 'plate_label'];
        $own = DB::table('fuel_movements as fm')
            ->select(array_map(fn ($c) => 'fm.'.$c, $cols))
            ->selectRaw($this->sortSerieSql('fm'), [$tank->id])
            ->where('fm.fuel_tank_id', $tank->id);

        $ids = $this->incomingTransferIds($tank, $this->tankNumber($tank));
        if ($ids === []) {
            return $own;
        }

        $incoming = DB::table('fuel_movements as x')
            ->join('fuel_tanks as src', 'src.id', '=', 'x.fuel_tank_id')
            ->whereIn('x.id', $ids)
            ->select('x.id', DB::raw("'entry' as type"), 'x.date', 'x.time', 'x.quantity', DB::raw('src.name as supplier'),
                'x.bon_number', DB::raw('NULL as vehicle_code'), DB::raw('NULL as odometer'), DB::raw('NULL as serie_start'),
                DB::raw('NULL as serie_end'),
                DB::raw("CONCAT('Transfert depuis ', src.name, CASE WHEN x.bon_number IS NULL OR x.bon_number = '' THEN '' ELSE CONCAT(' · bon ', x.bon_number) END) as remark"),
                DB::raw("'transfert' as origin"), DB::raw('NULL as source_row'), DB::raw('NULL as plate_label'))
            ->selectRaw($this->sortSerieSql('x', false), [$tank->id]);

        return $own->unionAll($incoming);
    }

    /** @var array<int, array<int, int>> ids of the transfers into each citerne, once per request */
    protected array $incomingCache = [];

    /**
     * The SORTIEs of other citernes that are transfers into this one, minus
     * those its own Excel sheet already writes as an ENTREE (same quantity
     * ±1 L, ±3 days — each sheet ENTREE stands for one transfer only).
     *
     * @return array<int, int>
     */
    protected function incomingTransferIds(FuelTank $tank, ?string $number): array
    {
        if (isset($this->incomingCache[$tank->id])) {
            return $this->incomingCache[$tank->id];
        }

        if ($number !== null) {
            // A MOBILE citerne: transfers whose code carries its plate number.
            $tankTypes = "'".implode("', '", FuelVehicle::TANK_TYPES)."'";
            $transfers = DB::table('fuel_movements as x')
                ->leftJoin('fuel_vehicles as vx', 'vx.code', '=', 'x.vehicle_code')
                ->where('x.type', 'exit')
                ->where('x.fuel_tank_id', '<>', $tank->id)
                ->where('x.vehicle_code', 'like', '%'.$number.'%')
                ->whereRaw("(x.vehicle_code LIKE 'CIT%' OR UPPER(TRIM(COALESCE(vx.type, ''))) IN ($tankTypes))")
                ->orderBy('x.date')->orderBy('x.id')
                ->get(['x.id', 'x.date', 'x.quantity', 'x.vehicle_code'])
                // The code's number must be exactly this citerne's (CIT857512 is not CIT85751).
                ->filter(fn ($r) => preg_match('/\d{5,}/', (string) $r->vehicle_code, $m) && $m[0] === $number);
        } else {
            // A FIXED citerne (user's rule, 2026-12-11): what a mobile citerne
            // poured into it — a "CIT…" code naming it (FuelTank::transferCode).
            $key = FuelTank::transferKey($tank->name);
            if ($key === '') {
                return $this->incomingCache[$tank->id] = [];
            }
            $norm = "UPPER(REPLACE(REPLACE(REPLACE(REPLACE(x.vehicle_code, ' ', ''), '-', ''), '_', ''), '.', ''))";
            $transfers = DB::table('fuel_movements as x')
                ->where('x.type', 'exit')
                ->where('x.fuel_tank_id', '<>', $tank->id)
                ->where('x.vehicle_code', 'like', 'CIT%')
                ->whereRaw("$norm IN (?, ?)", ['CITERNE'.$key, 'CIT'.$key])
                ->orderBy('x.date')->orderBy('x.id')
                ->get(['x.id', 'x.date', 'x.quantity', 'x.vehicle_code']);
        }

        $sheetEntries = DB::table('fuel_movements')
            ->where('fuel_tank_id', $tank->id)->where('type', 'entry')->where('origin', 'import')
            ->get(['id', 'date', 'quantity'])->all();

        $ids = [];
        foreach ($transfers as $t) {
            $day = strtotime($t->date);
            foreach ($sheetEntries as $k => $e) {
                if (abs((float) $e->quantity - (float) $t->quantity) <= 1 && abs(strtotime($e->date) - $day) <= 3 * 86400) {
                    unset($sheetEntries[$k]);

                    continue 2;
                }
            }
            $ids[] = (int) $t->id;
        }

        return $this->incomingCache[$tank->id] = $ids;
    }

    /** The plate number in a mobile citerne's name ("85751A55" → 85751), null for a fixed citerne. */
    protected function tankNumber(FuelTank $tank): ?string
    {
        return preg_match('/\d{5,}/', $tank->name, $m) ? $m[0] : null;
    }

    /** @var array<int, array{lines: array<int, float>, last: float|null}> */
    protected array $balanceCache = [];

    /**
     * The "Reste" after each line, keyed by line id: a running balance over
     * ALL the citerne's lines in the sheet's order (whatever filter / page is
     * shown) — every ENTREE (livraison, transfert reçu) adds, every SORTIE
     * takes away. 500 L left + 30 000 L delivered = 30 500 L, then a 5 000 L
     * sortie → 25 500 L. A Reste corrected by hand on a line REPLACES the
     * computed one there, and the following lines continue from it.
     *
     * @return array{lines: array<int, float>, last: float|null}
     */
    protected function balances(FuelTank $tank): array
    {
        if (isset($this->balanceCache[$tank->id])) {
            return $this->balanceCache[$tank->id];
        }

        $rows = $this->applyOrder(DB::query()->fromSub($this->sourceRows($tank), 'm')->select('m.id', 'm.type', 'm.quantity'))->get();
        $corrections = array_map(fn ($c) => (float) $c->reste, $this->corrections($tank, $rows->pluck('id')->all()));
        $balance = 0.0;
        $out = [];
        foreach ($rows as $r) {
            $balance += $r->type === 'entry' ? (float) $r->quantity : -(float) $r->quantity;
            if (isset($corrections[$r->id])) {
                $balance = $corrections[$r->id];
            }
            $out[$r->id] = round($balance, 2);
        }

        return $this->balanceCache[$tank->id] = ['lines' => $out, 'last' => $rows->isEmpty() ? null : round($balance, 2)];
    }

    /** @var array<int, array<int, FuelResteCorrection>> */
    protected array $correctionCache = [];

    /**
     * The citerne's hand-typed Restes, keyed by line id. A correction whose
     * line was renumbered by a re-import is attached again to the line with
     * the same fingerprint (only among this citerne's lines); one whose line
     * is gone for good is kept but no longer applies.
     *
     * @param  array<int, int>|null  $lineIds  the citerne's line ids, when already known
     * @return array<int, FuelResteCorrection>
     */
    protected function corrections(FuelTank $tank, ?array $lineIds = null): array
    {
        if (isset($this->correctionCache[$tank->id])) {
            return $this->correctionCache[$tank->id];
        }

        $list = FuelResteCorrection::with('author:id,name')->where('fuel_tank_id', $tank->id)->get();
        if ($list->isEmpty()) {
            return $this->correctionCache[$tank->id] = [];
        }

        $lineIds ??= DB::query()->fromSub($this->sourceRows($tank), 'm')->pluck('m.id')->all();
        $known = array_flip($lineIds);
        $out = [];
        foreach ($list as $c) {
            if (! isset($known[$c->fuel_movement_id]) && $c->fingerprint) {
                $newId = DB::table('fuel_movements')->where('fingerprint', $c->fingerprint)
                    ->whereIn('id', $lineIds)->orderBy('id')->value('id');
                if ($newId && ! FuelResteCorrection::where('fuel_tank_id', $tank->id)->where('fuel_movement_id', $newId)->exists()) {
                    $c->update(['fuel_movement_id' => $newId]);
                }
            }
            if (isset($known[$c->fuel_movement_id])) {
                $out[$c->fuel_movement_id] = $c;
            }
        }

        return $this->correctionCache[$tank->id] = $out;
    }

    /** A pompiste reads the Reste; a responsable / SuperAdmin may correct it. */
    protected function canCorrectReste(Request $request): bool
    {
        return $request->user()->role !== 'pompiste';
    }

    /** Correct (or re-correct) the Reste after one line: the following lines continue from it. */
    public function correctReste(Request $request)
    {
        abort_unless($this->canCorrectReste($request), 403, 'Seul un responsable peut corriger le reste.');
        $data = $request->validate([
            'fuel_tank_id' => ['required', 'integer'],
            'fuel_movement_id' => ['required', 'integer'],
            'reste' => ['required', 'numeric', 'min:-10000000', 'max:10000000'],
            'note' => ['nullable', 'string', 'max:255'],
        ]);
        $tank = FuelTank::findOrFail($data['fuel_tank_id']);
        $this->ensureTankAccess($request, $tank);

        $before = $this->balances($tank)['lines'];
        abort_unless(array_key_exists($data['fuel_movement_id'], $before), 422, "Cette ligne n'appartient pas à la citerne.");

        $correction = FuelResteCorrection::updateOrCreate(
            ['fuel_tank_id' => $tank->id, 'fuel_movement_id' => $data['fuel_movement_id']],
            [
                'fingerprint' => DB::table('fuel_movements')->where('id', $data['fuel_movement_id'])->value('fingerprint'),
                'reste' => $data['reste'],
                'note' => $data['note'] ?? null,
                'created_by' => $request->user()->id,
            ],
        );
        $line = DB::table('fuel_movements')->where('id', $data['fuel_movement_id'])->first(['date', 'bon_number']);
        AuditLogger::log('fuel.reste_corrected',
            sprintf('Reste de la citerne %s corrigé à %s L (calculé : %s L) après la ligne du %s%s',
                $tank->name, number_format((float) $data['reste'], 0, ',', ' '), number_format((float) $before[$data['fuel_movement_id']], 0, ',', ' '),
                $line ? date('d/m/Y', strtotime($line->date)) : '?', $line && $line->bon_number ? ' (bon '.$line->bon_number.')' : ''),
            $tank->site_id, $correction, null, ['reste' => (float) $data['reste'], 'note' => $data['note'] ?? null]);

        return response()->json($correction, 201);
    }

    /** Remove a correction: the Reste is computed again from the lines. */
    public function removeResteCorrection(Request $request, FuelResteCorrection $correction)
    {
        abort_unless($this->canCorrectReste($request), 403, 'Seul un responsable peut corriger le reste.');
        $tank = $correction->tank;
        $this->ensureTankAccess($request, $tank);
        $correction->delete();
        AuditLogger::log('fuel.reste_correction_removed',
            sprintf('Correction du reste (%s L) supprimée sur la citerne %s', number_format((float) $correction->reste, 0, ',', ' '), $tank->name),
            $tank->site_id, $correction, ['reste' => (float) $correction->reste, 'note' => $correction->note]);

        return response()->noContent();
    }

    /**
     * The sheet's order: day by day, then the pump index (série départ) —
     * the order the pompiste served in, which is the order of the sheet's
     * lines even when the hours are not (16:04 written above 16:00). A line
     * without séries falls back on its hour; an ENTREE comes before the
     * SORTIE of its line (same série, lower id).
     */
    protected function ordered(Builder $query, bool $newestFirst = false): Builder
    {
        $query = $query
            ->select('m.id', 'm.type', 'm.date', 'm.time', 'm.quantity', 'm.supplier', 'm.bon_number', 'm.vehicle_code',
                'm.odometer', 'm.serie_start', 'm.serie_end', 'm.remark', 'm.origin', 'm.source_row')
            ->selectRaw('COALESCE(m.plate_label, v.matricule) as matricule')
            ->selectRaw('(SELECT COUNT(*) FROM fuel_bon_attachments a WHERE a.fuel_movement_id = m.id)
                + (SELECT COUNT(*) FROM fuel_delivery_attachments da JOIN fuel_deliveries d ON d.id = da.fuel_delivery_id
                   WHERE d.fuel_movement_id = m.id'.($this->hidesInvoices ? " AND da.kind = 'bl'" : '').') as attachments_count');

        return $this->applyOrder($query, $newestFirst);
    }

    /**
     * The pump index a line is sorted on (`sort_serie`). A line with séries
     * uses its série départ. A line WITHOUT séries (livraison, transfert
     * reçu) takes its place by its HOUR among that day's sorties (user's
     * rule, 2026-12-08): just before the first sortie of the same day served
     * after it (by série), at the end of the day when none was, at the start
     * when it has no hour. Needs the citerne's id as binding.
     */
    protected function sortSerieSql(string $alias, bool $ownSeries = true): string
    {
        // A transfer received keeps no série here (its séries are the SOURCE citerne's pump).
        $own = $ownSeries ? "WHEN {$alias}.serie_start IS NOT NULL THEN {$alias}.serie_start" : '';

        return "CASE {$own}
            WHEN {$alias}.time IS NULL THEN -1
            ELSE COALESCE((SELECT MIN(s.serie_start) FROM fuel_movements s
                WHERE s.fuel_tank_id = ? AND s.date = {$alias}.date AND s.serie_start IS NOT NULL AND s.time > {$alias}.time), 999999999999)
            END as sort_serie";
    }

    /**
     * Day by day, then the pump index (`sort_serie`: a line without séries
     * sits at its hour among the sorties); on a tie the line without séries
     * comes first (received before the next sortie is served), then the
     * hour, the id.
     */
    protected function applyOrder(Builder $query, bool $newestFirst = false): Builder
    {
        $dir = $newestFirst ? 'desc' : 'asc';

        return $query
            ->orderBy('m.date', $dir)
            ->orderBy('m.sort_serie', $dir)
            ->orderByRaw('m.serie_start IS NULL '.($newestFirst ? 'asc' : 'desc'))
            ->orderByRaw("COALESCE(m.time, '00:00:00') ".$dir)
            ->orderBy('m.id', $dir);
    }

    /**
     * One array per sheet line: an ENTREE and the SORTIE written on the same
     * Excel line (same source_row, stored as two rows) become one line again.
     *
     * @return array<int, array<string, mixed>>
     */
    protected function mergeLines(iterable $rows): array
    {
        $lines = [];
        $pendingEntry = null;
        $flush = function () use (&$pendingEntry, &$lines) {
            if ($pendingEntry) {
                $lines[] = $pendingEntry;
                $pendingEntry = null;
            }
        };

        foreach ($rows as $r) {
            $line = [
                'id' => $r->id,
                'date' => $r->date,
                'time' => $r->time,
                'entry_qty' => null,
                'supplier' => null,
                'bon_number' => null,
                'code' => null,
                'matricule' => null,
                'odometer' => null,
                'exit_qty' => null,
                'remark' => $r->remark,
                'serie_start' => $r->serie_start === null ? null : (float) $r->serie_start,
                'serie_end' => $r->serie_end === null ? null : (float) $r->serie_end,
                'origin' => $r->origin,
                'attachments_count' => (int) $r->attachments_count,
            ];

            if ($r->type === 'entry') {
                $flush();
                $pendingEntry = ['entry_qty' => (float) $r->quantity, 'supplier' => $r->supplier, 'entry_id' => $r->id, 'source_row' => $r->source_row] + $line;

                continue;
            }

            $line = [
                'bon_number' => $r->bon_number,
                'code' => $r->vehicle_code,
                'matricule' => $r->matricule,
                'odometer' => $r->odometer === null ? null : (float) $r->odometer,
                'exit_qty' => (float) $r->quantity,
            ] + $line;

            if ($pendingEntry && $pendingEntry['source_row'] !== null && $pendingEntry['source_row'] === $r->source_row
                && $pendingEntry['date'] === $r->date && $r->origin === 'import') {
                $line['entry_qty'] = $pendingEntry['entry_qty'];
                $line['supplier'] = $pendingEntry['supplier'];
                $line['entry_id'] = $pendingEntry['entry_id'];
                $line['remark'] = $line['remark'] ?? $pendingEntry['remark'];
                $pendingEntry = null;
            } else {
                $flush();
            }
            $lines[] = $line;
        }
        $flush();

        return array_map(function ($l) {
            unset($l['source_row']);

            return $l;
        }, $lines);
    }
}
