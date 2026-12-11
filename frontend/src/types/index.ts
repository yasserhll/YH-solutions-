/**
 * `hse` and `responsable_hse` are restricted to ONLY the HSE module (see
 * backend EnsureHseModuleAccess/BlockHseModuleRoles) — everything else in
 * the app is off-limits to them, and conversely a plain `responsable` never
 * sees the HSE module. `hse` files the daily report; `responsable_hse`
 * reviews/controls every report on their assigned site(s).
 */
export type Role = 'superadmin' | 'responsable' | 'hse' | 'responsable_hse' | 'pompiste';

export interface Site {
  id: number;
  name: string;
  slug: string;
}

export interface Department {
  id: number;
  name: string;
}

export interface Position {
  id: number;
  name: string;
}

export interface Holiday {
  id: number;
  date: string;
  name: string;
}

/** A session of the app an account can be given (User::MODULES on the backend). */
export type ModuleKey =
  | 'dashboard'
  | 'pointage'
  | 'conges'
  | 'sanctions'
  | 'hse'
  | 'suivi_atit'
  | 'mouvements'
  | 'contrats'
  | 'affectations'
  | 'heures_sup'
  | 'caisse'
  | 'consommation'
  | 'bons'
  | 'entrees_carburant'
  | 'detail_citernes'
  | 'materiel'
  | 'affectation_materiel'
  | 'personnel'
  | 'rapports'
  | 'historique';

export interface AuthUser {
  id: number;
  name: string;
  email: string;
  role: Role;
  /** Sessions this account can open: everything for a SuperAdmin, else its custom list or its role's default. */
  allowed_modules: ModuleKey[];
  /** Only set when this user has exactly one assigned site — null otherwise (multi-site or superadmin). */
  site: Site | null;
  /** Every site assigned to this user, usable simultaneously — a superadmin gets []. */
  sites: Site[];
}

export interface User extends AuthUser {
  is_active: boolean;
  /** Sessions a SuperAdmin picked for this account; null = its role's default. */
  modules: ModuleKey[] | null;
  /** Shows this account its sites' caisses as one combined card (display only, each site keeps its own caisse). */
  cash_merged: boolean;
}

export type EmployeeStatus = 'actif' | 'sorti';

export interface Employee {
  id: number;
  full_name: string;
  matricule: string | null;
  site_id: number;
  department_id: number | null;
  position_id: number | null;
  establishment: string | null;
  entry_date: string | null;
  exit_date: string | null;
  status: EmployeeStatus;
  phone: string | null;
  notes: string | null;
  cin_expiry_date: string | null;
  is_driver: boolean;
  license_expiry_date: string | null;
  driver_opt_out?: boolean;
  site?: Site;
  department?: Department | null;
  position?: Position | null;
  attendances?: Attendance[];
  leave_requests?: LeaveRequest[];
  leaves?: Leave[];
  illnesses?: Illness[];
  disciplinary_warnings?: DisciplinaryWarning[];
  suspensions?: Suspension[];
  assignments?: Assignment[];
  overtime_entries?: OvertimeEntry[];
  overtime_months?: OvertimeMonth[];
  entries?: Entry[];
  exits?: Exit[];
}

export type AttendanceStatus = 'present' | 'absent';
export type AbsenceCause = 'maladie' | 'autorisee' | 'non_autorisee' | 'conge' | 'mise_a_pied' | 'stc';

export interface Attendance {
  /** null on a Rapports row synthesized from an active Maladie/Congé/Mise à pied period (see `auto`) — nothing to edit/delete for it. */
  id: number | null;
  employee_id?: number;
  site_id?: number;
  date: string;
  status: AttendanceStatus;
  absence_cause: AbsenceCause | null;
  description: string | null;
  employee?: Employee;
  site?: Site;
  /** True when this row wasn't keyed in but derived from an active Illness/Leave/Suspension period. */
  auto?: boolean;
}

export interface DailyAttendanceRow {
  employee_id: number;
  full_name: string;
  site: string;
  date: string;
  attendance_id: number | null;
  status: AttendanceStatus;
  absence_cause: AbsenceCause | null;
  description: string | null;
  /** True when Maladie/Congé/Mise à pied is auto-applied from an active period — no manual action possible on this row. */
  auto: boolean;
}

