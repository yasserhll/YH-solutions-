<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * The citerne's capacity in litres (Dashboard → Gasoil: % full, litres free,
 * low-level threshold). Add-only, nullable: until it is typed the dashboard
 * estimates it from the highest level the citerne ever reached.
 */
return new class extends Migration
{
    public function up(): void
    {
        if (! Schema::hasColumn('fuel_tanks', 'capacity')) {
            Schema::table('fuel_tanks', function (Blueprint $table) {
                $table->decimal('capacity', 12, 2)->nullable()->after('name');
            });
        }
    }

    public function down(): void
    {
        if (Schema::hasColumn('fuel_tanks', 'capacity')) {
            Schema::table('fuel_tanks', fn (Blueprint $table) => $table->dropColumn('capacity'));
        }
    }
};
