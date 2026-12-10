import { useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import clsx from 'clsx';
import toast from 'react-hot-toast';
import type { LucideIcon } from 'lucide-react';
import { AlertTriangle, ChevronLeft, ChevronRight, CircleSlash, Container, Fuel, Gauge, HelpCircle, Layers, Pencil, ReceiptText, Truck } from 'lucide-react';
import { Area, AreaChart, Bar, CartesianGrid, ComposedChart, Line, ReferenceArea, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api, apiErrorMessage } from '../api/client';
import { useFuelSite } from '../hooks/useFuelSite';
import { useIsPhone } from '../hooks/useIsPhone';
import { useAuth } from '../contexts/AuthContext';
import { hasModule } from '../utils/modules';
import { EmptyState, LoadingState } from '../components/ui/States';
import { Modal } from '../components/ui/Modal';
import { TextField } from '../components/ui/Field';
import TankGauge from '../components/fuel/TankGauge';
import type { FuelGlobalPage, FuelUnit } from '../types';

/**
 * Dashboard → "Gasoil" (user's model, 2026-12-10): for ONE site and a month,
 * every citerne drawn with its animated level and its curve of the last 7
 * days, the day's and the month's numbers, then litres consumed and stock
 * left day by day (GET /fuel/dashboard), followed by the top vehicles,
 * the anomalies and the latest fill-ups (/fuel/global). Everything is
 * clickable and opens the matching screen already filtered (user's rule,
 * 2026-12-03): a day → the Global of that day, a citerne → its Détail, a
 * vehicle → its lines in the Global, an anomaly → the Global filtered on it,
 * a recent line → that line in Détail citernes.
 */

const nf = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 });
/** Short axis numbers on a phone: 12 k, 1,2 M. */
const short = new Intl.NumberFormat('fr-FR', { notation: 'compact', maximumFractionDigits: 1 });
const df = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 });
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const frDate = (d: string | null | undefined) => (d ? d.slice(0, 10).split('-').reverse().join('/') : '');
const unitLabel = (u: FuelUnit) => (u === 'km' ? 'L/100 km' : 'L/h');

function monthBounds(month: string) {
  const [y, m] = month.split('-').map(Number);
  const first = `${month}-01`;
  const last = iso(new Date(y, m, 0));
  const today = iso(new Date());
  return { from: first, to: last < today ? last : today };
}

const card = 'rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900';

