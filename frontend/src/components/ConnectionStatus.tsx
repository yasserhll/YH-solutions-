import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { AlertTriangle, CheckCircle2, CloudOff, CloudUpload, Fuel, RefreshCw, Truck, X } from 'lucide-react';
import clsx from 'clsx';
import { checkConnectivity, getConnectivity, subscribeConnectivity } from '../utils/connectivity';
import { flushPendingNow, isWaiting, removePending, useAllPending, type PendingItem } from '../utils/offlinePending';
import { useAuth } from '../contexts/AuthContext';

export function useConnectivity() {
  return useSyncExternalStore(subscribeConnectivity, getConnectivity, getConnectivity);
}

const fmtL = (v: number | null | undefined) => (v === null || v === undefined ? '—' : new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 }).format(v));
const fmtDay = (iso: string) => {
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
};
const ago = (ms: number) => {
  const min = Math.max(0, Math.round((Date.now() - ms) / 60000));
  if (min < 1) return "à l'instant";
  if (min < 60) return `il y a ${min} min`;
  const h = Math.floor(min / 60);
  return h < 24 ? `il y a ${h} h` : `il y a ${Math.floor(h / 24)} j`;
};

/**
 * Connection state as a small chip in the top bar, next to the bell — like
 * a native app's status, never a bar on top of the navigation (the old
 * full-width banner covered the header). Shown while offline, while sending,
 * and as long as a bon / livraison of this account waits on the device or was
 * refused. Tap it: the panel lists every one of them (user's rule,
 * 2026-12-01), with "Envoyer maintenant".
 */
