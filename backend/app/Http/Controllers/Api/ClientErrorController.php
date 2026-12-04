<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Str;

/**
 * Error reports sent by the browsers / phones (frontend `utils/diagnostics.ts`):
 * a crash that blanked a pompiste's screen in the field must be readable here,
 * not lost on the phone. Written to storage/logs/client-errors-YYYY-MM-DD.log
 * (channel `client`), never to the database. Public on purpose (a crash can
 * happen before login or with an expired token) but throttled and size-capped;
 * the account is attached when a valid token is sent.
 */
class ClientErrorController extends Controller
{
    public function store(Request $request): JsonResponse
    {
        $reports = $request->input('reports');
        if (! is_array($reports)) {
            return response()->json(['stored' => 0]);
        }

        $user = $request->user('sanctum');
        $who = $user ? "#{$user->id} {$user->name} ({$user->role})" : 'non connecté';
        $stored = 0;

        foreach (array_slice($reports, 0, 30) as $report) {
            if (! is_array($report)) {
                continue;
            }
            $clean = [];
            foreach ($report as $key => $value) {
                if (! is_string($key) || strlen($key) > 40) {
                    continue;
                }
                $clean[$key] = is_scalar($value) || $value === null
                    ? (is_string($value) ? Str::limit($value, $key === 'stack' || $key === 'component' ? 4000 : 500, '…') : $value)
                    : Str::limit((string) json_encode($value), 2000, '…');
            }
            Log::channel('client')->error(
                '['.($clean['kind'] ?? 'error').'] '.($clean['message'] ?? '?').' — '.$who,
                $clean + ['ip' => $request->ip()],
            );
            $stored++;
        }

        return response()->json(['stored' => $stored]);
    }
}
