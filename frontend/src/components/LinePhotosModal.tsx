import { useQuery } from '@tanstack/react-query';
import { FileText, Loader2, Paperclip } from 'lucide-react';
import { api } from '../api/client';
import { Modal } from './ui/Modal';
import { LoadingState } from './ui/States';

interface LineAttachment {
  id: number;
  source: 'bon' | 'livraison';
  kind: 'photo' | 'bl' | 'facture';
  original_name: string;
  mime: string;
}

/**
 * The photos proving one citerne line (`fuel_movements` id): a bon's photos or
 * a livraison's BL (+ facture, never for a pompiste — the server filters it).
 * Used by Détail citernes and by the Global (tap the "Bon" badge) to check a
 * bon against its paper when correcting it.
 */
export function LinePhotosModal({ lineId, title, subtitle, onClose }: { lineId: number; title: string; subtitle?: string; onClose: () => void }) {
  const { data, isLoading, isError } = useQuery({
    queryKey: ['citernes', 'detail', 'attachments', lineId],
    queryFn: () => api.get<LineAttachment[]>(`/citernes/detail/lines/${lineId}/attachments`).then((r) => r.data),
  });
  return (
    <Modal open onClose={onClose} title={title} size="lg">
      {subtitle && <p className="mb-3 text-sm text-slate-500 dark:text-slate-400">{subtitle}</p>}
      {isLoading ? (
        <LoadingState />
      ) : isError ? (
        <p className="text-sm text-red-600 dark:text-red-400">Impossible de charger les photos (pas de connexion ?).</p>
      ) : !data?.length ? (
        <p className="text-sm text-slate-500 dark:text-slate-400">Aucune photo.</p>
      ) : (
        <div className={data.length > 1 ? 'grid gap-3 sm:grid-cols-2' : 'grid gap-3'}>
          {data.map((a) => (
            <LinePhoto key={`${a.source}-${a.id}`} lineId={lineId} attachment={a} />
          ))}
        </div>
      )}
    </Modal>
  );
}

/** One proof, fetched with the user's token (the files are never public). */
function LinePhoto({ lineId, attachment: a }: { lineId: number; attachment: LineAttachment }) {
  const { data: url, isLoading } = useQuery({
    queryKey: ['citernes', 'detail', 'file', a.source, a.id],
    queryFn: () =>
      api.get<Blob>(`/citernes/detail/lines/${lineId}/attachments/${a.source}/${a.id}`, { responseType: 'blob' }).then((r) => URL.createObjectURL(r.data)),
    staleTime: Infinity,
  });
  const isImage = a.mime.startsWith('image/');
  const tag = a.kind === 'bl' ? 'Bon de livraison' : a.kind === 'facture' ? 'Facture' : 'Photo du bon';
  return (
    <figure className="overflow-hidden rounded-xl border border-slate-200 bg-slate-50 dark:border-slate-700 dark:bg-slate-800">
      <a
        href={url}
        target="_blank"
        rel="noreferrer"
        onClick={(e) => !url && e.preventDefault()}
        className="flex min-h-48 items-center justify-center"
        title={a.original_name}
      >
        {isLoading ? (
          <Loader2 size={22} className="animate-spin text-slate-400" />
        ) : isImage && url ? (
          <img src={url} alt={a.original_name} className="max-h-[70vh] w-full object-contain" />
        ) : (
          <span className="flex flex-col items-center gap-2 p-4 text-sm text-slate-600 dark:text-slate-300">
            <FileText size={32} /> <span className="break-all text-center">{a.original_name}</span>
          </span>
        )}
      </a>
      <figcaption className="flex items-center gap-1 border-t border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 dark:border-slate-700 dark:text-slate-300">
        <Paperclip size={12} /> {tag}
      </figcaption>
    </figure>
  );
}