export default function GasoilDashboard() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { siteFilter, ready, sitePicker } = useFuelSite('Site :');
  const thisMonth = iso(new Date()).slice(0, 7);
  // The month is in the URL (?mois=): Back from a screen opened here returns to the same month.
  const [params, setParams] = useSearchParams();
  const month = /^\d{4}-\d{2}$/.test(params.get('mois') ?? '') && params.get('mois')! <= thisMonth ? params.get('mois')! : thisMonth;
  const setMonth = (m: string) =>
    setParams((p) => {
      p.set('mois', m);
      return p;
    }, { replace: true });
  const { from, to } = monthBounds(month);

  const monthQuery = useQuery({
    queryKey: ['fuel', 'global', 'dashboard', siteFilter, from, to],
    queryFn: () => api.get<FuelGlobalPage>('/fuel/global', { params: { ...siteFilter, date_from: from, date_to: to, per_page: 8 } }).then((r) => r.data),
    enabled: ready,
  });
  const dash = useQuery({
    queryKey: ['fuel', 'dashboard', siteFilter, month],
    queryFn: () => api.get<FuelDashboard>('/fuel/dashboard', { params: { ...siteFilter, month } }).then((r) => r.data),
    enabled: ready,
  });
  const d = dash.data;
  const [capacityTank, setCapacityTank] = useState<DashTank | null>(null);

  const data = monthQuery.data;
  const s = data?.summary;

  // Every link into Consommation → Global keeps this site and month.
  const globalLink = (extra: Record<string, string> = {}) =>
    '/consommation?' + new URLSearchParams({ tab: 'global', du: from, au: to, ...extra }).toString();
  const detailLink = (tankId: number, extra: Record<string, string> = {}) =>
    '/detail-citernes?' + new URLSearchParams({ citerne: String(tankId), ...extra }).toString();
  const canDetail = hasModule(user, 'detail_citernes');

  if (!ready) return <LoadingState rows={8} />;

  const dayWord = !d || d.is_today ? "aujourd'hui" : `le ${frDate(d.to).slice(0, 5)}`;
  const prevWord = !d || d.is_today ? 'hier' : 'veille';
  const siteName = d?.site_name ?? '';
  const anomalies = s
    ? [
        { key: 'negative', label: 'Compteur incohérent', hint: 'compteur fin plus petit que le précédent', count: s.anomalies.negative, icon: AlertTriangle, tone: 'text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-500/10' },
        { key: 'no_counter', label: 'Sans compteur', hint: 'plein sans kilométrage / heures', count: s.anomalies.no_counter, icon: CircleSlash, tone: 'text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-500/10' },
        { key: 'unknown', label: 'Code inconnu', hint: 'véhicule absent de la matriculation', count: s.anomalies.unknown, icon: HelpCircle, tone: 'text-purple-600 dark:text-purple-400 bg-purple-50 dark:bg-purple-500/10' },
      ]
    : [];

  return (
    <div className="space-y-5">
      {/* Month ‹ › + the site. */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-x-1 gap-y-0.5">
          <button type="button" onClick={() => setMonth(shiftMonth(month, -1))} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200" aria-label="Mois précédent">
            <ChevronLeft size={18} />
          </button>
          <span className="min-w-36 text-center text-base font-semibold capitalize text-slate-900 dark:text-slate-100">{monthName(month)}</span>
          <button
            type="button"
            onClick={() => setMonth(shiftMonth(month, 1))}
            disabled={month >= thisMonth}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-30 dark:hover:bg-slate-800 dark:hover:text-slate-200"
            aria-label="Mois suivant"
          >
            <ChevronRight size={18} />
          </button>
          <span className="w-full text-xs text-slate-400 sm:ml-2 sm:w-auto sm:text-sm">{rangeLabel(from, to, month === thisMonth)}</span>
        </div>
        <div className="w-full min-w-0 sm:w-auto">{sitePicker}</div>
      </div>

      {dash.isError ? (
        <div className={card}>
          <EmptyState icon={Fuel} title="Tableau de bord indisponible" message={apiErrorMessage(dash.error)} />
        </div>
      ) : !d ? (
        <LoadingState rows={6} />
      ) : (
        <>
          {/* 1. Every citerne: level now, curve of the last days. */}
          {d.tanks.length === 0 ? (
            <div className={card}>
              <EmptyState icon={Container} title="Aucune citerne sur ce site" message="Importez une citerne dans Consommation → Citernes." />
            </div>
          ) : (
            <section className={clsx(card, 'overflow-hidden')}>
              <div className="grid lg:grid-cols-2">
                {d.tanks.map((tk, i) => (
                  <TankCell
                    key={tk.id}
                    tank={tk}
                    dash={d}
                    odd={i % 2 === 1}
                    last={i === d.tanks.length - 1}
                    to={canDetail ? detailLink(tk.id) : null}
                    onCapacity={d.can_edit_capacity ? () => setCapacityTank(tk) : undefined}
                  />
                ))}
              </div>
              <div className="flex flex-wrap gap-x-4 gap-y-1 border-t border-slate-200 px-4 py-2.5 text-xs text-slate-400 dark:border-slate-800">
                <LegendDash color="#ef4444" dash="3 3" label="livraison / transfert reçu" />
                <LegendDash color="#94a3b8" dash="6 4" label="niveau après la dernière livraison" />
                <LegendDash color="#ef4444" dash="1 3" label={`seuil bas ${Math.round(d.low_share * 100)} %`} />
                <span className="w-full sm:ml-auto sm:w-auto">Niveau = reste calculé (Détail citernes), corrections comprises</span>
              </div>
            </section>
          )}

          {/* 2. The day. */}
          <div className={clsx(card, 'grid grid-cols-2 divide-slate-200 lg:grid-cols-4 lg:divide-x dark:divide-slate-800')}>
            <Kpi to={globalLink({ du: d.to, au: d.to })} label={`Transactions ${dayWord}`} value={nf.format(d.day.transactions)} hint={`${prevWord} ${nf.format(d.previous_day.transactions)}`} />
            <Kpi
              to={globalLink({ du: d.to, au: d.to })}
              label={`Distribué ${dayWord}`}
              value={nf.format(d.day.litres)}
              unit="L"
              hint={`${prevWord} ${nf.format(d.previous_day.litres)} L${d.day.peak_hour !== null ? ` · pointe à ${d.day.peak_hour} h` : ''}`}
            />
            <Kpi
              to={hasModule(user, 'entrees_carburant') ? '/entrees-carburant' : null}
              label={`Coût HT ${dayWord}`}
              value={d.day.cost !== null ? nf.format(d.day.cost) : '—'}
              unit={d.day.cost !== null ? 'MAD' : undefined}
              hint={d.pmp !== null ? `${prevWord} ${nf.format(d.previous_day.cost ?? 0)} MAD · PMP ${df.format(d.pmp)} MAD/L` : 'aucun prix de livraison saisi'}
            />
            <Kpi to={globalLink({ du: d.to, au: d.to })} label="Véhicules servis" value={nf.format(d.day.vehicles)} hint={`identifiés ${dayWord}`} />
          </div>

          {/* 3. The month. */}
          <div className={clsx(card, 'grid grid-cols-2 divide-slate-200 lg:grid-cols-4 lg:divide-x dark:divide-slate-800')}>
            <Kpi
              to={canDetail ? '/detail-citernes' : null}
              icon={Layers}
              label="Stock calculé"
              value={nf.format(d.stock.litres)}
              unit="L"
              danger={d.stock.litres < 0}
              hint={
                <>
                  {d.stock.capacity ? `${df1.format((Math.max(0, d.stock.litres) / d.stock.capacity) * 100)} % de ${nf.format(d.stock.capacity)} L` : 'capacité inconnue'}
                  {d.stock.at && ` · ${frDateTime(d.stock.at)}`}
                  <br />
                  {d.tanks.map((tk) => `${tk.name} ${nf.format(tk.level)} L`).join(' · ')}
                </>
              }
            />
            <Kpi
              to={globalLink()}
              label="Consommé"
              value={nf.format(d.consumed.litres)}
              unit="L"
              hint={
                <>
                  {d.consumed.previous > 0 ? `${signedPct(d.consumed.litres, d.consumed.previous)} vs ${rangeLabel(d.consumed.previous_from, d.consumed.previous_to, false)}` : 'rien le mois précédent'}
                  <br />
                  {nf.format(d.consumed.transactions)} transactions
                </>
              }
            />
            <Kpi
              to={hasModule(user, 'entrees_carburant') ? '/entrees-carburant' : null}
              icon={Layers}
              label="Livré"
              value={d.deliveries.amount !== null ? money(d.deliveries.amount).value : nf.format(d.deliveries.litres)}
              unit={d.deliveries.amount !== null ? money(d.deliveries.amount).unit : 'L'}
              hint={d.deliveries.count ? `${nf.format(d.deliveries.count)} livraison${d.deliveries.count > 1 ? 's' : ''} · ${nf.format(d.deliveries.litres)} L` : 'Aucune livraison sur la période'}
            />
            <Kpi
              to={hasModule(user, 'entrees_carburant') ? '/entrees-carburant' : null}
              label="Écart livré"
              value={d.deliveries.gap !== null ? `${d.deliveries.gap > 0 ? '+' : ''}${nf.format(d.deliveries.gap)}` : '—'}
              unit={d.deliveries.gap !== null ? 'L' : undefined}
              danger={d.deliveries.gap !== null && d.deliveries.gap < -50}
              hint={d.deliveries.gap !== null ? `jauge − BL sur ${d.deliveries.measured} livraison${d.deliveries.measured > 1 ? 's' : ''} (${nf.format(d.deliveries.measured_litres)} L)` : 'Aucune livraison mesurée à la jauge sur la période'}
            />
          </div>

          {/* 4. Day by day. */}
          <DailyChart dash={d} siteName={siteName} onDay={(day) => navigate(globalLink({ du: day, au: day }))} />
        </>
      )}

      {s && (s.refuels > 0 || s.litres_in > 0) && (
        <>
          <div className="grid gap-6 lg:grid-cols-2">
            {/* 5. Biggest consumers. */}
            <Section title="Véhicules qui consomment le plus" hint="touchez un véhicule pour voir ses pleins">
              {s.top_vehicles.length === 0 ? (
                <p className="text-sm text-slate-400">Aucun véhicule.</p>
              ) : (
                <ul className="space-y-2">
                  {s.top_vehicles.slice(0, 8).map((v, i) => (
                    <li key={v.code}>
                      <Row to={globalLink({ q: v.code })}>
                        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-slate-100 text-xs font-semibold text-slate-500 dark:bg-slate-800 dark:text-slate-400">{i + 1}</span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-medium text-slate-800 dark:text-slate-200">
                            {v.code} {v.matricule && <span className="font-normal text-slate-400">· {v.matricule}</span>}
                          </span>
                          <Share value={v.litres} total={s.litres_out} />
                        </span>
                        <span className="text-right">
                          <span className="block font-semibold tabular-nums text-slate-900 dark:text-slate-100">{nf.format(v.litres)} L</span>
                          <span className="block text-xs text-slate-400">{v.avg_consumption !== null ? `${df.format(v.avg_consumption)} ${unitLabel(v.unit)}` : `${v.refuels} pleins`}</span>
                        </span>
                      </Row>
                    </li>
                  ))}
                </ul>
              )}
            </Section>

            {/* 6. What to check. */}
            <Section title="À vérifier" hint="touchez pour voir les lignes concernées">
              <ul className="space-y-2">
                {anomalies.map((a) => (
                  <li key={a.key}>
                    <Row to={globalLink({ anomaly: a.key })}>
                      <span className={clsx('flex h-8 w-8 shrink-0 items-center justify-center rounded-lg', a.tone)}>
                        <a.icon size={16} />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block font-medium text-slate-800 dark:text-slate-200">{a.label}</span>
                        <span className="block truncate text-xs text-slate-400">{a.hint}</span>
                      </span>
                      <span className={clsx('text-lg font-bold tabular-nums', a.count > 0 ? 'text-slate-900 dark:text-slate-100' : 'text-slate-300 dark:text-slate-600')}>{nf.format(a.count)}</span>
                    </Row>
                  </li>
                ))}
              </ul>
            </Section>
          </div>

          <div className="grid gap-6">
            {/* 6. Latest lines. */}
            <Section title="Derniers pleins" hint="touchez une ligne pour l'ouvrir dans sa citerne" link={{ to: globalLink(), label: 'Tout voir' }}>
              {!data?.data.length ? (
                <p className="text-sm text-slate-400">Aucun plein.</p>
              ) : (
                <ul className="space-y-2">
                  {data.data.map((r) => (
                    <li key={r.id}>
                      <Row to={canDetail ? detailLink(r.fuel_tank_id, { du: r.date, au: r.date, q: r.bon_number || r.code || '' }) : globalLink({ du: r.date, au: r.date, q: r.code ?? '' })}>
                        <span className="w-14 shrink-0 text-xs text-slate-400 sm:w-20">
                          {frDate(r.date)}
                          <br />
                          {r.time?.slice(0, 5)}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center gap-1.5 font-medium text-slate-800 dark:text-slate-200">
                            <Truck size={14} className="shrink-0 text-slate-400" /> {r.code ?? '—'}
                            {r.origin === 'bon' && (
                              <span className="inline-flex items-center gap-0.5 rounded-full bg-orange-50 px-1.5 text-[10px] font-semibold uppercase text-orange-600 dark:bg-orange-500/10 dark:text-orange-400">
                                <ReceiptText size={9} /> Bon {r.bon_number}
                              </span>
                            )}
                          </span>
                          <span className="block truncate text-xs text-slate-400">{r.tank}</span>
                        </span>
                        <span className="font-semibold tabular-nums text-slate-900 dark:text-slate-100">{nf.format(r.quantity)} L</span>
                      </Row>
                    </li>
                  ))}
                </ul>
              )}
            </Section>
          </div>
        </>
      )}

      {capacityTank && <CapacityModal tank={capacityTank} onClose={() => setCapacityTank(null)} />}
    </div>
  );
}

