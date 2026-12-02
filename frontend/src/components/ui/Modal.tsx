import { type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import clsx from 'clsx';
import { useBackClose } from '../../hooks/useBackClose';

interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  size?: 'sm' | 'md' | 'lg';
}

export function Modal({ open, onClose, title, children, size = 'md' }: ModalProps) {
  useBackClose(open, onClose);
  if (!open) return null;

  // Rendered on <body>: a modal opened from inside an animated card (a CSS
  // transform makes `fixed` relative to that card) was trapped in the card
  // instead of covering the screen (Global → "Bon" photos, 2026-12-02).
  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto overscroll-contain bg-slate-900/40 safe-p sm:items-center"
      onClick={onClose}
    >
      <div
        className={clsx(
          'w-full rounded-xl bg-white shadow-xl my-8 dark:bg-slate-900',
          size === 'sm' && 'max-w-md',
          size === 'md' && 'max-w-xl',
          size === 'lg' && 'max-w-3xl',
        )}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4 dark:border-slate-800">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">{title}</h2>
          <button
            onClick={onClose}
            aria-label="Fermer"
            className="-m-1.5 rounded-md p-2.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800 dark:hover:text-slate-300"
          >
            <X size={18} />
          </button>
        </div>
        {/* dvh, not vh: on iPhone 100vh includes the area under the toolbars. */}
        <div className="max-h-[75dvh] overflow-y-auto px-5 py-4">{children}</div>
      </div>
    </div>,
    document.body,
  );
}