export function ConnectionStatus() {
  const { online, queued } = useConnectivity();
  const { user } = useAuth();
  const items = useAllPending(user?.id);
  const [open, setOpen] = useState(false);
  const [checking, setChecking] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [open]);

  const waiting = items.filter(isWaiting).sort((a, b) => a.created_at - b.created_at);
  const failed = items.filter((i) => i.error).sort((a, b) => b.created_at - a.created_at);
  const sent = items.filter((i) => i.sent_at && !i.error).sort((a, b) => (b.sent_at ?? 0) - (a.sent_at ?? 0)).slice(0, 5);
  const count = Math.max(queued, waiting.length);

  if (online && count === 0 && failed.length === 0) return null;

  const tone = !online ? 'offline' : failed.length && !count ? 'failed' : 'sending';
  const retry = async () => {
    setChecking(true);
    await checkConnectivity();
    flushPendingNow();
    setChecking(false);
  };

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-label={!online ? 'Hors connexion' : `${count} en attente d'envoi`}
        className={clsx(
          'flex h-9 items-center gap-1.5 rounded-full px-2.5 text-xs font-semibold ring-1 ring-inset transition-colors',
          tone === 'offline' && 'bg-amber-50 text-amber-700 ring-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:ring-amber-500/30',
          tone === 'sending' && 'bg-sky-50 text-sky-700 ring-sky-200 dark:bg-sky-500/15 dark:text-sky-300 dark:ring-sky-500/30',
          tone === 'failed' && 'bg-red-50 text-red-700 ring-red-200 dark:bg-red-500/15 dark:text-red-300 dark:ring-red-500/30',
        )}
      >
        {tone === 'offline' ? <CloudOff size={15} /> : tone === 'failed' ? <AlertTriangle size={15} /> : <CloudUpload size={15} className="animate-pulse" />}
        <span className="hidden sm:inline">{tone === 'offline' ? 'Hors ligne' : tone === 'failed' ? 'À ressaisir' : 'Envoi…'}</span>
        {(count > 0 || failed.length > 0) && (
          <span
            className={clsx(
              'inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full px-1 text-[10px] leading-none text-white',
              tone === 'offline' ? 'bg-amber-600' : tone === 'failed' ? 'bg-red-600' : 'bg-sky-600',
            )}
          >
            {count || failed.length}
          </span>
        )}
      </button>

      {open && (
        <div className="animate-notif-in fixed inset-x-3 top-[calc(4.5rem+env(safe-area-inset-top))] z-50 flex max-h-[calc(100dvh-6rem-env(safe-area-inset-top))] origin-top flex-col overflow-hidden rounded-xl border border-slate-200 bg-white text-sm shadow-xl shadow-slate-900/10 dark:border-slate-800 dark:bg-slate-900 dark:shadow-black/50 sm:absolute sm:inset-x-auto sm:right-0 sm:top-11 sm:w-96 sm:origin-top-right">
          <div className="flex items-start gap-3 border-b border-slate-100 p-4 dark:border-slate-800">
            <span
              className={clsx(
                'flex h-9 w-9 shrink-0 items-center justify-center rounded-lg',
                online ? 'bg-sky-100 text-sky-600 dark:bg-sky-500/15 dark:text-sky-400' : 'bg-amber-100 text-amber-600 dark:bg-amber-500/15 dark:text-amber-400',
              )}
            >
              {online ? <CloudUpload size={18} /> : <CloudOff size={18} />}
            </span>
            <div className="min-w-0 flex-1">
              <div className="font-semibold text-slate-900 dark:text-slate-100">{online ? 'Connexion rétablie' : 'Pas de connexion au serveur'}</div>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                {count === 0 ? 'Rien en attente sur ce téléphone' : count === 1 ? '1 saisie en attente d’envoi' : `${count} saisies en attente d’envoi`}
              </div>
            </div>
            <button onClick={() => setOpen(false)} className="-m-1 rounded-md p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800" aria-label="Fermer">
              <X size={16} />
            </button>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto">
            <p className="px-4 pt-3 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
              {online
                ? 'Les saisies faites sans réseau partent une par une. Chacune n’est enregistrée qu’une seule fois sur le serveur, même si l’envoi est répété.'
                : 'Continuez à travailler : chaque saisie est gardée sur le téléphone, même si vous fermez l’application, et part toute seule dès que le réseau revient — une seule fois.'}
            </p>

            {waiting.length > 0 && (
              <Group title="En attente d’envoi" tone="amber">
                {waiting.map((i) => (
                  <Row key={i.key} item={i} state="waiting" />
                ))}
              </Group>
            )}
            {failed.length > 0 && (
              <Group title="Refusées par le serveur — à saisir à nouveau" tone="red">
                {failed.map((i) => (
                  <Row key={i.key} item={i} state="failed" />
                ))}
              </Group>
            )}
            {sent.length > 0 && (
              <Group title="Envoyées récemment" tone="green">
                {sent.map((i) => (
                  <Row key={i.key} item={i} state="sent" />
                ))}
              </Group>
            )}
            <div className="h-3" />
          </div>

          {count > 0 && (
            <div className="border-t border-slate-100 p-3 dark:border-slate-800">
              <button
                type="button"
                onClick={retry}
                disabled={checking}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-slate-900 px-3 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-60 dark:bg-white dark:text-slate-900 dark:hover:bg-slate-200"
              >
                <RefreshCw size={14} className={clsx(checking && 'animate-spin')} />
                {checking ? 'Vérification…' : 'Envoyer maintenant'}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function Group({ title, tone, children }: { title: string; tone: 'amber' | 'red' | 'green'; children: React.ReactNode }) {
  return (
    <div className="px-4 pt-4">
      <div
        className={clsx(
          'mb-2 text-[11px] font-bold uppercase tracking-wide',
          tone === 'amber' && 'text-amber-600 dark:text-amber-400',
          tone === 'red' && 'text-red-600 dark:text-red-400',
          tone === 'green' && 'text-emerald-600 dark:text-emerald-400',
        )}
      >
        {title}
      </div>
      <div className="divide-y divide-slate-100 overflow-hidden rounded-lg border border-slate-200 dark:divide-slate-800 dark:border-slate-800">{children}</div>
    </div>
  );
}

function Row({ item, state }: { item: PendingItem; state: 'waiting' | 'failed' | 'sent' }) {
  const isBon = item.kind === 'bon';
  const title = isBon
    ? `Bon n° ${item.bon_number || '—'} · ${item.vehicle_code || '—'}`
    : `Livraison ${item.supplier || ''}${item.bl_number ? ` · BL ${item.bl_number}` : ''}`;
  return (
    <div className="flex items-start gap-3 px-3 py-2.5">
      <span
        className={clsx(
          'mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg',
          state === 'waiting' && 'bg-amber-100 text-amber-600 dark:bg-amber-500/15 dark:text-amber-400',
          state === 'failed' && 'bg-red-100 text-red-600 dark:bg-red-500/15 dark:text-red-400',
          state === 'sent' && 'bg-emerald-100 text-emerald-600 dark:bg-emerald-500/15 dark:text-emerald-400',
        )}
      >
        {isBon ? <Fuel size={16} /> : <Truck size={16} />}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline justify-between gap-2">
          <span className="truncate font-semibold text-slate-900 dark:text-slate-100">{title}</span>
          <span className="shrink-0 font-semibold tabular-nums text-slate-900 dark:text-slate-100">{fmtL(item.quantity)} L</span>
        </div>
        <div className="truncate text-xs text-slate-500 dark:text-slate-400">
          {[item.tank_name, `${fmtDay(item.date)}${item.time ? ' ' + item.time.slice(0, 5) : ''}`].filter(Boolean).join(' · ')}
        </div>
        {state === 'waiting' && (
          <div className="mt-0.5 flex items-center gap-1 text-xs text-amber-700 dark:text-amber-400">
            <CloudOff size={12} /> Sur le téléphone · saisi {ago(item.created_at)}
          </div>
        )}
        {state === 'sent' && (
          <div className="mt-0.5 flex items-center gap-1 text-xs text-emerald-700 dark:text-emerald-400">
            <CheckCircle2 size={12} /> Envoyé {ago(item.sent_at ?? item.created_at)}
          </div>
        )}
        {state === 'failed' && (
          <div className="mt-1 space-y-1">
            <div className="text-xs font-medium text-red-700 dark:text-red-400">{item.error}</div>
            <button onClick={() => removePending(item.key)} className="text-xs font-semibold text-slate-500 underline-offset-2 hover:underline dark:text-slate-400">
              Retirer ce message
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