/** A declared Maladie period — Pointage derives "Absent - Maladie" from this for every day in [start_date, end_date], see AttendanceAutomation backend-side. */
export interface Illness {
  id: number;
  employee_id: number;
  site_id: number;
  start_date: string;
  end_date: string;
  description: string | null;
  employee?: Employee;
  site?: Site;
}

export type DayType = 'normal' | 'sunday' | 'holiday';

export interface DailyAttendanceSheet {
  day_type: DayType;
  holiday_id: number | null;
  holiday_name: string | null;
  rows: DailyAttendanceRow[];
}

export type LeaveRequestStatus = 'en_attente' | 'acceptee' | 'refusee' | 'annulee';

export interface LeaveRequest {
  id: number;
  employee_id: number;
  site_id: number;
  request_date: string;
  desired_start_date: string;
  duration_days: number;
  reason: string | null;
  status: LeaveRequestStatus;
  employee?: Employee;
  site?: Site;
}

export type LeaveStatus = 'en_cours' | 'termine';

export interface LeaveExtension {
  id: number;
  leave_id: number;
  extra_days: number;
  reason: string | null;
  previous_end_date: string;
  new_end_date: string;
}

export interface Leave {
  id: number;
  employee_id: number;
  site_id: number;
  leave_request_id: number | null;
  start_date: string;
  duration_days: number;
  end_date: string;
  reason: string | null;
  status: LeaveStatus;
  employee?: Employee;
  site?: Site;
  extensions?: LeaveExtension[];
}

export interface DisciplinaryWarning {
  id: number;
  employee_id: number;
  site_id: number;
  date: string;
  reason: string;
  description: string | null;
  employee?: Employee;
  site?: Site;
}

export interface Suspension {
  id: number;
  employee_id: number;
  site_id: number;
  date: string;
  reason: string;
  description: string | null;
  duration_days: number;
  start_date: string;
  end_date: string;
  employee?: Employee;
  site?: Site;
}

export type HseGeneralState = 'conforme' | 'non_conforme';

/** Mirrors the paper "RAPPORT JOURNALIER HSE" form (réf. RJ-HSE-TRP-02) field for field. */
export type IdDocumentKind = 'cin' | 'permis';
export type IdDocumentState = 'valide' | 'bientot' | 'expire' | 'manquante';

/** Contrats → CIN / Permis: one active employee and the expiry of the document shown. */
export interface EmployeeDocument {
  id: number;
  full_name: string;
  matricule: string | null;
  site: Site | null;
  position: Position | null;
  entry_date: string | null;
  cin_expiry_date: string | null;
  is_driver: boolean;
  license_expiry_date: string | null;
  expiry_date: string | null;
  days_left: number | null;
  state: IdDocumentState;
}

export interface EmployeeDocumentSummary {
  doc: IdDocumentKind;
  alert_days: number;
  validity_years: number;
  total: number;
  expire: number;
  bientot: number;
  valide: number;
  manquante: number;
}

export type HseAccidentType = 'accident' | 'incident';
export type HseAccidentDecision = 'map' | 'repos_maladie' | 'licenciement' | 'avertissement' | 'en_poste' | 'autre';

/** One accident / incident de travail (Suivi ATIT) — a line of the "BILAN GLOBAL DES ACCIDENTS". */
export interface HseAccident {
  id: number;
  site_id: number;
  site?: Site;
  type: HseAccidentType;
  occurred_on: string;
  occurred_time: string | null;
  shift: 1 | 2 | 3 | null;
  zone: string | null;
  employee_id: number | null;
  employee?: { id: number; full_name: string; entry_date: string | null } | null;
  driver_name: string;
  driver_age: number | null;
  driver_seniority: string | null;
  equipment: string | null;
  description: string;
  causes: string | null;
  decision: HseAccidentDecision | null;
  decision_days: number | null;
  decision_note: string | null;
  decision_label: string | null;
  notes: string | null;
  created_by: number | null;
  creator?: { id: number; name: string } | null;
}

export interface HseAccidentSummary {
  totals: {
    total: number;
    accidents: number;
    incidents: number;
    licenciements: number;
    map_days: number;
    map_count: number;
    sick_days: number;
    sick_count: number;
    last_accident_date: string | null;
  };
  by_month: { month: string; accidents: number; incidents: number }[];
  by_site: { site_id: number; site_name: string; accidents: number; incidents: number }[];
  by_shift: { shift: number | null; count: number }[];
  by_decision: { decision: HseAccidentDecision | null; label: string; count: number }[];
  repeat_drivers: { label: string; count: number }[];
  repeat_equipment: { label: string; count: number }[];
}

