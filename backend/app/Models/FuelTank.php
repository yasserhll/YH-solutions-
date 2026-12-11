<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\BelongsToMany;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Support\Facades\DB;

/**
 * A citerne. One physical citerne can be used by several sites (user's rule,
 * 2026-12-02: Louta and Jet both fill from "Citerne LOUTA 2") — it is then ONE
 * row, shared: `site_id` is its own (home) site, `fuel_tank_site` lists the
 * other sites using it. Everything typed in it (bons, livraisons, imports)
 * lands in that one citerne, never split in two copies. Its name is unique
 * across all sites (`forSite()` reuses a citerne of the same name).
 *
 * A SORTIE of a shared citerne counts for the site of the vehicle served
 * (user's rule) when that site is one of the citerne's sites, else for the
 * citerne's home site (`lineSite()`) — `fuel_movements.site_id` stays what
 * the Global / Rapport of each site read.
 */
class FuelTank extends Model
{
    protected $fillable = ['site_id', 'name', 'capacity', 'last_import_file', 'last_imported_at', 'last_imported_by'];

    protected function casts(): array
    {
        return ['last_imported_at' => 'datetime'];
    }

    public function site(): BelongsTo
    {
        return $this->belongsTo(Site::class);
    }

    /** The OTHER sites using this citerne (its own site is `site_id`). */
    public function sharedSites(): BelongsToMany
    {
        return $this->belongsToMany(Site::class, 'fuel_tank_site')->withTimestamps();
    }

    public function importer(): BelongsTo
    {
        return $this->belongsTo(User::class, 'last_imported_by');
    }

    public function movements(): HasMany
    {
        return $this->hasMany(FuelMovement::class);
    }

    /** Every site using this citerne, its own site first. */
    public function siteIds(): array
    {
        $shared = $this->relationLoaded('sharedSites')
            ? $this->sharedSites->pluck('id')->all()
            : DB::table('fuel_tank_site')->where('fuel_tank_id', $this->id)->pluck('site_id')->all();

        return array_values(array_unique(array_map('intval', [$this->site_id, ...$shared])));
    }

    /**
     * `{id, name}` for screens: a shared citerne reads "Louta + Jet" (its own
     * site first), so it shows as ONE citerne common to both.
     */
    public function siteInfo(): array
    {
        $ids = $this->siteIds();
        $names = Site::whereIn('id', $ids)->pluck('name', 'id');

        return [
            'id' => (int) $this->site_id,
            'name' => collect($ids)->map(fn ($id) => $names[$id] ?? null)->filter()->implode(' + ') ?: 'Site inconnu',
            'site_ids' => $ids,
        ];
    }

    public function isShared(): bool
    {
        return count($this->siteIds()) > 1;
    }

    public function accessibleBy(User $user): bool
    {
        foreach ($this->siteIds() as $siteId) {
            if ($user->canAccessSite($siteId)) {
                return true;
            }
        }

        return false;
    }

    /**
     * Citernes used by any of the given sites (own site or shared).
     *
     * @param  array<int, int>|\Illuminate\Contracts\Database\Query\Builder  $siteIds
     */
    public function scopeForSites(Builder $query, $siteIds): Builder
    {
        $ids = is_array($siteIds) ? $siteIds : (clone $siteIds)->pluck('id')->map(fn ($id) => (int) $id)->all();

        return $query->where(fn ($q) => $q->whereIn('site_id', $ids)
            ->orWhereIn('id', DB::table('fuel_tank_site')->whereIn('site_id', $ids)->select('fuel_tank_id')));
    }

    /** The site a SORTIE of this citerne counts for (see the class doc). */
    public function lineSite(?string $vehicleCode): int
    {
        $sites = $this->siteIds();
        if (count($sites) === 1 || $vehicleCode === null || $vehicleCode === '') {
            return (int) $this->site_id;
        }
        $vehicleSite = (int) DB::table('fuel_vehicles')->where('code', $vehicleCode)->value('site_id');

        return in_array($vehicleSite, $sites, true) ? $vehicleSite : (int) $this->site_id;
    }

    /** The user's own site among this citerne's sites (else the citerne's site). */
    public function siteForUser(User $user): int
    {
        if ($user->isSuperAdmin()) {
            return (int) $this->site_id;
        }
        $mine = array_values(array_filter($this->siteIds(), fn ($id) => $user->canAccessSite($id)));

        return count($mine) === 1 ? $mine[0] : (int) $this->site_id;
    }

    /** The plate number in a mobile citerne's name ("85751A55" → 85751), null for a fixed citerne. */
    public function mobileNumber(): ?string
    {
        return preg_match('/\d{5,}/', (string) $this->name, $m) ? $m[0] : null;
    }

    /**
     * The code a bon of a MOBILE citerne uses to fill this FIXED citerne
     * (user's rule, 2026-12-11): its name, starting with "CIT" so the Global
     * counts it as a transfer — "Citerne LOUTA 1" → "CITERNE LOUTA 1",
     * "BO 1" → "CIT BO 1". Détail citernes adds it as an ENTREE of this citerne.
     */
    public function transferCode(): string
    {
        $name = (string) FuelVehicle::normalizeCode($this->name);

        return str_starts_with($name, 'CIT') ? $name : 'CIT '.$name;
    }

    /** "Citerne LOUTA 1", "CITERNE LOUTA 1", "CIT LOUTA-1" → "LOUTA1": what a transfer code and a fixed citerne's name are compared on. */
    public static function transferKey(?string $value): string
    {
        $key = preg_replace('/[^A-Z0-9]/', '', strtoupper((string) $value));

        return (string) preg_replace('/^(CITERNE|CIT)/', '', $key);
    }

    /** The fixed citerne a "CIT…" code fills, if any (mobile citernes are matched on their plate number instead). */
    public static function fixedForCode(?string $code): ?self
    {
        $code = strtoupper(trim((string) $code));
        $key = self::transferKey($code);
        if (! str_starts_with($code, 'CIT') || $key === '' || preg_match('/\d{5,}/', $key)) {
            return null;
        }

        return self::query()->orderBy('id')->get(['id', 'name', 'site_id'])
            ->first(fn (self $t) => $t->mobileNumber() === null && self::transferKey($t->name) === $key);
    }

    public static function normalizeName(?string $name): string
    {
        return mb_strtoupper(preg_replace('/\s+/u', ' ', trim((string) $name)));
    }

    /**
     * The citerne called `$name` for `$siteId`: the same name on another site
     * IS the same citerne (it gets shared with this site), never a copy.
     */
    public static function forSite(int $siteId, string $name): self
    {
        $key = self::normalizeName($name);
        $same = self::query()->orderBy('id')->get()->filter(fn (self $t) => self::normalizeName($t->name) === $key);
        $tank = $same->firstWhere('site_id', $siteId) ?? $same->first();

        if ($tank === null) {
            return self::create(['site_id' => $siteId, 'name' => $name]);
        }
        if (! in_array($siteId, $tank->siteIds(), true)) {
            $tank->sharedSites()->syncWithoutDetaching([$siteId]);
        }

        return $tank;
    }
}
