import { Suspense, useEffect, useState } from 'react';
import { ConnectionStatus } from '../components/ConnectionStatus';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import type { LucideIcon } from 'lucide-react';
import {
  LayoutDashboard,
  Siren,
  Truck,
  ReceiptText,
  PackagePlus,
  Sheet,
  ClipboardList,
  Clock,
  CalendarDays,
  ShieldAlert,
  ArrowLeftRight,
  Briefcase,
  Timer,
  Wallet,
  Fuel,
  Users,
  UserCog,
  FileBarChart,
  History,
  Settings,
  HardHat,
  PanelLeft,
  LogOut,
  Sun,
  Moon,
  X,
  LifeBuoy,
  MapPin,
  ChevronDown,
  FileSignature,
} from 'lucide-react';
import clsx from 'clsx';
import { useAuth } from '../contexts/AuthContext';
import { ContractNotifications } from '../components/ContractNotifications';
import { useSiteFilter } from '../contexts/SiteFilterContext';
import { useTheme } from '../contexts/ThemeContext';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { bonTanksQuery, bonVehiclesQuery } from '../utils/fuelQueries';
import { api } from '../api/client';
import type { AuthUser, ModuleKey, Site } from '../types';
import { hasModule, isHseRole } from '../utils/modules';
import { Brand } from '../components/ui/Brand';
import { useBackClose } from '../hooks/useBackClose';
import { useSiteParams } from '../hooks/useSiteParams';

function dropdownOptionClass(active: boolean) {
  return clsx(
    'block w-full px-3 py-2 text-left text-sm font-medium transition-colors',
    active
      ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
      : 'text-slate-600 hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-slate-700',
  );
}

const SUPPORT_EMAIL = 'Hallajiyasser@gmail.com';
const SUPPORT_MAILTO = `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent('Support - Solution Administrative')}`;

type NavItem = { to: string; label: string; icon: LucideIcon; end?: boolean; module?: ModuleKey; show?: boolean };

/**
 * One sidebar for every account, filtered by its sessions (user.allowed_modules
 * — everything for a SuperAdmin, otherwise what a SuperAdmin picked in
 * Utilisateurs, or the role's default). The backend's `module:<key>`
 * middleware is the real enforcement; this only hides what would 403.
 * An hse / responsable_hse account opens the HSE mini-dashboard first; the
 * others reach HSE through "Rapports HSE" (right under Sanctions).
 */
function navItemsFor(user: AuthUser | null): NavItem[] {
  const hseRole = isHseRole(user);
  const items: NavItem[] = [
    { to: '/', label: 'Dashboard', icon: LayoutDashboard, end: true, module: 'dashboard' },
    { to: '/hse', label: 'Tableau de bord HSE', icon: LayoutDashboard, end: true, module: 'hse', show: hseRole },
    { to: '/contrats', label: 'Contrats', icon: FileSignature, module: 'contrats' },
    { to: '/pointage', label: 'Pointage', icon: Clock, module: 'pointage' },
    { to: '/conges', label: 'Congés', icon: CalendarDays, module: 'conges' },
    { to: '/sanctions', label: 'Sanctions', icon: ShieldAlert, module: 'sanctions' },
    { to: '/hse/rapports', label: 'Rapports HSE', icon: HardHat, module: 'hse' },
    { to: '/hse/suivi-atit', label: 'Suivi ATIT', icon: Siren, module: 'suivi_atit' },
    { to: '/mouvements', label: 'Entrées / Sorties', icon: ArrowLeftRight, module: 'mouvements' },
    { to: '/affectations', label: 'Affectations', icon: Briefcase, module: 'affectations' },
    { to: '/heures-supplementaires', label: 'Heures supplémentaires', icon: Timer, module: 'heures_sup' },
    { to: '/caisse', label: 'Caisse', icon: Wallet, module: 'caisse' },
    { to: '/consommation', label: 'Consommation', icon: Fuel, module: 'consommation' },
    { to: '/bons', label: 'Bons carburant', icon: ReceiptText, module: 'bons' },
    { to: '/entrees-carburant', label: 'Entrées carburant', icon: PackagePlus, module: 'entrees_carburant' },
    // Détail citernes: open to the Consommation and the Bons carburant sessions alike.
    { to: '/detail-citernes', label: 'Détail citernes', icon: Sheet, show: hasModule(user, 'consommation') || hasModule(user, 'bons') },
    { to: '/materiel', label: 'Matériel', icon: Truck, module: 'materiel' },
    { to: '/affectation-materiel', label: 'Affectation matériel', icon: ClipboardList, module: 'affectation_materiel' },
    { to: '/personnel', label: 'Personnel', icon: Users, module: 'personnel' },
    // An hse account files reports, it doesn't manage other accounts.
    { to: '/hse/utilisateurs', label: 'Comptes animateurs', icon: UserCog, module: 'hse', show: user?.role === 'responsable_hse' },
  ];

  return items.filter((item) => item.show !== false && (!item.module || hasModule(user, item.module)));
}