export interface HseReport {
  id: number;
  site_id: number;
  report_date: string;
  activities: string;
  spa_count: number;
  topics_covered: string | null;
  participants_count: number;
  sanctions_count: number;
  dangerous_situations_count: number;
  equipment_inspected: string | null;
  general_state: HseGeneralState;
  sor_notes: string | null;
  corrective_actions: string | null;
  incidents_count: number;
  incidents_comment: string | null;
  accidents_count: number;
  accidents_comment: string | null;
  environmental_impact_count: number;
  environmental_impact_comment: string | null;
  shift_headcount: number | null;
  hours_worked: string | null;
  sensitization_participation_rate: string | null;
  corrective_actions_closure_rate: string | null;
  non_conformities_count: number;
  inductions_count: number;
  audits_count: number;
  evacuation_drills_count: number;
  created_by: number | null;
  site?: Site;
  creator?: { id: number; name: string } | null;
}

export interface HseDashboardTotals {
  reports_count: number;
  incidents_count: number;
  accidents_count: number;
  environmental_impact_count: number;
  sanctions_count: number;
  dangerous_situations_count: number;
  non_conformities_count: number;
  inductions_count: number;
  audits_count: number;
  evacuation_drills_count: number;
  avg_sensitization_participation_rate: number | null;
  avg_corrective_actions_closure_rate: number | null;
}

export interface HseDashboardTrendPoint {
  date: string;
  reports_count: number;
  incidents_count: number;
  accidents_count: number;
  dangerous_situations_count: number;
}

export interface HseDashboardSiteComparison {
  site_id: number;
  site_name: string | null;
  reports_count: number;
  incidents_count: number;
  accidents_count: number;
  dangerous_situations_count: number;
  non_conformities_count: number;
}

export interface HseDashboardData {
  date_from: string;
  date_to: string;
  totals: HseDashboardTotals;
  general_state_breakdown: { conforme: number; non_conforme: number };
  trend: HseDashboardTrendPoint[];
  by_site: HseDashboardSiteComparison[];
  recent_reports: HseReport[];
}

/** A single "heures supplémentaires" declaration — the raw input. See OvertimeMonth for the derived per-month ledger. */
export interface OvertimeEntry {
  id: number;
  employee_id: number;
  site_id: number;
  date: string;
  hours: string;
  remark: string | null;
  created_by: number | null;
  employee?: Employee;
  site?: Site;
  creator?: { id: number; name: string } | null;
}

/**
 * One row per employee per calendar month — derived from OvertimeEntry by
 * the backend (8h = 1 payable day, the remainder always carries to the next
 * month). Read-only: `is_paid` is computed server-side from `month` vs.
 * today (paid automatically once the calendar moves past that month) —
 * there is no action to toggle it.
 */
export interface OvertimeMonth {
  id: number;
  employee_id: number;
  site_id: number;
  month: string;
  carried_hours: string;
  declared_hours: string;
  total_hours: string;
  days_earned: number;
  remaining_hours: string;
  is_paid: boolean;
  employee?: Employee;
  site?: Site;
}

export interface Assignment {
  id: number;
  employee_id: number;
  site_id: number;
  department_id: number | null;
  position_id: number | null;
  start_date: string;
  end_date: string | null;
  is_current: boolean;
  notes: string | null;
  employee?: Employee;
  site?: Site;
  department?: Department | null;
  position?: Position | null;
}

export interface Entry {
  id: number;
  employee_id: number | null;
  full_name: string;
  position_id: number | null;
  department_id: number | null;
  establishment: string | null;
  site_id: number;
  entry_date: string;
  employee?: Employee;
  site?: Site;
  department?: Department | null;
  position?: Position | null;
}

export interface Exit {
  id: number;
  employee_id: number | null;
  full_name: string;
  position_id: number | null;
  department_id: number | null;
  site_id: number;
  entry_date: string | null;
  exit_date: string;
  reason: string | null;
  employee?: Employee;
  site?: Site;
  department?: Department | null;
  position?: Position | null;
}

export type CashTransactionType = 'expense' | 'entry' | 'transfer';

