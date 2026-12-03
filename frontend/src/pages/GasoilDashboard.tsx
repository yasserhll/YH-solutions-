import { useMemo, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import clsx from 'clsx';
import type { LucideIcon } from 'lucide-react';
import { AlertTriangle, ArrowRight, CalendarDays, CircleSlash, Container, Droplets, Fuel, Gauge, HelpCircle, ReceiptText, Timer, Truck } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api } from '../api/client';
import { useFuelSite } from '../hooks/useFuelSite';
import { useAuth } from '../contexts/AuthContext';
import { hasModule } from '../utils/modules';
import { EmptyState, LoadingState } from '../components/ui/States';
import type { FuelGlobalPage, FuelUnit } from '../types';

/**
 * Dashboard → "Gasoil": a simple view of the fuel of ONE site (like the
 * Global) for a month, built from the same /fuel/global data. Everything is
 * clickable and opens the matching screen already filtered (user's rule,
 * 2026-12-03): a day → the Global of that day, a citerne → its Détail, a
 * vehicle → its lines in the Global, an anomaly → the Global filtered on it,
 * a recent line → that line in Détail citernes.
 */

const nf = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 });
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
  const today = iso(new Date());

  const monthQuery = useQuery({
    queryKey: ['fuel', 'global', 'dashboard', siteFilter, from, to],
    queryFn: () => api.get<FuelGlobalPage>('/fuel/global', { params: { ...siteFilter, date_from: from, date_to: to, per_page: 8 } }).then((r) => r.data),
    enabled: ready,
  });
  const todayQuery = useQuery({
    queryKey: ['fuel', 'global', 'dashboard', siteFilter, today, today],
    queryFn: () => api.get<FuelGlobalPage>('/fuel/global', { params: { ...siteFilter, date_from: today, date_to: today, per_page: 1 } }).then((r) => r.data),
    enabled: ready && month === thisMonth,
  });

  const data = monthQuery.data;
  const s = data?.summary;

  // Every link into Consommation → Global keeps this site and month.
  const globalLink = (extra: Record<string, string> = {}) =>
    '/consommation?' + new URLSearchParams({ tab: 'global', du: from, au: to, ...extra }).toString();
  const detailLink = (tankId: number, extra: Record<string, string> = {}) =>
    '/detail-citernes?' + new URLSearchParams({ citerne: String(tankId), ...extra }).toString();
  const canDetail = hasModule(user, 'consommation') || hasModule(user, 'bons');

  const daily = useMemo(() => {
    if (!s) return [];
    const byDay = new Map(s.daily.map((d) => [d.date, d]));
    const out: { date: string; label: string; litres: number; refuels: number }[] = [];
    for (let d = new Date(from + 'T00:00:00'); iso(d) <= to; d.setDate(d.getDate() + 1)) {
      const key = iso(d);
      out.push({ date: key, label: String(d.getDate()), litres: Math.round(byDay.get(key)?.litres ?? 0), refuels: byDay.get(key)?.refuels ?? 0 });
    }
    return out;
  }, [s, from, to]);

  if (!ready || (monthQuery.isLoading && !data)) return <LoadingState rows={8} />;

  const t = todayQuery.data?.summary;
  const anomalies = s
    ? [
        { key: 'negative', label: 'Compteur incohérent', hint: 'compteur fin plus petit que le précédent', count: s.anomalies.negative, icon: AlertTriangle, tone: 'text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-500/10' },
        { key: 'no_counter', label: 'Sans compteur', hint: 'plein sans kilométrage / heures', count: s.anomalies.no_counter, icon: CircleSlash, tone: 'text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-500/10' },
        { key: 'unknown', label: 'Code inconnu', hint: 'véhicule absent de la matriculation', count: s.anomalies.unknown, icon: HelpCircle, tone: 'text-purple-600 dark:text-purple-400 bg-purple-50 dark:bg-purple-500/10' },
      ]
    : [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-1">{sitePicker}</div>
        <label className="flex items-center gap-2 text-sm text-slate-500 dark:text-slate-400">
          <CalendarDays size={16} />
          <input
            type="month"
            value={month}
            max={thisMonth}
            onChange={(e) => e.target.value && setMonth(e.target.value)}
            className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            aria-label="Mois"
          />
        </label>
      </div>

      {!s || (s.refuels === 0 && s.litres_in === 0) ? (
        <div className={card}>
          <EmptyState icon={Fuel} title={`Aucun mouvement de gasoil en ${monthName(month)}`} message="Choisissez un autre mois ou un autre site." />
        </div>
      ) : (
        <>
          {/* 1. The numbers that matter, each opening its screen. */}
          <div className={clsx('grid grid-cols-2 gap-3 lg:grid-cols-3', month === thisMonth ? 'xl:grid-cols-5' : 'xl:grid-cols-4')}>
            <Stat to={globalLink()} icon={Droplets} color="bg-orange-500" label={`Distribué · ${monthName(month)}`} value={`${nf.format(s.litres_out)} L`} hint={`${nf.format(s.refuels)} pleins · ${nf.format(s.vehicles)} véhicules`} />
            {month === thisMonth && (
              <Stat to={globalLink({ du: today, au: today })} icon={Fuel} color="bg-sky-500" label="Distribué aujourd'hui" value={`${nf.format(t?.litres_out ?? 0)} L`} hint={`${nf.format(t?.refuels ?? 0)} pleins`} />
            )}
            <Stat
              to={hasModule(user, 'entrees_carburant') ? '/entrees-carburant' : globalLink()}
              icon={Container}
              color="bg-emerald-500"
              label="Entré dans les citernes"
              value={`${nf.format(s.litres_in)} L`}
              hint="livraisons et transferts reçus"
            />
            <Stat to={globalLink()} icon={Gauge} color="bg-indigo-500" label="Moy. camions" value={s.avg_l_100km !== null ? df.format(s.avg_l_100km) : '—'} hint="L / 100 km" />
            <Stat to={globalLink()} icon={Timer} color="bg-purple-500" label="Moy. engins" value={s.avg_l_h !== null ? df.format(s.avg_l_h) : '—'} hint="L / heure moteur" />
          </div>

          {/* 2. Per day. */}
          <Section title="Litres distribués par jour" hint="touchez un jour pour voir ses pleins" link={{ to: globalLink(), label: 'Ouvrir le global' }}>
            <div className="h-56">
              <ResponsiveContainer>
                <BarChart data={daily} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#94a3b833" />
                  <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#94a3b8' }} tickLine={false} axisLine={false} interval="preserveStartEnd" />
                  <YAxis tick={{ fontSize: 11, fill: '#94a3b8' }} tickLine={false} axisLine={false} tickFormatter={(v) => nf.format(v)} />
                  <Tooltip
                    cursor={{ fill: '#94a3b822' }}
                    formatter={(v) => [`${nf.format(Number(v))} L`, 'Distribué']}
                    labelFormatter={(_l, p) => frDate(p?.[0]?.payload?.date)}
                    contentStyle={{ borderRadius: 8, fontSize: 12 }}
                  />
                  <Bar
                    dataKey="litres"
                    fill="#f97316"
                    radius={[4, 4, 0, 0]}
                    cursor="pointer"
                    onClick={(d) => {
                      const day = (d as unknown as { payload?: { date?: string } }).payload?.date;
                      if (day) navigate(globalLink({ du: day, au: day }));
                    }}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </Section>

          <div className="grid gap-6 lg:grid-cols-2">
            {/* 3. Per citerne. */}
            <Section title="Par citerne" hint="sorties vers les véhicules du site (hors transferts) · touchez pour le détail">
              {s.by_tank.length === 0 ? (
                <p className="text-sm text-slate-400">Aucune sortie.</p>
              ) : (
                <ul className="space-y-2">
                  {s.by_tank.map((tk) => (
                    <li key={tk.id}>
                      <Row to={canDetail ? detailLink(tk.id, { du: from, au: to }) : globalLink({ citerne: String(tk.id) })}>
                        <Container size={16} className="shrink-0 text-orange-500" />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-medium text-slate-800 dark:text-slate-200">{tk.name}</span>
                          <Share value={tk.litres} total={s.litres_out} />
                        </span>
                        <span className="text-right">
                          <span className="block font-semibold tabular-nums text-slate-900 dark:text-slate-100">{nf.format(tk.litres)} L</span>
                          <span className="block text-xs text-slate-400">{nf.format(tk.refuels)} pleins</span>
                        </span>
                      </Row>
                    </li>
                  ))}
                </ul>
              )}
            </Section>

            {/* 4. Biggest consumers. */}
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
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            {/* 5. What to check. */}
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

            {/* 6. Latest lines. */}
            <Section title="Derniers pleins" hint="touchez une ligne pour l'ouvrir dans sa citerne" link={{ to: globalLink(), label: 'Tout voir' }}>
              {!data?.data.length ? (
                <p className="text-sm text-slate-400">Aucun plein.</p>
              ) : (
                <ul className="space-y-2">
                  {data.data.map((r) => (
                    <li key={r.id}>
                      <Row to={canDetail ? detailLink(r.fuel_tank_id, { du: r.date, au: r.date, q: r.bon_number || r.code || '' }) : globalLink({ du: r.date, au: r.date, q: r.code ?? '' })}>
                        <span className="w-20 shrink-0 text-xs text-slate-400">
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
    </div>
  );
}

function monthName(month: string) {
  const [y, m] = month.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });
}

function Stat({ to, icon: Icon, color, label, value, hint }: { to: string; icon: LucideIcon; color: string; label: string; value: string; hint: string }) {
  return (
    <Link to={to} className={clsx(card, 'group flex flex-col gap-2 p-4 transition hover:border-orange-300 hover:shadow-md dark:hover:border-orange-500/40')}>
      <span className="flex items-center gap-2">
        <span className={clsx('flex h-8 w-8 items-center justify-center rounded-lg text-white', color)}>
          <Icon size={16} />
        </span>
        <span className="text-xs font-medium uppercase tracking-wide text-slate-400 dark:text-slate-500">{label}</span>
      </span>
      <span className="text-2xl font-bold tabular-nums text-slate-900 dark:text-slate-100">{value}</span>
      <span className="flex items-center justify-between text-xs text-slate-400">
        {hint} <ArrowRight size={14} className="opacity-0 transition group-hover:opacity-100" />
      </span>
    </Link>
  );
}

function Section({ title, hint, link, children }: { title: string; hint?: string; link?: { to: string; label: string }; children: ReactNode }) {
  return (
    <section className={clsx(card, 'p-4')}>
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
    <Link to={to} className="flex items-center gap-3 rounded-lg px-2 py-2 transition hover:bg-slate-50 dark:hover:bg-slate-800/60">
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