function monthName(month: string) {
  const [y, m] = month.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });
}

function Section({ title, hint, link, children }: { title: string; hint?: string; link?: { to: string; label: string }; children: ReactNode }) {
  return (
    <section className={clsx(card, 'p-3 sm:p-4')}>
      <div className="mb-3 flex items-start justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-slate-800 dark:text-slate-200">{title}</h3>
          {hint && <p className="text-xs text-slate-400 dark:text-slate-500">{hint}</p>}
        </div>
        {link && (
          <Link to={link.to} className="shrink-0 text-xs font-medium text-orange-600 hover:underline dark:text-orange-400">
            {link.label} →
          </Link>
        )}
      </div>
      {children}
    </section>
  );
}

function Row({ to, children }: { to: string; children: ReactNode }) {
  return (
    <Link to={to} className="flex items-center gap-2.5 rounded-lg px-1.5 py-2 sm:gap-3 sm:px-2 transition hover:bg-slate-50 dark:hover:bg-slate-800/60">
      {children}
    </Link>
  );
}

/** A thin bar: this line's share of the month's litres. */
function Share({ value, total }: { value: number; total: number }) {
  const pct = total > 0 ? Math.max(2, Math.round((value / total) * 100)) : 0;
  return (
    <span className="mt-1 flex items-center gap-2">
      <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
        <span className="block h-full rounded-full bg-orange-400" style={{ width: `${pct}%` }} />
      </span>
      <span className="w-9 text-right text-[11px] tabular-nums text-slate-400">{pct}%</span>
    </span>
  );
}

