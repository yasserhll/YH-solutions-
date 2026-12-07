<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Détail citernes → "Reste": a value typed by hand after one line (the real
 * stock measured that day). The running balance restarts from it for every
 * following line. Create-only.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('fuel_reste_corrections', function (Blueprint $table) {
            $table->id();
            $table->foreignId('fuel_tank_id')->constrained('fuel_tanks')->cascadeOnDelete();
            // No foreign key: a re-import renumbers the Excel lines; the
            // correction is then found again through the line's fingerprint.
            $table->unsignedBigInteger('fuel_movement_id');
            $table->string('fingerprint', 40)->nullable();
            $table->decimal('reste', 12, 2);
            $table->string('note', 255)->nullable();
            $table->foreignId('created_by')->nullable()->constrained('users')->nullOnDelete();
            $table->timestamps();
            $table->unique(['fuel_tank_id', 'fuel_movement_id']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('fuel_reste_corrections');
    }
};