// Grouped under the single "Paramètres" sidebar entry instead of separate
// top-level links — clicking it expands this list in place rather than
// navigating anywhere itself. Utilisateurs/Paramètres are SuperAdmin-only;
// Rapports/Historique follow the account's sessions. The whole group is
// hidden when none of its entries is left (e.g. an hse account).
function settingsNavItemsFor(user: AuthUser | null): NavItem[] {
  const isSuperAdmin = user?.role === 'superadmin';
  const items: NavItem[] = [
    { to: '/utilisateurs', label: 'Utilisateurs', icon: UserCog, show: isSuperAdmin },
    { to: '/rapports', label: 'Rapports', icon: FileBarChart, module: 'rapports' },
    { to: '/historique', label: 'Historique', icon: History, module: 'historique' },
    { to: '/parametres', label: 'Paramètres', icon: Settings, show: isSuperAdmin },
  ];

  return items.filter((item) => item.show !== false && (!item.module || hasModule(user, item.module)));
}

const roleLabels: Record<string, string> = {
  superadmin: 'SuperAdmin',
  responsable: 'Responsable de site',
  hse: 'Animateur HSE',
  responsable_hse: 'Responsable HSE',
  pompiste: 'Pompiste',
};

export function DashboardLayout() {
  const { user, logout } = useAuth();
  const { theme, toggleTheme } = useTheme();
  // Two independent toggles because the sidebar behaves differently per
  // breakpoint: an overlay drawer on mobile (closed by default), a
  // persistent fixed column on desktop (open by default) that can also be
  // closed to reclaim width. Both are flipped together by the one header
  // button — only one of the two ever has visible effect at a given width.
  const [mobileOpen, setMobileOpen] = useState(false);
  const [desktopOpen, setDesktopOpen] = useState(true);
  const isSuperAdmin = user?.role === 'superadmin';

  const location = useLocation();
  const visibleSettingsItems = settingsNavItemsFor(user);
  // Starts expanded when already sitting on one of its own pages (e.g. a
  // reload on /rapports), so the active link isn't hidden behind a click.
  const [settingsOpen, setSettingsOpen] = useState(() => visibleSettingsItems.some((item) => location.pathname.startsWith(item.to)));

  const { data: allSites } = useQuery({
    queryKey: ['sites'],
    queryFn: () => api.get<Site[]>('/sites').then((r) => r.data),
    enabled: isSuperAdmin,
  });
  // A multi-site responsable gets the same view filter a SuperAdmin gets —
  // "Tous" (aggregating every site assigned to them) plus a per-site tab —
  // just restricted to their own assigned sites instead of every site.
  const filterableSites = isSuperAdmin ? (allSites ?? []) : (user?.sites ?? []);

  // Back closes the phone drawer (only below lg, where it is an overlay).
  useBackClose(mobileOpen && !!window.matchMedia?.('(max-width: 1023px)').matches, () => setMobileOpen(false), {
    holdsUpdate: false,
  });

  // Field work without network: while online, put on the phone what the
  // pompiste screens need (citernes, vehicles of each citerne) even before
  // those pages are opened — the service worker keeps these answers.
  const siteParams = useSiteParams();
  const queryClient = useQueryClient();
  const warmKey = JSON.stringify([user?.id, siteParams]);
  useEffect(() => {
    if (!user) return;
    const quiet = () => undefined;
    // Same query keys as BonsPage (utils/fuelQueries.ts): ONE download per
    // citerne, shared by the page, instead of one here + one there.
    if (hasModule(user, 'bons'))
      queryClient
        .fetchQuery(bonTanksQuery<{ id: number }[]>(siteParams))
        .then((tanks) => tanks.forEach((t) => void queryClient.prefetchQuery(bonVehiclesQuery(t.id))))
        .catch(quiet);
    if (hasModule(user, 'entrees_carburant')) api.get('/entrees/tanks', { params: siteParams }).catch(quiet);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [warmKey]);

  function toggleSidebar() {
    setMobileOpen((o) => !o);
    setDesktopOpen((o) => !o);
  }

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950">
      {mobileOpen && <div className="fixed inset-0 z-30 bg-slate-900/40 lg:hidden" onClick={() => setMobileOpen(false)} />}

      {/* Fixed, not part of the document flow — never scrolls with the page. */}
      <aside
        className={clsx(
          'fixed inset-y-0 left-0 z-40 flex w-[calc(16rem+env(safe-area-inset-left))] shrink-0 flex-col safe-pb safe-pt safe-pl border-r border-slate-200 dark:border-slate-800 bg-white transition-transform duration-200 dark:bg-slate-900',
          mobileOpen ? 'translate-x-0' : '-translate-x-full',
          desktopOpen ? 'lg:translate-x-0' : 'lg:-translate-x-full',
        )}
      >
        <div className="flex h-16 shrink-0 items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 px-5 ">
          <Brand markClassName="h-8" textClassName="text-base" />
          {/* On mobile the drawer sits on top of the topbar's own toggle
              button, so it needs its own close control here — otherwise
              there's no visible way to dismiss it once open. */}
          <button
            onClick={() => setMobileOpen(false)}
            className="rounded-md p-1.5 text-slate-400 hover:bg-slate-100 dark:text-slate-500 dark:hover:bg-slate-800 lg:hidden"
            aria-label="Fermer le menu"
          >
            <X size={18} />
          </button>
        </div>

        <nav className="flex-1 space-y-1 overflow-y-auto p-3">
          {navItemsFor(user).map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              replace={mobileOpen}
              onClick={() => setMobileOpen(false)}
              className={({ isActive }) =>
                clsx(
                  'flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors',
                  isActive
                    ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800',
                )
              }
            >
              <item.icon size={18} />
              {item.label}
            </NavLink>
          ))}

          {/* Utilisateurs/Rapports/Historique/Paramètres collapsed into one entry. */}
          {visibleSettingsItems.length > 0 && (
            <div>
              <button
                type="button"
                onClick={() => setSettingsOpen((o) => !o)}
                className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium text-slate-600 dark:text-slate-400 transition-colors hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <Settings size={18} />
                <span className="flex-1 text-left">Paramètres</span>
                <ChevronDown size={16} className={clsx('shrink-0 transition-transform', settingsOpen && 'rotate-180')} />
              </button>
              {settingsOpen && (
                <div className="mt-1 space-y-1 border-l border-slate-200 dark:border-slate-800 pl-3">
                  {visibleSettingsItems.map((item) => (
                    <NavLink
                      key={item.to}
                      to={item.to}
                      replace={mobileOpen}
                      onClick={() => setMobileOpen(false)}
                      className={({ isActive }) =>
                        clsx(
                          'flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors',
                          isActive
                            ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                            : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800',
                        )
                      }
                    >
                      <item.icon size={18} />
                      {item.label}
                    </NavLink>
                  ))}
                </div>
              )}
            </div>
          )}
        </nav>

        {/* User identity, theme toggle, and logout live here — not in the
 topbar, which is reserved for the site selector. */}
        <div className="shrink-0 border-t border-slate-200 dark:border-slate-800 p-3 ">
          <div className="mb-2 rounded-lg bg-slate-50 dark:bg-slate-800 px-3 py-2 dark:bg-slate-800/60">
            <div className="truncate text-sm font-medium text-slate-800 dark:text-slate-100">{user?.name}</div>
            <div className="text-xs text-slate-400 dark:text-slate-500">{roleLabels[user?.role ?? ''] ?? 'Responsable de site'}</div>
          </div>
          <a
            href={SUPPORT_MAILTO}
            className="mb-2 flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 px-2 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <LifeBuoy size={14} />
            Contacter le support
          </a>
          <div className="flex items-center gap-2">
            <button
              onClick={toggleTheme}
              className="flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-800 px-2 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              aria-label="Changer de thème"
            >
              {theme === 'dark' ? <Sun size={14} /> : <Moon size={14} />}
              {theme === 'dark' ? 'Clair' : 'Sombre'}
            </button>
            <button
              onClick={() => logout()}
              className="flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-800 px-2 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              <LogOut size={14} />
              Déconnexion
            </button>
          </div>
        </div>
      </aside>

      <div className={clsx('flex min-h-screen flex-col transition-[margin] duration-200', desktopOpen ? 'lg:ml-64' : 'lg:ml-0')}>
        {/* Sticky so the menu / bell / site stay reachable while scrolling;
            pads the status bar (top) and the landscape notch (sides). */}
        <header className="sticky top-0 z-20 flex h-[calc(4rem+env(safe-area-inset-top))] shrink-0 items-center gap-3 safe-pt safe-px border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 lg:px-6">
          <button
            className="rounded-md p-2 text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
            onClick={toggleSidebar}
            aria-label="Afficher/masquer le menu"
          >
            <PanelLeft size={20} />
          </button>
          <div className="ml-auto flex min-w-0 items-center gap-2">
            {/* Contracts ending / ended: opens by itself on the Dashboard. */}
            {/* Hors ligne / envoi en cours: a chip, never a bar over the header. */}
            <ConnectionStatus />
            <ContractNotifications autoOpen={location.pathname === '/'} />
            {isSuperAdmin || filterableSites.length > 1 ? (
              <SiteSwitcher sites={filterableSites} />
            ) : (
              <div className="flex items-center gap-1.5 rounded-full bg-slate-100 px-3 py-1.5 text-sm font-medium text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                <MapPin size={14} className="text-orange-500" />
                {user?.site?.name}
              </div>
            )}
          </div>
        </header>

        <main className="flex-1 safe-px pt-4 pb-[calc(1rem+env(safe-area-inset-bottom))] lg:p-6 lg:pb-[calc(1.5rem+env(safe-area-inset-bottom))]">
          {/* Pages load in their own file (utils/lazyPage.tsx): only the page
              area waits on a first visit — sidebar and top bar stay put. */}
          {/* A page that fails to draw never blanks the app: the top bar stays and the page recovers by itself. */}
          <ErrorBoundary scope="page" resetKey={location.pathname}>
            <Suspense fallback={<PageLoading />}>
              <Outlet />
            </Suspense>
          </ErrorBoundary>
        </main>
      </div>
    </div>
  );
}

