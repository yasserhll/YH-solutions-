<?php

use App\Http\Controllers\Api\AssignmentController;
use App\Http\Controllers\Api\AttendanceController;
use App\Http\Controllers\Api\AuditLogController;
use App\Http\Controllers\Api\FuelBonController;
use App\Http\Controllers\Api\FuelDashboardController;
use App\Http\Controllers\Api\FuelTankDetailController;
use App\Http\Controllers\Api\FuelDeliveryController;
use App\Http\Controllers\Api\ContractController;
use App\Http\Controllers\Api\AuthController;
use App\Http\Controllers\Api\CashAccountController;
use App\Http\Controllers\Api\CashTransactionController;
use App\Http\Controllers\Api\ClientErrorController;
use App\Http\Controllers\Api\DashboardController;
use App\Http\Controllers\Api\DepartmentController;
use App\Http\Controllers\Api\DisciplinaryWarningController;
use App\Http\Controllers\Api\EmployeeController;
use App\Http\Controllers\Api\EmployeeDocumentController;
use App\Http\Controllers\Api\EntryController;
use App\Http\Controllers\Api\EquipmentController;
use App\Http\Controllers\Api\ExitController;
use App\Http\Controllers\Api\FuelGlobalController;
use App\Http\Controllers\Api\FuelTankController;
use App\Http\Controllers\Api\FuelMovementController;
use App\Http\Controllers\Api\FuelReportController;
use App\Http\Controllers\Api\FuelVehicleController;
use App\Http\Controllers\Api\HolidayController;
use App\Http\Controllers\Api\HseAccidentController;
use App\Http\Controllers\Api\HseReportController;
use App\Http\Controllers\Api\HseUserController;
use App\Http\Controllers\Api\IllnessController;
use App\Http\Controllers\Api\LeaveController;
use App\Http\Controllers\Api\LeaveHistoryController;
use App\Http\Controllers\Api\LeaveRequestController;
use App\Http\Controllers\Api\OvertimeEntryController;
use App\Http\Controllers\Api\OvertimeMonthController;
use App\Http\Controllers\Api\PositionController;
use App\Http\Controllers\Api\PushSubscriptionController;
use App\Http\Controllers\Api\ReportController;
use App\Http\Controllers\Api\SiteController;
use App\Http\Controllers\Api\SuspensionController;
use App\Http\Controllers\Api\UserController;
use Illuminate\Support\Facades\Route;

Route::post('/login', [AuthController::class, 'login']);

// Connectivity check (PwaStatus): "is the server reachable right now?",
// never answered from the service worker's cache.
Route::get('/ping', fn () => response()->json(['ok' => true]));

// Web Push: the public key is public by nature; `renew` is called by the
// service worker, which has no token (authorized by the old endpoint).
Route::get('/push/key', [PushSubscriptionController::class, 'key']);
Route::post('/push/renew', [PushSubscriptionController::class, 'renew'])->middleware('throttle:30,1');

// Crash / error reports from the browsers and phones (utils/diagnostics.ts),
// written to storage/logs/client-errors-*.log. Public: a crash can happen
// before login; the account is attached when a token is sent.
Route::post('/client-errors', [ClientErrorController::class, 'store'])->middleware('throttle:30,1');