export interface CashTransaction {
  id: number;
  cash_account_id: number;
  site_id: number | null;
  type: CashTransactionType;
  date: string;
  beneficiary: string | null;
  description: string | null;
  amount: string;
  /** The real master caisse balance after this row — SuperAdmin only. */
  running_balance?: string;
  /** A site's remaining spending limit after this row — null for `entry` rows. */
  site_running_balance?: string | null;
  site?: Site;
  creator?: { id: number; name: string } | null;
}

/**
 * One entry per site — or, for a "caisse fusionnée" account (see backend
 * SiteCashBalances), one entry for all its sites, with `site_name` already
 * joined ("Bouchane + Mzinda"), `site_ids` listing them and `balance` their sum.
 */
export interface CashAccountSiteSummary {
  site_id: number;
  site_ids: number[];
  site_name: string;
  balance: number;
}

export interface CashAccountSummary {
  initial_balance: number;
  total_entries: number;
  total_expenses: number;
  current_balance: number;
  sites: CashAccountSiteSummary[];
  operations_count: number;
}

/** SuperAdmin shape of GET /cash-account: the real master caisse + every site's remaining limit. */
export interface CashAccount {
  id: number;
  initial_balance: string;
  allow_negative_balance: boolean;
  summary: CashAccountSummary;
}

/**
 * Responsable shape of GET /cash-account: the remaining limit of every site
 * assigned to them — all of them at once for a multi-site responsable, never
 * another site's.
 */
export interface CashSiteBalance {
  sites: CashAccountSiteSummary[];
}

/**
 * One row per mutating action (Historique page, Paramètres) — a plain
 * activity feed entry. `description` is a ready-to-display French sentence
 * written once by the backend's AuditLogger, never reconstructed from
 * old_values/new_values on the frontend. `action` is `<module>.<verb>`
 * (e.g. `attendance.absent`, `leave.deleted`) — the module prefix is what
 * the Historique page's filter dropdown groups by.
 */
export interface AuditLog {
  id: number;
  user_id: number | null;
  site_id: number | null;
  action: string;
  description: string;
  created_at: string;
  user?: { id: number; name: string } | null;
  site?: Site | null;
}

export interface Paginated<T> {
  data: T[];
  current_page: number;
  last_page: number;
  per_page: number;
  total: number;
}

export interface DashboardData {
  personnel: {
    total: number;
    present_today: number;
    absent_today: number;
    leaves_in_progress: number;
    new_employees_30d: number;
    recent_exits_30d: number;
  };
  attendance: {
    present: number;
    absent_maladie: number;
    absent_autorisee: number;
    absent_non_autorisee: number;
    absent_mise_a_pied: number;
    absent_conge: number;
    absent_stc: number;
  };
  leaves: {
    pending: number;
    accepted: number;
    refused: number;
    cancelled: number;
    in_progress: number;
    completed: number;
  };
  sanctions: {
    warnings: number;
    suspensions: number;
  };
  /** null when the account has no Caisse session. */
  cash: {
    current_balance: number | null;
    site_balances: CashAccountSiteSummary[] | null;
    expenses_today: number;
    expenses_month: number;
    total_expenses: number;
    recent_operations: CashTransaction[];
  } | null;
}

// --- Consommation (fuel) ---

export type FuelUnit = 'km' | 'h';

/** Camion make: Sinotruk = heures (L/h), MAN / Renault = km (L/100 km). */
export type FuelBrand = 'sinotruk' | 'man' | 'renault';

export interface FuelVehicle {
  id: number;
  code: string;
  matricule: string | null;
  type: string | null;
  brand: FuelBrand | null;
  /** Counter unit override; null = from the marque, then the code (see FuelVehicle::unitFor). */
  unit: FuelUnit | null;
}

/** One line of a site's "LISTE D'AFFECTATION" (Consommation > Rapport). */
export interface FuelAssignment {
  id: number;
  site_id: number;
  code: string;
  label: string | null;
  category: 'camion' | 'engin';
  driver_1: string | null;
  driver_2: string | null;
  replacements: string | null;
  activity: string | null;
  sort_order: number;
  /** The camion's marque, stored on the vehicle (shared with Matriculation); null = the site's default. */
  brand: FuelBrand | null;
  default_brand: FuelBrand;
  /** From the vehicle (Matériel / Matriculation). */
  matricule?: string | null;
  vehicle_type?: string | null;
}