function SiteSwitcher({ sites }: { sites: Site[] }) {
  const { siteId, setSiteId } = useSiteFilter();
  const [menuOpen, setMenuOpen] = useState(false);

  function segmentClass(active: boolean) {
    return clsx(
      'shrink-0 whitespace-nowrap rounded-full px-3 py-1 text-sm font-medium transition-colors',
      active
        ? 'bg-white text-slate-900 shadow-sm dark:bg-white dark:text-slate-900'
        : 'text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200',
    );
  }

  const currentLabel = siteId === null ? 'Tous' : (sites.find((s) => s.id === siteId)?.name ?? 'Tous');

  return (
    <>
      {/* Tablet/desktop: pill row, every site visible or reachable via scroll. */}
      <div className="hidden max-w-full items-center gap-1 overflow-x-auto rounded-full bg-slate-100 py-1 pl-2 pr-1 dark:bg-slate-800 sm:flex">
        <MapPin size={14} className="mr-0.5 shrink-0 text-orange-500" />
        <button onClick={() => setSiteId(null)} className={segmentClass(siteId === null)}>
          Tous
        </button>
        {sites.map((site) => (
          <button key={site.id} onClick={() => setSiteId(site.id)} className={segmentClass(siteId === site.id)}>
            {site.name}
          </button>
        ))}
      </div>

      {/* Phone: a custom app-styled dropdown instead of a native <select> —
          a native select renders with the OS's own chrome (light background,
          system font), which looks out of place next to the rest of the UI
          and ignores dark mode. Every site is still reachable in one tap,
          with no horizontal scrolling needed to reveal the rest. */}
      <div className="relative sm:hidden">
        <button
          type="button"
          onClick={() => setMenuOpen((o) => !o)}
          onBlur={() => setTimeout(() => setMenuOpen(false), 150)}
          className="flex items-center gap-1.5 rounded-full bg-slate-100 px-3 py-1.5 text-sm font-medium text-slate-700 dark:bg-slate-800 dark:text-slate-200"
        >
          <MapPin size={14} className="shrink-0 text-orange-500" />
          <span className="max-w-[6.5rem] truncate">{currentLabel}</span>
          <ChevronDown size={14} className={clsx('shrink-0 text-slate-400 transition-transform', menuOpen && 'rotate-180')} />
        </button>
        {menuOpen && (
          <div className="absolute right-0 z-20 mt-1.5 w-44 overflow-hidden rounded-lg border border-slate-200 bg-white py-1 shadow-lg dark:border-slate-700 dark:bg-slate-800">
            <button type="button" onMouseDown={() => (setSiteId(null), setMenuOpen(false))} className={dropdownOptionClass(siteId === null)}>
              Tous
            </button>
            {sites.map((site) => (
              <button
                key={site.id}
                type="button"
                onMouseDown={() => (setSiteId(site.id), setMenuOpen(false))}
                className={dropdownOptionClass(siteId === site.id)}
              >
                {site.name}
              </button>
            ))}
          </div>
        )}
      </div>
    </>
  );
}

function PageLoading() {
  return (
    <div className="flex items-center justify-center py-24 text-slate-400 dark:text-slate-500" role="status" aria-label="Chargement">
      <div className="h-6 w-6 animate-spin rounded-full border-2 border-current border-t-transparent" />
    </div>
  );
}