Route::middleware('auth:sanctum')->group(function () {
    Route::post('/logout', [AuthController::class, 'logout']);
    Route::get('/me', [AuthController::class, 'me']);

    // "Notifications sur cet appareil" (Web Push), for any account.
    Route::post('/push/subscriptions', [PushSubscriptionController::class, 'store']);
    Route::delete('/push/subscriptions', [PushSubscriptionController::class, 'destroy']);
    Route::post('/push/test', [PushSubscriptionController::class, 'test']);

    // Every route below is gated by the session (module) it belongs to —
    // `module:<key>` (EnsureModuleAccess), never by role. Which sessions an
    // account has is User::allowedModules(): everything for a SuperAdmin,
    // otherwise the list a SuperAdmin picked in Utilisateurs, or the role's
    // default (User::ROLE_MODULES — a plain responsable gets no HSE, an hse
    // animateur gets only HSE). Site-scoping (InteractsWithSites) still
    // applies inside every controller, on top of this.

    // Reference data the forms of many sessions need (site switcher,
    // department/position dropdowns) — names only, open to any account.
    Route::get('/sites', [SiteController::class, 'index']);
    Route::get('/departments', [DepartmentController::class, 'index']);
    Route::get('/positions', [PositionController::class, 'index']);

    // EmployeeSelect (Congés/Sanctions/Mouvements/Affectations/Heures sup.
    // forms) searches employees — any session that picks an employee.
    Route::get('/employees', [EmployeeController::class, 'index'])
        ->middleware('module:pointage,conges,sanctions,mouvements,contrats,affectations,heures_sup,personnel,suivi_atit');

    Route::get('/dashboard', [DashboardController::class, 'index'])->middleware('module:dashboard');

    Route::middleware('module:hse')->group(function () {
        Route::get('/hse-dashboard', [HseReportController::class, 'dashboard']);
        Route::apiResource('hse-reports', HseReportController::class)->only(['index', 'store', 'update', 'destroy']);
        Route::get('/hse-reports/{hseReport}/export-pdf', [HseReportController::class, 'exportPdf']);
        Route::get('/hse-reports/{hseReport}/export-excel', [HseReportController::class, 'exportExcel']);
        // Managing animateur accounts: responsable_hse / SuperAdmin only (HseUserController::ensureManager).
        Route::apiResource('hse-users', HseUserController::class)->only(['index', 'store', 'update', 'destroy'])->parameters(['hse-users' => 'hseUser']);
    });

    // Suivi ATIT: accidents / incidents de travail (bilan, export, import of the company's workbook).
    Route::middleware('module:suivi_atit')->group(function () {
        Route::get('/hse-accidents/summary', [HseAccidentController::class, 'summary']);
        Route::get('/hse-accidents/export', [HseAccidentController::class, 'export']);
        Route::post('/hse-accidents/import', [HseAccidentController::class, 'import']);
        Route::apiResource('hse-accidents', HseAccidentController::class)->only(['index', 'store', 'update', 'destroy'])->parameters(['hse-accidents' => 'hseAccident']);
    });

    Route::middleware('module:pointage')->group(function () {
        Route::get('/holidays', [HolidayController::class, 'index']);
        Route::post('/holidays', [HolidayController::class, 'store']);
        Route::put('/holidays/{holiday}', [HolidayController::class, 'update']);
        Route::delete('/holidays/{holiday}', [HolidayController::class, 'destroy']);

        Route::get('/attendance/daily', [AttendanceController::class, 'daily']);
        Route::post('/attendance/bulk', [AttendanceController::class, 'bulkStore']);
        Route::apiResource('attendance', AttendanceController::class)->except(['show']);
        Route::apiResource('illnesses', IllnessController::class)->only(['index', 'store', 'update', 'destroy']);

        Route::get('/reports/attendance', [ReportController::class, 'attendance']);
        Route::get('/reports/attendance/export', [ReportController::class, 'exportAttendance']);
        Route::get('/reports/attendance/recap-export', [ReportController::class, 'exportAttendanceRecap']);
    });

    Route::middleware('module:conges')->group(function () {
        Route::patch('/leave-requests/{leaveRequest}/status', [LeaveRequestController::class, 'updateStatus']);
        Route::apiResource('leave-requests', LeaveRequestController::class)->except(['show']);
        Route::get('/leave-history', [LeaveHistoryController::class, 'index']);
        Route::post('/leave-history/import', [LeaveHistoryController::class, 'import']);
        Route::post('/leaves/{leave}/extensions', [LeaveController::class, 'extend']);
        Route::apiResource('leaves', LeaveController::class)->except(['show'])->parameters(['leaves' => 'leave']);

        Route::get('/reports/leaves', [ReportController::class, 'leaves']);
        Route::get('/reports/leaves/export', [ReportController::class, 'exportLeaves']);
    });

    // Contrats: 3-month CDD signed at each entry, then renewed / CDI / sortie (STC).
    Route::middleware('module:contrats')->group(function () {
        // Contrats → CIN / Permis: expiry dates of the employees' documents.
        Route::get('/employee-documents', [EmployeeDocumentController::class, 'index']);
        Route::get('/employee-documents/summary', [EmployeeDocumentController::class, 'summary']);
        Route::put('/employee-documents/{employee}', [EmployeeDocumentController::class, 'update']);
        Route::get('/contracts/summary', [ContractController::class, 'summary']);
        Route::post('/contracts/{contract}/renew', [ContractController::class, 'renew']);
        Route::post('/contracts/{contract}/cdi', [ContractController::class, 'makeCdi']);
        Route::post('/contracts/{contract}/stc', [ContractController::class, 'stc']);
        Route::apiResource('contracts', ContractController::class)->except(['show']);
    });

    // A mise à pied can also be declared from Pointage ("Marquer absent" →
    // Mise à pied + durée), so creating one needs either session; editing
    // or deleting it stays in Sanctions.
    Route::post('/suspensions', [SuspensionController::class, 'store'])
        ->middleware('module:pointage,sanctions')
        ->name('suspensions.store');

    Route::middleware('module:sanctions')->group(function () {
        Route::apiResource('disciplinary-warnings', DisciplinaryWarningController::class)->except(['show']);
        Route::apiResource('suspensions', SuspensionController::class)->except(['show', 'store']);

        Route::get('/reports/sanctions', [ReportController::class, 'sanctions']);
        Route::get('/reports/sanctions/export', [ReportController::class, 'exportSanctions']);
    });

    Route::middleware('module:mouvements')->group(function () {
        Route::apiResource('entries', EntryController::class)->only(['index', 'store', 'update', 'destroy']);
        Route::apiResource('exits', ExitController::class)->only(['index', 'store', 'update', 'destroy']);

        Route::get('/reports/movements', [ReportController::class, 'movements']);
        Route::get('/reports/movements/export', [ReportController::class, 'exportMovements']);
    });

    Route::apiResource('assignments', AssignmentController::class)->only(['index', 'store', 'update', 'destroy'])
        ->middleware('module:affectations');

    Route::middleware('module:heures_sup')->group(function () {
        Route::apiResource('overtime-entries', OvertimeEntryController::class)->only(['index', 'store', 'update', 'destroy']);
        Route::get('/overtime-months', [OvertimeMonthController::class, 'index']);

        Route::get('/reports/overtime', [ReportController::class, 'overtime']);
        Route::get('/reports/overtime/export', [ReportController::class, 'exportOvertime']);
    });

    Route::middleware('module:caisse')->group(function () {
        Route::apiResource('cash-transactions', CashTransactionController::class)->only(['index', 'store']);
        Route::get('/cash-account', [CashAccountController::class, 'show']);

        Route::get('/reports/cash', [ReportController::class, 'cash']);
        Route::get('/reports/cash/export', [ReportController::class, 'exportCash']);
    });

    Route::middleware('module:personnel')->group(function () {
        Route::apiResource('employees', EmployeeController::class)->except(['index']);
        Route::post('/employees/{employee}/transfer-site', [EmployeeController::class, 'transferSite']);
    });

    Route::get('/audit-logs', [AuditLogController::class, 'index'])->middleware('module:historique');

    // Bons carburant: the pompiste types each paper bon (with photos) on its citerne.
    Route::middleware('module:bons')->group(function () {
        Route::get('/bons/tanks', [FuelBonController::class, 'tanks']);
        Route::get('/bons/vehicles', [FuelBonController::class, 'vehicles']);
        Route::get('/bons/last-refuel', [FuelBonController::class, 'lastRefuel']);
        Route::get('/bons', [FuelBonController::class, 'index']);
        Route::post('/bons', [FuelBonController::class, 'store']);
        Route::post('/bons/{fuelMovement}', [FuelBonController::class, 'update']);
        Route::delete('/bons/{fuelMovement}', [FuelBonController::class, 'destroy']);
        Route::get('/bons/{fuelMovement}/attachments', [FuelBonController::class, 'attachments']);
        Route::get('/bons/{fuelMovement}/attachments/{attachment}', [FuelBonController::class, 'attachment']);
        Route::delete('/bons/{fuelMovement}/attachments/{attachment}', [FuelBonController::class, 'destroyAttachment']);
    });

    // Entrées carburant: the deliveries into the citernes (BL typed by the pompiste) and their prices.
    Route::middleware('module:entrees_carburant')->group(function () {
        Route::get('/entrees/tanks', [FuelDeliveryController::class, 'tanks']);
        Route::get('/entrees/summary', [FuelDeliveryController::class, 'summary']);
        Route::get('/entrees/export', [FuelDeliveryController::class, 'export']);
        Route::post('/entrees/import', [FuelDeliveryController::class, 'import']);
        Route::get('/entrees', [FuelDeliveryController::class, 'index']);
        Route::post('/entrees', [FuelDeliveryController::class, 'store']);
        Route::post('/entrees/{delivery}', [FuelDeliveryController::class, 'update'])->whereNumber('delivery');
        Route::delete('/entrees/{delivery}', [FuelDeliveryController::class, 'destroy'])->whereNumber('delivery');
        Route::get('/entrees/{delivery}/attachments', [FuelDeliveryController::class, 'attachments']);
        Route::get('/entrees/{delivery}/attachments/{attachment}', [FuelDeliveryController::class, 'attachment']);
        Route::delete('/entrees/{delivery}/attachments/{attachment}', [FuelDeliveryController::class, 'destroyAttachment']);
    });

    // Détail citernes: each citerne line by line like its Excel sheet, + its replica export.
    // Its own session `detail_citernes` (ticked / unticked per account in Utilisateurs).
    Route::middleware('module:detail_citernes')->group(function () {
        Route::get('/citernes/detail/tanks', [FuelTankDetailController::class, 'tanks']);
        Route::get('/citernes/detail', [FuelTankDetailController::class, 'index']);
        Route::get('/citernes/detail/export', [FuelTankDetailController::class, 'export']);
        Route::put('/citernes/detail/reste', [FuelTankDetailController::class, 'correctReste']);
        Route::delete('/citernes/detail/reste/{correction}', [FuelTankDetailController::class, 'removeResteCorrection']);
    });
    // A line's photos also open from the Global's "Bon" badge (Consommation).
    Route::middleware('module:detail_citernes,consommation,bons')->group(function () {
        Route::get('/citernes/detail/lines/{fuelMovement}/attachments', [FuelTankDetailController::class, 'attachments']);
        Route::get('/citernes/detail/lines/{fuelMovement}/attachments/{source}/{id}', [FuelTankDetailController::class, 'attachment'])->whereIn('source', ['bon', 'livraison'])->whereNumber('id');
    });

    // Matériel session: each site's vehicles (QR code per vehicle), same table as Matriculation.
    Route::middleware('module:materiel')->group(function () {
        Route::post('/materiel/import', [EquipmentController::class, 'import']);
        Route::apiResource('materiel', EquipmentController::class)->only(['index', 'store', 'update', 'destroy'])->parameters(['materiel' => 'fuelVehicle']);
    });

    // "Affectation" (camion / engin → 1er / 2ème shift) is shared by the
    // Affectation session and Consommation → Rapport (its drivers).
    Route::middleware('module:consommation,affectation_materiel')->group(function () {
        Route::get('/fuel/assignments', [FuelReportController::class, 'assignments']);
        Route::post('/fuel/assignments', [FuelReportController::class, 'storeAssignment']);
        Route::post('/fuel/assignments/import', [FuelReportController::class, 'importAssignments']);
        Route::put('/fuel/assignments/{fuelAssignment}', [FuelReportController::class, 'updateAssignment']);
        Route::delete('/fuel/assignments/{fuelAssignment}', [FuelReportController::class, 'destroyAssignment']);
    });

    // Consommation (fuel): Matriculation (company-wide lookup), Citernes
    // (Excel imports, site-scoped) and the automatically-built Global view.
    Route::middleware('module:consommation')->group(function () {
        Route::get('/fuel/global', [FuelGlobalController::class, 'index']);
        Route::get('/fuel/dashboard', [FuelDashboardController::class, 'show']);
        Route::put('/fuel/dashboard/tanks/{fuelTank}/capacity', [FuelDashboardController::class, 'updateCapacity']);
        Route::get('/fuel/global/export', [FuelGlobalController::class, 'export']);
        Route::get('/fuel/tanks', [FuelTankController::class, 'index']);
        Route::post('/fuel/tanks/import', [FuelTankController::class, 'import']);
        Route::delete('/fuel/tanks/{fuelTank}', [FuelTankController::class, 'destroy']);
        Route::get('/fuel/movements', [FuelTankController::class, 'movements']);
        Route::post('/fuel/movements', [FuelMovementController::class, 'store']);
        Route::put('/fuel/movements/{fuelMovement}', [FuelMovementController::class, 'update']);
        Route::delete('/fuel/movements/{fuelMovement}', [FuelMovementController::class, 'destroy']);
        Route::get('/fuel/report', [FuelReportController::class, 'show']);
        Route::put('/fuel/report/lines', [FuelReportController::class, 'saveLine']);
        Route::get('/fuel/report/export', [FuelReportController::class, 'export']);
        Route::post('/fuel/vehicles/import', [FuelVehicleController::class, 'import']);
        Route::apiResource('fuel/vehicles', FuelVehicleController::class)->only(['index', 'store', 'update', 'destroy'])->parameters(['vehicles' => 'fuelVehicle']);
    });

    Route::middleware('superadmin')->group(function () {
        Route::post('/sites', [SiteController::class, 'store']);
        Route::put('/sites/{site}', [SiteController::class, 'update']);
        Route::delete('/sites/{site}', [SiteController::class, 'destroy']);

        Route::post('/departments', [DepartmentController::class, 'store']);
        Route::put('/departments/{department}', [DepartmentController::class, 'update']);
        Route::delete('/departments/{department}', [DepartmentController::class, 'destroy']);

        Route::post('/positions', [PositionController::class, 'store']);
        Route::put('/positions/{position}', [PositionController::class, 'update']);
        Route::delete('/positions/{position}', [PositionController::class, 'destroy']);

        // Sessions catalogue + each role's default, for the Utilisateurs form.
        Route::get('/users/modules', [UserController::class, 'modules']);
        Route::apiResource('users', UserController::class)->except(['show']);

        Route::put('/cash-account', [CashAccountController::class, 'update']);
        Route::apiResource('cash-transactions', CashTransactionController::class)->only(['update', 'destroy']);
    });
});