/* ------------------------------------------------------------------ */
/* Dashboard → Gasoil: types and building blocks of the top part.      */

type DashTank = {
  id: number;
  name: string;
  level: number;
  capacity: number | null;
  capacity_estimated: boolean;
  capacity_typed: number | null;
  last_line_at: string | null;
  last_entry: { date: string; time: string | null; litres: number; supplier: string | null; origin: string; level_after: number } | null;
  curve_start: number;
  points: { t: number; level: number; entry: boolean; litres: number }[];
};
type DayStats = { date: string; transactions: number; litres: number; vehicles: number; peak_hour: number | null; cost: number | null };
type FuelDashboard = {
  site_id: number;
  site_name: string;
  month: string;
  from: string;
  to: string;
  is_today: boolean;
  curve_from: string;
  low_share: number;
  can_edit_capacity: boolean;
  tanks: DashTank[];
  day: DayStats;
  previous_day: DayStats;
  stock: { litres: number; capacity: number | null; at: string | null };
  consumed: { litres: number; transactions: number; previous: number; previous_from: string; previous_to: string };
  pmp: number | null;
  deliveries: { count: number; litres: number; amount: number | null; gap: number | null; measured: number; measured_litres: number };
  daily: { date: string; consumed: number | null; transactions: number | null; stock: number | null }[];
};

