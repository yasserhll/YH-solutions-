<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * "Détail citernes" became its own session (`detail_citernes`, 2026-12-07).
 * Until now it opened for any account with Consommation or Bons carburant:
 * an account with a CUSTOM sessions list (users.modules not null) holding
 * one of them gets the new session added, so nobody loses the page. Accounts
 * following their role's default (null) get it from User::ROLE_MODULES.
 * Only adds a key to that JSON list; nothing else is touched.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::table('users')->whereNotNull('modules')->orderBy('id')->each(function ($user) {
            $modules = json_decode($user->modules, true);
            if (! is_array($modules) || in_array('detail_citernes', $modules, true)) {
                return;
            }
            if (in_array('consommation', $modules, true) || in_array('bons', $modules, true)) {
                $modules[] = 'detail_citernes';
                DB::table('users')->where('id', $user->id)->update(['modules' => json_encode(array_values($modules))]);
            }
        });
    }

    public function down(): void
    {
        // Nothing to undo: the key is ignored by an older version.
    }
};
