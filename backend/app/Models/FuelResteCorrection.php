<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/** A "Reste" typed by hand after one line of a citerne (Détail citernes). */
class FuelResteCorrection extends Model
{
    protected $fillable = ['fuel_tank_id', 'fuel_movement_id', 'fingerprint', 'reste', 'note', 'created_by'];

    protected function casts(): array
    {
        return ['reste' => 'decimal:2'];
    }

    public function tank(): BelongsTo
    {
        return $this->belongsTo(FuelTank::class, 'fuel_tank_id');
    }

    public function author(): BelongsTo
    {
        return $this->belongsTo(User::class, 'created_by');
    }
}