const df1 = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 });
const MONTHS_SHORT = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];

function shiftMonth(month: string, delta: number) {
  const [y, m] = month.split('-').map(Number);
  const dt = new Date(y, m - 1 + delta, 1);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
}

/** "1–10 déc., à ce jour" / "1–30 nov.". */
function rangeLabel(from: string, to: string, ongoing: boolean) {
  const a = Number(from.slice(8, 10));
  const b = Number(to.slice(8, 10));
  const mon = MONTHS_SHORT[Number(to.slice(5, 7)) - 1];
  return `${a === b ? a : `${a}–${b}`} ${mon}${ongoing ? ', à ce jour' : ''}`;
}

function frDateTime(at: string) {
  const [day, time] = at.split(' ');
  return `${frDate(day).slice(0, 5)}${time ? `, ${time}` : ''}`;
}

function signedPct(now: number, before: number) {
  const pct = ((now - before) / before) * 100;
  return `${pct >= 0 ? '+' : ''}${df1.format(pct)} %`;
}

/** 9 250 000 → "9,25 M" MAD. */
function money(v: number) {
  if (Math.abs(v) >= 1_000_000) return { value: `${new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 }).format(v / 1_000_000)} M`, unit: 'MAD' };
  return { value: nf.format(v), unit: 'MAD' };
}

function LegendDash({ color, dash, label }: { color: string; dash: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <svg width="22" height="6" aria-hidden>
        <line x1="0" y1="3" x2="22" y2="3" stroke={color} strokeWidth="1.5" strokeDasharray={dash} />
      </svg>
      {label}
    </span>
  );
}

