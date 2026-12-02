<?php

use App\Services\FuelTankMerger;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Shared citernes (user's rule, 2026-12-02): one real citerne used by several
 * sites is ONE row, its other sites listed in `fuel_tank_site`.
 *
 * Then, as the user chose, the citernes created once per site under the same
 * name are merged automatically (App\Services\FuelTankMerger): no line is
 * lost — the same Excel line imported on both sites is kept once, every bon,
 * livraison, photo and hand correction moves into the kept citerne. Runs in
 * one transaction; a citerne with nothing to merge is left untouched.
 */
return new class extends Migration
{
    public function up(): void
    {
        if (! Schema::hasTable('fuel_tank_site')) {
            Schema::create('fuel_tank_site', function (Blueprint $table) {
                $table->id();
                $table->foreignId('fuel_tank_id')->constrained('fuel_tanks')->cascadeOnDelete();
                $table->foreignId('site_id')->constrained('sites')->cascadeOnDelete();
                $table->timestamps();
                $table->unique(['fuel_tank_id', 'site_id']);
            });
        }

        app(FuelTankMerger::class)->mergeSameNames();
    }

    public function down(): void
    {
        // The merge itself is not undone (the lines are in one citerne now).
        Schema::dropIfExists('fuel_tank_site');
    }
};