export type EquipmentStatus = 'en_service' | 'en_panne' | 'deplacement' | 'hors_service';

/** Matériel session: one vehicle of a site (same row as Matriculation's FuelVehicle). */
export interface Equipment extends FuelVehicle {
  /** "CODE PARC" exactly as in the company's file ("D66 ARR", "TRSP"…); `code` is the pump code (Consommation). */
  fleet_code: string | null;
  sort_order: number | null;
  site_id: number | null;
  site: { id: number; name: string } | null;
  chassis_number: string | null;
  status: EquipmentStatus;
  notes: string | null;
}

export interface EquipmentPage extends Paginated<Equipment> {
  counts: Record<EquipmentStatus, number>;
  types: string[];
  statuses: Record<EquipmentStatus, string>;
}

export interface FuelReportRefuel {
  id: number;
  time: string | null;
  quantity: number;
  tank: string;
  remark: string | null;
  unit: FuelUnit;
  no_counter: boolean;
  /** Heures (or km) since the previous refuel. */
  hours: number | null;
  /** The report's "%" column: L/h (or L/100 km) ÷ 100. */
  ratio: number | null;
}

export interface FuelReportVehicle {
  code: string;
  label: string;
  matricule: string | null;
  category: 'camion' | 'engin';
  assigned: boolean;
  driver_1: string | null;
  driver_2: string | null;
  activity: string | null;
  /** Drivers/activité were typed by hand for this day. */
  edited: boolean;
  litres: number;
  refuels: FuelReportRefuel[];
}

export interface FuelDailyReport {
  site: { id: number; name: string } | null;
  date: string;
  /** Last day covered by the imported citerne files. */
  last_date: string | null;
  assignments_count: number;
  /** True for a site responsable: only the affectation's camions/engins are listed. */
  assigned_only: boolean;
  camions: FuelReportVehicle[];
  engins: FuelReportVehicle[];
  totals: { camions: number; engins: number; all: number };
  prev_date: string | null;
  next_date: string | null;
}

export interface FuelUnknownCode {
  code: string;
  refuels: number;
  litres: number;
}

export interface FuelVehiclesPage extends Paginated<FuelVehicle> {
  unknown_codes: FuelUnknownCode[];
  total_vehicles: number;
}

export interface FuelTank {
  id: number;
  name: string;
  site: { id: number; name: string };
  last_import_file: string | null;
  last_imported_at: string | null;
  last_imported_by: string | null;
  litres_in: number;
  litres_out: number;
  entries: number;
  exits: number;
  vehicles: number;
  date_from: string | null;
  date_to: string | null;
  last_serie: number | null;
  spark: { date: string; litres: number }[];
  /** Sites this citerne's lines belong to, when that differs from its own site (empty when consistent). */
  line_sites: { id: number; name: string; rows: number }[];
}

export interface FuelTankImportSummary {
  tank_id: number;
  tank: string;
  created: boolean;
  previous_rows: number;
  rows: number;
  entries: number;
  exits: number;
  litres_in: number;
  litres_out: number;
  date_from: string | null;
  date_to: string | null;
  skipped: number;
  unknown_codes: string[];
  /** Hand corrections from the Global (edits, deletions, added lines) kept through this re-import. */
  kept_edits: number;
}

export interface FuelMovement {
  id: number;
  fuel_tank_id: number;
  type: 'entry' | 'exit';
  date: string;
  time: string | null;
  quantity: number;
  supplier: string | null;
  bon_number: string | null;
  vehicle_code: string | null;
  matricule: string | null;
  odometer: number | null;
  serie_start: number | null;
  serie_end: number | null;
  remark: string | null;
}

export interface FuelGlobalRow {
  id: number;
  date: string;
  time: string | null;
  code: string | null;
  matricule: string | null;
  vehicle_type: string | null;
  odometer: number | null;
  previous_odometer: number | null;
  distance: number | null;
  quantity: number;
  consumption: number | null;
  unit: FuelUnit;
  remark: string | null;
  bon_number: string | null;
  fuel_tank_id: number;
  /** 'manual' = added by hand from the Global; an imported row edited by hand has edited = true. */
  origin: 'import' | 'manual' | 'bon' | 'livraison';
  edited: boolean;
  is_transfer: boolean;
  tank: string;
  site: string;
}