/** One citerne: the drawn tank, its numbers, its curve. */
function TankCell({ tank, dash, odd, last, to, onCapacity }: { tank: DashTank; dash: FuelDashboard; odd: boolean; last: boolean; to: string | null; onCapacity?: () => void }) {
  const share = tank.capacity ? tank.level / tank.capacity : null;
  const low = tank.level < 0 || (share !== null && share < dash.low_share);
  const free = tank.capacity ? Math.max(0, tank.capacity - Math.max(0, tank.level)) : null;
  const entry = tank.last_entry;
  const entryDay = entry ? new Date(entry.date + 'T00:00:00').toLocaleDateString('fr-FR', { weekday: 'short' }).replace('.', '') : '';

  const head = (
    <div className="flex items-start gap-3 sm:gap-4">
      <TankGauge share={share} low={low} className="w-24 shrink-0 sm:w-36 xl:w-44" />
      <div className="min-w-0 flex-1">
        <div className="flex flex-col gap-0.5 sm:flex-row sm:items-start sm:justify-between sm:gap-2">
          <h3 className="truncate text-sm font-semibold text-slate-900 dark:text-slate-100">{tank.name}</h3>
          {tank.last_line_at && <span className="shrink-0 text-[11px] text-slate-400 sm:text-xs">relevé {frDateTime(tank.last_line_at)}</span>}
        </div>
        <p className="mt-1 flex items-baseline gap-2">
          <span className={clsx('text-xl font-bold tabular-nums sm:text-2xl', tank.level < 0 ? 'text-red-600 dark:text-red-400' : 'text-slate-900 dark:text-slate-100')}>{nf.format(tank.level)} L</span>
          {share !== null && <span className={clsx('text-sm font-semibold', low ? 'text-red-500' : 'text-emerald-500')}>{Math.max(0, Math.round(share * 100))} %</span>}
        </p>
        <p className="text-xs text-slate-400">
          {free !== null ? `libre ${nf.format(free)} L` : 'capacité inconnue'}
          {tank.capacity !== null && (
            <>
              {' · '}
              {onCapacity ? (
                <button
                  type="button"
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    onCapacity();
                  }}
                  className="inline-flex items-center gap-1 underline decoration-dotted hover:text-slate-600 dark:hover:text-slate-200"
                  title="Changer la capacité"
                >
                  capacité {nf.format(tank.capacity)} L{tank.capacity_estimated && ' (estimée)'} <Pencil size={10} />
                </button>
              ) : (
                <>capacité {nf.format(tank.capacity)} L{tank.capacity_estimated && ' (estimée)'}</>
              )}
            </>
          )}
          {tank.capacity === null && onCapacity && (
            <button type="button" onClick={(e) => { e.preventDefault(); e.stopPropagation(); onCapacity(); }} className="ml-1 inline-flex items-center gap-1 underline decoration-dotted">
              saisir <Pencil size={10} />
            </button>
          )}
        </p>
        {entry && (
          <p className="mt-0.5 text-xs text-slate-400 sm:truncate">
            {entry.origin === 'transfert' ? 'Transfert' : 'Livraison'} {entryDay} {frDate(entry.date).slice(0, 5)} · <span className="font-semibold text-slate-700 dark:text-slate-200">{nf.format(entry.litres)} L</span> reçus
            {entry.supplier && ` · ${entry.supplier}`}
          </p>
        )}
        {tank.level < 0 && <p className="mt-0.5 text-xs text-red-500">Reste négatif : corrigez-le dans Détail citernes (stock de départ manquant).</p>}
      </div>
    </div>
  );

  return (
    <div className={clsx('border-slate-200 p-3 sm:p-4 dark:border-slate-800', odd && 'lg:border-l', !last && 'border-b', last && odd && 'lg:border-b-0')}>
      {to ? (
        <Link to={to} className="block rounded-lg transition hover:opacity-90" title="Ouvrir le détail de la citerne">
          {head}
        </Link>
      ) : (
        head
      )}
      <TankCurve tank={tank} dash={dash} />
    </div>
  );
}