export interface FuelGlobalSummary {
  litres_out: number;
  litres_in: number;
  refuels: number;
  vehicles: number;
  /** Typical consumption (median of the lines): camions D… in their unit, engins E… in L/h. */
  avg_trucks: number | null;
  avg_trucks_unit: FuelUnit;
  avg_engines: number | null;
  measured_trucks: number;
  measured_engines: number;
  transfers: { litres: number; count: number };
  anomalies: { negative: number; no_counter: number; unknown: number };
  date_from: string | null;
  date_to: string | null;
  daily: { date: string; litres: number; refuels: number }[];
  top_vehicles: { code: string; matricule: string | null; litres: number; refuels: number; unit: FuelUnit; avg_consumption: number | null }[];
  by_tank: { id: number; name: string; site: string; litres: number; refuels: number }[];
}

export interface FuelGlobalPage extends Paginated<FuelGlobalRow> {
  site: { id: number; name: string; truck_unit: FuelUnit } | null;
  summary: FuelGlobalSummary;
}

/** en_cours / bientot (≤ alert_days) / termine / cdi / sorti for a current contract; renouvele / passe_cdi / stc once closed. */
export type ContractState = 'en_cours' | 'bientot' | 'termine' | 'cdi' | 'sorti' | 'renouvele' | 'passe_cdi' | 'stc';

export interface Contract {
  id: number;
  employee_id: number;
  site_id: number | null;
  type: 'cdd' | 'cdi';
  start_date: string;
  end_date: string | null;
  duration_months: number | null;
  /** CDD number picked by hand (null = from the history). */
  rank_override: number | null;
  outcome: 'renouvele' | 'cdi' | 'stc' | null;
  outcome_date: string | null;
  /** A 2nd+ CDD turns into a CDI by itself at its end while this is true. */
  auto_cdi: boolean;
  notes: string | null;
  state: ContractState;
  /** Days until the end (negative once ended); null for a CDI or a closed contract. */
  days_left: number | null;
  /** 1 = 1er CDD, 2 = 2ème CDD… (null for a CDI). */
  cdd_number: number | null;
  employee?: Pick<Employee, 'id' | 'full_name' | 'status' | 'site_id' | 'entry_date'> & {
    site?: { id: number; name: string } | null;
    position?: { id: number; name: string } | null;
  };
}

export interface ContractSummary {
  en_cours: number;
  bientot: number;
  termine: number;
  cdi: number;
  alert_days: number;
}

/** A citerne in the "Bons carburant" session, with the pump index the next bon starts from. */
export interface BonTank {
  id: number;
  name: string;
  site: { id: number; name: string };
  last_serie: number | null;
  /** Highest n° among the citerne's latest bons, and the suggested n° for the next one (editable). */
  last_bon: string | null;
  next_bon: string | null;
  bons: number;
  today_count: number;
  today_litres: number;
  last_date: string | null;
}

/** A SORTIE line of a citerne: a bon typed by the pompiste (origin 'bon') or a line of the Excel file. */
export interface FuelBon {
  id: number;
  fuel_tank_id: number;
  site_id: number;
  date: string;
  time: string | null;
  bon_number: string | null;
  company: string | null;
  vehicle_code: string | null;
  fleet_code: string | null;
  matricule: string | null;
  vehicle_type: string | null;
  odometer: number | null;
  quantity: number;
  serie_start: number | null;
  serie_end: number | null;
  driver_name: string | null;
  driver_cin: string | null;
  pompiste_name: string | null;
  remark: string | null;
  origin: 'import' | 'manual' | 'bon' | 'livraison';
  created_by: number | null;
  creator_name: string | null;
  created_at: string | null;
  attachments_count: number;
}

export interface FuelBonPage extends Paginated<FuelBon> {
  totals: { count: number; litres: number };
  last_serie: number | null;
}

export interface BonVehicle {
  id: number;
  code: string;
  fleet_code: string | null;
  matricule: string | null;
  type: string | null;
  status: EquipmentStatus;
  site_id: number | null;
  site_name: string | null;
  driver_1: string | null;
  driver_2: string | null;
  /** A FIXED citerne offered when the bon's citerne is a mobile one (transfer into it). */
  fixed_tank_id?: number;
}

export interface BonAttachment {
  id: number;
  fuel_movement_id: number;
  original_name: string;
  mime: string;
  size: number;
  created_at: string;
}