/** The citerne's level over the last days, step by step, deliveries marked. */
function TankCurve({ tank, dash }: { tank: DashTank; dash: FuelDashboard }) {
  const [now] = useState(() => Date.now());
  const start = new Date(dash.curve_from + 'T00:00:00').getTime();
  const endDay = new Date(dash.to + 'T00:00:00');
  const end = dash.is_today ? now : endDay.getTime() + 86_399_000;
  const axisEnd = endDay.getTime() + 86_400_000;
  const data = [{ t: start, level: tank.curve_start }, ...tank.points, { t: Math.max(end, tank.points.at(-1)?.t ?? start), level: tank.level }];
  const ticks: number[] = [];
  for (let t = start; t <= axisEnd - 1; t += 86_400_000) ticks.push(t + 43_200_000);
  const low = tank.capacity ? tank.capacity * dash.low_share : null;
  const levels = data.map((p) => p.level);
  const top = Math.max(tank.capacity ?? 0, ...levels, 1);
  const bottom = Math.min(0, ...levels);
  const entries = tank.points.filter((p) => p.entry);
  const color = tank.level < 0 || (low !== null && tank.level < low) ? '#ef4444' : '#10b981';

  return (
    <div className="mt-3 h-28">
      <ResponsiveContainer>
        <AreaChart data={data} margin={{ top: 4, right: 4, left: 4, bottom: 0 }}>
          <CartesianGrid vertical horizontal={false} stroke="#94a3b822" />
          <XAxis
            dataKey="t"
            type="number"
            scale="time"
            domain={[start, axisEnd]}
            ticks={ticks}
            tickFormatter={(t) => String(new Date(t).getDate())}
            tick={{ fontSize: 10, fill: '#94a3b8' }}
            tickLine={false}
            axisLine={false}
          />
          <YAxis hide domain={[bottom, top]} />
          <Tooltip
            formatter={(v) => [`${nf.format(Number(v))} L`, 'Niveau']}
            labelFormatter={(t) => new Date(Number(t)).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}
            contentStyle={{ borderRadius: 8, fontSize: 12 }}
          />
          {low !== null && <ReferenceLine y={low} stroke="#ef4444" strokeDasharray="1 3" strokeOpacity={0.8} />}
          {tank.last_entry && <ReferenceLine y={tank.last_entry.level_after} stroke="#94a3b8" strokeDasharray="6 4" strokeOpacity={0.6} />}
          {entries.map((p) => (
            <ReferenceLine key={p.t} x={p.t} stroke="#ef4444" strokeDasharray="3 3" strokeOpacity={0.8} />
          ))}
          <Area type="stepAfter" dataKey="level" baseValue="dataMin" stroke={color} strokeWidth={1.8} fill={color} fillOpacity={0.15} dot={{ r: 1.4, fill: color, strokeWidth: 0 }} activeDot={{ r: 3 }} isAnimationActive animationDuration={900} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

function Kpi({ to, icon: Icon = Gauge, label, value, unit, hint, danger }: { to: string | null; icon?: LucideIcon; label: string; value: string; unit?: string; hint: ReactNode; danger?: boolean }) {
  const body = (
    <>
      <span className="flex items-center gap-1.5 text-xs text-slate-500 sm:text-sm dark:text-slate-400">
        <Icon size={14} className="shrink-0" /> {label}
      </span>
      <span className="mt-1.5 block">
        <span className={clsx('break-words text-2xl font-bold tabular-nums sm:text-3xl', danger ? 'text-red-600 dark:text-red-400' : 'text-slate-900 dark:text-slate-100')}>{value}</span>
        {unit && <span className="ml-1 text-sm font-semibold text-slate-400 sm:text-base">{unit}</span>}
      </span>
      <span className="mt-1.5 block break-words text-[11px] leading-relaxed text-slate-400 sm:text-xs">{hint}</span>
    </>
  );
  const cls = 'block min-w-0 border-b border-slate-200 p-3 sm:p-4 last:border-b-0 dark:border-slate-800 lg:border-b-0 [&:nth-child(odd)]:border-r lg:[&:nth-child(odd)]:border-r-0';
  return to ? (
    <Link to={to} className={clsx(cls, 'transition hover:bg-slate-50 dark:hover:bg-slate-800/40')}>
      {body}
    </Link>
  ) : (
    <div className={cls}>{body}</div>
  );
}

/** Litres consumed per day (bars) and stock at the end of the day (line), the rest of the month greyed. */
function DailyChart({ dash, siteName, onDay }: { dash: FuelDashboard; siteName: string; onDay: (day: string) => void }) {
  const data = dash.daily.map((x) => ({ ...x, label: String(Number(x.date.slice(8, 10))) }));
  const lastPast = data.filter((x) => x.consumed !== null).at(-1)?.label;
  const lastDay = data.at(-1)?.label;
  const phone = useIsPhone();
  return (
    <section className={clsx(card, 'p-3 sm:p-4')}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-800 dark:text-slate-200">
          <Gauge size={14} /> Jour par jour{siteName && ` à ${siteName}`}
        </h3>
        <span className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm bg-blue-500" /> Consommé par jour
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-0.5 w-4 rounded bg-orange-500" /> Stock en fin de journée
          </span>
        </span>
      </div>
      <div className="h-56 sm:h-64">
        <ResponsiveContainer>
          <ComposedChart data={data} margin={{ top: 8, right: phone ? 4 : 8, left: phone ? -8 : -4, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#94a3b833" />
            <XAxis dataKey="label" tick={{ fontSize: phone ? 10 : 11, fill: '#94a3b8' }} tickLine={false} axisLine={false} interval={phone ? 'preserveStartEnd' : 0} minTickGap={phone ? 6 : 0} />
            {/* Two scales: litres consumed (left) and stock (right) are of very different sizes. */}
            <YAxis yAxisId="c" tick={{ fontSize: phone ? 10 : 11, fill: '#94a3b8' }} tickLine={false} axisLine={false} tickFormatter={(v) => (phone ? short : nf).format(v)} width={phone ? 38 : 56} />
            {/* On a phone the stock scale is hidden (no room for it): its values stay in the tooltip. */}
            <YAxis yAxisId="s" orientation="right" hide={phone} tick={{ fontSize: 11, fill: '#f97316' }} tickLine={false} axisLine={false} tickFormatter={(v) => nf.format(v)} width={64} />
            {lastPast && lastDay && lastPast !== lastDay && (
              <ReferenceArea yAxisId="c" x1={String(Number(lastPast) + 1)} x2={lastDay} fill="#94a3b8" fillOpacity={0.08} ifOverflow="extendDomain" />
            )}
            <Tooltip
              cursor={{ fill: '#94a3b822' }}
              formatter={(v, name) => [v === null ? '—' : `${nf.format(Number(v))} L`, name === 'stock' ? 'Stock fin de journée' : 'Consommé']}
              labelFormatter={(_l, p) => frDate(p?.[0]?.payload?.date)}
              contentStyle={{ borderRadius: 8, fontSize: 12 }}
            />
            <Bar
              yAxisId="c"
              dataKey="consumed"
              fill="#3b82f6"
              radius={[3, 3, 0, 0]}
              maxBarSize={phone ? 14 : 26}
              cursor="pointer"
              onClick={(x) => {
                const day = (x as unknown as { payload?: { date?: string } }).payload?.date;
                if (day) onDay(day);
              }}
            />
            <Line yAxisId="s" dataKey="stock" stroke="#f97316" strokeWidth={2} dot={false} connectNulls={false} isAnimationActive animationDuration={900} />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </section>
  );
}

/** Type the citerne's real capacity (litres); empty = back to the estimate. */
function CapacityModal({ tank, onClose }: { tank: DashTank; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [value, setValue] = useState(tank.capacity_typed !== null ? String(tank.capacity_typed) : '');
  const save = useMutation({
    mutationFn: () => api.put(`/fuel/dashboard/tanks/${tank.id}/capacity`, { capacity: value.trim() === '' ? null : Number(value.replace(/\s/g, '').replace(',', '.')) }),
    onSuccess: () => {
      toast.success('Capacité enregistrée');
      queryClient.invalidateQueries({ queryKey: ['fuel', 'dashboard'] });
      onClose();
    },
    onError: (e) => toast.error(apiErrorMessage(e)),
  });
  return (
    <Modal open onClose={onClose} title={`Capacité de ${tank.name}`} size="sm">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
        className="space-y-4"
      >
        <TextField label="Capacité (litres)" inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} placeholder={tank.capacity ? String(tank.capacity) : 'ex. 30000'} autoFocus />
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Sert au % de remplissage, aux litres libres et au seuil bas. Laissez vide pour revenir à l'estimation (plus haut niveau atteint).
        </p>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="rounded-lg px-3 py-2 text-sm text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800">
            Annuler
          </button>
          <button type="submit" disabled={save.isPending} className="rounded-lg bg-orange-500 px-4 py-2 text-sm font-semibold text-white hover:bg-orange-600 disabled:opacity-50">
            Enregistrer
          </button>
        </div>
      </form>
    </Modal>
  );
}
